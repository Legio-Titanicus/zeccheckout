// Package product implements the merchant product catalogue (ТЗ §6).
package product

import (
	"context"
	"net/url"
	"strings"
	"time"

	"github.com/shopspring/decimal"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/merchant"
)

type Product struct {
	ID          string          `json:"id"`
	MerchantID  string          `json:"merchant_id"`
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Price       decimal.Decimal `json:"price"`
	Currency    string          `json:"currency"`
	ImageURL    *string         `json:"image_url"`
	IsActive    bool            `json:"is_active"`
	CreatedAt   time.Time       `json:"created_at"`
	UpdatedAt   time.Time       `json:"updated_at"`
}

type Input struct {
	Name        string
	Description string
	Price       string
	Currency    string
	ImageURL    string
}

type Patch struct {
	Name, Description, Price, Currency, ImageURL *string
	IsActive                                     *bool
}

type Filter struct {
	Query  string
	Active *bool
	Limit  int
	Offset int
}

type Store interface {
	Create(ctx context.Context, p Product) (Product, error)
	List(ctx context.Context, merchantID string, f Filter) ([]Product, int, error)
	Get(ctx context.Context, merchantID, id string) (Product, error)
	Update(ctx context.Context, merchantID, id string, p Patch) (Product, error)
	// ActiveByIDs returns the active products of the merchant with the given ids (others are omitted).
	ActiveByIDs(ctx context.Context, merchantID string, ids []string) ([]Product, error)
}

type Service struct{ Store Store }

func parsePrice(s string) (decimal.Decimal, error) {
	d, err := decimal.NewFromString(strings.TrimSpace(s))
	if err != nil || !d.IsPositive() || d.Exponent() < -2 || d.GreaterThan(decimal.NewFromInt(1_000_000_000)) {
		return decimal.Zero, apperr.InvalidInput("price must be a positive number with at most 2 decimals")
	}
	return d, nil
}

func validImage(u string) error {
	if u == "" {
		return nil
	}
	p, err := url.Parse(u)
	if err != nil || (p.Scheme != "http" && p.Scheme != "https") || p.Host == "" || len(u) > 2048 {
		return apperr.InvalidInput("image_url must be an http(s) URL")
	}
	return nil
}

func validName(n string) (string, error) {
	n = strings.TrimSpace(n)
	if n == "" || len(n) > 255 {
		return "", apperr.InvalidInput("name must be 1–255 characters")
	}
	return n, nil
}

func (s *Service) Create(ctx context.Context, merchantID string, in Input) (Product, error) {
	name, err := validName(in.Name)
	if err != nil {
		return Product{}, err
	}
	price, err := parsePrice(in.Price)
	if err != nil {
		return Product{}, err
	}
	cur := strings.ToUpper(strings.TrimSpace(in.Currency))
	if !merchant.SupportedCurrencies[cur] {
		return Product{}, apperr.InvalidInput("unsupported currency")
	}
	if err := validImage(in.ImageURL); err != nil {
		return Product{}, err
	}
	if len(in.Description) > 4000 {
		return Product{}, apperr.InvalidInput("description is too long")
	}
	p := Product{MerchantID: merchantID, Name: name, Description: in.Description, Price: price, Currency: cur, IsActive: true}
	if in.ImageURL != "" {
		p.ImageURL = &in.ImageURL
	}
	return s.Store.Create(ctx, p)
}

func (s *Service) List(ctx context.Context, merchantID string, f Filter) ([]Product, int, error) {
	if f.Limit <= 0 || f.Limit > 200 {
		f.Limit = 50
	}
	if f.Offset < 0 {
		f.Offset = 0
	}
	return s.Store.List(ctx, merchantID, f)
}

func (s *Service) Get(ctx context.Context, merchantID, id string) (Product, error) {
	return s.Store.Get(ctx, merchantID, id)
}

func (s *Service) Update(ctx context.Context, merchantID, id string, p Patch) (Product, error) {
	if p.Name != nil {
		n, err := validName(*p.Name)
		if err != nil {
			return Product{}, err
		}
		p.Name = &n
	}
	if p.Price != nil {
		d, err := parsePrice(*p.Price)
		if err != nil {
			return Product{}, err
		}
		ds := d.StringFixed(2)
		p.Price = &ds
	}
	if p.Currency != nil {
		c := strings.ToUpper(strings.TrimSpace(*p.Currency))
		if !merchant.SupportedCurrencies[c] {
			return Product{}, apperr.InvalidInput("unsupported currency")
		}
		p.Currency = &c
	}
	if p.ImageURL != nil {
		if err := validImage(*p.ImageURL); err != nil {
			return Product{}, err
		}
	}
	return s.Store.Update(ctx, merchantID, id, p)
}

// Deactivate hides a product from new invoices. Existing invoices keep their own item snapshots.
func (s *Service) Deactivate(ctx context.Context, merchantID, id string) error {
	f := false
	_, err := s.Store.Update(ctx, merchantID, id, Patch{IsActive: &f})
	return err
}
