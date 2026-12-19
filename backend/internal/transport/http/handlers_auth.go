package http

import (
	"crypto/rand"
	"encoding/hex"
	nethttp "net/http"
	"time"

	"github.com/zecpay/zecpay/backend/internal/auth"
)

type credentials struct {
	Email        string `json:"email"`
	Password     string `json:"password"`
	Name         string `json:"name"`
	BusinessName string `json:"business_name"`
}

func newCSRF() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (s *Server) setSession(w nethttp.ResponseWriter, t *auth.Tokens) {
	secure := s.Cfg.CookieSecure
	nethttp.SetCookie(w, &nethttp.Cookie{Name: cookieAccess, Value: t.Access, Path: "/", HttpOnly: true, Secure: secure,
		SameSite: nethttp.SameSiteLaxMode, Expires: t.AccessExpires, MaxAge: int(time.Until(t.AccessExpires).Seconds())})
	nethttp.SetCookie(w, &nethttp.Cookie{Name: cookieRefresh, Value: t.Refresh, Path: "/api/v1/auth", HttpOnly: true, Secure: secure,
		SameSite: nethttp.SameSiteLaxMode, Expires: t.RefreshExpire, MaxAge: int(time.Until(t.RefreshExpire).Seconds())})
	s.setCSRF(w, t.RefreshExpire)
}

func (s *Server) setCSRF(w nethttp.ResponseWriter, exp time.Time) {
	// Readable by the frontend script (double-submit token); it protects nothing by itself, the server compares it with the header.
	nethttp.SetCookie(w, &nethttp.Cookie{Name: cookieCSRF, Value: newCSRF(), Path: "/", HttpOnly: false, Secure: s.Cfg.CookieSecure,
		SameSite: nethttp.SameSiteLaxMode, Expires: exp, MaxAge: int(time.Until(exp).Seconds())})
}

func (s *Server) clearSession(w nethttp.ResponseWriter) {
	for _, c := range []struct{ name, path string }{{cookieAccess, "/"}, {cookieRefresh, "/api/v1/auth"}, {cookieCSRF, "/"}} {
		nethttp.SetCookie(w, &nethttp.Cookie{Name: c.name, Value: "", Path: c.path, MaxAge: -1, HttpOnly: c.name != cookieCSRF, Secure: s.Cfg.CookieSecure, SameSite: nethttp.SameSiteLaxMode})
	}
}

type userView struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

func (s *Server) sessionBody(r *nethttp.Request, u auth.User) any {
	ms, _ := s.Merchants.Store.Memberships(r.Context(), u.ID)
	return map[string]any{"user": userView{u.ID, u.Email, u.Name}, "workspaces": ms}
}

func (s *Server) register(w nethttp.ResponseWriter, r *nethttp.Request) {
	var in credentials
	if err := decode(w, r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	t, err := s.Auth.Register(r.Context(), in.Email, in.Password, in.Name, in.BusinessName, r.UserAgent(), clientIP(r))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	s.setSession(w, t)
	writeJSON(w, nethttp.StatusCreated, s.sessionBody(r, t.User))
}

func (s *Server) login(w nethttp.ResponseWriter, r *nethttp.Request) {
	var in credentials
	if err := decode(w, r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	t, err := s.Auth.Login(r.Context(), in.Email, in.Password, r.UserAgent(), clientIP(r))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	s.setSession(w, t)
	writeJSON(w, 200, s.sessionBody(r, t.User))
}

func (s *Server) refresh(w nethttp.ResponseWriter, r *nethttp.Request) {
	if !csrfOK(r) {
		writeJSON(w, nethttp.StatusForbidden, errBody{Error: "missing or invalid CSRF token"})
		return
	}
	c, err := r.Cookie(cookieRefresh)
	if err != nil {
		s.clearSession(w)
		writeErr(w, r, auth.ErrInvalidToken)
		return
	}
	t, err := s.Auth.Refresh(r.Context(), c.Value, r.UserAgent(), clientIP(r))
	if err != nil {
		s.clearSession(w)
		writeErr(w, r, err)
		return
	}
	s.setSession(w, t)
	writeJSON(w, 200, s.sessionBody(r, t.User))
}

func (s *Server) logout(w nethttp.ResponseWriter, r *nethttp.Request) {
	if !csrfOK(r) {
		writeJSON(w, nethttp.StatusForbidden, errBody{Error: "missing or invalid CSRF token"})
		return
	}
	if c, err := r.Cookie(cookieRefresh); err == nil {
		_ = s.Auth.Logout(r.Context(), c.Value)
	}
	s.clearSession(w)
	w.WriteHeader(nethttp.StatusNoContent)
}

func (s *Server) logoutAll(w nethttp.ResponseWriter, r *nethttp.Request, p *auth.Principal) {
	if err := s.Auth.LogoutAll(r.Context(), p.UserID); err != nil {
		writeErr(w, r, err)
		return
	}
	s.clearSession(w)
	w.WriteHeader(nethttp.StatusNoContent)
}

func (s *Server) me(w nethttp.ResponseWriter, r *nethttp.Request, p *auth.Principal) {
	u, err := s.Auth.User(r.Context(), p.UserID)
	if err != nil {
		writeErr(w, r, auth.ErrInvalidToken)
		return
	}
	if _, err := r.Cookie(cookieCSRF); err != nil {
		s.setCSRF(w, time.Now().Add(s.Cfg.RefreshTTL))
	}
	writeJSON(w, 200, s.sessionBody(r, u))
}
