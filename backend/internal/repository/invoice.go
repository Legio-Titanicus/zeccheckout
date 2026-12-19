package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/invoice"
	"github.com/zecpay/zecpay/backend/internal/payment"
)

// Invoices implements invoice.Store.
type Invoices struct{ *Postgres }

const invCols = `i.id::text, i.merchant_id::text, i.public_token, i.external_reference, i.note, i.currency, i.total_fiat::text,
 i.exchange_rate::text, i.exchange_rate_source, COALESCE(i.quote_id::text,''), i.amount_zatoshi, i.received_zatoshi, i.receiving_address,
 i.payment_uri, i.network,
 CASE WHEN i.status='pending' AND i.expires_at < now() THEN 'expired' ELSE i.status END,
 i.expires_at, i.paid_at, i.created_at, i.updated_at,
 COALESCE((SELECT max(p.confirmations) FROM payments p WHERE p.invoice_id=i.id AND p.status<>'removed'),0)`

func scanInvoice(r pgx.Row) (invoice.Invoice, error) {
	var v invoice.Invoice
	var total, rate string
	err := r.Scan(&v.ID, &v.MerchantID, &v.PublicToken, &v.ExternalReference, &v.Note, &v.Currency, &total, &rate, &v.RateSource, &v.QuoteID,
		&v.AmountZatoshi, &v.ReceivedZatoshi, &v.ReceivingAddress, &v.PaymentURI, &v.Network, &v.Status, &v.ExpiresAt, &v.PaidAt,
		&v.CreatedAt, &v.UpdatedAt, &v.Confirmations)
	v.TotalFiat, v.ExchangeRate = dec(total), dec(rate)
	return v, err
}

func (p Invoices) items(ctx context.Context, id string) ([]invoice.Item, error) {
	rows, err := p.Pool.Query(ctx, `SELECT product_id::text, product_name, unit_price::text, quantity, total_price::text FROM invoice_items WHERE invoice_id=$1 ORDER BY id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []invoice.Item
	for rows.Next() {
		var it invoice.Item
		var up, tp string
		if err := rows.Scan(&it.ProductID, &it.ProductName, &up, &it.Quantity, &tp); err != nil {
			return nil, err
		}
		it.UnitPrice, it.TotalPrice = dec(up), dec(tp)
		out = append(out, it)
	}
	return out, rows.Err()
}

func (p Invoices) Create(ctx context.Context, c invoice.CreateParams) (invoice.Invoice, error) {
	v := c.Invoice
	err := p.tx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx,
			`INSERT INTO invoices (id, merchant_id, public_token, external_reference, note, currency, total_fiat, exchange_rate, exchange_rate_source, quote_id,
			   amount_zatoshi, receiving_address, payment_uri, network, status, expires_at, created_at, updated_at)
			 VALUES ($1,$2,$3,$4,$5,$6,$7::numeric,$8::numeric,$9,NULLIF($10,'')::uuid,$11,$12,$13,$14,$15,$16,$17,$17)`,
			v.ID, v.MerchantID, v.PublicToken, v.ExternalReference, v.Note, v.Currency, v.TotalFiat.StringFixed(2), v.ExchangeRate.String(), v.RateSource, v.QuoteID,
			v.AmountZatoshi, v.ReceivingAddress, v.PaymentURI, v.Network, payment.StatusPending, v.ExpiresAt, v.CreatedAt); err != nil {
			return err
		}
		for _, it := range v.Items {
			if _, err := tx.Exec(ctx,
				`INSERT INTO invoice_items (invoice_id, product_id, product_name, unit_price, quantity, total_price) VALUES ($1,$2::uuid,$3,$4::numeric,$5,$6::numeric)`,
				v.ID, it.ProductID, it.ProductName, it.UnitPrice.StringFixed(2), it.Quantity, it.TotalPrice.StringFixed(2)); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO wallet_addresses (wallet_connection_id, invoice_id, address, derivation_reference, network) VALUES ($1,$2,$3,$4,$5)`,
			c.WalletID, v.ID, v.ReceivingAddress, c.Derivation, v.Network); err != nil {
			return err
		}
		if c.IdemKey != "" {
			if _, err := tx.Exec(ctx, `INSERT INTO idempotency_keys (merchant_id, key, request_hash, invoice_id) VALUES ($1,$2,$3,$4)`,
				v.MerchantID, c.IdemKey, c.IdemHash, v.ID); err != nil {
				if isUnique(err) {
					return invoice.ErrDuplicateKey
				}
				return err
			}
		}
		return nil
	})
	if err != nil {
		return invoice.Invoice{}, err
	}
	return p.ByID(ctx, v.MerchantID, v.ID)
}

func (p Invoices) ByID(ctx context.Context, merchantID, id string) (invoice.Invoice, error) {
	v, err := scanInvoice(p.Pool.QueryRow(ctx, `SELECT `+invCols+` FROM invoices i WHERE i.id=$1 AND i.merchant_id=$2`, id, merchantID))
	if err != nil {
		return v, notFound(err, "invoice")
	}
	v.Items, err = p.items(ctx, v.ID)
	return v, err
}

func (p Invoices) ByToken(ctx context.Context, token string) (invoice.Invoice, string, error) {
	var name string
	r := p.Pool.QueryRow(ctx, `SELECT `+invCols+`, m.name FROM invoices i JOIN merchants m ON m.id=i.merchant_id WHERE i.public_token=$1`, token)
	var v invoice.Invoice
	var total, rate string
	err := r.Scan(&v.ID, &v.MerchantID, &v.PublicToken, &v.ExternalReference, &v.Note, &v.Currency, &total, &rate, &v.RateSource, &v.QuoteID,
		&v.AmountZatoshi, &v.ReceivedZatoshi, &v.ReceivingAddress, &v.PaymentURI, &v.Network, &v.Status, &v.ExpiresAt, &v.PaidAt,
		&v.CreatedAt, &v.UpdatedAt, &v.Confirmations, &name)
	if err != nil {
		return v, "", notFound(err, "invoice")
	}
	v.TotalFiat, v.ExchangeRate = dec(total), dec(rate)
	v.Items, err = p.items(ctx, v.ID)
	return v, name, err
}

func (p Invoices) List(ctx context.Context, merchantID string, f invoice.Filter) ([]invoice.Invoice, int, error) {
	// The effective status (pending past expiry reads as expired) must match the filter as well.
	const eff = `CASE WHEN i.status='pending' AND i.expires_at < now() THEN 'expired' ELSE i.status END`
	var total int
	if err := p.Pool.QueryRow(ctx, `SELECT count(*) FROM invoices i WHERE i.merchant_id=$1 AND ($2='' OR `+eff+`=$2)`, merchantID, f.Status).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := p.Pool.Query(ctx, `SELECT `+invCols+` FROM invoices i WHERE i.merchant_id=$1 AND ($2='' OR `+eff+`=$2)
		ORDER BY i.created_at DESC, i.id LIMIT $3 OFFSET $4`, merchantID, f.Status, f.Limit, f.Offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var out []invoice.Invoice
	for rows.Next() {
		v, err := scanInvoice(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, v)
	}
	return out, total, rows.Err()
}

func (p Invoices) Cancel(ctx context.Context, merchantID, id string) (invoice.Invoice, error) {
	tag, err := p.Pool.Exec(ctx, `UPDATE invoices SET status='cancelled', updated_at=now() WHERE id=$1 AND merchant_id=$2 AND status='pending'`, id, merchantID)
	if err != nil {
		return invoice.Invoice{}, err
	}
	v, err := p.ByID(ctx, merchantID, id)
	if err != nil {
		return v, err
	}
	if tag.RowsAffected() == 0 && v.Status != payment.StatusCancelled {
		return v, apperr.ConflictErr("only unpaid invoices can be cancelled (status: " + v.Status + ")")
	}
	return v, nil
}

func (p Invoices) ByIdempotencyKey(ctx context.Context, merchantID, key string) (string, string, bool, error) {
	var hash, id string
	err := p.Pool.QueryRow(ctx, `SELECT request_hash, invoice_id::text FROM idempotency_keys WHERE merchant_id=$1 AND key=$2`, merchantID, key).Scan(&hash, &id)
	if err == pgx.ErrNoRows {
		return "", "", false, nil
	}
	return hash, id, err == nil, err
}

// ---- payment.Store

func (p *Postgres) Cursor(ctx context.Context, name string) (uint64, error) {
	var seq int64
	err := p.Pool.QueryRow(ctx, `SELECT seq FROM worker_cursors WHERE name=$1`, name).Scan(&seq)
	if err == pgx.ErrNoRows {
		return 0, nil
	}
	return uint64(seq), err
}

func (p *Postgres) Apply(ctx context.Context, a payment.ApplyParams) (payment.Outcome, error) {
	var out payment.Outcome
	err := p.tx(ctx, func(tx pgx.Tx) error {
		if a.Payment != nil {
			var err error
			if out, err = applyPayment(ctx, tx, a); err != nil {
				return err
			}
		}
		if a.Seq > 0 {
			_, err := tx.Exec(ctx, `INSERT INTO worker_cursors (name, seq) VALUES ($1,$2)
				ON CONFLICT (name) DO UPDATE SET seq=GREATEST(worker_cursors.seq, excluded.seq), updated_at=now()`, a.Cursor, int64(a.Seq))
			return err
		}
		return nil
	})
	return out, err
}

func applyPayment(ctx context.Context, tx pgx.Tx, a payment.ApplyParams) (payment.Outcome, error) {
	sp := a.Payment
	var out payment.Outcome
	var walletID, walletMerchant string
	err := tx.QueryRow(ctx, `SELECT id::text, merchant_id::text FROM wallet_connections WHERE scanner_account_id=$1`, sp.AccountRef).Scan(&walletID, &walletMerchant)
	if err == pgx.ErrNoRows {
		return out, nil // not ours (e.g. a wallet registered by another deployment)
	}
	if err != nil {
		return out, err
	}

	// The invoice is identified by the unique address the funds were sent to, and must belong to this wallet's merchant.
	var invID, invStatus string
	var amount int64
	var expires time.Time
	err = tx.QueryRow(ctx,
		`SELECT id::text, status, amount_zatoshi, expires_at FROM invoices WHERE receiving_address=$1 AND merchant_id=$2 FOR UPDATE`,
		sp.Address, walletMerchant).Scan(&invID, &invStatus, &amount, &expires)
	matched := err == nil
	if err != nil && err != pgx.ErrNoRows {
		return out, err
	}

	pst := payment.PaymentStatus(sp.Removed, sp.BlockHeight, sp.Confirmations, a.Required)
	var invArg *string
	if matched {
		invArg = &invID
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO payments (invoice_id, wallet_connection_id, scanner_payment_id, transaction_id, pool, output_reference, receiving_address,
		   amount_zatoshi, confirmations, block_height, status, detected_at, confirmed_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULLIF($10::bigint,0),$11::text,$12, CASE WHEN $11::text='confirmed' THEN now() END)
		 ON CONFLICT (scanner_payment_id) DO UPDATE SET
		   invoice_id=COALESCE(payments.invoice_id, excluded.invoice_id), confirmations=excluded.confirmations, block_height=excluded.block_height,
		   status=excluded.status, amount_zatoshi=excluded.amount_zatoshi,
		   confirmed_at=CASE WHEN excluded.status='confirmed' THEN COALESCE(payments.confirmed_at, now()) ELSE NULL END`,
		invArg, walletID, sp.ID, sp.TxID, sp.Pool, sp.TxID+":"+sp.Pool+":"+itoa(sp.OutputIndex), sp.Address,
		sp.Zatoshi, sp.Confirmations, sp.BlockHeight, pst, sp.DetectedAt); err != nil {
		return out, err
	}
	out = payment.Outcome{Matched: matched, Zatoshi: sp.Zatoshi, PaymentStatus: pst}
	if !matched {
		return out, nil
	}

	rows, err := tx.Query(ctx, `SELECT amount_zatoshi, status, detected_at FROM payments WHERE invoice_id=$1`, invID)
	if err != nil {
		return out, err
	}
	var items []payment.Item
	for rows.Next() {
		var it payment.Item
		if err := rows.Scan(&it.Zatoshi, &it.Status, &it.DetectedAt); err != nil {
			rows.Close()
			return out, err
		}
		items = append(items, it)
	}
	rows.Close()
	if rows.Err() != nil {
		return out, rows.Err()
	}
	res := payment.Evaluate(payment.Input{Status: invStatus, Amount: amount, ExpiresAt: expires, Payments: items, Now: a.Now, LateGrace: a.Grace})
	if _, err := tx.Exec(ctx,
		`UPDATE invoices SET status=$2, received_zatoshi=$3, updated_at=now(),
		   paid_at = CASE WHEN $4 THEN COALESCE(paid_at, now()) ELSE NULL END WHERE id=$1`,
		invID, res.Status, res.Received, res.Paid); err != nil {
		return out, err
	}
	out.InvoiceID, out.MerchantID, out.OldStatus, out.NewStatus = invID, walletMerchant, invStatus, res.Status
	return out, nil
}

func itoa(n uint32) string {
	if n == 0 {
		return "0"
	}
	var b [10]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	return string(b[i:])
}

func (p *Postgres) ExpirePending(ctx context.Context, now time.Time) ([]payment.Outcome, error) {
	rows, err := p.Pool.Query(ctx,
		`UPDATE invoices SET status='expired', updated_at=now() WHERE status='pending' AND expires_at < $1 AND received_zatoshi=0
		 RETURNING id::text, merchant_id::text`, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var outs []payment.Outcome
	for rows.Next() {
		o := payment.Outcome{Matched: true, OldStatus: payment.StatusPending, NewStatus: payment.StatusExpired}
		if err := rows.Scan(&o.InvoiceID, &o.MerchantID); err != nil {
			return nil, err
		}
		outs = append(outs, o)
	}
	return outs, rows.Err()
}
