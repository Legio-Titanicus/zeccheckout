// Package integrations implements merchant API keys, signed webhooks and Telegram chat linking.
package integrations

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/ids"
	"github.com/zecpay/zecpay/backend/internal/invoice"
	"github.com/zecpay/zecpay/backend/internal/payment"
)

const KeyPrefix = "zck_"

type APIKey struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	KeyPrefix  string     `json:"key_prefix"`
	Scopes     []string   `json:"scopes"`
	CreatedAt  time.Time  `json:"created_at"`
	LastUsedAt *time.Time `json:"last_used_at"`
	RevokedAt  *time.Time `json:"revoked_at"`
}

type Webhook struct {
	ID        string    `json:"id"`
	URL       string    `json:"url"`
	Events    []string  `json:"subscribed_events"`
	IsActive  bool      `json:"is_active"`
	CreatedAt time.Time `json:"created_at"`
}

type Delivery struct {
	ID, EventID, EventType, URL, Secret string
	Payload                             []byte
	Attempts                            int
}

type Store interface {
	CreateAPIKey(ctx context.Context, merchantID, name, prefix, hash string, scopes []string) (APIKey, error)
	ListAPIKeys(ctx context.Context, merchantID string) ([]APIKey, error)
	RevokeAPIKey(ctx context.Context, merchantID, id string) error
	APIKeyMerchant(ctx context.Context, hash string) (string, error)
	CreateWebhook(ctx context.Context, merchantID, url, secret string, events []string) (Webhook, error)
	ListWebhooks(ctx context.Context, merchantID string) ([]Webhook, error)
	DeleteWebhook(ctx context.Context, merchantID, id string) error
	EnqueueDeliveries(ctx context.Context, merchantID, eventID, eventType string, payload []byte) (int, error)
	ClaimDeliveries(ctx context.Context, limit int, lease time.Duration) ([]Delivery, error)
	FinishDelivery(ctx context.Context, id string, code int, ok bool, next *time.Time) error
	CreateLinkCode(ctx context.Context, hash, merchantID, userID string, exp time.Time) error
}

// Events a webhook can subscribe to (empty subscription = all).
var Events = []string{"invoice.detected", "invoice.confirming", "invoice.paid", "invoice.underpaid", "invoice.overpaid", "invoice.expired", "invoice.cancelled", "invoice.review_required"}

type Service struct {
	Store      Store
	Invoices   *invoice.Service
	Production bool // require https webhook URLs
	AllowLocal bool // allow webhook targets on private/loopback networks (development only)
	HTTP       *http.Client
	Now        func() time.Time
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func hashOf(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }

// ---- API keys

// CreateKey returns the key itself exactly once; only its SHA-256 is stored.
func (s *Service) CreateKey(ctx context.Context, merchantID, name string) (APIKey, string, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 100 {
		return APIKey{}, "", apperr.InvalidInput("name must be 1-100 characters")
	}
	raw := KeyPrefix + ids.Token(32)
	k, err := s.Store.CreateAPIKey(ctx, merchantID, name, raw[:len(KeyPrefix)+6], hashOf(raw), []string{"invoices:read", "invoices:create"})
	return k, raw, err
}

func (s *Service) ListKeys(ctx context.Context, merchantID string) ([]APIKey, error) {
	return s.Store.ListAPIKeys(ctx, merchantID)
}
func (s *Service) RevokeKey(ctx context.Context, merchantID, id string) error {
	return s.Store.RevokeAPIKey(ctx, merchantID, id)
}

// AuthenticateKey resolves a presented key to its merchant.
func (s *Service) AuthenticateKey(ctx context.Context, raw string) (string, error) {
	if !strings.HasPrefix(raw, KeyPrefix) || len(raw) > 200 {
		return "", apperr.New(apperr.Unauthorized, "invalid API key")
	}
	m, err := s.Store.APIKeyMerchant(ctx, hashOf(raw))
	if err != nil {
		return "", apperr.New(apperr.Unauthorized, "invalid API key")
	}
	return m, nil
}

// ---- webhooks

func (s *Service) CreateWebhook(ctx context.Context, merchantID, rawURL string, events []string) (Webhook, string, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Host == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return Webhook{}, "", apperr.InvalidInput("url must be an absolute http(s) URL without credentials")
	}
	if s.Production && u.Scheme != "https" {
		return Webhook{}, "", apperr.InvalidInput("webhook URLs must use https")
	}
	for _, e := range events {
		if !contains(Events, e) {
			return Webhook{}, "", apperr.InvalidInput("unknown event " + e)
		}
	}
	if events == nil {
		events = []string{}
	}
	secret := "whsec_" + ids.Token(32)
	w, err := s.Store.CreateWebhook(ctx, merchantID, u.String(), secret, events)
	return w, secret, err
}

func (s *Service) ListWebhooks(ctx context.Context, merchantID string) ([]Webhook, error) {
	return s.Store.ListWebhooks(ctx, merchantID)
}
func (s *Service) DeleteWebhook(ctx context.Context, merchantID, id string) error {
	return s.Store.DeleteWebhook(ctx, merchantID, id)
}

func contains(l []string, v string) bool {
	for _, x := range l {
		if x == v {
			return true
		}
	}
	return false
}

// ---- Telegram link code

// NewLinkCode creates a 10-minute one-time code the merchant sends to the bot as /start CODE.
func (s *Service) NewLinkCode(ctx context.Context, merchantID, userID string) (string, time.Time, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", time.Time{}, err
	}
	// base32 (A-Z, 2-7) has no ambiguous punctuation and a fixed length: 8 bytes -> 13 chars, 12 are used (60 bits).
	code := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b)[:12]
	exp := s.now().Add(10 * time.Minute)
	return code, exp, s.Store.CreateLinkCode(ctx, hashOf(code), merchantID, userID, exp)
}

func HashLinkCode(code string) string { return hashOf(strings.ToUpper(strings.TrimSpace(code))) }

// ---- event delivery

type eventPayload struct {
	ID        string    `json:"id"`
	Type      string    `json:"type"`
	CreatedAt time.Time `json:"created_at"`
	Data      struct {
		Invoice map[string]any `json:"invoice"`
	} `json:"data"`
}

// InvoiceChanged implements payment.Notifier: it queues a signed event for every subscribed endpoint.
func (s *Service) InvoiceChanged(ctx context.Context, o payment.Outcome) {
	if !o.Changed() || o.NewStatus == "pending" {
		return
	}
	s.Emit(ctx, o.MerchantID, o.InvoiceID, o.NewStatus)
}

// Emit queues "invoice.<status>". The event id is derived from invoice+status so replays never duplicate it.
func (s *Service) Emit(ctx context.Context, merchantID, invoiceID, status string) {
	inv, err := s.Invoices.Get(ctx, merchantID, invoiceID)
	if err != nil {
		slog.Warn("webhook: load invoice", "err", err)
		return
	}
	var p eventPayload
	p.Type = "invoice." + status
	p.CreatedAt = s.now().UTC()
	p.ID = ids.UUIDFrom(invoiceID + ":" + status + ":" + strconv.FormatInt(inv.ReceivedZatoshi, 10))
	p.Data.Invoice = map[string]any{
		"id": inv.ID, "status": inv.Status, "currency": inv.Currency, "total_fiat": inv.TotalFiat.StringFixed(2),
		"amount_zatoshi": inv.AmountZatoshi, "received_zatoshi": inv.ReceivedZatoshi, "external_reference": inv.ExternalReference,
		"receiving_address": inv.ReceivingAddress, "paid_at": inv.PaidAt, "created_at": inv.CreatedAt,
	}
	body, _ := json.Marshal(p)
	if _, err := s.Store.EnqueueDeliveries(ctx, merchantID, p.ID, p.Type, body); err != nil {
		slog.Warn("webhook: enqueue", "err", err)
	}
}

var retryDelays = []time.Duration{10 * time.Second, time.Minute, 5 * time.Minute, 30 * time.Minute, 2 * time.Hour, 6 * time.Hour, 12 * time.Hour}

// Tick delivers due events (called by the worker every few seconds).
func (s *Service) Tick(ctx context.Context) {
	ds, err := s.Store.ClaimDeliveries(ctx, 20, 2*time.Minute)
	if err != nil {
		slog.Warn("webhook: claim", "err", err)
		return
	}
	for _, d := range ds {
		code, err := s.send(ctx, d)
		ok := err == nil && code >= 200 && code < 300
		var next *time.Time
		if !ok && d.Attempts < len(retryDelays) {
			t := s.now().Add(retryDelays[d.Attempts])
			next = &t
		}
		if ferr := s.Store.FinishDelivery(ctx, d.ID, code, ok, next); ferr != nil {
			slog.Warn("webhook: finish", "err", ferr)
		}
		if !ok {
			slog.Info("webhook delivery failed", "delivery", d.ID, "attempt", d.Attempts+1, "code", code, "err", err, "retry", next != nil)
		}
	}
}

// Sign returns the signature header value: sha256=HMAC(secret, "<timestamp>.<body>").
func Sign(secret string, ts int64, body []byte) string {
	m := hmac.New(sha256.New, []byte(secret))
	fmt.Fprintf(m, "%d.", ts)
	m.Write(body)
	return "sha256=" + hex.EncodeToString(m.Sum(nil))
}

func (s *Service) client() *http.Client {
	if s.HTTP != nil {
		return s.HTTP
	}
	d := &net.Dialer{Timeout: 5 * time.Second}
	if !s.AllowLocal {
		// The check runs on the resolved address at connect time, so DNS tricks cannot reach internal services.
		d.Control = func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			ip := net.ParseIP(host)
			if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
				return errors.New("webhook target resolves to a non-public address")
			}
			return nil
		}
	}
	s.HTTP = &http.Client{
		Timeout:       10 * time.Second,
		Transport:     &http.Transport{DialContext: d.DialContext, Proxy: nil, DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return s.HTTP
}

func (s *Service) send(ctx context.Context, d Delivery) (int, error) {
	ts := s.now().Unix()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.URL, bytes.NewReader(d.Payload))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "ZecCheckout-Webhook/1")
	req.Header.Set("X-ZecCheckout-Event", d.EventType)
	req.Header.Set("X-ZecCheckout-Delivery", d.EventID)
	req.Header.Set("X-ZecCheckout-Timestamp", strconv.FormatInt(ts, 10))
	req.Header.Set("X-ZecCheckout-Signature", Sign(d.Secret, ts, d.Payload))
	res, err := s.client().Do(req)
	if err != nil {
		return 0, err
	}
	defer res.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
	return res.StatusCode, nil
}
