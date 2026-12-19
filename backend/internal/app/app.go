// Package app wires configuration, repositories and services; shared by the api and worker binaries.
package app

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/shopspring/decimal"

	"github.com/zecpay/zecpay/backend/internal/auth"
	"github.com/zecpay/zecpay/backend/internal/config"
	"github.com/zecpay/zecpay/backend/internal/integrations"
	"github.com/zecpay/zecpay/backend/internal/invoice"
	"github.com/zecpay/zecpay/backend/internal/merchant"
	"github.com/zecpay/zecpay/backend/internal/pricing"
	"github.com/zecpay/zecpay/backend/internal/product"
	"github.com/zecpay/zecpay/backend/internal/repository"
	"github.com/zecpay/zecpay/backend/internal/telegram"
	"github.com/zecpay/zecpay/backend/internal/zcash"
)

type App struct {
	Cfg      *config.Config
	Pool     *pgxpool.Pool
	Repo     *repository.Postgres
	Scanner  *zcash.Client
	Auth     *auth.Service
	Merchant *merchant.Service
	Products *product.Service
	Wallets  *zcash.WalletService
	Invoices *invoice.Service
	Pricing  *pricing.Service
}

func SetupLogger(level string) {
	var l slog.Level
	_ = l.UnmarshalText([]byte(strings.ToUpper(level)))
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: l})))
}

func Provider(c *config.Config) (pricing.Provider, error) {
	switch c.RateProvider {
	case "fixed":
		p, err := decimal.NewFromString(c.FixedRate)
		if err != nil || !p.IsPositive() {
			return nil, fmt.Errorf("RATE_PROVIDER=fixed needs FIXED_RATE_KZT_PER_ZEC > 0")
		}
		return pricing.Fixed{Currency: "KZT", Price: p}, nil
	case "coingecko":
		cg := pricing.CoinGecko{BaseURL: c.CoinGeckoURL}
		if p, err := decimal.NewFromString(c.FixedRate); err == nil && p.IsPositive() {
			// An explicit fixed KZT rate acts as a last-resort fallback when CoinGecko is unreachable.
			return pricing.Fallback{cg, pricing.Fixed{Currency: "KZT", Price: p}}, nil
		}
		return cg, nil
	}
	return nil, fmt.Errorf("unknown RATE_PROVIDER %q", c.RateProvider)
}

// Build creates all services. The scanner connection is lazy, so the api starts even if it is still booting.
func Build(cfg *config.Config, pool *pgxpool.Pool, withAuth bool) (*App, error) {
	repo := repository.New(pool)
	sc, err := zcash.Dial(cfg.ScannerAddr)
	if err != nil {
		return nil, err
	}
	prov, err := Provider(cfg)
	if err != nil {
		return nil, err
	}
	prices := &pricing.Service{Store: repo, Provider: prov, TTL: cfg.QuoteTTL}
	a := &App{Cfg: cfg, Pool: pool, Repo: repo, Scanner: sc, Pricing: prices}
	a.Merchant = &merchant.Service{Store: repo}
	prods := repository.Products{Postgres: repo}
	a.Products = &product.Service{Store: prods}
	a.Wallets = &zcash.WalletService{Store: repo, Scanner: sc, Network: cfg.Network}
	a.Invoices = &invoice.Service{Store: repository.Invoices{Postgres: repo}, Products: prods, Merchants: repo, Pricing: prices,
		Wallets: repo, Scanner: sc, Network: cfg.Network, TTL: cfg.InvoiceTTL, Required: cfg.Confirmations}
	if withAuth {
		if cfg.JWTKeyFile == "" {
			return nil, fmt.Errorf("JWT_PRIVATE_KEY_FILE is not set")
		}
		key, err := auth.LoadKey(cfg.JWTKeyFile)
		if err != nil {
			return nil, fmt.Errorf("jwt key: %w", err)
		}
		a.Auth = auth.NewService(repo, auth.NewSigner(key, cfg.JWTIssuer, cfg.JWTAudience, cfg.AccessTTL), cfg.RefreshTTL)
	}
	return a, nil
}

func (a *App) Close(ctx context.Context) {
	_ = a.Scanner.Close()
	a.Pool.Close()
}

// ChatLinks adapts the repository to telegram.Links.
type ChatLinks struct{ *repository.Postgres }

func (c ChatLinks) LinkByChat(ctx context.Context, chatID int64) (telegram.Link, error) {
	l, err := c.Postgres.LinkByChat(ctx, chatID)
	return telegram.Link{ChatID: l.ChatID, MerchantID: l.MerchantID, UserID: l.UserID}, err
}

// Integrations builds the integrations service (API keys, webhooks).
func (a *App) Integrations() *integrations.Service {
	return &integrations.Service{Store: a.Repo, Invoices: a.Invoices, Production: a.Cfg.Env == "production", AllowLocal: a.Cfg.WebhookAllowLocal}
}

// TelegramBot returns the bot, or nil when no token is configured.
func (a *App) TelegramBot() *telegram.Bot {
	if a.Cfg.TelegramTok == "" {
		return nil
	}
	return &telegram.Bot{Token: a.Cfg.TelegramTok, PublicURL: a.Cfg.PublicURL, Links: ChatLinks{a.Repo}, Invoices: a.Invoices}
}
