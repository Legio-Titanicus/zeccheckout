package integrations_test

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/zecpay/zecpay/backend/internal/auth"
	"github.com/zecpay/zecpay/backend/internal/database"
	"github.com/zecpay/zecpay/backend/internal/integrations"
	"github.com/zecpay/zecpay/backend/internal/repository"
)

func setup(t *testing.T) (*repository.Postgres, context.Context, string, string) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := database.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "DROP SCHEMA public CASCADE; CREATE SCHEMA public"); err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	repo := repository.New(pool)
	hash, _ := auth.HashPassword("long enough password")
	u, err := repo.CreateAccount(ctx, auth.NewAccount{Email: "owner@shop.test", PasswordHash: hash, Name: "Owner", BusinessName: "Shop"})
	if err != nil {
		t.Fatal(err)
	}
	ms, _ := repo.Memberships(ctx, u.ID)
	return repo, ctx, ms[0].MerchantID, u.ID
}

func TestAPIKeys(t *testing.T) {
	repo, ctx, mid, _ := setup(t)
	s := &integrations.Service{Store: repo}

	k, raw, err := s.CreateKey(ctx, mid, "Online shop")
	if err != nil || raw[:4] != "zck_" || k.KeyPrefix == raw {
		t.Fatalf("create: %v %q %+v", err, raw, k)
	}
	if got, err := s.AuthenticateKey(ctx, raw); err != nil || got != mid {
		t.Fatalf("authenticate: %q %v", got, err)
	}
	for _, bad := range []string{"", "zck_nope", "Bearer " + raw, raw + "x"} {
		if _, err := s.AuthenticateKey(ctx, bad); err == nil {
			t.Fatalf("%q must not authenticate", bad)
		}
	}
	// Only the hash is stored.
	var n int
	if err := repo.Pool.QueryRow(ctx, `SELECT count(*) FROM api_keys WHERE key_hash=$1 OR key_prefix=$1`, raw).Scan(&n); err != nil || n != 0 {
		t.Fatalf("the raw key must never be stored (%d, %v)", n, err)
	}
	if err := s.RevokeKey(ctx, mid, k.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AuthenticateKey(ctx, raw); err == nil {
		t.Fatal("revoked key must not authenticate")
	}
	if err := s.RevokeKey(ctx, "00000000-0000-0000-0000-000000000000", k.ID); err == nil {
		t.Fatal("another merchant must not revoke the key")
	}
}

func TestWebhookDelivery(t *testing.T) {
	repo, ctx, mid, _ := setup(t)

	var mu sync.Mutex
	var codes = []int{500, 200}
	var seen []http.Header
	var bodies [][]byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		seen, bodies = append(seen, r.Header.Clone()), append(bodies, b)
		code := 200
		if len(codes) > 0 {
			code, codes = codes[0], codes[1:]
		}
		w.WriteHeader(code)
	}))
	defer srv.Close()

	now := time.Now()
	s := &integrations.Service{Store: repo, AllowLocal: true, Now: func() time.Time { return now }}

	if _, _, err := s.CreateWebhook(ctx, mid, "ftp://x", nil); err == nil {
		t.Fatal("non-http scheme must be refused")
	}
	if _, _, err := s.CreateWebhook(ctx, mid, "https://user:pw@example.com/", nil); err == nil {
		t.Fatal("credentials in URL must be refused")
	}
	if _, _, err := s.CreateWebhook(ctx, mid, srv.URL, []string{"invoice.bogus"}); err == nil {
		t.Fatal("unknown event must be refused")
	}
	wh, secret, err := s.CreateWebhook(ctx, mid, srv.URL, []string{"invoice.paid"})
	if err != nil || secret == "" {
		t.Fatal(err)
	}

	// Subscribed event is queued once; replaying the same event id adds nothing; other events are skipped.
	body := []byte(`{"type":"invoice.paid"}`)
	const ev = "11111111-1111-1111-1111-111111111111"
	if n, err := repo.EnqueueDeliveries(ctx, mid, ev, "invoice.paid", body); n != 1 {
		t.Fatalf("enqueue: %d %v", n, err)
	}
	if n, _ := repo.EnqueueDeliveries(ctx, mid, ev, "invoice.paid", body); n != 0 {
		t.Fatalf("replay must not duplicate: %d", n)
	}
	if n, _ := repo.EnqueueDeliveries(ctx, mid, "22222222-2222-2222-2222-222222222222", "invoice.expired", body); n != 0 {
		t.Fatalf("unsubscribed event must be skipped: %d", n)
	}

	s.Tick(ctx) // attempt 1 fails with 500 and is rescheduled with backoff
	var status string
	var attempts int
	row := func() {
		_ = repo.Pool.QueryRow(ctx, `SELECT status, attempts FROM webhook_deliveries`).Scan(&status, &attempts)
	}
	row()
	if status != "pending" || attempts != 1 || len(seen) != 1 {
		t.Fatalf("after failure: %s %d %d", status, attempts, len(seen))
	}
	s.Tick(ctx) // not due yet: nothing is sent
	if len(seen) != 1 {
		t.Fatal("must wait for the backoff")
	}
	now = now.Add(time.Hour)
	_, _ = repo.Pool.Exec(ctx, `UPDATE webhook_deliveries SET next_retry_at=now()-interval '1 second'`)
	s.Tick(ctx)
	row()
	if status != "delivered" || attempts != 2 || len(seen) != 2 {
		t.Fatalf("after retry: %s %d %d", status, attempts, len(seen))
	}

	h := seen[1]
	ts := h.Get("X-ZecCheckout-Timestamp")
	var tsv int64
	for _, c := range ts {
		tsv = tsv*10 + int64(c-'0')
	}
	if want := integrations.Sign(secret, tsv, bodies[1]); h.Get("X-ZecCheckout-Signature") != want {
		t.Fatalf("signature mismatch: %s vs %s", h.Get("X-ZecCheckout-Signature"), want)
	}
	if h.Get("X-ZecCheckout-Event") != "invoice.paid" || h.Get("X-ZecCheckout-Delivery") != ev {
		t.Fatalf("headers: %v", h)
	}
	if integrations.Sign("other", tsv, bodies[1]) == h.Get("X-ZecCheckout-Signature") {
		t.Fatal("signature must depend on the secret")
	}

	// Permanent failure after the retry budget.
	codes = []int{500, 500, 500, 500, 500, 500, 500, 500, 500}
	_, _ = repo.EnqueueDeliveries(ctx, mid, "33333333-3333-3333-3333-333333333333", "invoice.paid", body)
	for i := 0; i < 9; i++ {
		_, _ = repo.Pool.Exec(ctx, `UPDATE webhook_deliveries SET next_retry_at=now()-interval '1 second' WHERE status='pending'`)
		s.Tick(ctx)
	}
	if err := repo.Pool.QueryRow(ctx, `SELECT status FROM webhook_deliveries WHERE event_id='33333333-3333-3333-3333-333333333333'`).Scan(&status); err != nil || status != "failed" {
		t.Fatalf("exhausted deliveries must be failed: %q %v", status, err)
	}

	// Deleting the endpoint removes it; another merchant cannot delete it.
	if err := s.DeleteWebhook(ctx, "00000000-0000-0000-0000-000000000000", wh.ID); err == nil {
		t.Fatal("foreign delete must fail")
	}
	if err := s.DeleteWebhook(ctx, mid, wh.ID); err != nil {
		t.Fatal(err)
	}
}

// Webhook targets on internal networks are refused at connect time (SSRF protection).
func TestWebhookRefusesInternalTargets(t *testing.T) {
	repo, ctx, mid, _ := setup(t)
	hit := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hit = true }))
	defer srv.Close()

	s := &integrations.Service{Store: repo} // AllowLocal=false
	if _, _, err := s.CreateWebhook(ctx, mid, srv.URL, nil); err != nil {
		t.Fatal(err)
	}
	_, _ = repo.EnqueueDeliveries(ctx, mid, "44444444-4444-4444-4444-444444444444", "invoice.paid", []byte(`{}`))
	s.Tick(ctx)
	if hit {
		t.Fatal("the request must never reach a loopback address")
	}
	var attempts int
	_ = repo.Pool.QueryRow(ctx, `SELECT attempts FROM webhook_deliveries`).Scan(&attempts)
	if attempts != 1 {
		t.Fatalf("attempt must be recorded: %d", attempts)
	}
}

func TestTelegramLinkCode(t *testing.T) {
	repo, ctx, mid, uid := setup(t)
	s := &integrations.Service{Store: repo}
	code, _, err := s.NewLinkCode(ctx, mid, uid)
	if err != nil || len(code) != 12 {
		t.Fatalf("code %q %v", code, err)
	}
	if _, _, err := repo.ConsumeLinkCode(ctx, integrations.HashLinkCode("WRONG")); err == nil {
		t.Fatal("wrong code")
	}
	m, u, err := repo.ConsumeLinkCode(ctx, integrations.HashLinkCode(" "+code+" "))
	if err != nil || m != mid || u != uid {
		t.Fatalf("consume: %q %q %v", m, u, err)
	}
	if _, _, err := repo.ConsumeLinkCode(ctx, integrations.HashLinkCode(code)); err == nil {
		t.Fatal("a code is single-use")
	}
	// A new code replaces the previous one for the same user.
	c1, _, _ := s.NewLinkCode(ctx, mid, uid)
	c2, _, _ := s.NewLinkCode(ctx, mid, uid)
	if _, _, err := repo.ConsumeLinkCode(ctx, integrations.HashLinkCode(c1)); err == nil {
		t.Fatal("the old code must be invalidated")
	}
	if _, _, err := repo.ConsumeLinkCode(ctx, integrations.HashLinkCode(c2)); err != nil {
		t.Fatal(err)
	}
}
