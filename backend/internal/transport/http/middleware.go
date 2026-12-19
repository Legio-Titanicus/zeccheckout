package http

import (
	"context"
	"crypto/subtle"
	"log/slog"
	"net"
	nethttp "net/http"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/auth"
	"github.com/zecpay/zecpay/backend/internal/ids"
	"github.com/zecpay/zecpay/backend/internal/merchant"
)

type ctxKey int

const (
	keyRequestID ctxKey = iota
	keyPrincipal
)

const (
	cookieAccess  = "zc_access"
	cookieRefresh = "zc_refresh"
	cookieCSRF    = "zc_csrf"
	headerCSRF    = "X-CSRF-Token"
)

func requestID(r *nethttp.Request) string {
	id, _ := r.Context().Value(keyRequestID).(string)
	return id
}

type statusWriter struct {
	nethttp.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(c int) { w.code = c; w.ResponseWriter.WriteHeader(c) }

// middleware is the outermost chain: panic recovery, request id, structured access log, security headers.
func middleware(next nethttp.Handler) nethttp.Handler {
	return nethttp.HandlerFunc(func(w nethttp.ResponseWriter, r *nethttp.Request) {
		id := ids.Token(9)
		r = r.WithContext(context.WithValue(r.Context(), keyRequestID, id))
		sw := &statusWriter{ResponseWriter: w, code: 200}
		h := w.Header()
		h.Set("X-Request-ID", id)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-store")
		start := time.Now()
		defer func() {
			if rec := recover(); rec != nil {
				slog.Error("panic", "request_id", id, "panic", rec, "stack", string(debug.Stack()))
				if sw.code == 200 {
					writeJSON(sw, nethttp.StatusInternalServerError, errBody{Error: "internal error"})
				}
			}
			if r.URL.Path != "/healthz" {
				slog.Info("request", "request_id", id, "method", r.Method, "path", r.URL.Path, "status", sw.code, "ms", time.Since(start).Milliseconds())
			}
		}()
		next.ServeHTTP(sw, r)
	})
}

func clientIP(r *nethttp.Request) string {
	// The API is only reachable through the reverse proxy, which sets X-Real-IP from the socket address.
	if ip := strings.TrimSpace(r.Header.Get("X-Real-IP")); ip != "" {
		return ip
	}
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

// ---- rate limiting (token bucket per client IP)

type limiter struct {
	mu     sync.Mutex
	rate   float64 // tokens per second
	burst  float64
	bucket map[string]*bucket
}
type bucket struct {
	tokens float64
	last   time.Time
}

func newLimiter(perMinute, burst int) *limiter {
	return &limiter{rate: float64(perMinute) / 60, burst: float64(burst), bucket: map[string]*bucket{}}
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	b := l.bucket[key]
	if b == nil {
		if len(l.bucket) > 100_000 { // bound memory under a flood of distinct keys
			l.bucket = map[string]*bucket{}
		}
		b = &bucket{tokens: l.burst, last: now}
		l.bucket[key] = b
	}
	b.tokens = min(l.burst, b.tokens+now.Sub(b.last).Seconds()*l.rate)
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

func (l *limiter) wrap(next nethttp.HandlerFunc) nethttp.HandlerFunc {
	return func(w nethttp.ResponseWriter, r *nethttp.Request) {
		if !l.allow(clientIP(r)) {
			w.Header().Set("Retry-After", "30")
			writeJSON(w, nethttp.StatusTooManyRequests, errBody{Error: "too many requests, slow down"})
			return
		}
		next(w, r)
	}
}

// ---- origin / CSRF

func (s *Server) originAllowed(r *nethttp.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		return false
	}
	for _, a := range s.Cfg.Origins {
		if o == a {
			return true
		}
	}
	return false
}

func isUnsafe(m string) bool {
	return m != nethttp.MethodGet && m != nethttp.MethodHead && m != nethttp.MethodOptions
}

// sameOrigin rejects cross-site state-changing requests: Origin must be on the allow-list.
func (s *Server) sameOrigin(next nethttp.HandlerFunc) nethttp.HandlerFunc {
	return func(w nethttp.ResponseWriter, r *nethttp.Request) {
		if isUnsafe(r.Method) && !s.originAllowed(r) {
			writeJSON(w, nethttp.StatusForbidden, errBody{Error: "cross-origin request refused"})
			return
		}
		next(w, r)
	}
}

func csrfOK(r *nethttp.Request) bool {
	c, err := r.Cookie(cookieCSRF)
	h := r.Header.Get(headerCSRF)
	return err == nil && c.Value != "" && subtle.ConstantTimeCompare([]byte(c.Value), []byte(h)) == 1
}

// ---- authentication

type handlerP func(w nethttp.ResponseWriter, r *nethttp.Request, p *auth.Principal)

// authed authenticates via the access-token cookie and, for unsafe methods, enforces Origin + CSRF token.
func (s *Server) authed(h handlerP) nethttp.HandlerFunc {
	return s.sameOrigin(func(w nethttp.ResponseWriter, r *nethttp.Request) {
		c, err := r.Cookie(cookieAccess)
		if err != nil {
			writeErr(w, r, auth.ErrInvalidToken)
			return
		}
		p, err := s.Auth.Authenticate(r.Context(), c.Value)
		if err != nil {
			writeErr(w, r, auth.ErrInvalidToken)
			return
		}
		if isUnsafe(r.Method) && !csrfOK(r) {
			writeJSON(w, nethttp.StatusForbidden, errBody{Error: "missing or invalid CSRF token"})
			return
		}
		h(w, r, p)
	})
}

type MCtx struct {
	UserID     string
	MerchantID string
	Role       string
}

type handlerM func(w nethttp.ResponseWriter, r *nethttp.Request, m MCtx)

// scoped resolves the active merchant workspace and checks the caller's role against min.
// The merchant id used by handlers always comes from here, never from the request body or path.
func (s *Server) scoped(min string, h handlerM) nethttp.HandlerFunc {
	cookie := s.authed(func(w nethttp.ResponseWriter, r *nethttp.Request, p *auth.Principal) {
		mid, role, err := s.Merchants.Resolve(r.Context(), p.UserID, r.Header.Get("X-Merchant-ID"), roleOf(min))
		if err != nil {
			writeErr(w, r, err)
			return
		}
		h(w, r, MCtx{UserID: p.UserID, MerchantID: mid, Role: string(role)})
	})
	return func(w nethttp.ResponseWriter, r *nethttp.Request) {
		key := bearerKey(r)
		if key == "" {
			cookie(w, r)
			return
		}
		// Machine access: no cookies, so no CSRF/Origin concerns, but a narrow allow-list and cashier-level rights.
		if s.Keys == nil || !keyAllowed(r) || !merchant.Role("cashier").AtLeast(roleOf(min)) {
			writeJSON(w, nethttp.StatusForbidden, errBody{Error: "this API key cannot call this endpoint"})
			return
		}
		mid, err := s.Keys.AuthenticateKey(r.Context(), key)
		if err != nil {
			writeErr(w, r, err)
			return
		}
		h(w, r, MCtx{MerchantID: mid, Role: "cashier"})
	}
}

var _ = apperr.Invalid
