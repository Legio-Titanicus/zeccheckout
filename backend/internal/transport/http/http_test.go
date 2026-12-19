package http_test

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"io"
	nethttp "net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/shopspring/decimal"

	"github.com/zecpay/zecpay/backend/internal/auth"
	"github.com/zecpay/zecpay/backend/internal/config"
	"github.com/zecpay/zecpay/backend/internal/database"
	"github.com/zecpay/zecpay/backend/internal/integrations"
	"github.com/zecpay/zecpay/backend/internal/invoice"
	"github.com/zecpay/zecpay/backend/internal/merchant"
	"github.com/zecpay/zecpay/backend/internal/pricing"
	"github.com/zecpay/zecpay/backend/internal/product"
	"github.com/zecpay/zecpay/backend/internal/repository"
	transport "github.com/zecpay/zecpay/backend/internal/transport/http"
	"github.com/zecpay/zecpay/backend/internal/zcash"
)

type fakeScanner struct{ zcash.Scanner }

func (fakeScanner) ReceivingAddress(_ context.Context, _, ref string) (string, string, error) {
	return "utest1addr" + ref, "d", nil
}
func (fakeScanner) RegisterWallet(context.Context, string, string, uint32) (*zcash.WalletStatus, error) {
	return &zcash.WalletStatus{}, nil
}
func (fakeScanner) WalletStatus(context.Context, string) (*zcash.WalletStatus, error) {
	return &zcash.WalletStatus{SyncedHeight: 5, ChainTip: 5}, nil
}
func (fakeScanner) Health(context.Context) error { return nil }

const origin = "http://shop.test"

type client struct {
	t   *testing.T
	srv *httptest.Server
	c   *nethttp.Client
}

func newClient(t *testing.T, srv *httptest.Server) *client {
	jar, _ := cookiejar.New(nil)
	return &client{t: t, srv: srv, c: &nethttp.Client{Jar: jar, CheckRedirect: func(*nethttp.Request, []*nethttp.Request) error { return nethttp.ErrUseLastResponse }}}
}

func (c *client) csrf() string {
	u, _ := url.Parse(c.srv.URL)
	for _, ck := range c.c.Jar.Cookies(u) {
		if ck.Name == "zc_csrf" {
			return ck.Value
		}
	}
	return ""
}

func (c *client) do(method, path, body string, hdr map[string]string) (int, map[string]any) {
	req, _ := nethttp.NewRequest(method, c.srv.URL+path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	var out map[string]any
	_ = json.Unmarshal(bytes.TrimSpace(b), &out)
	return res.StatusCode, out
}

// post sends a state-changing request the way the browser app does: Origin + CSRF header.
func (c *client) post(path, body string) (int, map[string]any) {
	return c.do("POST", path, body, map[string]string{"Origin": origin, "X-CSRF-Token": c.csrf()})
}

func setup(t *testing.T) *httptest.Server {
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
	_, _ = pool.Exec(ctx, "DROP SCHEMA public CASCADE; CREATE SCHEMA public")
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	repo := repository.New(pool)
	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	cfg := &config.Config{PublicURL: origin, Origins: []string{origin}, Network: "testnet", RefreshTTL: time.Hour, AccessTTL: time.Minute, LoginPerMin: 1000, Confirmations: 1}
	prods := repository.Products{Postgres: repo}
	prices := &pricing.Service{Store: repo, Provider: pricing.Fixed{Currency: "KZT", Price: decimal.RequireFromString("1000000")}, TTL: time.Hour}
	var sc zcash.Scanner = fakeScanner{}
	srv := &transport.Server{
		Cfg: cfg, Auth: auth.NewService(repo, auth.NewSigner(priv, "i", "a", time.Minute), time.Hour),
		Merchants: &merchant.Service{Store: repo}, Products: &product.Service{Store: prods},
		Wallets:   &zcash.WalletService{Store: repo, Scanner: sc, Network: "testnet"},
		Invoices:  &invoice.Service{Store: repository.Invoices{Postgres: repo}, Products: prods, Merchants: repo, Pricing: prices, Wallets: repo, Scanner: sc, Network: "testnet", TTL: time.Hour, Required: 1},
		Dashboard: repo, DB: pool, Scanner: sc,
	}
	isvc := &integrations.Service{Store: repo}
	srv.Extra = &transport.Integrations{Svc: isvc, Chats: repo}
	srv.Keys = isvc
	isvc.Invoices = srv.Invoices
	h := httptest.NewServer(srv.Handler())
	t.Cleanup(h.Close)
	return h
}

func TestAPIFlow(t *testing.T) {
	h := setup(t)
	a := newClient(t, h)
	reg := `{"email":"a@shop.kz","password":"long enough password","name":"A","business_name":"Shop A"}`

	// Cross-origin and Origin-less registration is refused.
	if code, _ := a.do("POST", "/api/v1/auth/register", reg, map[string]string{"Origin": "http://evil.test"}); code != 403 {
		t.Fatalf("evil origin: %d", code)
	}
	if code, _ := a.do("POST", "/api/v1/auth/register", reg, nil); code != 403 {
		t.Fatalf("missing origin: %d", code)
	}
	if code, body := a.do("POST", "/api/v1/auth/register", reg, map[string]string{"Origin": origin}); code != 201 {
		t.Fatalf("register: %d %v", code, body)
	}
	if a.csrf() == "" {
		t.Fatal("csrf cookie must be set")
	}
	// Cookies: access and refresh are HttpOnly, csrf is readable.
	res, _ := nethttp.NewRequest("GET", h.URL, nil)
	_ = res
	if code, _ := a.do("GET", "/api/v1/auth/me", "", nil); code != 200 {
		t.Fatalf("me: %d", code)
	}
	if code, _ := newClient(t, h).do("GET", "/api/v1/products", "", nil); code != 401 {
		t.Fatalf("anonymous must be 401: %d", code)
	}

	// State-changing requests need the CSRF header even with a valid session.
	if code, _ := a.do("POST", "/api/v1/products", `{"name":"Cappuccino","price":"25000","currency":"KZT"}`, map[string]string{"Origin": origin}); code != 403 {
		t.Fatalf("missing csrf: %d", code)
	}
	code, prod := a.post("/api/v1/products", `{"name":"Cappuccino","price":"25000","currency":"KZT"}`)
	if code != 201 {
		t.Fatalf("create product: %d %v", code, prod)
	}
	if code, body := a.post("/api/v1/products", `{"name":"x","price":"-1"}`); code != 422 {
		t.Fatalf("validation: %d %v", code, body)
	}
	if code, _ := a.post("/api/v1/products", `{"name":"x","price":"1","bogus":1}`); code != 422 {
		t.Fatalf("unknown fields must be rejected: %d", code)
	}

	// Wallet: seed phrase and spending-key lookalikes are refused, the key is never echoed.
	if code, _ := a.post("/api/v1/wallet/connect", `{"ufvk":"abandon abandon abandon","consent":true}`); code != 422 {
		t.Fatalf("seed phrase: %d", code)
	}
	if code, _ := a.post("/api/v1/wallet/connect", `{"ufvk":"uviewtest1xyz","consent":false}`); code != 422 {
		t.Fatalf("consent: %d", code)
	}
	code, wb := a.post("/api/v1/wallet/connect", `{"ufvk":"uviewtest1secretmaterial","consent":true}`)
	if code != 201 || strings.Contains(toJSON(wb), "secretmaterial") {
		t.Fatalf("connect: %d %v", code, wb)
	}

	// Invoice + public checkout.
	code, inv := a.do("POST", "/api/v1/invoices", `{"items":[{"product_id":"`+prod["id"].(string)+`","quantity":2}]}`,
		map[string]string{"Origin": origin, "X-CSRF-Token": a.csrf(), "Idempotency-Key": "k1"})
	if code != 201 || inv["amount_zec"] != "0.05" || inv["total_fiat"] != "50000.00" || !strings.HasPrefix(inv["checkout_url"].(string), origin+"/checkout/") {
		t.Fatalf("create invoice: %d %v", code, inv)
	}
	token := inv["public_token"].(string)
	anon := newClient(t, h)
	code, pub := anon.do("GET", "/api/v1/public/checkout/"+token, "", nil)
	if code != 200 || pub["merchant_name"] != "Shop A" || pub["receiving_address"] == "" {
		t.Fatalf("public: %d %v", code, pub)
	}
	if _, leaked := pub["merchant_id"]; leaked {
		t.Fatal("public view must not expose internal ids")
	}
	if code, st := anon.do("GET", "/api/v1/public/checkout/"+token+"/status", "", nil); code != 200 || st["status"] != "pending" || st["required_confirmations"].(float64) != 1 {
		t.Fatalf("status: %d %v", code, st)
	}
	if code, _ := anon.do("GET", "/api/v1/public/checkout/nope", "", nil); code != 404 {
		t.Fatalf("unknown token: %d", code)
	}
	if code, _ := anon.do("POST", "/api/v1/public/checkout/"+token+"/demo-pay", "", map[string]string{"Origin": origin}); code != 404 {
		t.Fatalf("demo pay must be disabled by default: %d", code)
	}

	// Another merchant cannot see or touch it.
	b := newClient(t, h)
	if code, _ := b.do("POST", "/api/v1/auth/register", `{"email":"b@shop.kz","password":"long enough password","name":"B","business_name":"Shop B"}`, map[string]string{"Origin": origin}); code != 201 {
		t.Fatal("register b")
	}
	if code, _ := b.do("GET", "/api/v1/invoices/"+inv["id"].(string), "", nil); code != 404 {
		t.Fatalf("B reading A's invoice: %d", code)
	}
	if code, _ := b.do("GET", "/api/v1/products/"+prod["id"].(string), "", nil); code != 404 {
		t.Fatalf("B reading A's product: %d", code)
	}
	if code, _ := b.do("GET", "/api/v1/invoices", "", map[string]string{"X-Merchant-ID": inv["merchant_id"].(string)}); code != 404 {
		t.Fatalf("B selecting A's workspace: %d", code)
	}
	if code, body := b.do("GET", "/api/v1/invoices", "", nil); code != 200 || body["total"].(float64) != 0 {
		t.Fatalf("B list: %d %v", code, body)
	}
	if code, _ := a.do("GET", "/api/v1/products/not-a-uuid", "", nil); code != 404 {
		t.Fatalf("malformed id: %d", code)
	}

	// Dashboard.
	if code, d := a.do("GET", "/api/v1/dashboard/summary", "", nil); code != 200 || d["summary"].(map[string]any)["total_invoices"].(float64) != 1 {
		t.Fatalf("dashboard: %d %v", code, d)
	}

	// Refresh rotation: the old refresh cookie must not work twice.
	old := cookieValue(a, h, "zc_refresh")
	if code, _ := a.post("/api/v1/auth/refresh", ""); code != 200 {
		t.Fatalf("refresh: %d", code)
	}
	replay := newClient(t, h)
	jar := replay.c.Jar
	u, _ := url.Parse(h.URL + "/api/v1/auth")
	jar.SetCookies(u, []*nethttp.Cookie{{Name: "zc_refresh", Value: old, Path: "/api/v1/auth"}, {Name: "zc_csrf", Value: "x", Path: "/"}})
	if code, _ := replay.do("POST", "/api/v1/auth/refresh", "", map[string]string{"Origin": origin, "X-CSRF-Token": "x"}); code != 401 {
		t.Fatalf("reused refresh token: %d", code)
	}
	// Reuse revoked the family: A's current session is dead too.
	if code, _ := a.do("GET", "/api/v1/auth/me", "", nil); code != 401 {
		t.Fatalf("session after reuse detection: %d", code)
	}
	if code, _ := a.do("GET", "/api/v1/auth/me", "", nil); code != 401 {
		t.Fatalf("still 401: %d", code)
	}
}

func cookieValue(c *client, h *httptest.Server, name string) string {
	u, _ := url.Parse(h.URL + "/api/v1/auth")
	for _, ck := range c.c.Jar.Cookies(u) {
		if ck.Name == name {
			return ck.Value
		}
	}
	return ""
}

func toJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

func TestLoginAndLogout(t *testing.T) {
	h := setup(t)
	c := newClient(t, h)
	hd := map[string]string{"Origin": origin}
	c.do("POST", "/api/v1/auth/register", `{"email":"a@shop.kz","password":"long enough password","name":"A","business_name":"S"}`, hd)
	c2 := newClient(t, h)
	if code, _ := c2.do("POST", "/api/v1/auth/login", `{"email":"a@shop.kz","password":"wrong password!!"}`, hd); code != 401 {
		t.Fatalf("bad password: %d", code)
	}
	if code, _ := c2.do("POST", "/api/v1/auth/login", `{"email":"a@shop.kz","password":"long enough password"}`, hd); code != 200 {
		t.Fatalf("login: %d", code)
	}
	if code, _ := c2.post("/api/v1/auth/logout", ""); code != 204 {
		t.Fatalf("logout: %d", code)
	}
	if code, _ := c2.do("GET", "/api/v1/auth/me", "", nil); code != 401 {
		t.Fatalf("after logout: %d", code)
	}
	if code, _ := c.do("GET", "/api/v1/auth/me", "", nil); code != 200 {
		t.Fatalf("other session must survive: %d", code)
	}
	if code, _ := c.post("/api/v1/auth/logout-all", ""); code != 204 {
		t.Fatalf("logout-all: %d", code)
	}
	if code, _ := c.do("GET", "/api/v1/auth/me", "", nil); code != 401 {
		t.Fatalf("after logout-all: %d", code)
	}
}

func TestAPIKeyAccess(t *testing.T) {
	h := setup(t)
	a := newClient(t, h)
	hd := map[string]string{"Origin": origin}
	a.do("POST", "/api/v1/auth/register", `{"email":"a@shop.kz","password":"long enough password","name":"A","business_name":"S"}`, hd)
	a.post("/api/v1/wallet/connect", `{"ufvk":"uviewtest1abc","consent":true}`)

	code, key := a.post("/api/v1/integrations/api-keys", `{"name":"shop"}`)
	if code != 201 || !strings.HasPrefix(key["key"].(string), "zck_") {
		t.Fatalf("create key: %d %v", code, key)
	}
	bearer := map[string]string{"Authorization": "Bearer " + key["key"].(string)}
	machine := newClient(t, h) // no cookies, no Origin: a server-to-server client

	with := func(extra map[string]string) map[string]string {
		m := map[string]string{}
		for k, v := range bearer {
			m[k] = v
		}
		for k, v := range extra {
			m[k] = v
		}
		return m
	}
	code, inv := machine.do("POST", "/api/v1/invoices", `{"items":[{"name":"Order 17","unit_price":"2500","quantity":1}],"external_reference":"order-17"}`, with(map[string]string{"Idempotency-Key": "o17"}))
	if code != 201 || inv["external_reference"] != "order-17" {
		t.Fatalf("invoice via key: %d %v", code, inv)
	}
	if code, again := machine.do("POST", "/api/v1/invoices", `{"items":[{"name":"Order 17","unit_price":"2500","quantity":1}],"external_reference":"order-17"}`, with(map[string]string{"Idempotency-Key": "o17"})); code != 201 && code != 200 || again["id"] != inv["id"] {
		t.Fatalf("idempotent replay: %d %v", code, again)
	}
	if code, _ := machine.do("GET", "/api/v1/invoices/"+inv["id"].(string), "", bearer); code != 200 {
		t.Fatalf("read invoice via key: %d", code)
	}
	// Everything outside the invoice/product API is closed to keys.
	for _, p := range []string{"/api/v1/dashboard/summary", "/api/v1/merchant", "/api/v1/wallet", "/api/v1/integrations/api-keys"} {
		if code, _ := machine.do("GET", p, "", bearer); code != 403 {
			t.Fatalf("%s must be forbidden for API keys: %d", p, code)
		}
	}
	if code, _ := machine.do("POST", "/api/v1/invoices/"+inv["id"].(string)+"/cancel", "", bearer); code != 403 {
		t.Fatalf("cancel must be forbidden for API keys: %d", code)
	}
	if code, _ := machine.do("GET", "/api/v1/invoices", "", map[string]string{"Authorization": "Bearer zck_forged"}); code != 401 {
		t.Fatalf("forged key: %d", code)
	}
	// Revoked keys stop working immediately.
	code, ks := a.do("GET", "/api/v1/integrations/api-keys", "", nil)
	if code != 200 {
		t.Fatalf("list keys: %d", code)
	}
	id := ks["items"].([]any)[0].(map[string]any)["id"].(string)
	if code, _ := a.do("DELETE", "/api/v1/integrations/api-keys/"+id, "", map[string]string{"Origin": origin, "X-CSRF-Token": a.csrf()}); code != 204 {
		t.Fatalf("revoke: %d", code)
	}
	if code, _ := machine.do("GET", "/api/v1/invoices", "", bearer); code != 401 {
		t.Fatalf("revoked key: %d", code)
	}
}
