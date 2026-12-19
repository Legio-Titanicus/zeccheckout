package payment

import (
	"testing"
	"time"
)

var (
	t0      = time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	expires = t0.Add(15 * time.Minute)
)

func in(status string, amount int64, now time.Time, ps ...Item) Input {
	return Input{Status: status, Amount: amount, ExpiresAt: expires, Payments: ps, Now: now, LateGrace: 2 * time.Minute}
}
func pay(z int64, st string, at time.Time) Item { return Item{Zatoshi: z, Status: st, DetectedAt: at} }

func TestEvaluate(t *testing.T) {
	early := t0.Add(time.Minute)
	cases := []struct {
		name string
		in   Input
		want string
		paid bool
	}{
		{"no payment before expiry", in(StatusPending, 1000, early), StatusPending, false},
		{"no payment after expiry", in(StatusPending, 1000, expires.Add(time.Second)), StatusExpired, false},
		{"cancelled and untouched", in(StatusCancelled, 1000, early), StatusCancelled, false},
		{"unmined full payment", in(StatusPending, 1000, early, pay(1000, PayDetected, early)), StatusDetected, false},
		{"mined, awaiting confirmations", in(StatusDetected, 1000, early, pay(1000, PayConfirming, early)), StatusConfirming, false},
		{"exact and confirmed", in(StatusConfirming, 1000, early, pay(1000, PayConfirmed, early)), StatusPaid, true},
		{"overpaid", in(StatusConfirming, 1000, early, pay(1500, PayConfirmed, early)), StatusOverpaid, true},
		{"underpaid", in(StatusPending, 1000, early, pay(400, PayConfirmed, early)), StatusUnderpaid, false},
		{"partial not yet confirmed is not underpaid", in(StatusPending, 1000, early, pay(400, PayConfirming, early)), StatusConfirming, false},
		{"two partials complete the invoice", in(StatusUnderpaid, 1000, early, pay(400, PayConfirmed, early), pay(600, PayConfirmed, early)), StatusPaid, true},
		{"partial confirmed + rest unconfirmed", in(StatusUnderpaid, 1000, early, pay(400, PayConfirmed, early), pay(600, PayDetected, early)), StatusDetected, false},
		{"removed payments do not count (reorg)", in(StatusPaid, 1000, early, pay(1000, PayRemoved, early)), StatusPending, false},
		{"reorg after expiry reopens as expired", in(StatusPaid, 1000, expires.Add(time.Hour), pay(1000, PayRemoved, early)), StatusExpired, false},
		{"paid then one payment reorged leaves underpaid", in(StatusPaid, 1000, early, pay(600, PayConfirmed, early), pay(400, PayRemoved, early)), StatusUnderpaid, false},
		{"within grace after expiry is still on time", in(StatusPending, 1000, expires.Add(time.Minute), pay(1000, PayConfirmed, expires.Add(time.Minute))), StatusPaid, true},
		{"late full payment needs review", in(StatusExpired, 1000, expires.Add(time.Hour), pay(1000, PayConfirmed, expires.Add(10*time.Minute))), StatusReviewRequired, false},
		{"late top-up of an on-time full payment is fine", in(StatusPaid, 1000, expires.Add(time.Hour), pay(1000, PayConfirmed, early), pay(100, PayConfirmed, expires.Add(10*time.Minute))), StatusOverpaid, true},
		{"payment for a cancelled invoice needs review", in(StatusCancelled, 1000, early, pay(1000, PayConfirmed, early)), StatusReviewRequired, false},
		{"partial before expiry stays visible after expiry", in(StatusUnderpaid, 1000, expires.Add(time.Hour), pay(400, PayConfirmed, early)), StatusUnderpaid, false},
	}
	for _, c := range cases {
		got := Evaluate(c.in)
		if got.Status != c.want || got.Paid != c.paid {
			t.Errorf("%s: got %s paid=%v, want %s paid=%v", c.name, got.Status, got.Paid, c.want, c.paid)
		}
	}
}

func TestAmountsAreIntegerSums(t *testing.T) {
	r := Evaluate(in(StatusPending, 3, t0.Add(time.Minute), pay(1, PayConfirmed, t0), pay(1, PayConfirming, t0), pay(7, PayRemoved, t0)))
	if r.Received != 2 || r.Confirmed != 1 {
		t.Fatalf("received=%d confirmed=%d", r.Received, r.Confirmed)
	}
}

func TestPaymentStatus(t *testing.T) {
	if PaymentStatus(true, 10, 9, 1) != PayRemoved || PaymentStatus(false, 0, 0, 1) != PayDetected ||
		PaymentStatus(false, 10, 2, 3) != PayConfirming || PaymentStatus(false, 10, 3, 3) != PayConfirmed {
		t.Fatal("payment status derivation")
	}
}
