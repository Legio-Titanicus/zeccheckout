// Package worker consumes the scanner event stream and keeps invoices, payments and rates up to date (ТЗ §19).
package worker

import (
	"context"
	"log/slog"
	"time"

	"github.com/zecpay/zecpay/backend/internal/merchant"
	"github.com/zecpay/zecpay/backend/internal/payment"
	"github.com/zecpay/zecpay/backend/internal/pricing"
	"github.com/zecpay/zecpay/backend/internal/zcash"
)

// WalletSync is the part of the repository the worker uses for wallet status and refresh.
type WalletSync interface {
	UpdateWalletSync(ctx context.Context, accountRef, status string, height int64) error
	ActiveWalletRefs(ctx context.Context) ([]string, error)
}

type Worker struct {
	Scanner   zcash.Scanner
	Processor *payment.Processor
	Wallets   WalletSync
	Pricing   *pricing.Service
	Hooks     []Hook // optional periodic jobs (webhook delivery)
	Cursor    string
}

// Hook is an extra periodic job.
type Hook interface {
	Tick(ctx context.Context)
}

func toScannerPayment(ev *zcash.PaymentEvent) *payment.ScannerPayment {
	p := ev.GetPayment()
	if p == nil {
		return nil
	}
	return &payment.ScannerPayment{
		ID: p.PaymentId, AccountRef: p.AccountRef, Address: p.Address, TxID: p.Txid, Pool: p.Pool, OutputIndex: p.OutputIndex,
		Zatoshi: int64(p.Zatoshi), BlockHeight: int64(p.BlockHeight), Confirmations: int(p.Confirmations),
		Removed: p.Removed || ev.Type == zcash.PaymentRemoved, DetectedAt: time.Unix(p.DetectedUnix, 0),
	}
}

// Run blocks until ctx is cancelled.
func (w *Worker) Run(ctx context.Context) {
	go w.stream(ctx)
	go w.every(ctx, 10*time.Second, func() {
		if err := w.Processor.ExpireInvoices(ctx); err != nil {
			slog.Warn("expire invoices", "err", err)
		}
		for _, h := range w.Hooks {
			h.Tick(ctx)
		}
	})
	go w.every(ctx, 30*time.Second, func() { w.refreshConfirmations(ctx) })
	go w.every(ctx, 0, func() { w.refreshRates(ctx) })
	<-ctx.Done()
}

func (w *Worker) every(ctx context.Context, d time.Duration, fn func()) {
	if d == 0 {
		d = 5 * time.Minute
	}
	fn()
	t := time.NewTicker(d)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			fn()
		}
	}
}

// stream consumes events from the durable cursor, reconnecting with backoff. Each event is persisted
// (together with the cursor) before the next one is read, so a crash never loses or repeats work visibly.
func (w *Worker) stream(ctx context.Context) {
	backoff := time.Second
	for ctx.Err() == nil {
		cursor, err := w.Processor.Store.Cursor(ctx, w.Cursor)
		if err != nil {
			slog.Error("read cursor", "err", err)
			sleep(ctx, backoff)
			continue
		}
		slog.Info("streaming scanner events", "after_seq", cursor)
		started := time.Now()
		err = w.Scanner.Stream(ctx, cursor, func(ev *zcash.PaymentEvent) error { return w.handle(ctx, ev) })
		if ctx.Err() != nil {
			return
		}
		slog.Warn("scanner stream ended", "err", err)
		if time.Since(started) > 30*time.Second {
			backoff = time.Second
		}
		sleep(ctx, backoff)
		backoff = min(backoff*2, 30*time.Second)
	}
}

func (w *Worker) handle(ctx context.Context, ev *zcash.PaymentEvent) error {
	if ev.Type == zcash.WalletSyncUpdated {
		if st := ev.GetWallet(); st != nil {
			status := "syncing"
			if st.State.String() == "WALLET_STATE_SYNCED" {
				status = "synced"
			}
			if err := w.Wallets.UpdateWalletSync(ctx, st.AccountRef, status, int64(st.SyncedHeight)); err != nil {
				return err
			}
		}
		return w.Processor.Handle(ctx, ev.Seq, nil)
	}
	return w.Processor.Handle(ctx, ev.Seq, toScannerPayment(ev))
}

func (w *Worker) refreshConfirmations(ctx context.Context) {
	refs, err := w.Wallets.ActiveWalletRefs(ctx)
	if err != nil {
		slog.Warn("list wallets", "err", err)
		return
	}
	cutoff := time.Now().Add(-48 * time.Hour).Unix()
	for _, ref := range refs {
		ps, err := w.Scanner.Payments(ctx, ref, 500)
		if err != nil {
			slog.Warn("scanner payments", "err", err)
			continue
		}
		var recent []*payment.ScannerPayment
		for _, p := range ps {
			if p.DetectedUnix >= cutoff {
				recent = append(recent, toScannerPayment(&zcash.PaymentEvent{Payment: p}))
			}
		}
		w.Processor.Refresh(ctx, recent)
	}
}

func (w *Worker) refreshRates(ctx context.Context) {
	for cur := range merchant.SupportedCurrencies {
		if _, err := w.Pricing.Refresh(ctx, cur); err != nil {
			slog.Debug("rate refresh", "currency", cur, "err", err)
		}
	}
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}
