package http

import (
	nethttp "net/http"
	"strconv"
	"strings"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/invoice"
	"github.com/zecpay/zecpay/backend/internal/merchant"
	"github.com/zecpay/zecpay/backend/internal/product"
)

func intParam(r *nethttp.Request, name string, def int) int {
	if v, err := strconv.Atoi(r.URL.Query().Get(name)); err == nil {
		return v
	}
	return def
}

func list[T any](items []T, total int) map[string]any {
	if items == nil {
		items = []T{}
	}
	return map[string]any{"items": items, "total": total}
}

// ---- dashboard

func (s *Server) dashSummary(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	mer, err := s.Merchants.Get(r.Context(), m.MerchantID)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	sum, err := s.Dashboard.Summary(r.Context(), m.MerchantID, mer.DefaultCurrency)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	out := map[string]any{"summary": sum}
	if wl, err := s.Wallets.Status(r.Context(), m.MerchantID); err == nil {
		out["wallet"] = wl
	}
	writeJSON(w, 200, out)
}

func (s *Server) dashRecentInvoices(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	items, total, err := s.Invoices.List(r.Context(), m.MerchantID, invoice.Filter{Limit: 10})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, 200, list(s.invoiceViews(items), total))
}

func (s *Server) dashPayments(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	rows, err := s.Dashboard.RecentPayments(r.Context(), m.MerchantID, 20)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, 200, list(rows, len(rows)))
}

// ---- merchant and wallet

func (s *Server) getMerchant(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	mer, err := s.Merchants.Get(r.Context(), m.MerchantID)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, 200, map[string]any{"merchant": mer, "role": m.Role, "network": s.Cfg.Network})
}

func (s *Server) patchMerchant(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	var in struct {
		Name            *string `json:"name"`
		Description     *string `json:"description"`
		Email           *string `json:"email"`
		DefaultCurrency *string `json:"default_currency"`
	}
	if err := decode(w, r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	mer, err := s.Merchants.Update(r.Context(), m.MerchantID, merchant.Update{Name: in.Name, Description: in.Description, Email: in.Email, DefaultCurrency: in.DefaultCurrency})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, 200, map[string]any{"merchant": mer})
}

func (s *Server) walletConnect(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	var in struct {
		UFVK           string `json:"ufvk"`
		Consent        bool   `json:"consent"`
		BirthdayHeight uint32 `json:"birthday_height"`
	}
	if err := decode(w, r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	wl, err := s.Wallets.Connect(r.Context(), m.MerchantID, in.UFVK, in.Consent, in.BirthdayHeight)
	if err != nil {
		writeErr(w, r, err) // the key is never echoed back
		return
	}
	writeJSON(w, nethttp.StatusCreated, map[string]any{"wallet": wl})
}

func (s *Server) walletGet(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	wl, err := s.Wallets.Status(r.Context(), m.MerchantID)
	if err != nil {
		if apperr.KindOf(err) == apperr.NotFound {
			writeJSON(w, 200, map[string]any{"wallet": nil, "network": s.Cfg.Network})
			return
		}
		writeErr(w, r, err)
		return
	}
	writeJSON(w, 200, map[string]any{"wallet": wl, "network": s.Cfg.Network})
}

func (s *Server) walletDisconnect(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	if err := s.Wallets.Disconnect(r.Context(), m.MerchantID); err != nil {
		writeErr(w, r, err)
		return
	}
	w.WriteHeader(nethttp.StatusNoContent)
}

// ---- products

func (s *Server) productList(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	f := product.Filter{Query: strings.TrimSpace(r.URL.Query().Get("q")), Limit: intParam(r, "limit", 50), Offset: intParam(r, "offset", 0)}
	switch r.URL.Query().Get("active") {
	case "true":
		t := true
		f.Active = &t
	case "false":
		t := false
		f.Active = &t
	}
	items, total, err := s.Products.List(r.Context(), m.MerchantID, f)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, 200, list(items, total))
}

func (s *Server) productCreate(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	var in struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		Price       string `json:"price"`
		Currency    string `json:"currency"`
		ImageURL    string `json:"image_url"`
	}
	if err := decode(w, r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	if in.Currency == "" {
		if mer, err := s.Merchants.Get(r.Context(), m.MerchantID); err == nil {
			in.Currency = mer.DefaultCurrency
		}
	}
	p, err := s.Products.Create(r.Context(), m.MerchantID, product.Input{Name: in.Name, Description: in.Description, Price: in.Price, Currency: in.Currency, ImageURL: in.ImageURL})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, nethttp.StatusCreated, p)
}

func (s *Server) productGet(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	p, err := s.Products.Get(r.Context(), m.MerchantID, r.PathValue("id"))
	if err != nil {
		writeErr(w, r, idErr(err))
		return
	}
	writeJSON(w, 200, p)
}

func (s *Server) productPatch(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	var in struct {
		Name        *string `json:"name"`
		Description *string `json:"description"`
		Price       *string `json:"price"`
		Currency    *string `json:"currency"`
		ImageURL    *string `json:"image_url"`
		IsActive    *bool   `json:"is_active"`
	}
	if err := decode(w, r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	p, err := s.Products.Update(r.Context(), m.MerchantID, r.PathValue("id"), product.Patch{Name: in.Name, Description: in.Description, Price: in.Price, Currency: in.Currency, ImageURL: in.ImageURL, IsActive: in.IsActive})
	if err != nil {
		writeErr(w, r, idErr(err))
		return
	}
	writeJSON(w, 200, p)
}

func (s *Server) productDelete(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	if err := s.Products.Deactivate(r.Context(), m.MerchantID, r.PathValue("id")); err != nil {
		writeErr(w, r, idErr(err))
		return
	}
	w.WriteHeader(nethttp.StatusNoContent)
}

// idErr turns a malformed UUID (Postgres 22P02) into a plain 404 instead of a 500.
func idErr(err error) error {
	if err != nil && strings.Contains(err.Error(), "SQLSTATE 22P02") {
		return apperr.NotFoundErr("not found")
	}
	return err
}

// ---- invoices

type invoiceView struct {
	invoice.Invoice
	TotalFiat    string `json:"total_fiat"`
	ExchangeRate string `json:"exchange_rate"`
	AmountZEC    string `json:"amount_zec"`
	ReceivedZEC  string `json:"received_zec"`
	CheckoutURL  string `json:"checkout_url"`
}

func (s *Server) invoiceView(i invoice.Invoice) invoiceView {
	return invoiceView{Invoice: i, TotalFiat: i.TotalFiat.StringFixed(2), ExchangeRate: i.ExchangeRate.String(), AmountZEC: i.ZEC(),
		ReceivedZEC: zecStr(i.ReceivedZatoshi), CheckoutURL: s.Cfg.PublicURL + "/checkout/" + i.PublicToken}
}

func (s *Server) invoiceViews(in []invoice.Invoice) []invoiceView {
	out := make([]invoiceView, 0, len(in))
	for _, i := range in {
		out = append(out, s.invoiceView(i))
	}
	return out
}

func (s *Server) invoiceList(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	items, total, err := s.Invoices.List(r.Context(), m.MerchantID, invoice.Filter{Status: r.URL.Query().Get("status"), Limit: intParam(r, "limit", 50), Offset: intParam(r, "offset", 0)})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, 200, list(s.invoiceViews(items), total))
}

func (s *Server) invoiceCreate(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	var in invoice.CreateInput
	if err := decode(w, r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	inv, err := s.Invoices.Create(r.Context(), m.MerchantID, in, r.Header.Get("Idempotency-Key"))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, nethttp.StatusCreated, s.invoiceView(inv))
}

func (s *Server) invoiceGet(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	inv, err := s.Invoices.Get(r.Context(), m.MerchantID, r.PathValue("id"))
	if err != nil {
		writeErr(w, r, idErr(err))
		return
	}
	writeJSON(w, 200, s.invoiceView(inv))
}

func (s *Server) invoiceCancel(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
	inv, err := s.Invoices.Cancel(r.Context(), m.MerchantID, r.PathValue("id"))
	if err != nil {
		writeErr(w, r, idErr(err))
		return
	}
	writeJSON(w, 200, s.invoiceView(inv))
}
