package repository_test

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/shopspring/decimal"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/auth"
	"github.com/zecpay/zecpay/backend/internal/database"
	"github.com/zecpay/zecpay/backend/internal/invoice"
	"github.com/zecpay/zecpay/backend/internal/merchant"
	"github.com/zecpay/zecpay/backend/internal/payment"
	"github.com/zecpay/zecpay/backend/internal/pricing"
	"github.com/zecpay/zecpay/backend/internal/product"
	"github.com/zecpay/zecpay/backend/internal/repository"
	"github.com/zecpay/zecpay/backend/internal/zcash"
)

type fakeScanner struct {
	zcash.Scanner
	n int
}

func (f *fakeScanner) ReceivingAddress(_ context.Context, ref, reference string) (string, string, error) {
	f.n++
	return "utest1addr" + reference, "div", nil
}
func (f *fakeScanner) RegisterWallet(context.Context, string, string, uint32) (*zcash.WalletStatus, error) {
	return &zcash.WalletStatus{}, nil
}

func setup(t *testing.T) (*repository.Postgres, context.Context) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := database.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "DROP SCHEMA public CASCADE; CREATE SCHEMA public"); err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(ctx, pool); err != nil { // idempotent
		t.Fatal(err)
	}
	return repository.New(pool), ctx
}

func TestEndToEndDomainOnPostgres(t *testing.T) {
	pg, ctx := setup(t)

	// --- accounts and isolation
	au := auth.NewService(pg, nil, time.Hour)
	_ = au
	a, err := pg.CreateAccount(ctx, auth.NewAccount{Email: "a@shop.kz", PasswordHash: "h", Name: "A", BusinessName: "Shop A"})
	if err != nil {
		t.Fatal(err)
	}
	b, _ := pg.CreateAccount(ctx, auth.NewAccount{Email: "b@shop.kz", PasswordHash: "h", Name: "B", BusinessName: "Shop B"})
	if _, err := pg.CreateAccount(ctx, auth.NewAccount{Email: "a@shop.kz", PasswordHash: "h", Name: "A", BusinessName: "X"}); !errors.Is(err, auth.ErrEmailTaken) {
		t.Fatalf("duplicate email: %v", err)
	}
	ma, _ := pg.Memberships(ctx, a.ID)
	mb, _ := pg.Memberships(ctx, b.ID)
	if len(ma) != 1 || ma[0].Role != merchant.Owner || ma[0].MerchantID == mb[0].MerchantID {
		t.Fatalf("memberships: %+v %+v", ma, mb)
	}
	if _, err := pg.Role(ctx, a.ID, mb[0].MerchantID); err == nil {
		t.Fatal("user A must not have a role in merchant B")
	}
	mA, mB := ma[0].MerchantID, mb[0].MerchantID

	// --- sessions: rotation race (only one wins) and revocation
	s1, _ := pg.CreateSession(ctx, a.ID, "h1", time.Now().Add(time.Hour), "ua", "203.0.113.5")
	if _, err := pg.RotateSession(ctx, s1.ID, a.ID, "h2", time.Now().Add(time.Hour), "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := pg.RotateSession(ctx, s1.ID, a.ID, "h3", time.Now().Add(time.Hour), "", ""); !errors.Is(err, auth.ErrSessionRevoked) {
		t.Fatalf("second rotation of the same session must fail: %v", err)
	}
	if ok, _ := pg.SessionActive(ctx, s1.ID); ok {
		t.Fatal("rotated session must be inactive")
	}

	// --- products
	ps := product.Service{Store: repository.Products{Postgres: pg}}
	cap, err := ps.Create(ctx, mA, product.Input{Name: "Cappuccino", Price: "25000", Currency: "kzt"})
	if err != nil || cap.Price.StringFixed(2) != "25000.00" || cap.Currency != "KZT" {
		t.Fatalf("product: %+v %v", cap, err)
	}
	if _, err := ps.Create(ctx, mA, product.Input{Name: "Bad", Price: "1.234", Currency: "KZT"}); err == nil {
		t.Fatal("3 decimals must be rejected")
	}
	if _, err := ps.Get(ctx, mB, cap.ID); apperr.KindOf(err) != apperr.NotFound {
		t.Fatalf("merchant B must not see A's product: %v", err)
	}
	if list, total, _ := ps.List(ctx, mA, product.Filter{Query: "capp"}); total != 1 || len(list) != 1 {
		t.Fatalf("search: %d", total)
	}

	// --- wallet + invoice
	ws := &zcash.WalletService{Store: pg, Scanner: &fakeScanner{}, Network: "testnet"}
	if _, err := ws.Connect(ctx, mA, "uviewtest1abc", false, 0); err == nil {
		t.Fatal("connect without consent must fail")
	}
	if _, err := ws.Connect(ctx, mA, "word word word", true, 0); err == nil {
		t.Fatal("a seed phrase must be refused")
	}
	w, err := ws.Connect(ctx, mA, "uviewtest1abc", true, 0)
	if err != nil || w.Status == "" {
		t.Fatalf("connect: %+v %v", w, err)
	}
	if _, err := ws.Connect(ctx, mA, "uviewtest1abc", true, 0); apperr.KindOf(err) != apperr.Conflict {
		t.Fatalf("second connect: %v", err)
	}

	prices := &pricing.Service{Store: pg, Provider: pricing.Fixed{Currency: "KZT", Price: decimal.RequireFromString("1000000")}, TTL: 15 * time.Minute}
	inv := &invoice.Service{Store: repository.Invoices{Postgres: pg}, Products: repository.Products{Postgres: pg}, Merchants: pg, Pricing: prices,
		Wallets: pg, Scanner: &fakeScanner{}, Network: "testnet", TTL: 15 * time.Minute, Required: 1}

	in := invoice.CreateInput{Items: []invoice.ItemInput{{ProductID: cap.ID, Quantity: 2}}}
	i1, err := inv.Create(ctx, mA, in, "key-1")
	if err != nil {
		t.Fatal(err)
	}
	if i1.AmountZatoshi != 5_000_000 || i1.TotalFiat.StringFixed(2) != "50000.00" || i1.Status != "pending" || len(i1.Items) != 1 {
		t.Fatalf("invoice: %+v", i1)
	}
	again, err := inv.Create(ctx, mA, in, "key-1")
	if err != nil || again.ID != i1.ID {
		t.Fatalf("idempotent replay must return the same invoice: %v", err)
	}
	if _, err := inv.Create(ctx, mA, invoice.CreateInput{Items: []invoice.ItemInput{{ProductID: cap.ID, Quantity: 3}}}, "key-1"); err == nil {
		t.Fatal("same key with a different body must fail")
	}
	if _, err := inv.Create(ctx, mB, in, ""); err == nil {
		t.Fatal("merchant B has no wallet / must not use A's product")
	}
	if _, err := inv.Get(ctx, mB, i1.ID); apperr.KindOf(err) != apperr.NotFound {
		t.Fatalf("merchant B must not read A's invoice: %v", err)
	}
	// Product edits must not change history.
	newPrice := "99999"
	if _, err := ps.Update(ctx, mA, cap.ID, product.Patch{Price: &newPrice}); err != nil {
		t.Fatal(err)
	}
	if h, _ := inv.Get(ctx, mA, i1.ID); h.Items[0].UnitPrice.StringFixed(2) != "25000.00" {
		t.Fatalf("history changed: %v", h.Items[0].UnitPrice)
	}
	pub, err := inv.Public(ctx, i1.PublicToken)
	if err != nil || pub.MerchantName != "Shop A" || pub.AmountZEC != "0.05" {
		t.Fatalf("public: %+v %v", pub, err)
	}

	// --- payments: partial, replay, completion, reorg
	proc := &payment.Processor{Store: pg, Required: 1, Grace: 2 * time.Minute, Cursor: "scanner"}
	pay := func(id string, zat int64, block int64, conf int, removed bool) *payment.ScannerPayment {
		return &payment.ScannerPayment{ID: id, AccountRef: w.ScannerAccountID, Address: i1.ReceivingAddress, TxID: "tx" + id, Pool: "orchard", Zatoshi: zat, BlockHeight: block, Confirmations: conf, Removed: removed, DetectedAt: time.Now()}
	}
	status := func() string { v, _ := inv.Get(ctx, mA, i1.ID); return v.Status }

	if err := proc.Handle(ctx, 1, pay("p1", 2_000_000, 100, 1, false)); err != nil {
		t.Fatal(err)
	}
	if s := status(); s != "underpaid" {
		t.Fatalf("after partial: %s", s)
	}
	if err := proc.Handle(ctx, 1, pay("p1", 2_000_000, 100, 1, false)); err != nil { // replay
		t.Fatal(err)
	}
	if v, _ := inv.Get(ctx, mA, i1.ID); v.ReceivedZatoshi != 2_000_000 {
		t.Fatalf("replay must not double count: %d", v.ReceivedZatoshi)
	}
	if err := proc.Handle(ctx, 2, pay("p2", 3_000_000, 101, 1, false)); err != nil {
		t.Fatal(err)
	}
	if v, _ := inv.Get(ctx, mA, i1.ID); v.Status != "paid" || v.PaidAt == nil || v.ReceivedZatoshi != 5_000_000 {
		t.Fatalf("after completion: %+v", v)
	}
	if seq, _ := pg.Cursor(ctx, "scanner"); seq != 2 {
		t.Fatalf("cursor: %d", seq)
	}
	if err := proc.Handle(ctx, 3, pay("p2", 3_000_000, 0, 0, true)); err != nil { // reorg removes p2
		t.Fatal(err)
	}
	if v, _ := inv.Get(ctx, mA, i1.ID); v.Status != "underpaid" || v.PaidAt != nil {
		t.Fatalf("a reorged payment must not leave a false paid state: %+v", v)
	}
	// A payment to an unknown address is recorded but matches nothing.
	stray := pay("p9", 777, 120, 1, false)
	stray.Address = "utest1unknown"
	if err := proc.Handle(ctx, 4, stray); err != nil {
		t.Fatal(err)
	}
	// Other merchant's wallet cannot settle A's invoice through address collision.
	foreign := pay("p10", 5_000_000, 121, 1, false)
	foreign.AccountRef = "not-a-known-wallet"
	if err := proc.Handle(ctx, 5, foreign); err != nil {
		t.Fatal(err)
	}
	if v, _ := inv.Get(ctx, mA, i1.ID); v.ReceivedZatoshi != 2_000_000 {
		t.Fatalf("foreign payment leaked into the invoice: %d", v.ReceivedZatoshi)
	}

	// --- cancel and expiry
	i2, _ := inv.Create(ctx, mA, invoice.CreateInput{Items: []invoice.ItemInput{{Name: "Tea", UnitPrice: "1000", Quantity: 1}}, ExpiresInSeconds: 60}, "")
	if c, err := inv.Cancel(ctx, mA, i2.ID); err != nil || c.Status != "cancelled" {
		t.Fatalf("cancel: %+v %v", c, err)
	}
	if _, err := inv.Cancel(ctx, mA, i1.ID); apperr.KindOf(err) != apperr.Conflict {
		t.Fatalf("cancelling a partially paid invoice must conflict: %v", err)
	}
	i3, _ := inv.Create(ctx, mA, invoice.CreateInput{Items: []invoice.ItemInput{{Name: "Tea", UnitPrice: "1000", Quantity: 1}}, ExpiresInSeconds: 60}, "")
	outs, err := pg.ExpirePending(ctx, time.Now().Add(2*time.Minute))
	if err != nil || len(outs) != 1 || outs[0].InvoiceID != i3.ID {
		t.Fatalf("expire: %+v %v", outs, err)
	}
	if list, total, _ := inv.List(ctx, mA, invoice.Filter{Status: "expired"}); total != 1 || len(list) != 1 {
		t.Fatalf("filter by status: %d", total)
	}
}
