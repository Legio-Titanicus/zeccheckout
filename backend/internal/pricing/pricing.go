// Package pricing converts fiat amounts into ZEC using cached, expiring rate quotes (ТЗ §8).
package pricing

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/shopspring/decimal"

	"github.com/zecpay/zecpay/backend/internal/apperr"
)

const zatoshiPerZEC = 100_000_000

// MaxZatoshi caps a single invoice at the total supply of ZEC (21M).
const MaxZatoshi = 21_000_000 * zatoshiPerZEC

// Rate is the price of one ZEC in a fiat currency.
type Rate struct {
	Currency  string
	Price     decimal.Decimal // fiat per 1 ZEC
	Source    string
	FetchedAt time.Time
}

// Provider fetches the current ZEC price. Implementations are swappable behind this interface.
type Provider interface {
	Name() string
	Fetch(ctx context.Context, currency string) (Rate, error)
}

// Quote is a stored, immutable rate snapshot with an expiry.
type Quote struct {
	ID        string
	Currency  string
	Rate      decimal.Decimal
	Source    string
	FetchedAt time.Time
	ExpiresAt time.Time
}

type Store interface {
	SaveQuote(ctx context.Context, q Quote) (Quote, error)
	LatestQuote(ctx context.Context, currency string) (Quote, bool, error)
}

var ErrRateUnavailable = apperr.UnavailableErr("exchange rate is temporarily unavailable, try again shortly")

type Service struct {
	Store    Store
	Provider Provider
	TTL      time.Duration
	Now      func() time.Time

	mu sync.Mutex
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// Current returns a quote that has not expired. If the cached one expired it fetches a new one; if the
// provider is down the call fails rather than using an arbitrarily stale rate.
func (s *Service) Current(ctx context.Context, currency string) (Quote, error) {
	currency = strings.ToUpper(currency)
	if q, ok, err := s.Store.LatestQuote(ctx, currency); err == nil && ok && s.now().Before(q.ExpiresAt) {
		return q, nil
	}
	return s.Refresh(ctx, currency)
}

// Refresh fetches a fresh rate and stores it as a new quote.
func (s *Service) Refresh(ctx context.Context, currency string) (Quote, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	currency = strings.ToUpper(currency)
	r, err := s.Provider.Fetch(ctx, currency)
	if err != nil {
		slog.Warn("rate provider failed", "provider", s.Provider.Name(), "currency", currency, "err", err)
		// A still-valid stored quote may exist if another instance refreshed meanwhile.
		if q, ok, e := s.Store.LatestQuote(ctx, currency); e == nil && ok && s.now().Before(q.ExpiresAt) {
			return q, nil
		}
		return Quote{}, ErrRateUnavailable
	}
	if !r.Price.IsPositive() {
		return Quote{}, ErrRateUnavailable
	}
	now := s.now()
	return s.Store.SaveQuote(ctx, Quote{Currency: currency, Rate: r.Price, Source: r.Source, FetchedAt: now, ExpiresAt: now.Add(s.TTL)})
}

// ToZatoshi converts total (fiat) at rate (fiat per ZEC) into zatoshi, rounding UP so that rounding
// can never reduce the amount the merchant is owed. No floating point is involved.
func ToZatoshi(total, rate decimal.Decimal) (uint64, error) {
	if !total.IsPositive() || !rate.IsPositive() {
		return 0, apperr.InvalidInput("amount and rate must be positive")
	}
	z := total.Mul(decimal.NewFromInt(zatoshiPerZEC)).Div(rate).RoundCeil(0)
	// Div uses a limited precision; make sure we did not round below the exact value.
	if z.Mul(rate).LessThan(total.Mul(decimal.NewFromInt(zatoshiPerZEC))) {
		z = z.Add(decimal.NewFromInt(1))
	}
	if z.GreaterThan(decimal.NewFromInt(MaxZatoshi)) {
		return 0, apperr.InvalidInput("amount is too large")
	}
	if !z.IsPositive() {
		return 0, apperr.InvalidInput("amount is too small")
	}
	return uint64(z.IntPart()), nil
}

// ---- providers

// Fixed always returns a configured price for one currency (offline demos and tests).
type Fixed struct {
	Currency string
	Price    decimal.Decimal
}

func (f Fixed) Name() string { return "fixed" }
func (f Fixed) Fetch(_ context.Context, currency string) (Rate, error) {
	if !strings.EqualFold(currency, f.Currency) {
		return Rate{}, fmt.Errorf("fixed rate only covers %s", f.Currency)
	}
	return Rate{Currency: currency, Price: f.Price, Source: "fixed", FetchedAt: time.Now()}, nil
}

// CoinGecko reads the public simple-price endpoint (no API key required).
type CoinGecko struct {
	BaseURL string
	HTTP    *http.Client
}

func (c CoinGecko) Name() string { return "coingecko" }

func (c CoinGecko) Fetch(ctx context.Context, currency string) (Rate, error) {
	cur := strings.ToLower(currency)
	u := strings.TrimRight(c.BaseURL, "/") + "/simple/price?ids=zcash&vs_currencies=" + cur
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("Accept", "application/json")
	cl := c.HTTP
	if cl == nil {
		cl = &http.Client{Timeout: 10 * time.Second}
	}
	res, err := cl.Do(req)
	if err != nil {
		return Rate{}, err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode != http.StatusOK {
		return Rate{}, fmt.Errorf("coingecko: HTTP %d", res.StatusCode)
	}
	// Decode numbers as strings-of-digits to avoid float rounding.
	var out map[string]map[string]json.Number
	dec := json.NewDecoder(strings.NewReader(string(body)))
	dec.UseNumber()
	if err := dec.Decode(&out); err != nil {
		return Rate{}, err
	}
	n, ok := out["zcash"][cur]
	if !ok {
		return Rate{}, errors.New("coingecko: currency not available")
	}
	p, err := decimal.NewFromString(n.String())
	if err != nil {
		return Rate{}, err
	}
	return Rate{Currency: currency, Price: p, Source: "coingecko", FetchedAt: time.Now()}, nil
}

// Fallback tries providers in order.
type Fallback []Provider

func (f Fallback) Name() string { return "fallback" }
func (f Fallback) Fetch(ctx context.Context, currency string) (Rate, error) {
	var last error
	for _, p := range f {
		r, err := p.Fetch(ctx, currency)
		if err == nil {
			return r, nil
		}
		last = err
	}
	return Rate{}, last
}
