package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/zecpay/zecpay/backend/internal/auth"
	"github.com/zecpay/zecpay/backend/internal/merchant"
)

func (p *Postgres) CreateAccount(ctx context.Context, a auth.NewAccount) (auth.User, error) {
	var u auth.User
	err := p.tx(ctx, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx,
			`INSERT INTO users (email, password_hash, name) VALUES ($1,$2,$3) RETURNING id::text, email, name, password_hash, is_active`,
			a.Email, a.PasswordHash, a.Name).Scan(&u.ID, &u.Email, &u.Name, &u.PasswordHash, &u.IsActive); err != nil {
			return err
		}
		var mid string
		if err := tx.QueryRow(ctx, `INSERT INTO merchants (name, email) VALUES ($1,$2) RETURNING id::text`, a.BusinessName, a.Email).Scan(&mid); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO merchant_members (merchant_id, user_id, role) VALUES ($1,$2,$3)`, mid, u.ID, string(merchant.Owner))
		return err
	})
	if isUnique(err) {
		return auth.User{}, auth.ErrEmailTaken
	}
	return u, err
}

const userCols = `id::text, email, name, password_hash, is_active`

func (p *Postgres) UserByEmail(ctx context.Context, email string) (auth.User, error) {
	var u auth.User
	err := p.Pool.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE email=$1`, email).Scan(&u.ID, &u.Email, &u.Name, &u.PasswordHash, &u.IsActive)
	return u, err
}

func (p *Postgres) UserByID(ctx context.Context, id string) (auth.User, error) {
	var u auth.User
	err := p.Pool.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE id=$1`, id).Scan(&u.ID, &u.Email, &u.Name, &u.PasswordHash, &u.IsActive)
	return u, err
}

func (p *Postgres) CreateSession(ctx context.Context, userID, hash string, exp time.Time, ua, ip string) (auth.Session, error) {
	return createSession(ctx, p.Pool, userID, hash, exp, ua, ip)
}

func createSession(ctx context.Context, db q, userID, hash string, exp time.Time, ua, ip string) (auth.Session, error) {
	s := auth.Session{UserID: userID, ExpiresAt: exp}
	err := db.QueryRow(ctx,
		`INSERT INTO refresh_sessions (user_id, token_hash, expires_at, user_agent, ip_address)
		 VALUES ($1,$2,$3,NULLIF($4,''),NULLIF($5,'')::inet) RETURNING id::text`,
		userID, hash, exp, truncate(ua, 500), ip).Scan(&s.ID)
	return s, err
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

func (p *Postgres) SessionByTokenHash(ctx context.Context, hash string) (auth.Session, error) {
	var s auth.Session
	err := p.Pool.QueryRow(ctx, `SELECT id::text, user_id::text, expires_at, revoked_at FROM refresh_sessions WHERE token_hash=$1`, hash).
		Scan(&s.ID, &s.UserID, &s.ExpiresAt, &s.RevokedAt)
	return s, err
}

func (p *Postgres) RotateSession(ctx context.Context, oldID, userID, newHash string, exp time.Time, ua, ip string) (auth.Session, error) {
	var out auth.Session
	err := p.tx(ctx, func(tx pgx.Tx) error {
		// Only one concurrent refresh can win this UPDATE; the loser sees zero rows.
		tag, err := tx.Exec(ctx, `UPDATE refresh_sessions SET revoked_at=now(), last_used_at=now() WHERE id=$1 AND revoked_at IS NULL`, oldID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return auth.ErrSessionRevoked
		}
		out, err = createSession(ctx, tx, userID, newHash, exp, ua, ip)
		return err
	})
	return out, err
}

func (p *Postgres) SessionActive(ctx context.Context, id string) (bool, error) {
	var ok bool
	err := p.Pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM refresh_sessions WHERE id=$1 AND revoked_at IS NULL AND expires_at > now())`, id).Scan(&ok)
	return ok, err
}

func (p *Postgres) RevokeSession(ctx context.Context, id string) error {
	_, err := p.Pool.Exec(ctx, `UPDATE refresh_sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL`, id)
	return err
}

func (p *Postgres) RevokeAllSessions(ctx context.Context, userID string) error {
	_, err := p.Pool.Exec(ctx, `UPDATE refresh_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, userID)
	return err
}

// ---- merchant.Store

func (p *Postgres) Merchant(ctx context.Context, id string) (merchant.Merchant, error) {
	var m merchant.Merchant
	err := p.Pool.QueryRow(ctx, `SELECT id::text, name, description, email, default_currency, created_at, updated_at FROM merchants WHERE id=$1`, id).
		Scan(&m.ID, &m.Name, &m.Description, &m.Email, &m.DefaultCurrency, &m.CreatedAt, &m.UpdatedAt)
	return m, notFound(err, "workspace")
}

func (p *Postgres) UpdateMerchant(ctx context.Context, id string, u merchant.Update) (merchant.Merchant, error) {
	var m merchant.Merchant
	err := p.Pool.QueryRow(ctx,
		`UPDATE merchants SET name=COALESCE($2,name), description=COALESCE($3,description), email=COALESCE($4,email),
		   default_currency=COALESCE($5,default_currency), updated_at=now() WHERE id=$1
		 RETURNING id::text, name, description, email, default_currency, created_at, updated_at`,
		id, u.Name, u.Description, u.Email, u.DefaultCurrency).
		Scan(&m.ID, &m.Name, &m.Description, &m.Email, &m.DefaultCurrency, &m.CreatedAt, &m.UpdatedAt)
	return m, notFound(err, "workspace")
}

func (p *Postgres) Memberships(ctx context.Context, userID string) ([]merchant.Membership, error) {
	rows, err := p.Pool.Query(ctx,
		`SELECT m.id::text, m.name, mm.role FROM merchant_members mm JOIN merchants m ON m.id=mm.merchant_id
		 WHERE mm.user_id=$1 ORDER BY mm.created_at, m.id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []merchant.Membership
	for rows.Next() {
		var m merchant.Membership
		var role string
		if err := rows.Scan(&m.MerchantID, &m.MerchantName, &role); err != nil {
			return nil, err
		}
		m.Role = merchant.Role(role)
		out = append(out, m)
	}
	return out, rows.Err()
}

func (p *Postgres) Role(ctx context.Context, userID, merchantID string) (merchant.Role, error) {
	var r string
	err := p.Pool.QueryRow(ctx, `SELECT role FROM merchant_members WHERE user_id=$1 AND merchant_id=$2`, userID, merchantID).Scan(&r)
	return merchant.Role(r), err
}
