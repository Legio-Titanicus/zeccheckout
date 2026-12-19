package http

import (
	"log/slog"
	nethttp "net/http"
	"sync"

	"github.com/skip2/go-qrcode"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/payment"
	"github.com/zecpay/zecpay/zip321"
)

func zecStr(z int64) string { return zip321.FormatAmount(uint64(z)) }

func (s *Server) checkout(w nethttp.ResponseWriter, r *nethttp.Request) {
	p, err := s.Invoices.Public(r.Context(), r.PathValue("token"))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, 200, p)
}

func (s *Server) checkoutStatus(w nethttp.ResponseWriter, r *nethttp.Request) {
	p, err := s.Invoices.Public(r.Context(), r.PathValue("token"))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	writeJSON(w, 200, map[string]any{
		"invoice_id": p.ID, "status": p.Status, "amount_zec": p.AmountZEC, "received_zec": p.ReceivedZEC,
		"confirmations": p.Confirmations, "required_confirmations": p.RequiredConfirmations, "expires_at": p.ExpiresAt, "paid_at": p.PaidAt,
	})
}

func (s *Server) checkoutQR(w nethttp.ResponseWriter, r *nethttp.Request) {
	p, err := s.Invoices.Public(r.Context(), r.PathValue("token"))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	png, err := qrcode.Encode(p.PaymentURI, qrcode.Medium, 320)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "private, max-age=300")
	_, _ = w.Write(png)
}

func (s *Server) publicConfig(w nethttp.ResponseWriter, r *nethttp.Request) {
	writeJSON(w, 200, map[string]any{"network": s.Cfg.Network, "demo_pay": s.DemoPayer != nil && s.Cfg.Network == "testnet"})
}

type demoState struct {
	mu   sync.Mutex
	sent map[string]string
}

// demoPay pays a pending invoice from the built-in testnet wallet. It exists only for demos and is
// disabled unless the server was started with DEMO_PAY=1 on testnet. One payment per invoice.
func (s *Server) demoPay(w nethttp.ResponseWriter, r *nethttp.Request) {
	if s.DemoPayer == nil || s.Cfg.Network != "testnet" {
		nethttp.NotFound(w, r)
		return
	}
	inv, _, err := s.Invoices.Store.ByToken(r.Context(), r.PathValue("token"))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	if inv.Status != payment.StatusPending {
		writeErr(w, r, apperr.ConflictErr("this invoice is "+inv.Status+", it can no longer be paid"))
		return
	}
	s.demo.mu.Lock()
	if s.demo.sent == nil {
		s.demo.sent = map[string]string{}
	}
	if _, busy := s.demo.sent[inv.ID]; busy {
		s.demo.mu.Unlock()
		writeErr(w, r, apperr.ConflictErr("payment already sent, waiting for confirmation"))
		return
	}
	s.demo.sent[inv.ID] = ""
	s.demo.mu.Unlock()

	txid, err := s.DemoPayer.Pay(inv.ReceivingAddress, uint64(inv.AmountZatoshi), "")
	s.demo.mu.Lock()
	if err != nil {
		delete(s.demo.sent, inv.ID) // nothing was broadcast: allow a retry
	} else {
		s.demo.sent[inv.ID] = txid
	}
	s.demo.mu.Unlock()
	if err != nil {
		slog.Warn("demo pay failed", "invoice", inv.ID, "err", err)
		msg := err.Error()
		if len(msg) > 200 {
			msg = msg[:200]
		}
		writeErr(w, r, apperr.UnavailableErr("demo payment failed: "+msg))
		return
	}
	writeJSON(w, 200, map[string]string{"txid": txid})
}
