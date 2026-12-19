package repository

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/integrations"
)

// ---- API keys

func (p *Postgres) CreateAPIKey(ctx context.Context, merchantID, name, prefix, hash string, scopes []string) (integrations.APIKey, error) {
	sc, _ := json.Marshal(scopes)
	var k integrations.APIKey
	err := p.Pool.QueryRow(ctx,
		`INSERT INTO api_keys (merchant_id, name, key_prefix, key_hash, scopes) VALUES ($1,$2,$3,$4,$5)
		 RETURNING id::text, name, key_prefix, created_at`, merchantID, name, prefix, hash, sc).Scan(&k.ID, &k.Name, &k.KeyPrefix, &k.CreatedAt)
	k.Scopes = scopes
	return k, err
}

func (p *Postgres) ListAPIKeys(ctx context.Context, merchantID string) ([]integrations.APIKey, error) {
	rows, err := p.Pool.Query(ctx,
		`SELECT id::text, name, key_prefix, scopes, created_at, last_used_at, revoked_at FROM api_keys WHERE merchant_id=$1 ORDER BY created_at DESC`, merchantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []integrations.APIKey{}
	for rows.Next() {
		var k integrations.APIKey
		var sc []byte
		if err := rows.Scan(&k.ID, &k.Name, &k.KeyPrefix, &sc, &k.CreatedAt, &k.LastUsedAt, &k.RevokedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(sc, &k.Scopes)
		out = append(out, k)
	}
	return out, rows.Err()
}

func (p *Postgres) RevokeAPIKey(ctx context.Context, merchantID, id string) error {
	tag, err := p.Pool.Exec(ctx, `UPDATE api_keys SET revoked_at=COALESCE(revoked_at, now()) WHERE id::text=$1 AND merchant_id=$2`, id, merchantID)
	if err == nil && tag.RowsAffected() == 0 {
		return apperr.NotFoundErr("api key")
	}
	return err
}

// APIKeyMerchant resolves a key hash to its merchant; revoked and expired keys do not resolve.
func (p *Postgres) APIKeyMerchant(ctx context.Context, hash string) (string, error) {
	var m string
	err := p.Pool.QueryRow(ctx,
		`UPDATE api_keys SET last_used_at=now() WHERE key_hash=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())
		 RETURNING merchant_id::text`, hash).Scan(&m)
	return m, notFound(err, "api key")
}

// ---- webhooks

func (p *Postgres) CreateWebhook(ctx context.Context, merchantID, url, secret string, events []string) (integrations.Webhook, error) {
	ev, _ := json.Marshal(events)
	var w integrations.Webhook
	err := p.Pool.QueryRow(ctx,
		`INSERT INTO webhook_endpoints (merchant_id, url, secret, subscribed_events) VALUES ($1,$2,$3,$4)
		 RETURNING id::text, url, is_active, created_at`, merchantID, url, secret, ev).Scan(&w.ID, &w.URL, &w.IsActive, &w.CreatedAt)
	w.Events = events
	return w, err
}

func (p *Postgres) ListWebhooks(ctx context.Context, merchantID string) ([]integrations.Webhook, error) {
	rows, err := p.Pool.Query(ctx, `SELECT id::text, url, subscribed_events, is_active, created_at FROM webhook_endpoints WHERE merchant_id=$1 ORDER BY created_at DESC`, merchantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []integrations.Webhook{}
	for rows.Next() {
		var w integrations.Webhook
		var ev []byte
		if err := rows.Scan(&w.ID, &w.URL, &ev, &w.IsActive, &w.CreatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(ev, &w.Events)
		out = append(out, w)
	}
	return out, rows.Err()
}

func (p *Postgres) DeleteWebhook(ctx context.Context, merchantID, id string) error {
	tag, err := p.Pool.Exec(ctx, `DELETE FROM webhook_endpoints WHERE id::text=$1 AND merchant_id=$2`, id, merchantID)
	if err == nil && tag.RowsAffected() == 0 {
		return apperr.NotFoundErr("webhook")
	}
	return err
}

// EnqueueDeliveries creates one pending delivery per active endpoint that subscribes to the event.
// (endpoint, event id) is unique, so replaying the same event never produces duplicates.
func (p *Postgres) EnqueueDeliveries(ctx context.Context, merchantID, eventID, eventType string, payload []byte) (int, error) {
	tag, err := p.Pool.Exec(ctx,
		`INSERT INTO webhook_deliveries (webhook_endpoint_id, event_id, event_type, payload, next_retry_at)
		 SELECT id, $2::uuid, $3::text, $4::jsonb, now() FROM webhook_endpoints
		 WHERE merchant_id=$1::uuid AND is_active AND (subscribed_events='[]'::jsonb OR subscribed_events ? $3::text)
		 ON CONFLICT (webhook_endpoint_id, event_id) DO NOTHING`, merchantID, eventID, eventType, payload)
	return int(tag.RowsAffected()), err
}

// ClaimDeliveries leases due deliveries for lease duration so concurrent workers never send the same one twice.
func (p *Postgres) ClaimDeliveries(ctx context.Context, limit int, lease time.Duration) ([]integrations.Delivery, error) {
	rows, err := p.Pool.Query(ctx,
		`WITH due AS (
		     SELECT d.id FROM webhook_deliveries d WHERE d.status='pending' AND d.next_retry_at<=now()
		     ORDER BY d.next_retry_at LIMIT $1 FOR UPDATE SKIP LOCKED)
		 UPDATE webhook_deliveries d SET next_retry_at=now()+make_interval(secs => $2)
		 FROM due, webhook_endpoints e
		 WHERE d.id=due.id AND e.id=d.webhook_endpoint_id
		 RETURNING d.id::text, d.event_id::text, d.event_type, d.payload, d.attempts, e.url, e.secret`, limit, lease.Seconds())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []integrations.Delivery
	for rows.Next() {
		var d integrations.Delivery
		if err := rows.Scan(&d.ID, &d.EventID, &d.EventType, &d.Payload, &d.Attempts, &d.URL, &d.Secret); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (p *Postgres) FinishDelivery(ctx context.Context, id string, code int, ok bool, next *time.Time) error {
	if ok {
		_, err := p.Pool.Exec(ctx, `UPDATE webhook_deliveries SET status='delivered', attempts=attempts+1, response_code=$2, delivered_at=now() WHERE id::text=$1`, id, code)
		return err
	}
	if next == nil {
		_, err := p.Pool.Exec(ctx, `UPDATE webhook_deliveries SET status='failed', attempts=attempts+1, response_code=NULLIF($2,0) WHERE id::text=$1`, id, code)
		return err
	}
	_, err := p.Pool.Exec(ctx, `UPDATE webhook_deliveries SET attempts=attempts+1, response_code=NULLIF($2,0), next_retry_at=$3 WHERE id::text=$1`, id, code, *next)
	return err
}

// ---- telegram link codes

func (p *Postgres) CreateLinkCode(ctx context.Context, hash, merchantID, userID string, exp time.Time) error {
	_, err := p.Pool.Exec(ctx, `DELETE FROM telegram_link_codes WHERE expires_at<now() OR (merchant_id=$1 AND user_id=$2)`, merchantID, userID)
	if err != nil {
		return err
	}
	_, err = p.Pool.Exec(ctx, `INSERT INTO telegram_link_codes (code_hash, merchant_id, user_id, expires_at) VALUES ($1,$2,$3,$4)`, hash, merchantID, userID, exp)
	return err
}

// ConsumeLinkCode redeems a code exactly once.
func (p *Postgres) ConsumeLinkCode(ctx context.Context, hash string) (merchantID, userID string, err error) {
	err = p.Pool.QueryRow(ctx, `DELETE FROM telegram_link_codes WHERE code_hash=$1 AND expires_at>now() RETURNING merchant_id::text, user_id::text`, hash).Scan(&merchantID, &userID)
	if err == pgx.ErrNoRows {
		return "", "", apperr.NotFoundErr("link code")
	}
	return
}

func (p *Postgres) MerchantNameByID(ctx context.Context, id string) (string, error) {
	var n string
	err := p.Pool.QueryRow(ctx, `SELECT name FROM merchants WHERE id::text=$1`, id).Scan(&n)
	return n, notFound(err, "merchant")
}

func (p *Postgres) UnlinkMerchantChats(ctx context.Context, merchantID string) error {
	_, err := p.Pool.Exec(ctx, `DELETE FROM telegram_links WHERE merchant_id::text=$1`, merchantID)
	return err
}
