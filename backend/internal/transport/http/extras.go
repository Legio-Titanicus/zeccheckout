package http

import (
	"context"
	nethttp "net/http"
	"strings"
	"time"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/integrations"
)

// ChatLinks is the part of the Telegram link store the dashboard uses.
type ChatLinks interface {
	ChatsForMerchant(ctx context.Context, merchantID string) ([]int64, error)
	UnlinkMerchantChats(ctx context.Context, merchantID string) error
}

// Integrations registers the external-integration routes: API keys, webhooks and Telegram linking.
type Integrations struct {
	Svc         *integrations.Service
	Chats       ChatLinks
	BotUsername func(ctx context.Context) string // empty when the bot is not configured
}

type keyReq struct {
	Name string `json:"name"`
}
type hookReq struct {
	URL    string   `json:"url"`
	Events []string `json:"events"`
}

func (i *Integrations) Routes(s *Server, mux *nethttp.ServeMux, v string) {
	mux.HandleFunc("GET "+v+"/integrations/api-keys", s.scoped("admin", func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
		ks, err := i.Svc.ListKeys(r.Context(), m.MerchantID)
		if err != nil {
			writeErr(w, r, err)
			return
		}
		writeJSON(w, 200, list(ks, len(ks)))
	}))
	mux.HandleFunc("POST "+v+"/integrations/api-keys", s.scoped("admin", func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
		var in keyReq
		if err := decode(w, r, &in); err != nil {
			writeErr(w, r, err)
			return
		}
		k, raw, err := i.Svc.CreateKey(r.Context(), m.MerchantID, in.Name)
		if err != nil {
			writeErr(w, r, err)
			return
		}
		writeJSON(w, nethttp.StatusCreated, map[string]any{"id": k.ID, "name": k.Name, "key_prefix": k.KeyPrefix, "scopes": k.Scopes, "created_at": k.CreatedAt, "last_used_at": nil, "revoked_at": nil, "key": raw})
	}))
	mux.HandleFunc("DELETE "+v+"/integrations/api-keys/{id}", s.scoped("admin", func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
		if err := i.Svc.RevokeKey(r.Context(), m.MerchantID, r.PathValue("id")); err != nil {
			writeErr(w, r, err)
			return
		}
		w.WriteHeader(nethttp.StatusNoContent)
	}))

	mux.HandleFunc("GET "+v+"/integrations/webhooks", s.scoped("admin", func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
		ws, err := i.Svc.ListWebhooks(r.Context(), m.MerchantID)
		if err != nil {
			writeErr(w, r, err)
			return
		}
		writeJSON(w, 200, list(ws, len(ws)))
	}))
	mux.HandleFunc("POST "+v+"/integrations/webhooks", s.scoped("admin", func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
		var in hookReq
		if err := decode(w, r, &in); err != nil {
			writeErr(w, r, err)
			return
		}
		h, secret, err := i.Svc.CreateWebhook(r.Context(), m.MerchantID, in.URL, in.Events)
		if err != nil {
			writeErr(w, r, err)
			return
		}
		writeJSON(w, nethttp.StatusCreated, map[string]any{"id": h.ID, "url": h.URL, "subscribed_events": h.Events, "is_active": h.IsActive, "created_at": h.CreatedAt, "secret": secret})
	}))
	mux.HandleFunc("DELETE "+v+"/integrations/webhooks/{id}", s.scoped("admin", func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
		if err := i.Svc.DeleteWebhook(r.Context(), m.MerchantID, r.PathValue("id")); err != nil {
			writeErr(w, r, err)
			return
		}
		w.WriteHeader(nethttp.StatusNoContent)
	}))

	mux.HandleFunc("GET "+v+"/integrations/telegram", s.scoped("admin", func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
		chats, err := i.Chats.ChatsForMerchant(r.Context(), m.MerchantID)
		if err != nil {
			writeErr(w, r, err)
			return
		}
		user := ""
		if i.BotUsername != nil {
			user = i.BotUsername(r.Context())
		}
		writeJSON(w, 200, map[string]any{"enabled": user != "", "bot_username": user, "linked_chats": len(chats)})
	}))
	mux.HandleFunc("POST "+v+"/integrations/telegram/link", s.scoped("admin", func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
		user := ""
		if i.BotUsername != nil {
			user = i.BotUsername(r.Context())
		}
		if user == "" {
			writeErr(w, r, apperr.UnavailableErr("the Telegram bot is not configured on this installation"))
			return
		}
		code, exp, err := i.Svc.NewLinkCode(r.Context(), m.MerchantID, m.UserID)
		if err != nil {
			writeErr(w, r, err)
			return
		}
		writeJSON(w, nethttp.StatusCreated, map[string]any{"code": code, "expires_at": exp, "bot_username": user, "deep_link": "https://t.me/" + user + "?start=" + code})
	}))
	mux.HandleFunc("DELETE "+v+"/integrations/telegram", s.scoped("admin", func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx) {
		if err := i.Chats.UnlinkMerchantChats(r.Context(), m.MerchantID); err != nil {
			writeErr(w, r, err)
			return
		}
		w.WriteHeader(nethttp.StatusNoContent)
	}))
}

// KeyAuth authenticates machine clients that present "Authorization: Bearer zck_...".
type KeyAuth interface {
	AuthenticateKey(ctx context.Context, raw string) (string, error)
}

// bearerKey returns the API key from the Authorization header, if one is presented.
func bearerKey(r *nethttp.Request) string {
	h := r.Header.Get("Authorization")
	if len(h) > 7 && strings.EqualFold(h[:7], "Bearer ") && strings.HasPrefix(strings.TrimSpace(h[7:]), integrations.KeyPrefix) {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

// keyAllowed limits API keys to creating/reading invoices and reading products: nothing else.
func keyAllowed(r *nethttp.Request) bool {
	p := r.URL.Path
	switch {
	case p == "/api/v1/invoices" && (r.Method == "GET" || r.Method == "POST"):
		return true
	case strings.HasPrefix(p, "/api/v1/invoices/") && !strings.HasSuffix(p, "/cancel") && r.Method == "GET":
		return true
	case strings.HasPrefix(p, "/api/v1/products") && r.Method == "GET":
		return true
	}
	return false
}

var _ = time.Second
