package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/zecpay/zecpay/demopay"
)

const tok = "AbCdEfGhIjKlMnOpQrStUvWx"

type fakeWallet struct {
	sent atomic.Int32
	err  error
}

func (w *fakeWallet) Pay(addr string, z uint64, memo string) (string, error) {
	w.sent.Add(1)
	if w.err != nil {
		return "", w.err
	}
	return "tx" + addr[:6], nil
}
func (w *fakeWallet) Balance() (string, string, error) { return "1.5", "0", nil }

func gateway(t *testing.T, network, status string, zat int64, expires time.Time) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/api/v1/public/config":
			_ = json.NewEncoder(w).Encode(map[string]any{"network": network})
		case strings.HasPrefix(r.URL.Path, "/api/v1/public/checkout/"):
			_ = json.NewEncoder(w).Encode(map[string]any{"invoice_id": "inv-1", "merchant_name": "Cafe", "status": status, "currency": "KZT", "total_fiat": "3000.00",
				"amount_zec": "0.01", "amount_zatoshi": zat, "receiving_address": "utest1qqqqqq", "network": network, "expires_at": expires})
		case r.URL.Path == "/api/v1/invoices" && r.Method == "POST":
			if r.Header.Get("Authorization") != "Bearer zck_key" || r.Header.Get("Idempotency-Key") == "" {
				http.Error(w, `{"error":{"message":"bad"}}`, 401)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"id": "x", "checkout_url": "u"})
		default:
			http.NotFound(w, r)
		}
	}))
}

func setup(t *testing.T, srv *httptest.Server, w Wallet, perPay, perDay uint64) (map[string]Tool, *Policy) {
	pol := &Policy{MaxPerPayment: perPay, MaxPerDay: perDay, StatePath: filepath.Join(t.TempDir(), "s.json")}
	host := strings.TrimPrefix(srv.URL, "http://")
	ts := Tools(Config{Gateway: &Gateway{Base: srv.URL, APIKey: "zck_key"}, Wallet: w, Policy: pol, AllowedHosts: []string{host}, PollEvery: time.Millisecond})
	m := map[string]Tool{}
	for _, x := range ts {
		m[x.Name] = x
	}
	return m, pol
}

func call(t *testing.T, tool Tool, args string) (map[string]any, error) {
	out, err := tool.Handler(context.Background(), json.RawMessage(args))
	if err != nil {
		return nil, err
	}
	b, _ := json.Marshal(out)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	return m, nil
}

func future() time.Time { return time.Now().Add(10 * time.Minute) }

func TestDryRunThenPayOnce(t *testing.T) {
	srv := gateway(t, "testnet", "pending", 1_000_000, future())
	defer srv.Close()
	w := &fakeWallet{}
	tools, _ := setup(t, srv, w, 5_000_000, 20_000_000)
	pay := tools["pay_invoice"]

	plan, err := call(t, pay, `{"url_or_token":"`+tok+`","max_amount_zec":"0.02"}`)
	if err != nil || plan["dry_run"] != true || w.sent.Load() != 0 {
		t.Fatalf("dry run must not send: %v %v sent=%d", plan, err, w.sent.Load())
	}
	res, err := call(t, pay, `{"url_or_token":"`+tok+`","max_amount_zec":"0.02","confirm":true}`)
	if err != nil || res["sent"] != true || res["txid"] == "" || w.sent.Load() != 1 {
		t.Fatalf("pay: %v %v", res, err)
	}
	again, err := call(t, pay, `{"url_or_token":"`+tok+`","max_amount_zec":"0.02","confirm":true}`)
	if err != nil || again["already_paid"] != true || w.sent.Load() != 1 {
		t.Fatalf("second call must not pay again: %v %v sent=%d", again, err, w.sent.Load())
	}
}

func TestLimitsAndRefusals(t *testing.T) {
	cases := []struct {
		name, network, status string
		zat                   int64
		exp                   time.Time
		args, want            string
	}{
		{"over max_amount", "testnet", "pending", 1_000_000, future(), `"max_amount_zec":"0.005"`, "above the max_amount_zec"},
		{"over per-payment", "testnet", "pending", 9_000_000, future(), `"max_amount_zec":"1"`, "per-payment limit"},
		{"mainnet", "mainnet", "pending", 1_000_000, future(), `"max_amount_zec":"1"`, "testnet only"},
		{"already paid status", "testnet", "paid", 1_000_000, future(), `"max_amount_zec":"1"`, "only pending"},
		{"expired", "testnet", "pending", 1_000_000, time.Now().Add(-time.Minute), `"max_amount_zec":"1"`, "expire"},
		{"no max", "testnet", "pending", 1_000_000, future(), `"max_amount_zec":""`, "max_amount_zec"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			srv := gateway(t, c.network, c.status, c.zat, c.exp)
			defer srv.Close()
			w := &fakeWallet{}
			tools, _ := setup(t, srv, w, 5_000_000, 20_000_000)
			_, err := call(t, tools["pay_invoice"], `{"url_or_token":"`+tok+`",`+c.args+`,"confirm":true}`)
			if err == nil || !strings.Contains(err.Error(), c.want) || w.sent.Load() != 0 {
				t.Fatalf("want error containing %q, got %v (sent=%d)", c.want, err, w.sent.Load())
			}
		})
	}
}

func TestDailyLimit(t *testing.T) {
	srv := gateway(t, "testnet", "pending", 1_000_000, future())
	defer srv.Close()
	w := &fakeWallet{}
	tools, _ := setup(t, srv, w, 5_000_000, 1_500_000) // day limit allows one payment of 0.01
	if _, err := call(t, tools["pay_invoice"], `{"url_or_token":"`+tok+`","max_amount_zec":"1","confirm":true}`); err != nil {
		t.Fatal(err)
	}
	_, err := call(t, tools["pay_invoice"], `{"url_or_token":"ZyXwVuTsRqPoNmLkJiHgFeDc","max_amount_zec":"1","confirm":true}`)
	if err == nil || !strings.Contains(err.Error(), "today's limit") || w.sent.Load() != 1 {
		t.Fatalf("day limit: %v sent=%d", err, w.sent.Load())
	}
}

func TestHostAllowlist(t *testing.T) {
	srv := gateway(t, "testnet", "pending", 1_000_000, future())
	defer srv.Close()
	w := &fakeWallet{}
	tools, _ := setup(t, srv, w, 5_000_000, 20_000_000)
	_, err := call(t, tools["pay_invoice"], `{"url_or_token":"https://evil.example/checkout/`+tok+`","max_amount_zec":"1","confirm":true}`)
	if err == nil || !strings.Contains(err.Error(), "allowlist") || w.sent.Load() != 0 {
		t.Fatalf("foreign host must be refused: %v", err)
	}
	if _, err := call(t, tools["get_checkout"], `{"url_or_token":"`+srv.URL+`/checkout/`+tok+`"}`); err != nil {
		t.Fatalf("allowed host URL: %v", err)
	}
	for _, bad := range []string{"../x", "a b", "short", srv.URL + "/other/" + tok} {
		if _, err := TokenFrom(bad, []string{strings.TrimPrefix(srv.URL, "http://")}); err == nil {
			t.Fatalf("%q must be rejected", bad)
		}
	}
}

func TestUncertainFailureLocksInvoice(t *testing.T) {
	srv := gateway(t, "testnet", "pending", 1_000_000, future())
	defer srv.Close()
	w := &fakeWallet{err: errors.New("timeout awaiting response")}
	tools, _ := setup(t, srv, w, 5_000_000, 20_000_000)
	_, err := call(t, tools["pay_invoice"], `{"url_or_token":"`+tok+`","max_amount_zec":"1","confirm":true}`)
	if err == nil || !strings.Contains(err.Error(), "outcome unknown") {
		t.Fatalf("got %v", err)
	}
	w.err = nil
	res, _ := call(t, tools["pay_invoice"], `{"url_or_token":"`+tok+`","max_amount_zec":"1","confirm":true}`)
	if res["already_paid"] != true || w.sent.Load() != 1 {
		t.Fatalf("must not retry blindly: %v sent=%d", res, w.sent.Load())
	}
}

func TestDefiniteWalletErrorAllowsRetry(t *testing.T) {
	srv := gateway(t, "testnet", "pending", 1_000_000, future())
	defer srv.Close()
	w := &fakeWallet{err: demopay.ErrInsufficientFunds}
	tools, _ := setup(t, srv, w, 5_000_000, 20_000_000)
	if _, err := call(t, tools["pay_invoice"], `{"url_or_token":"`+tok+`","max_amount_zec":"1","confirm":true}`); err == nil {
		t.Fatal("expected error")
	}
	w.err = nil
	res, err := call(t, tools["pay_invoice"], `{"url_or_token":"`+tok+`","max_amount_zec":"1","confirm":true}`)
	if err != nil || res["sent"] != true {
		t.Fatalf("retry after a definite failure must work: %v %v", res, err)
	}
}

func TestToolSetDependsOnConfig(t *testing.T) {
	names := func(ts []Tool) string {
		var s []string
		for _, x := range ts {
			s = append(s, x.Name)
		}
		return strings.Join(s, ",")
	}
	g := &Gateway{Base: "http://x"}
	if n := names(Tools(Config{Gateway: g})); strings.Contains(n, "pay_invoice") || strings.Contains(n, "create_invoice") {
		t.Fatalf("read-only config exposes too much: %s", n)
	}
	if n := names(Tools(Config{Gateway: g, Wallet: &fakeWallet{}, Policy: &Policy{}})); !strings.Contains(n, "pay_invoice") || strings.Contains(n, "create_invoice") {
		t.Fatalf("wallet only: %s", n)
	}
	if n := names(Tools(Config{Gateway: &Gateway{Base: "http://x", APIKey: "k"}})); !strings.Contains(n, "create_invoice") || strings.Contains(n, "pay_invoice") {
		t.Fatalf("key only: %s", n)
	}
}

func TestMerchantCreateInvoiceAndWait(t *testing.T) {
	srv := gateway(t, "testnet", "paid", 1_000_000, future())
	defer srv.Close()
	tools, _ := setup(t, srv, nil, 1, 1)
	res, err := call(t, tools["create_invoice"], `{"items":[{"product_id":"p","quantity":2}]}`)
	if err != nil || res["checkout_url"] != "u" {
		t.Fatalf("%v %v", res, err)
	}
	w, err := call(t, tools["wait_for_payment"], `{"url_or_token":"`+tok+`","timeout_s":5}`)
	if err != nil || w["status"] != "paid" {
		t.Fatalf("%v %v", w, err)
	}
}

func TestProtocolRoundTrip(t *testing.T) {
	srv := gateway(t, "testnet", "pending", 1_000_000, future())
	defer srv.Close()
	tools, _ := setup(t, srv, &fakeWallet{}, 5_000_000, 20_000_000)
	var list []Tool
	for _, x := range tools {
		list = append(list, x)
	}
	s := &Server{Name: "t", Version: "0", Tools: list}
	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"wallet_balance"}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"nope"}}`,
		`{"jsonrpc":"2.0","id":5,"method":"bogus"}`, ``,
	}, "\n")
	var out bytes.Buffer
	if err := s.Serve(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 5 { // four calls plus the unknown method; the notification gets no reply
		t.Fatalf("expected 5 replies, got %d:\n%s", len(lines), out.String())
	}
	o := out.String()
	for _, want := range []string{`"serverInfo"`, `"pay_invoice"`, `spendable_zec`, `unknown tool`, `-32601`} {
		if !strings.Contains(o, want) {
			t.Fatalf("missing %s in:\n%s", want, o)
		}
	}
}
