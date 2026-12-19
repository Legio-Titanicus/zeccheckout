package demopay

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func fake(t *testing.T, reply string, got *map[string]any) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if u, p, ok := r.BasicAuth(); !ok || u != "zecpay" || p != "pw" {
			http.Error(w, "unauthorized", 401)
			return
		}
		if got != nil {
			_ = json.NewDecoder(r.Body).Decode(got)
		}
		_, _ = w.Write([]byte(reply))
	}))
}

func TestPaySendsAddressAmountAndHexMemo(t *testing.T) {
	var got map[string]any
	srv := fake(t, `{"result":{"txid":"abc123","fee_reason":"ZIP 317"},"error":null,"id":1}`, &got)
	defer srv.Close()
	c := &Client{URL: srv.URL, User: "zecpay", Pass: "pw"}

	txid, err := c.Pay("utest1addr", 150_000_000, "zecpay:deadbeef")
	if err != nil || txid != "abc123" {
		t.Fatalf("txid=%q err=%v", txid, err)
	}
	if got["method"] != "sendtoaddress" {
		t.Fatalf("method %v", got["method"])
	}
	p := got["params"].([]any)
	if p[0] != "utest1addr" || p[1] != "1.5" {
		t.Fatalf("address/amount wrong: %v", p[:2])
	}
	if p[11] != hex.EncodeToString([]byte("zecpay:deadbeef")) {
		t.Fatalf("memo must be hex of the tag, got %v", p[11])
	}
}

func TestPayInsufficientFundsAndOtherErrors(t *testing.T) {
	srv := fake(t, `{"result":null,"error":{"code":-6,"message":"Insufficient funds: 0 zatoshis spendable"},"id":1}`, nil)
	defer srv.Close()
	if _, err := (&Client{URL: srv.URL, User: "zecpay", Pass: "pw"}).Pay("a", 1, "m"); !errors.Is(err, ErrInsufficientFunds) {
		t.Fatalf("want ErrInsufficientFunds, got %v", err)
	}
	srv2 := fake(t, `{"result":null,"error":{"code":-8,"message":"bad memo"},"id":1}`, nil)
	defer srv2.Close()
	var rpcErr *RPCError
	if _, err := (&Client{URL: srv2.URL, User: "zecpay", Pass: "pw"}).Pay("a", 1, "m"); !errors.As(err, &rpcErr) || rpcErr.Code != -8 {
		t.Fatalf("want RPCError -8, got %v", err)
	}
	if _, err := (&Client{URL: "http://127.0.0.1:1", User: "u", Pass: "p"}).Pay("a", 1, "m"); err == nil {
		t.Fatal("unreachable wallet must fail")
	}
}
