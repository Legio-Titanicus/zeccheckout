package payment

import (
	"context"
	"log/slog"
	"time"
)

// ScannerPayment is a payment as reported by the wallet scanner.
type ScannerPayment struct {
	ID            string // scanner_payment_id: unique per output
	AccountRef    string
	Address       string
	TxID          string
	Pool          string
	OutputIndex   uint32
	Zatoshi       int64
	BlockHeight   int64
	Confirmations int
	Removed       bool
	DetectedAt    time.Time
}

// Outcome describes what applying a payment changed.
type Outcome struct {
	Matched       bool // the payment belongs to a known invoice
	InvoiceID     string
	MerchantID    string
	OldStatus     string
	NewStatus     string
	PaymentStatus string
	Zatoshi       int64
}

// Changed reports whether the invoice status moved.
func (o Outcome) Changed() bool { return o.Matched && o.OldStatus != o.NewStatus }

type ApplyParams struct {
	Cursor   string
	Seq      uint64 // 0 = do not move the cursor
	Payment  *ScannerPayment
	Required int
	Grace    time.Duration
	Now      time.Time
}

type Store interface {
	// Apply atomically stores the payment, recalculates its invoice and advances the cursor.
	Apply(ctx context.Context, p ApplyParams) (Outcome, error)
	Cursor(ctx context.Context, name string) (uint64, error)
	// ExpirePending marks unpaid invoices past their expiry as expired.
	ExpirePending(ctx context.Context, now time.Time) ([]Outcome, error)
}

// Notifier receives invoice status changes (Telegram bot, webhooks).
type Notifier interface {
	InvoiceChanged(ctx context.Context, o Outcome)
}

// Processor applies scanner events. It is idempotent: replaying an event changes nothing.
type Processor struct {
	Store    Store
	Required int
	Grace    time.Duration
	Cursor   string
	Notify   []Notifier
	Now      func() time.Time
}

func (p *Processor) now() time.Time {
	if p.Now != nil {
		return p.Now()
	}
	return time.Now()
}

func (p *Processor) emit(ctx context.Context, o Outcome) {
	if !o.Changed() {
		return
	}
	for _, n := range p.Notify {
		n.InvoiceChanged(ctx, o)
	}
}

// Handle processes one event. seq advances the durable cursor in the same transaction.
func (p *Processor) Handle(ctx context.Context, seq uint64, pay *ScannerPayment) error {
	o, err := p.Store.Apply(ctx, ApplyParams{Cursor: p.Cursor, Seq: seq, Payment: pay, Required: p.Required, Grace: p.Grace, Now: p.now()})
	if err != nil {
		return err
	}
	if pay != nil {
		slog.Info("payment processed", "payment", pay.ID, "matched", o.Matched, "invoice", o.InvoiceID, "status", o.NewStatus, "removed", pay.Removed)
	}
	p.emit(ctx, o)
	return nil
}

// Refresh re-applies payments without touching the cursor (confirmation counts grow over time).
func (p *Processor) Refresh(ctx context.Context, pays []*ScannerPayment) {
	for _, pay := range pays {
		o, err := p.Store.Apply(ctx, ApplyParams{Cursor: p.Cursor, Payment: pay, Required: p.Required, Grace: p.Grace, Now: p.now()})
		if err != nil {
			slog.Warn("refresh payment", "payment", pay.ID, "err", err)
			continue
		}
		p.emit(ctx, o)
	}
}

func (p *Processor) ExpireInvoices(ctx context.Context) error {
	outs, err := p.Store.ExpirePending(ctx, p.now())
	if err != nil {
		return err
	}
	for _, o := range outs {
		p.emit(ctx, o)
	}
	return nil
}
