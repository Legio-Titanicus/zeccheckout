package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/dashboard"
	"github.com/zecpay/zecpay/backend/internal/pricing"
	"github.com/zecpay/zecpay/backend/internal/zcash"
	"github.com/zecpay/zecpay/zip321"
)

// ---- pricing.Store

func (p *Postgres) SaveQuote(ctx context.Context, qt pricing.Quote) (pricing.Quote, error) {
	err := p.Pool.QueryRow(ctx,
		`INSERT INTO exchange_rate_quotes (base_currency, quote_currency, rate, source, fetched_at, expires_at)
		 VALUES ('ZEC',$1,$2::numeric,$3,$4,$5) RETURNING id::text`,
		qt.Currency, qt.Rate.String(), qt.Source, qt.FetchedAt, qt.ExpiresAt).Scan(&qt.ID)
	return qt, err
}

func (p *Postgres) LatestQuote(ctx context.Context, currency string) (pricing.Quote, bool, error) {
	var qt pricing.Quote
	var rate string
	err := p.Pool.QueryRow(ctx,
		`SELECT id::text, quote_currency, rate::text, source, fetched_at, expires_at FROM exchange_rate_quotes
		 WHERE base_currency='ZEC' AND quote_currency=$1 ORDER BY fetched_at DESC LIMIT 1`, currency).
		Scan(&qt.ID, &qt.Currency, &rate, &qt.Source, &qt.FetchedAt, &qt.ExpiresAt)
	if err == pgx.ErrNoRows {
		return qt, false, nil
	}
	qt.Rate = dec(rate)
	return qt, err == nil, err
}

// ---- zcash.WalletStore

const walletCols = `id::text, merchant_id::text, provider, network, scanner_account_id, status, last_sync_height, last_sync_at, created_at`

func scanWallet(r pgx.Row) (zcash.Wallet, error) {
	var w zcash.Wallet
	err := r.Scan(&w.ID, &w.MerchantID, &w.Provider, &w.Network, &w.ScannerAccountID, &w.Status, &w.LastSyncHeight, &w.LastSyncAt, &w.CreatedAt)
	return w, err
}

func (p *Postgres) ActiveWallet(ctx context.Context, merchantID string) (zcash.Wallet, error) {
	w, err := scanWallet(p.Pool.QueryRow(ctx, `SELECT `+walletCols+` FROM wallet_connections WHERE merchant_id=$1 AND status<>'disconnected'`, merchantID))
	if err == pgx.ErrNoRows {
		return w, apperr.NotFoundErr("no wallet is connected")
	}
	return w, err
}

func (p *Postgres) DisconnectedWallet(ctx context.Context, merchantID string) (zcash.Wallet, bool, error) {
	w, err := scanWallet(p.Pool.QueryRow(ctx, `SELECT `+walletCols+` FROM wallet_connections WHERE merchant_id=$1 AND status='disconnected' ORDER BY updated_at DESC LIMIT 1`, merchantID))
	if err == pgx.ErrNoRows {
		return w, false, nil
	}
	return w, err == nil, err
}

func (p *Postgres) CreateWallet(ctx context.Context, w zcash.Wallet) (zcash.Wallet, error) {
	out, err := scanWallet(p.Pool.QueryRow(ctx,
		`INSERT INTO wallet_connections (id, merchant_id, provider, network, scanner_account_id, status, last_sync_height)
		 VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING `+walletCols,
		w.ID, w.MerchantID, w.Provider, w.Network, w.ScannerAccountID, w.Status, w.LastSyncHeight))
	if isUnique(err) {
		return out, apperr.ConflictErr("a wallet is already connected")
	}
	return out, err
}

func (p *Postgres) SetWalletStatus(ctx context.Context, id, status string, height *int64, at *time.Time) error {
	_, err := p.Pool.Exec(ctx,
		`UPDATE wallet_connections SET status=$2, last_sync_height=COALESCE($3,last_sync_height), last_sync_at=COALESCE($4,last_sync_at), updated_at=now() WHERE id=$1`,
		id, status, height, at)
	return err
}

// WalletBySyncEvent updates sync info for the wallet owning a scanner account ref (used by the worker).
func (p *Postgres) UpdateWalletSync(ctx context.Context, accountRef, status string, height int64) error {
	_, err := p.Pool.Exec(ctx,
		`UPDATE wallet_connections SET status=$2, last_sync_height=$3, last_sync_at=now(), updated_at=now()
		 WHERE scanner_account_id=$1 AND status<>'disconnected'`, accountRef, status, height)
	return err
}

// ---- telegram links (bot)

type TelegramLink struct {
	ChatID     int64
	MerchantID string
	UserID     string
}

func (p *Postgres) LinkChat(ctx context.Context, chatID int64, merchantID, userID string) error {
	_, err := p.Pool.Exec(ctx,
		`INSERT INTO telegram_links (chat_id, merchant_id, user_id) VALUES ($1,$2,$3)
		 ON CONFLICT (chat_id) DO UPDATE SET merchant_id=excluded.merchant_id, user_id=excluded.user_id`, chatID, merchantID, userID)
	return err
}

func (p *Postgres) UnlinkChat(ctx context.Context, chatID int64) error {
	_, err := p.Pool.Exec(ctx, `DELETE FROM telegram_links WHERE chat_id=$1`, chatID)
	return err
}

func (p *Postgres) LinkByChat(ctx context.Context, chatID int64) (TelegramLink, error) {
	l := TelegramLink{ChatID: chatID}
	err := p.Pool.QueryRow(ctx, `SELECT merchant_id::text, user_id::text FROM telegram_links WHERE chat_id=$1`, chatID).Scan(&l.MerchantID, &l.UserID)
	return l, notFound(err, "link")
}

func (p *Postgres) ChatsForMerchant(ctx context.Context, merchantID string) ([]int64, error) {
	rows, err := p.Pool.Query(ctx, `SELECT chat_id FROM telegram_links WHERE merchant_id=$1`, merchantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var c int64
		if err := rows.Scan(&c); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ---- dashboard.Store

func (p *Postgres) Summary(ctx context.Context, merchantID, currency string) (dashboard.Summary, error) {
	s := dashboard.Summary{Currency: currency}
	var sales string
	var received int64
	err := p.Pool.QueryRow(ctx,
		`SELECT count(*),
		   count(*) FILTER (WHERE status IN ('paid','overpaid')),
		   count(*) FILTER (WHERE status IN ('pending','detected','confirming','underpaid') AND NOT (status='pending' AND expires_at < now())),
		   COALESCE(sum(total_fiat) FILTER (WHERE status IN ('paid','overpaid') AND currency=$2),0)::text,
		   COALESCE(sum(received_zatoshi) FILTER (WHERE status IN ('paid','overpaid')),0)::bigint,
		   count(*) FILTER (WHERE status='review_required')
		 FROM invoices WHERE merchant_id=$1`, merchantID, currency).
		Scan(&s.TotalInvoices, &s.PaidInvoices, &s.PendingInvoices, &sales, &received, &s.ReviewRequired)
	s.TotalSalesFiat = dec(sales).StringFixed(2)
	s.TotalReceived = zip321.FormatAmount(uint64(received))
	return s, err
}

func (p *Postgres) RecentPayments(ctx context.Context, merchantID string, limit int) ([]dashboard.PaymentRow, error) {
	rows, err := p.Pool.Query(ctx,
		`SELECT pay.id::text, pay.invoice_id::text, COALESCE(pay.transaction_id,''), COALESCE(pay.pool,''), pay.amount_zatoshi, pay.confirmations, pay.status, pay.detected_at
		 FROM payments pay JOIN wallet_connections w ON w.id=pay.wallet_connection_id
		 WHERE w.merchant_id=$1 ORDER BY pay.detected_at DESC LIMIT $2`, merchantID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []dashboard.PaymentRow{}
	for rows.Next() {
		var r dashboard.PaymentRow
		var zat int64
		if err := rows.Scan(&r.ID, &r.InvoiceID, &r.TransactionID, &r.Pool, &zat, &r.Confirmations, &r.Status, &r.DetectedAt); err != nil {
			return nil, err
		}
		r.AmountZEC = zip321.FormatAmount(uint64(zat))
		out = append(out, r)
	}
	return out, rows.Err()
}

// ActiveWalletRefs lists scanner account refs of connected wallets (worker confirmation refresh).
func (p *Postgres) ActiveWalletRefs(ctx context.Context) ([]string, error) {
	rows, err := p.Pool.Query(ctx, `SELECT scanner_account_id FROM wallet_connections WHERE status<>'disconnected'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}
