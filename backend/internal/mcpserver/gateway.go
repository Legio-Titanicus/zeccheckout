// Package mcpserver exposes ZecCheckout to LLM agents over the Model Context Protocol (stdio).
//
// It runs on the user's machine next to their own testnet wallet: the gateway never holds a
// spending key, and neither does this package; payments are made by the local wallet only after
// the spending policy (policy.go) has approved them.
package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Checkout is the public view of an invoice (GET /public/checkout/{token}).
type Checkout struct {
	ID                    string    `json:"invoice_id"`
	Token                 string    `json:"token"`
	MerchantName          string    `json:"merchant_name"`
	Status                string    `json:"status"`
	Currency              string    `json:"currency"`
	TotalFiat             string    `json:"total_fiat"`
	AmountZEC             string    `json:"amount_zec"`
	AmountZatoshi         int64     `json:"amount_zatoshi"`
	ReceivedZEC           string    `json:"received_zec"`
	Confirmations         int       `json:"confirmations"`
	RequiredConfirmations int       `json:"required_confirmations"`
	ReceivingAddress      string    `json:"receiving_address"`
	Network               string    `json:"network"`
	ExpiresAt             time.Time `json:"expires_at"`
	Items                 []struct {
		Name     string `json:"name"`
		Quantity int    `json:"quantity"`
	} `json:"items"`
}

// Gateway is a client of the ZecCheckout HTTP API.
type Gateway struct {
	Base   string // e.g. https://host (no trailing slash)
	APIKey string // merchant API key, optional
	HTTP   *http.Client
}

func (g *Gateway) client() *http.Client {
	if g.HTTP != nil {
		return g.HTTP
	}
	return &http.Client{Timeout: 20 * time.Second}
}

func (g *Gateway) do(ctx context.Context, method, path string, auth bool, body any, hdr map[string]string, out any) error {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(g.Base, "/")+"/api/v1"+path, rd)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if auth {
		if g.APIKey == "" {
			return fmt.Errorf("no merchant API key configured")
		}
		req.Header.Set("Authorization", "Bearer "+g.APIKey)
	}
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := g.client().Do(req)
	if err != nil {
		return fmt.Errorf("gateway unreachable: %w", err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode >= 300 {
		var e struct {
			Error struct{ Code, Message string } `json:"error"`
		}
		if json.Unmarshal(raw, &e) == nil && e.Error.Message != "" {
			return fmt.Errorf("gateway: %s (HTTP %d)", e.Error.Message, res.StatusCode)
		}
		return fmt.Errorf("gateway: HTTP %d", res.StatusCode)
	}
	if out != nil {
		return json.Unmarshal(raw, out)
	}
	return nil
}

func (g *Gateway) Network(ctx context.Context) (string, error) {
	var c struct {
		Network string `json:"network"`
	}
	err := g.do(ctx, "GET", "/public/config", false, nil, nil, &c)
	return c.Network, err
}

func (g *Gateway) Checkout(ctx context.Context, token string) (Checkout, error) {
	var c Checkout
	err := g.do(ctx, "GET", "/public/checkout/"+url.PathEscape(token), false, nil, nil, &c)
	return c, err
}

// Merchant performs an authenticated merchant API call and returns the decoded JSON.
func (g *Gateway) Merchant(ctx context.Context, method, path string, body any, idem string) (any, error) {
	var out any
	var h map[string]string
	if idem != "" {
		h = map[string]string{"Idempotency-Key": idem}
	}
	err := g.do(ctx, method, path, true, body, h, &out)
	return out, err
}

// TokenFrom accepts a bare token or a checkout URL (…/checkout/{token}) and checks the host of a
// URL against the allowlist. The data is always fetched from the configured gateway, never from
// the host named in the URL.
func TokenFrom(input string, allowedHosts []string) (string, error) {
	s := strings.TrimSpace(input)
	if s == "" {
		return "", fmt.Errorf("url_or_token is empty")
	}
	if !strings.Contains(s, "/") {
		return validToken(s)
	}
	u, err := url.Parse(s)
	if err != nil || u.Host == "" {
		return "", fmt.Errorf("not a checkout URL")
	}
	ok := false
	for _, h := range allowedHosts {
		if strings.EqualFold(h, u.Host) || strings.EqualFold(h, u.Hostname()) {
			ok = true
		}
	}
	if !ok {
		return "", fmt.Errorf("host %q is not in the allowlist (MCP_ALLOWED_HOSTS); refusing", u.Host)
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) < 2 || parts[len(parts)-2] != "checkout" {
		return "", fmt.Errorf("URL must look like https://host/checkout/<token>")
	}
	return validToken(parts[len(parts)-1])
}

func validToken(t string) (string, error) {
	if len(t) < 16 || len(t) > 128 {
		return "", fmt.Errorf("invalid checkout token")
	}
	for _, r := range t {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_') {
			return "", fmt.Errorf("invalid checkout token")
		}
	}
	return t, nil
}
