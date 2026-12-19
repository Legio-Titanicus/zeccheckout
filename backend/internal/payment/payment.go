// Package payment reconciles scanner payments with invoices (ТЗ §9.6, §17).
package payment

import (
	"time"
)

// Invoice statuses.
const (
	StatusPending        = "pending"
	StatusDetected       = "detected"
	StatusConfirming     = "confirming"
	StatusPaid           = "paid"
	StatusUnderpaid      = "underpaid"
	StatusOverpaid       = "overpaid"
	StatusExpired        = "expired"
	StatusCancelled      = "cancelled"
	StatusReviewRequired = "review_required"
)

// Payment statuses.
const (
	PayDetected   = "detected"   // seen, not yet mined
	PayConfirming = "confirming" // mined, fewer confirmations than required
	PayConfirmed  = "confirmed"
	PayRemoved    = "removed" // dropped by a chain reorganisation
)

// PaymentStatus derives the status of one payment from scanner data.
func PaymentStatus(removed bool, blockHeight int64, confirmations, required int) string {
	switch {
	case removed:
		return PayRemoved
	case blockHeight <= 0:
		return PayDetected
	case confirmations >= required:
		return PayConfirmed
	default:
		return PayConfirming
	}
}

// Item is one payment as the evaluator sees it.
type Item struct {
	Zatoshi    int64
	Status     string
	DetectedAt time.Time
}

// Input is everything needed to decide an invoice's status. Pure data, no I/O.
type Input struct {
	Status    string // current invoice status
	Amount    int64  // expected zatoshi
	ExpiresAt time.Time
	Payments  []Item
	Now       time.Time
	// LateGrace tolerates scanner lag: a payment detected within this time after expiry is still on time.
	LateGrace time.Duration
}

// Result is the recalculated state.
type Result struct {
	Status    string
	Received  int64 // total of non-removed payments
	Confirmed int64 // total of confirmed payments
	Paid      bool  // the invoice reached a paid/overpaid state
}

// Evaluate recalculates the invoice status.
//
//   - no live payments: pending, or expired once past expires_at (a cancelled invoice stays cancelled);
//   - confirmed >= amount: paid (exact) or overpaid;
//   - the full amount has arrived but is not confirmed yet: detected (not mined) or confirming (mined);
//   - a partial amount: underpaid once part of it is confirmed, otherwise detected/confirming;
//   - money that arrived for a cancelled invoice, or only after the invoice had expired (beyond the
//     grace period) and did not complete it in time: review_required.
func Evaluate(in Input) Result {
	var res Result
	var unmined, mined int
	var onTimeConfirmed int64
	late := false
	for _, p := range in.Payments {
		if p.Status == PayRemoved {
			continue
		}
		res.Received += p.Zatoshi
		isLate := p.DetectedAt.After(in.ExpiresAt.Add(in.LateGrace))
		if isLate {
			late = true
		}
		switch p.Status {
		case PayConfirmed:
			res.Confirmed += p.Zatoshi
			if !isLate {
				onTimeConfirmed += p.Zatoshi
			}
		case PayDetected:
			unmined++
		default:
			mined++
		}
	}

	if res.Received == 0 {
		switch {
		case in.Status == StatusCancelled:
			res.Status = StatusCancelled
		case in.Now.After(in.ExpiresAt):
			res.Status = StatusExpired
		default:
			res.Status = StatusPending
		}
		return res
	}
	if in.Status == StatusCancelled {
		res.Status = StatusReviewRequired
		return res
	}
	// Late money that the on-time payments did not already cover needs a human decision.
	if late && onTimeConfirmed < in.Amount {
		res.Status = StatusReviewRequired
		return res
	}
	switch {
	case res.Confirmed >= in.Amount && res.Confirmed > in.Amount:
		res.Status, res.Paid = StatusOverpaid, true
	case res.Confirmed >= in.Amount:
		res.Status, res.Paid = StatusPaid, true
	case res.Received >= in.Amount:
		res.Status = confirmingOrDetected(unmined, mined)
	case res.Confirmed > 0:
		res.Status = StatusUnderpaid
	default:
		res.Status = confirmingOrDetected(unmined, mined)
	}
	return res
}

func confirmingOrDetected(unmined, mined int) string {
	if mined > 0 {
		return StatusConfirming
	}
	return StatusDetected
}
