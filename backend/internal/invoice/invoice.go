// Package invoice creates and manages payment requests (ТЗ §9).
package invoice

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/shopspring/decimal"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/ids"
	"github.com/zecpay/zecpay/backend/internal/merchant"
	"github.com/zecpay/zecpay/backend/internal/payment"
	"github.com/zecpay/zecpay/backend/internal/pricing"
	"github.com/zecpay/zecpay/backend/internal/product"
	"github.com/zecpay/zecpay/backend/internal/zcash"
	"github.com/zecpay/zecpay/zip321"
)

type Item struct {
	ProductID   *string         `json:"product_id"`
	ProductName string          `json:"product_name"`
	UnitPrice   decimal.Decimal `json:"unit_price"`
	Quantity    int             `json:"quantity"`
	TotalPrice  decimal.Decimal `json:"total_price"`
}

type Invoice struct {
	ID                string          `json:"id"`
	MerchantID        string          `json:"merchant_id"`
	PublicToken       string          `json:"public_token"`
	ExternalReference *string         `json:"external_reference"`
	Note              string          `json:"note"`
	Currency          string          `json:"currency"`
	TotalFiat         decimal.Decimal `json:"total_fiat"`
	ExchangeRate      decimal.Decimal `json:"exchange_rate"`
	RateSource        string          `json:"exchange_rate_source"`
	QuoteID           string          `json:"-"`
	AmountZatoshi     int64           `json:"amount_zatoshi"`
	ReceivedZatoshi   int64           `json:"received_zatoshi"`
	ReceivingAddress  string          `json:"receiving_address"`
	PaymentURI        string          `json:"payment_uri"`
	Network           string          `json:"network"`
	Status            string          `json:"status"`
	ExpiresAt         time.Time       `json:"expires_at"`
	PaidAt            *time.Time      `json:"paid_at"`
	CreatedAt         time.Time       `json:"created_at"`
	UpdatedAt         time.Time       `json:"updated_at"`
	Items             []Item          `json:"items,omitempty"`
	Confirmations     int             `json:"confirmations"`
}

// ZEC renders the expected amount as a ZEC decimal string.
func (i Invoice) ZEC() string { return zip321.FormatAmount(uint64(i.AmountZatoshi)) }

type Filter struct {
	Status string
	Limit  int
	Offset int
}

// CreateParams is the fully computed invoice handed to the store for an atomic insert.
type CreateParams struct {
	Invoice        Invoice
	WalletID       string
	Derivation     string
	IdemKey        string
	IdemHash       string
	MerchantStatus string
}

var ErrIdempotencyConflict = apperr.New(apperr.Invalid, "the Idempotency-Key was already used with a different request")

// ErrDuplicateKey is returned by the store when the idempotency key was inserted concurrently.
var ErrDuplicateKey = errors.New("duplicate idempotency key")

type Store interface {
	Create(ctx context.Context, p CreateParams) (Invoice, error)
	ByID(ctx context.Context, merchantID, id string) (Invoice, error)
	ByToken(ctx context.Context, token string) (Invoice, string, error) // invoice and merchant name
	List(ctx context.Context, merchantID string, f Filter) ([]Invoice, int, error)
	Cancel(ctx context.Context, merchantID, id string) (Invoice, error)
	ByIdempotencyKey(ctx context.Context, merchantID, key string) (hash string, invoiceID string, found bool, err error)
}

type ItemInput struct {
	ProductID string `json:"product_id"`
	Quantity  int    `json:"quantity"`
	// Ad-hoc line (no catalogue product), used by the Telegram bot and API integrations.
	Name      string `json:"name"`
	UnitPrice string `json:"unit_price"`
}

type CreateInput struct {
	Items             []ItemInput `json:"items"`
	Currency          string      `json:"currency"`
	ExternalReference string      `json:"external_reference"`
	Note              string      `json:"note"`
	ExpiresInSeconds  int         `json:"expires_in_seconds"`
}

type Service struct {
	Store     Store
	Products  product.Store
	Merchants merchant.Store
	Pricing   *pricing.Service
	Wallets   zcash.WalletStore
	Scanner   zcash.Scanner
	Network   string
	TTL       time.Duration
	Required  int // confirmations required (shown on the checkout page)
	Now       func() time.Time
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func requestHash(in CreateInput) string {
	b, _ := json.Marshal(in)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func (s *Service) Create(ctx context.Context, merchantID string, in CreateInput, idemKey string) (Invoice, error) {
	if len(idemKey) > 200 {
		return Invoice{}, apperr.InvalidInput("Idempotency-Key is too long")
	}
	hash := requestHash(in)
	if idemKey != "" {
		if inv, done, err := s.replay(ctx, merchantID, idemKey, hash); done || err != nil {
			return inv, err
		}
	}
	if len(in.Items) == 0 || len(in.Items) > 50 {
		return Invoice{}, apperr.InvalidInput("an invoice needs between 1 and 50 items")
	}
	if len(in.Note) > 500 || len(in.ExternalReference) > 200 {
		return Invoice{}, apperr.InvalidInput("note or external reference is too long")
	}
	mer, err := s.Merchants.Merchant(ctx, merchantID)
	if err != nil {
		return Invoice{}, err
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = mer.DefaultCurrency
	}
	if !merchant.SupportedCurrencies[currency] {
		return Invoice{}, apperr.InvalidInput("unsupported currency")
	}
	wallet, err := s.Wallets.ActiveWallet(ctx, merchantID)
	if err != nil {
		return Invoice{}, apperr.ConflictErr("connect a Zcash wallet before creating invoices")
	}

	items, total, err := s.lines(ctx, merchantID, currency, in.Items)
	if err != nil {
		return Invoice{}, err
	}
	quote, err := s.Pricing.Current(ctx, currency)
	if err != nil {
		return Invoice{}, err
	}
	zat, err := pricing.ToZatoshi(total, quote.Rate)
	if err != nil {
		return Invoice{}, err
	}

	ttl := s.TTL
	if in.ExpiresInSeconds != 0 {
		if in.ExpiresInSeconds < 60 || in.ExpiresInSeconds > 24*3600 {
			return Invoice{}, apperr.InvalidInput("expires_in_seconds must be between 60 and 86400")
		}
		ttl = time.Duration(in.ExpiresInSeconds) * time.Second
	}
	now := s.now()
	id := ids.UUID()
	addr, derivation, err := s.Scanner.ReceivingAddress(ctx, wallet.ScannerAccountID, id)
	if err != nil {
		return Invoice{}, apperr.UnavailableErr("could not allocate a receiving address, try again shortly")
	}
	uri, err := zip321.Request{Address: addr, Zatoshis: zat, Message: fmt.Sprintf("%s order", mer.Name)}.URI()
	if err != nil {
		return Invoice{}, err
	}
	inv := Invoice{
		ID: id, MerchantID: merchantID, PublicToken: ids.Token(24), Note: in.Note, Currency: currency,
		TotalFiat: total, ExchangeRate: quote.Rate, RateSource: quote.Source, QuoteID: quote.ID,
		AmountZatoshi: int64(zat), ReceivingAddress: addr, PaymentURI: uri, Network: s.Network,
		Status: payment.StatusPending, ExpiresAt: now.Add(ttl), CreatedAt: now, UpdatedAt: now, Items: items,
	}
	if in.ExternalReference != "" {
		inv.ExternalReference = &in.ExternalReference
	}
	out, err := s.Store.Create(ctx, CreateParams{Invoice: inv, WalletID: wallet.ID, Derivation: derivation, IdemKey: idemKey, IdemHash: hash})
	if errors.Is(err, ErrDuplicateKey) {
		if inv, done, e := s.replay(ctx, merchantID, idemKey, hash); done || e != nil {
			return inv, e
		}
	}
	return out, err
}

func (s *Service) replay(ctx context.Context, merchantID, key, hash string) (Invoice, bool, error) {
	h, id, found, err := s.Store.ByIdempotencyKey(ctx, merchantID, key)
	if err != nil || !found {
		return Invoice{}, false, err
	}
	if h != hash {
		return Invoice{}, true, ErrIdempotencyConflict
	}
	inv, err := s.Store.ByID(ctx, merchantID, id)
	return inv, true, err
}

// lines resolves the requested items into immutable snapshots and the fiat total.
func (s *Service) lines(ctx context.Context, merchantID, currency string, in []ItemInput) ([]Item, decimal.Decimal, error) {
	var wanted []string
	for _, it := range in {
		if it.ProductID != "" {
			wanted = append(wanted, it.ProductID)
		}
	}
	catalogue := map[string]product.Product{}
	if len(wanted) > 0 {
		ps, err := s.Products.ActiveByIDs(ctx, merchantID, wanted)
		if err != nil {
			return nil, decimal.Zero, err
		}
		for _, p := range ps {
			catalogue[p.ID] = p
		}
	}
	total := decimal.Zero
	out := make([]Item, 0, len(in))
	for _, it := range in {
		if it.Quantity < 1 || it.Quantity > 10000 {
			return nil, decimal.Zero, apperr.InvalidInput("quantity must be between 1 and 10000")
		}
		var line Item
		if it.ProductID != "" {
			p, ok := catalogue[it.ProductID]
			if !ok {
				return nil, decimal.Zero, apperr.InvalidInput("product not found or inactive: " + it.ProductID)
			}
			if p.Currency != currency {
				return nil, decimal.Zero, apperr.InvalidInput(fmt.Sprintf("product %q is priced in %s, the invoice is in %s", p.Name, p.Currency, currency))
			}
			pid := p.ID
			line = Item{ProductID: &pid, ProductName: p.Name, UnitPrice: p.Price}
		} else {
			price, err := decimal.NewFromString(strings.TrimSpace(it.UnitPrice))
			name := strings.TrimSpace(it.Name)
			if err != nil || !price.IsPositive() || price.Exponent() < -2 || name == "" || len(name) > 255 {
				return nil, decimal.Zero, apperr.InvalidInput("an ad-hoc item needs a name and a positive unit_price with at most 2 decimals")
			}
			line = Item{ProductName: name, UnitPrice: price}
		}
		line.Quantity = it.Quantity
		line.TotalPrice = line.UnitPrice.Mul(decimal.NewFromInt(int64(it.Quantity)))
		total = total.Add(line.TotalPrice)
		out = append(out, line)
	}
	if total.GreaterThan(decimal.NewFromInt(1_000_000_000_000)) {
		return nil, decimal.Zero, apperr.InvalidInput("invoice total is too large")
	}
	return out, total, nil
}

func (s *Service) Get(ctx context.Context, merchantID, id string) (Invoice, error) {
	return s.Store.ByID(ctx, merchantID, id)
}

func (s *Service) List(ctx context.Context, merchantID string, f Filter) ([]Invoice, int, error) {
	if f.Limit <= 0 || f.Limit > 200 {
		f.Limit = 50
	}
	if f.Status != "" && !validStatus[f.Status] {
		return nil, 0, apperr.InvalidInput("unknown status filter")
	}
	return s.Store.List(ctx, merchantID, f)
}

func (s *Service) Cancel(ctx context.Context, merchantID, id string) (Invoice, error) {
	return s.Store.Cancel(ctx, merchantID, id)
}

var validStatus = map[string]bool{"pending": true, "detected": true, "confirming": true, "paid": true, "underpaid": true,
	"overpaid": true, "expired": true, "cancelled": true, "review_required": true}

// Public is what an unauthenticated customer may see (ТЗ §15.5): only what is needed to pay and monitor.
type Public struct {
	ID                    string     `json:"invoice_id"`
	Token                 string     `json:"token"`
	MerchantName          string     `json:"merchant_name"`
	Status                string     `json:"status"`
	Currency              string     `json:"currency"`
	TotalFiat             string     `json:"total_fiat"`
	AmountZEC             string     `json:"amount_zec"`
	AmountZatoshi         int64      `json:"amount_zatoshi"`
	ReceivedZEC           string     `json:"received_zec"`
	Confirmations         int        `json:"confirmations"`
	RequiredConfirmations int        `json:"required_confirmations"`
	ReceivingAddress      string     `json:"receiving_address"`
	PaymentURI            string     `json:"payment_uri"`
	Network               string     `json:"network"`
	Note                  string     `json:"note"`
	ExpiresAt             time.Time  `json:"expires_at"`
	PaidAt                *time.Time `json:"paid_at"`
	Items                 []Item     `json:"items"`
}

func (s *Service) Public(ctx context.Context, token string) (Public, error) {
	inv, name, err := s.Store.ByToken(ctx, token)
	if err != nil {
		return Public{}, err
	}
	return Public{
		ID: inv.ID, Token: inv.PublicToken, MerchantName: name, Status: inv.Status, Currency: inv.Currency,
		TotalFiat: inv.TotalFiat.StringFixed(2), AmountZEC: inv.ZEC(), AmountZatoshi: inv.AmountZatoshi,
		ReceivedZEC: zip321.FormatAmount(uint64(inv.ReceivedZatoshi)), Confirmations: inv.Confirmations,
		RequiredConfirmations: s.Required, ReceivingAddress: inv.ReceivingAddress, PaymentURI: inv.PaymentURI,
		Network: inv.Network, Note: inv.Note, ExpiresAt: inv.ExpiresAt, PaidAt: inv.PaidAt, Items: inv.Items,
	}, nil
}
