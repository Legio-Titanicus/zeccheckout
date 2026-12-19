package pricing

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/shopspring/decimal"
)

func d(s string) decimal.Decimal { return decimal.RequireFromString(s) }

func TestToZatoshiRoundsUpAndIsExact(t *testing.T) {
	cases := []struct {
		total, rate string
		want        uint64
	}{
		{"50000", "1000000", 5_000_000},        // 0.05 ZEC exactly
		{"37000", "1000000", 3_700_000},        // example in the ТЗ
		{"1", "3", 33_333_334},                 // 0.333333333… ZEC must round up, not down
		{"0.01", "150000", 7},                  // 6.67 zat -> 7
		{"25000", "123456.789012", 20_250_001}, // non-terminating division
	}
	for _, c := range cases {
		got, err := ToZatoshi(d(c.total), d(c.rate))
		if err != nil || got != c.want {
			t.Errorf("ToZatoshi(%s,%s)=%d,%v want %d", c.total, c.rate, got, err, c.want)
		}
		// Never underpay: got zat at rate must cover the total.
		if d(c.rate).Mul(decimal.NewFromUint64(got)).LessThan(d(c.total).Mul(decimal.NewFromInt(100_000_000))) {
			t.Errorf("rounding reduced the amount for %v", c)
		}
	}
	for _, bad := range [][2]string{{"0", "1"}, {"-5", "1"}, {"5", "0"}, {"99999999999999", "0.0001"}} {
		if _, err := ToZatoshi(d(bad[0]), d(bad[1])); err == nil {
			t.Errorf("ToZatoshi(%v) must fail", bad)
		}
	}
}

type memStore struct{ quotes []Quote }

func (m *memStore) SaveQuote(_ context.Context, q Quote) (Quote, error) {
	q.ID = "q" + time.Now().Format("150405.000000")
	m.quotes = append(m.quotes, q)
	return q, nil
}
func (m *memStore) LatestQuote(_ context.Context, c string) (Quote, bool, error) {
	for i := len(m.quotes) - 1; i >= 0; i-- {
		if m.quotes[i].Currency == c {
			return m.quotes[i], true, nil
		}
	}
	return Quote{}, false, nil
}

type flaky struct {
	fail  bool
	price string
}

func (f *flaky) Name() string { return "flaky" }
func (f *flaky) Fetch(_ context.Context, c string) (Rate, error) {
	if f.fail {
		return Rate{}, context.DeadlineExceeded
	}
	return Rate{Currency: c, Price: d(f.price), Source: "flaky"}, nil
}

func TestQuoteCachingAndExpiry(t *testing.T) {
	now := time.Now()
	p := &flaky{price: "100000"}
	s := &Service{Store: &memStore{}, Provider: p, TTL: 15 * time.Minute, Now: func() time.Time { return now }}
	ctx := context.Background()

	q1, err := s.Current(ctx, "kzt")
	if err != nil || !q1.Rate.Equal(d("100000")) {
		t.Fatalf("first quote: %+v %v", q1, err)
	}
	p.price = "200000"
	q2, _ := s.Current(ctx, "KZT")
	if q2.ID != q1.ID {
		t.Fatal("a valid quote must be reused, not refetched")
	}
	now = now.Add(16 * time.Minute) // expired
	p.fail = true
	if _, err := s.Current(ctx, "KZT"); err == nil {
		t.Fatal("expired quote + provider down must fail instead of using a stale rate")
	}
	p.fail = false
	q3, err := s.Current(ctx, "KZT")
	if err != nil || !q3.Rate.Equal(d("200000")) {
		t.Fatalf("after recovery: %+v %v", q3, err)
	}
}

func TestCoinGeckoParsesWithoutFloats(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("ids") != "zcash" || r.URL.Query().Get("vs_currencies") != "kzt" {
			http.Error(w, "bad", 400)
			return
		}
		_, _ = w.Write([]byte(`{"zcash":{"kzt":123456.789012345}}`))
	}))
	defer srv.Close()
	r, err := CoinGecko{BaseURL: srv.URL}.Fetch(context.Background(), "KZT")
	if err != nil || !r.Price.Equal(d("123456.789012345")) || r.Source != "coingecko" {
		t.Fatalf("%+v %v", r, err)
	}
	if _, err := (CoinGecko{BaseURL: srv.URL}).Fetch(context.Background(), "XXX"); err == nil {
		t.Fatal("missing currency must error")
	}
	f := Fallback{Fixed{Currency: "USD", Price: d("1")}, CoinGecko{BaseURL: srv.URL}}
	if r, err := f.Fetch(context.Background(), "KZT"); err != nil || r.Source != "coingecko" {
		t.Fatalf("fallback: %+v %v", r, err)
	}
}
