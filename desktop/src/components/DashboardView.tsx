import {
  CheckCircle2,
  Plus,
  ReceiptText,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { amount, fmtDate, fmtFiat, shortId } from "@/lib/format";
import type { Invoice, PaymentRow, Summary, Wallet as WalletType } from "@/lib/types";
import { CopyButton, Empty, PageHeader, Status } from "./ui";
import { WalletState } from "./WalletState";

// Mirrors web/app/dashboard/page.tsx layout exactly
export function DashboardView({
  summary: s,
  wallet: w,
  invoices,
  payments,
  onNewInvoice,
  onOpenInvoice,
  onNavigate,
}: {
  summary: Summary | null;
  wallet: WalletType | null;
  invoices: Invoice[];
  payments: PaymentRow[];
  onNewInvoice: () => void;
  onOpenInvoice: (id: string) => void;
  onNavigate: (tab: "invoices" | "products" | "settings", sub?: string) => void;
}) {
  const ready = w?.status === "synced";
  const started = Boolean(s && s.total_invoices > 0);
  const first = invoices.find((i) => i.status === "pending");

  return (
    <>
      <PageHeader title="Overview">
        <button type="button" className="btn" onClick={onNewInvoice}>
          <Plus />
          New invoice
        </button>
      </PageHeader>

      {s && (!started || !ready || (!s.paid_invoices && first)) && (
        <section className="panel pad stack">
          <h2>
            {!ready
              ? "Set up your wallet"
              : !started
                ? "Your first invoice starts here"
                : "Share your checkout link"}
          </h2>
          <div className="steps">
            <button
              type="button"
              onClick={() => onNavigate("settings", "wallet")}
              style={{ border: 0, textAlign: "left", background: "var(--tint)", color: "var(--wine)", fontWeight: 600 }}
            >
              {ready ? <CheckCircle2 /> : <Wallet />}
              {ready
                ? "Wallet synced"
                : w?.status === "syncing"
                  ? "Check wallet sync"
                  : "Connect wallet"}
            </button>
            {started ? (
              <button
                type="button"
                onClick={() => onNavigate("invoices")}
                style={{ border: 0, textAlign: "left", background: "var(--tint)", color: "var(--wine)", fontWeight: 600 }}
              >
                <CheckCircle2 />
                Invoices created
              </button>
            ) : ready ? (
              <button
                type="button"
                onClick={onNewInvoice}
                style={{ border: 0, textAlign: "left", background: "var(--tint)", color: "var(--wine)", fontWeight: 600 }}
              >
                <ReceiptText />
                Create invoice
              </button>
            ) : (
              <span>
                <ReceiptText />
                Create invoice
              </span>
            )}
            {first ? (
              <button
                type="button"
                onClick={() => onOpenInvoice(first.id)}
                style={{ border: 0, textAlign: "left", background: "var(--tint)", color: "var(--wine)", fontWeight: 600 }}
              >
                Open pending invoice
              </button>
            ) : (
              <span>
                {s.paid_invoices > 0 ? <CheckCircle2 /> : <ShieldCheck />}Accept
                payment
              </span>
            )}
          </div>
        </section>
      )}

      {s && (
        <section className="metrics">
          <div className="featured">
            <span>Total sales</span>
            <strong>
              {amount(s.total_sales_fiat)} <em>{s.currency}</em>
            </strong>
            <small>Paid invoices</small>
          </div>
          <div>
            <span>Received</span>
            <strong>{s.total_received_zec}</strong>
            <small>ZEC</small>
          </div>
          <button type="button" onClick={() => onNavigate("invoices")}>
            <span>Invoices</span>
            <strong>{s.total_invoices}</strong>
            <small>
              {s.paid_invoices} paid · {s.pending_invoices} pending
            </small>
          </button>
          <button type="button" onClick={() => onNavigate("invoices")}>
            <span>Needs review</span>
            <strong>{s.review_required}</strong>
            <small>Review queue</small>
          </button>
        </section>
      )}

      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Recent invoices</h2>
            <button
              type="button"
              className="row-link"
              onClick={() => onNavigate("invoices")}
            >
              View all
            </button>
          </div>
          {invoices.length ? (
            <div className="records">
              <table>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Link</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.slice(0, 5).map((inv) => (
                    <tr key={inv.id}>
                      <td>
                        <button
                          type="button"
                          className="table-link"
                          onClick={() => onOpenInvoice(inv.id)}
                        >
                          {inv.external_reference || "#" + shortId(inv.id)}
                        </button>
                        <small>{fmtDate(inv.created_at)}</small>
                      </td>
                      <td>
                        <b>{fmtFiat(inv.total_fiat, inv.currency)}</b>
                        <small>{inv.amount_zec} ZEC</small>
                      </td>
                      <td>
                        <Status status={inv.status} />
                      </td>
                      <td>
                        <div className="actions">
                          <CopyButton
                            small
                            label="Copy checkout link"
                            value={inv.checkout_url}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>Invoices will appear here once created.</Empty>
          )}
        </section>

        <section className="panel pad stack">
          <WalletState wallet={w} />
          {w && w.status !== "disconnected" && (
            <button
              type="button"
              className="btn secondary"
              onClick={() => onNavigate("settings", "wallet")}
            >
              Wallet settings
            </button>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>Recent payments</h2>
        </div>
        {payments.length ? (
          <div className="records">
            <table>
              <thead>
                <tr>
                  <th>Transaction</th>
                  <th>Amount</th>
                  <th>Invoice</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="inline">
                        <code>{shortId(p.transaction_id)}…</code>
                        <CopyButton
                          value={p.transaction_id}
                          label="Copy transaction ID"
                          small
                        />
                      </div>
                      <small>{fmtDate(p.detected_at)}</small>
                    </td>
                    <td>
                      <b>{p.amount_zec} ZEC</b>
                    </td>
                    <td>
                      {p.invoice_id ? (
                        <button
                          type="button"
                          className="table-link"
                          onClick={() => onOpenInvoice(p.invoice_id!)}
                        >
                          #{shortId(p.invoice_id)}
                        </button>
                      ) : (
                        "Unmatched"
                      )}
                    </td>
                    <td>
                      <Status status={p.status} />
                      <small>{p.confirmations} confirmations</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No payments detected yet.</Empty>
        )}
      </section>
    </>
  );
}
