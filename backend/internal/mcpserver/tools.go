package mcpserver

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/zecpay/zecpay/demopay"
	"github.com/zecpay/zecpay/zip321"
)

// Wallet is the agent's own (local, testnet) wallet.
type Wallet interface {
	Pay(address string, zatoshis uint64, memo string) (string, error)
	Balance() (spendable, unconfirmed string, err error)
}

// Config wires the tools.
type Config struct {
	Gateway      *Gateway
	Wallet       Wallet // nil: no payment tools
	Policy       *Policy
	AllowedHosts []string
	PollEvery    time.Duration // wait_for_payment interval (default 3s)
}

func obj(props map[string]any, required ...string) map[string]any {
	s := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
	if len(required) > 0 {
		s["required"] = required
	}
	return s
}

var (
	strP = func(d string) map[string]any { return map[string]any{"type": "string", "description": d} }
	numP = func(d string) map[string]any { return map[string]any{"type": "number", "description": d} }
)

// Tools builds the tool list. Payment tools exist only with a wallet, merchant tools only with an API key.
func Tools(c Config) []Tool {
	if c.PollEvery == 0 {
		c.PollEvery = 3 * time.Second
	}
	g := c.Gateway
	tokenOf := func(in string) (string, error) { return TokenFrom(in, c.AllowedHosts) }

	ts := []Tool{{
		Name:        "get_checkout",
		Description: "Read a ZecCheckout invoice (what is bought, amount in fiat and ZEC, status, expiry, network). Read-only. Accepts the checkout URL or its token.",
		Schema:      obj(map[string]any{"url_or_token": strP("Checkout URL (https://host/checkout/<token>) or the token")}, "url_or_token"),
		ReadOnly:    true,
		Handler: func(ctx context.Context, raw json.RawMessage) (any, error) {
			var a struct {
				URLOrToken string `json:"url_or_token"`
			}
			_ = json.Unmarshal(raw, &a)
			tok, err := tokenOf(a.URLOrToken)
			if err != nil {
				return nil, err
			}
			co, err := g.Checkout(ctx, tok)
			if err != nil {
				return nil, err
			}
			return summarize(co), nil
		},
	}, {
		Name:        "wait_for_payment",
		Description: "Wait until an invoice is paid (or expires / times out) and report its status and confirmations. Read-only.",
		Schema: obj(map[string]any{"url_or_token": strP("Checkout URL or token"),
			"timeout_s": numP("Seconds to wait, default 120, max 300")}, "url_or_token"),
		ReadOnly: true,
		Handler: func(ctx context.Context, raw json.RawMessage) (any, error) {
			var a struct {
				URLOrToken string  `json:"url_or_token"`
				TimeoutS   float64 `json:"timeout_s"`
			}
			_ = json.Unmarshal(raw, &a)
			tok, err := tokenOf(a.URLOrToken)
			if err != nil {
				return nil, err
			}
			to := time.Duration(a.TimeoutS) * time.Second
			if to <= 0 {
				to = 120 * time.Second
			}
			if to > 300*time.Second {
				to = 300 * time.Second
			}
			deadline := time.Now().Add(to)
			for {
				co, err := g.Checkout(ctx, tok)
				if err != nil {
					return nil, err
				}
				switch co.Status {
				case "paid", "overpaid", "expired", "cancelled", "underpaid_expired":
					return summarize(co), nil
				}
				if time.Now().After(deadline) {
					r := summarize(co)
					r["timed_out"] = true
					return r, nil
				}
				select {
				case <-ctx.Done():
					return nil, ctx.Err()
				case <-time.After(c.PollEvery):
				}
			}
		},
	}}

	if c.Wallet != nil {
		ts = append(ts, Tool{
			Name:        "wallet_balance",
			Description: "Balance of the agent's own testnet wallet (spendable and unconfirmed ZEC). Read-only.",
			Schema:      obj(map[string]any{}),
			ReadOnly:    true,
			Handler: func(ctx context.Context, _ json.RawMessage) (any, error) {
				sp, un, err := c.Wallet.Balance()
				if err != nil {
					return nil, err
				}
				return map[string]any{"spendable_zec": sp, "unconfirmed_zec": un, "network": "testnet"}, nil
			},
		}, Tool{
			Name: "pay_invoice",
			Description: "Pay a ZecCheckout invoice in ZEC from the agent's wallet. TWO STEPS: call first with confirm=false (default) to get a dry-run plan and show it to the user; call again with confirm=true only after the user agrees. " +
				"max_amount_zec is the most you are allowed to pay for this invoice. Limits (per payment, per day, testnet only, trusted hosts only) are enforced locally and cannot be overridden. Each invoice is paid at most once.",
			Schema: obj(map[string]any{
				"url_or_token":   strP("Checkout URL or token"),
				"max_amount_zec": strP("Highest amount in ZEC you may pay, e.g. \"0.02\". Required."),
				"confirm":        map[string]any{"type": "boolean", "description": "false = dry run (default); true = really send the payment"},
			}, "url_or_token", "max_amount_zec"),
			ReadOnly: false,
			Handler: func(ctx context.Context, raw json.RawMessage) (any, error) {
				var a struct {
					URLOrToken string `json:"url_or_token"`
					Max        string `json:"max_amount_zec"`
					Confirm    bool   `json:"confirm"`
				}
				if err := json.Unmarshal(raw, &a); err != nil {
					return nil, errors.New("invalid arguments")
				}
				tok, err := tokenOf(a.URLOrToken)
				if err != nil {
					return nil, err
				}
				maxZat, err := zip321.ParseAmount(a.Max)
				if err != nil || maxZat == 0 {
					return nil, errors.New("max_amount_zec must be a positive ZEC amount like \"0.02\"")
				}
				net, err := g.Network(ctx)
				if err != nil {
					return nil, err
				}
				co, err := g.Checkout(ctx, tok)
				if err != nil {
					return nil, err
				}
				if net != "testnet" || co.Network != "testnet" {
					return nil, fmt.Errorf("refusing: this tool pays on Zcash testnet only (gateway reports %q)", net)
				}
				dec, err := c.Policy.Check(tok, uint64(co.AmountZatoshi), maxZat)
				if err != nil {
					return nil, err
				}
				if dec.Prior != nil {
					return map[string]any{"already_paid": true, "txid": dec.Prior.TxID, "uncertain": dec.Prior.Uncertain,
						"note": "this invoice was already paid by this agent; not paying again"}, nil
				}
				if co.Status != "pending" {
					return nil, fmt.Errorf("invoice status is %q: only pending invoices can be paid", co.Status)
				}
				if time.Until(co.ExpiresAt) < 30*time.Second {
					return nil, errors.New("invoice expires in less than 30 seconds or has expired; ask the merchant for a new one")
				}
				if !strings.HasPrefix(co.ReceivingAddress, "utest1") {
					return nil, errors.New("invoice address is not a testnet unified address; refusing")
				}
				plan := map[string]any{
					"merchant": co.MerchantName, "items": co.Items, "total_fiat": co.TotalFiat + " " + co.Currency,
					"amount_zec": co.AmountZEC, "pay_to": co.ReceivingAddress, "expires_at": co.ExpiresAt,
					"day_limit_left_zec": zip321.FormatAmount(dec.RemainToday), "network": "testnet",
				}
				if !a.Confirm {
					plan["dry_run"] = true
					plan["next"] = "Show this to the user. To pay, call pay_invoice again with confirm=true."
					return plan, nil
				}
				txid, prior, err := c.Policy.Pay(tok, uint64(co.AmountZatoshi), maxZat, func() (string, error) {
					return c.Wallet.Pay(co.ReceivingAddress, uint64(co.AmountZatoshi), "zeccheckout:"+co.ID)
				}, func(err error) bool {
					var rpc *demopay.RPCError
					return errors.Is(err, demopay.ErrInsufficientFunds) || errors.As(err, &rpc)
				})
				if err != nil {
					return nil, err
				}
				if prior != nil {
					return map[string]any{"already_paid": true, "txid": prior.TxID}, nil
				}
				plan["sent"] = true
				plan["txid"] = txid
				plan["next"] = "Call wait_for_payment to watch the invoice become paid."
				return plan, nil
			},
		})
	}

	if g.APIKey != "" {
		ts = append(ts,
			Tool{Name: "list_products", Description: "List the merchant's products (id, name, price). Read-only.", Schema: obj(map[string]any{}), ReadOnly: true,
				Handler: func(ctx context.Context, _ json.RawMessage) (any, error) {
					return g.Merchant(ctx, "GET", "/products", nil, "")
				}},
			Tool{Name: "list_invoices", Description: "List the merchant's invoices, optionally by status. Read-only.",
				Schema: obj(map[string]any{"status": strP("pending, paid, expired, ..."), "limit": numP("max rows, default 20")}), ReadOnly: true,
				Handler: func(ctx context.Context, raw json.RawMessage) (any, error) {
					var a struct {
						Status string  `json:"status"`
						Limit  float64 `json:"limit"`
					}
					_ = json.Unmarshal(raw, &a)
					q := url.Values{}
					if a.Status != "" {
						q.Set("status", a.Status)
					}
					lim := int(a.Limit)
					if lim <= 0 || lim > 100 {
						lim = 20
					}
					q.Set("limit", fmt.Sprint(lim))
					return g.Merchant(ctx, "GET", "/invoices?"+q.Encode(), nil, "")
				}},
			Tool{Name: "get_invoice", Description: "Merchant view of one invoice by id. Read-only.", Schema: obj(map[string]any{"id": strP("invoice id")}, "id"), ReadOnly: true,
				Handler: func(ctx context.Context, raw json.RawMessage) (any, error) {
					var a struct {
						ID string `json:"id"`
					}
					_ = json.Unmarshal(raw, &a)
					if !safeID(a.ID) {
						return nil, errors.New("invalid id")
					}
					return g.Merchant(ctx, "GET", "/invoices/"+a.ID, nil, "")
				}},
			Tool{Name: "create_invoice",
				Description: "Create an invoice (priced in the merchant's fiat currency, converted to ZEC with a locked rate). Items: {product_id, quantity} or {name, unit_price, quantity}. Returns the checkout URL to pay.",
				Schema: obj(map[string]any{"items": map[string]any{"type": "array", "minItems": 1, "items": map[string]any{"type": "object",
					"properties": map[string]any{"product_id": strP("existing product id"), "name": strP("ad-hoc item name"),
						"unit_price": strP("ad-hoc unit price, decimal string"), "quantity": numP("units")}, "additionalProperties": false}}}, "items"),
				Handler: func(ctx context.Context, raw json.RawMessage) (any, error) {
					var a struct {
						Items []map[string]any `json:"items"`
					}
					if err := json.Unmarshal(raw, &a); err != nil || len(a.Items) == 0 {
						return nil, errors.New("items is required")
					}
					b := make([]byte, 16)
					_, _ = rand.Read(b)
					return g.Merchant(ctx, "POST", "/invoices", map[string]any{"items": a.Items}, hex.EncodeToString(b))
				}},
			Tool{Name: "cancel_invoice", Description: "Cancel an unpaid invoice by id.", Schema: obj(map[string]any{"id": strP("invoice id")}, "id"),
				Handler: func(ctx context.Context, raw json.RawMessage) (any, error) {
					var a struct {
						ID string `json:"id"`
					}
					_ = json.Unmarshal(raw, &a)
					if !safeID(a.ID) {
						return nil, errors.New("invalid id")
					}
					return g.Merchant(ctx, "POST", "/invoices/"+a.ID+"/cancel", map[string]any{}, "")
				}},
		)
	}
	return ts
}

func summarize(co Checkout) map[string]any {
	return map[string]any{
		"invoice_id": co.ID, "merchant": co.MerchantName, "status": co.Status, "items": co.Items,
		"total_fiat": co.TotalFiat + " " + co.Currency, "amount_zec": co.AmountZEC, "received_zec": co.ReceivedZEC,
		"confirmations": co.Confirmations, "required_confirmations": co.RequiredConfirmations,
		"expires_at": co.ExpiresAt, "network": co.Network,
	}
}

func safeID(s string) bool {
	if len(s) < 8 || len(s) > 64 {
		return false
	}
	for _, r := range s {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-') {
			return false
		}
	}
	return true
}
