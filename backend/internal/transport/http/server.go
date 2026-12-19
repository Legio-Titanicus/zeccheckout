package http

import (
	"context"
	nethttp "net/http"

	"github.com/zecpay/zecpay/backend/internal/auth"
	"github.com/zecpay/zecpay/backend/internal/config"
	"github.com/zecpay/zecpay/backend/internal/dashboard"
	"github.com/zecpay/zecpay/backend/internal/invoice"
	"github.com/zecpay/zecpay/backend/internal/merchant"
	"github.com/zecpay/zecpay/backend/internal/product"
	"github.com/zecpay/zecpay/backend/internal/zcash"
)

// Pinger reports dependency health for /readyz.
type Pinger interface {
	Ping(ctx context.Context) error
}

// DemoPayer pays an invoice from a testnet demo wallet; nil disables the demo button.
type DemoPayer interface {
	Pay(address string, zatoshis uint64, memo string) (string, error)
}

type Server struct {
	Cfg       *config.Config
	Auth      *auth.Service
	Merchants *merchant.Service
	Products  *product.Service
	Wallets   *zcash.WalletService
	Invoices  *invoice.Service
	Dashboard dashboard.Store
	Extra     Extras // optional integrations (API keys, webhooks)
	Keys      KeyAuth
	DB        Pinger
	Scanner   zcash.Scanner
	DemoPayer DemoPayer
	// Sent remembers invoices already paid through the demo button (one payment per invoice).
	demo demoState

	authLimit   *limiter
	publicLimit *limiter
}

func roleOf(s string) merchant.Role { return merchant.Role(s) }

// Handler builds the routing table. Every path lives under /api/v1 (ТЗ §15).
func (s *Server) Handler() nethttp.Handler {
	s.authLimit = newLimiter(max(s.Cfg.LoginPerMin, 1), max(s.Cfg.LoginPerMin, 1))
	s.publicLimit = newLimiter(600, 120)
	mux := nethttp.NewServeMux()
	const v = "/api/v1"

	mux.HandleFunc("GET /healthz", func(w nethttp.ResponseWriter, r *nethttp.Request) {
		writeJSON(w, 200, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /readyz", s.ready)

	// authentication
	mux.HandleFunc("POST "+v+"/auth/register", s.authLimit.wrap(s.sameOrigin(s.register)))
	mux.HandleFunc("POST "+v+"/auth/login", s.authLimit.wrap(s.sameOrigin(s.login)))
	mux.HandleFunc("POST "+v+"/auth/refresh", s.authLimit.wrap(s.sameOrigin(s.refresh)))
	mux.HandleFunc("POST "+v+"/auth/logout", s.sameOrigin(s.logout))
	mux.HandleFunc("POST "+v+"/auth/logout-all", s.authed(s.logoutAll))
	mux.HandleFunc("GET "+v+"/auth/me", s.authed(s.me))

	// dashboard, merchant, wallet
	mux.HandleFunc("GET "+v+"/dashboard/summary", s.scoped("viewer", s.dashSummary))
	mux.HandleFunc("GET "+v+"/dashboard/recent-invoices", s.scoped("viewer", s.dashRecentInvoices))
	mux.HandleFunc("GET "+v+"/dashboard/payments", s.scoped("viewer", s.dashPayments))
	mux.HandleFunc("GET "+v+"/merchant", s.scoped("viewer", s.getMerchant))
	mux.HandleFunc("PATCH "+v+"/merchant", s.scoped("admin", s.patchMerchant))
	mux.HandleFunc("POST "+v+"/wallet/connect", s.scoped("admin", s.walletConnect))
	mux.HandleFunc("GET "+v+"/wallet", s.scoped("viewer", s.walletGet))
	mux.HandleFunc("GET "+v+"/wallet/status", s.scoped("viewer", s.walletGet))
	mux.HandleFunc("POST "+v+"/wallet/disconnect", s.scoped("admin", s.walletDisconnect))

	// products and invoices
	mux.HandleFunc("GET "+v+"/products", s.scoped("viewer", s.productList))
	mux.HandleFunc("POST "+v+"/products", s.scoped("manager", s.productCreate))
	mux.HandleFunc("GET "+v+"/products/{id}", s.scoped("viewer", s.productGet))
	mux.HandleFunc("PATCH "+v+"/products/{id}", s.scoped("manager", s.productPatch))
	mux.HandleFunc("DELETE "+v+"/products/{id}", s.scoped("manager", s.productDelete))
	mux.HandleFunc("GET "+v+"/invoices", s.scoped("viewer", s.invoiceList))
	mux.HandleFunc("POST "+v+"/invoices", s.scoped("cashier", s.invoiceCreate))
	mux.HandleFunc("GET "+v+"/invoices/{id}", s.scoped("viewer", s.invoiceGet))
	mux.HandleFunc("POST "+v+"/invoices/{id}/cancel", s.scoped("manager", s.invoiceCancel))

	// public checkout: no authentication, minimal data
	mux.HandleFunc("GET "+v+"/public/checkout/{token}", s.publicLimit.wrap(s.checkout))
	mux.HandleFunc("GET "+v+"/public/checkout/{token}/status", s.publicLimit.wrap(s.checkoutStatus))
	mux.HandleFunc("GET "+v+"/public/checkout/{token}/qr.png", s.publicLimit.wrap(s.checkoutQR))
	mux.HandleFunc("GET "+v+"/public/config", s.publicConfig)
	mux.HandleFunc("POST "+v+"/public/checkout/{token}/demo-pay", s.publicLimit.wrap(s.sameOrigin(s.demoPay)))

	if s.Extra != nil {
		s.Extra.Routes(s, mux, v)
	}
	return middleware(mux)
}

// Extras lets optional modules (API keys, webhooks) register their routes.
type Extras interface {
	Routes(s *Server, mux *nethttp.ServeMux, prefix string)
}

func (s *Server) ready(w nethttp.ResponseWriter, r *nethttp.Request) {
	ctx := r.Context()
	st := map[string]string{"postgres": "ok", "scanner": "ok"}
	code := 200
	if s.DB.Ping(ctx) != nil {
		st["postgres"], code = "down", 503
	}
	if s.Scanner != nil {
		if err := s.Scanner.Health(ctx); err != nil {
			st["scanner"], code = "down", 503
		}
	}
	writeJSON(w, code, st)
}
