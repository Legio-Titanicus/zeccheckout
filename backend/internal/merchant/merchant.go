// Package merchant holds merchant workspaces, membership and role-based permissions (ТЗ §4.7, §5).
package merchant

import (
	"context"
	"net/mail"
	"strings"
	"time"

	"github.com/zecpay/zecpay/backend/internal/apperr"
)

type Role string

const (
	Owner   Role = "owner"
	Admin   Role = "admin"
	Manager Role = "manager"
	Cashier Role = "cashier"
	Viewer  Role = "viewer"
)

var rank = map[Role]int{Viewer: 1, Cashier: 2, Manager: 3, Admin: 4, Owner: 5}

// AtLeast reports whether r grants at least the permissions of min.
func (r Role) AtLeast(min Role) bool { return rank[r] >= rank[min] && rank[r] > 0 }

type Merchant struct {
	ID              string    `json:"id"`
	Name            string    `json:"name"`
	Description     string    `json:"description"`
	Email           string    `json:"email"`
	DefaultCurrency string    `json:"default_currency"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

type Membership struct {
	MerchantID   string `json:"merchant_id"`
	MerchantName string `json:"merchant_name"`
	Role         Role   `json:"role"`
}

type Update struct {
	Name, Description, Email, DefaultCurrency *string
}

type Store interface {
	Merchant(ctx context.Context, id string) (Merchant, error)
	UpdateMerchant(ctx context.Context, id string, u Update) (Merchant, error)
	Memberships(ctx context.Context, userID string) ([]Membership, error)
	// Role returns the user's role in the merchant, or apperr.NotFound if the user is not a member.
	Role(ctx context.Context, userID, merchantID string) (Role, error)
}

type Service struct{ Store Store }

var SupportedCurrencies = map[string]bool{"KZT": true, "USD": true, "EUR": true, "RUB": true}

func (s *Service) Get(ctx context.Context, id string) (Merchant, error) {
	return s.Store.Merchant(ctx, id)
}

func (s *Service) Update(ctx context.Context, id string, u Update) (Merchant, error) {
	if u.Name != nil {
		n := strings.TrimSpace(*u.Name)
		if n == "" || len(n) > 255 {
			return Merchant{}, apperr.InvalidInput("business name must be 1–255 characters")
		}
		u.Name = &n
	}
	if u.Email != nil {
		e := strings.TrimSpace(*u.Email)
		if _, err := mail.ParseAddress(e); err != nil || len(e) > 255 {
			return Merchant{}, apperr.InvalidInput("invalid contact email")
		}
		u.Email = &e
	}
	if u.Description != nil && len(*u.Description) > 2000 {
		return Merchant{}, apperr.InvalidInput("description is too long")
	}
	if u.DefaultCurrency != nil {
		c := strings.ToUpper(strings.TrimSpace(*u.DefaultCurrency))
		if !SupportedCurrencies[c] {
			return Merchant{}, apperr.InvalidInput("unsupported currency")
		}
		u.DefaultCurrency = &c
	}
	return s.Store.UpdateMerchant(ctx, id, u)
}

// Authorize returns the caller's role in the merchant. Non-members get NotFound (not Forbidden) so that
// merchant ids cannot be probed.
func (s *Service) Authorize(ctx context.Context, userID, merchantID string, min Role) (Role, error) {
	r, err := s.Store.Role(ctx, userID, merchantID)
	if err != nil {
		return "", apperr.NotFoundErr("workspace not found")
	}
	if !r.AtLeast(min) {
		return r, apperr.ForbiddenErr("your role does not allow this action")
	}
	return r, nil
}

// Resolve picks the active workspace: the requested one, or the user's first membership.
func (s *Service) Resolve(ctx context.Context, userID, requested string, min Role) (string, Role, error) {
	if requested != "" {
		r, err := s.Authorize(ctx, userID, requested, min)
		return requested, r, err
	}
	ms, err := s.Store.Memberships(ctx, userID)
	if err != nil || len(ms) == 0 {
		return "", "", apperr.NotFoundErr("no workspace")
	}
	m := ms[0]
	if !m.Role.AtLeast(min) {
		return "", m.Role, apperr.ForbiddenErr("your role does not allow this action")
	}
	return m.MerchantID, m.Role, nil
}
