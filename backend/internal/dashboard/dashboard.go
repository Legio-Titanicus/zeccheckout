// Package dashboard produces the merchant statistics shown on the dashboard (ТЗ §18.4).
package dashboard

import (
	"context"
	"time"
)

type Summary struct {
	Currency        string `json:"currency"`
	TotalInvoices   int    `json:"total_invoices"`
	PaidInvoices    int    `json:"paid_invoices"`
	PendingInvoices int    `json:"pending_invoices"`
	TotalSalesFiat  string `json:"total_sales_fiat"`
	TotalReceived   string `json:"total_received_zec"`
	ReviewRequired  int    `json:"review_required"`
}

type PaymentRow struct {
	ID            string    `json:"id"`
	InvoiceID     *string   `json:"invoice_id"`
	TransactionID string    `json:"transaction_id"`
	Pool          string    `json:"pool"`
	AmountZEC     string    `json:"amount_zec"`
	Confirmations int       `json:"confirmations"`
	Status        string    `json:"status"`
	DetectedAt    time.Time `json:"detected_at"`
}

type Store interface {
	Summary(ctx context.Context, merchantID, currency string) (Summary, error)
	RecentPayments(ctx context.Context, merchantID string, limit int) ([]PaymentRow, error)
}
