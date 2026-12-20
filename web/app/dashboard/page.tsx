"use client";
import Link from "next/link";
import {
  ArrowUpRight,
  ArrowDownLeft,
  ReceiptText,
  ShieldCheck,
  Wallet,
  CheckCircle2,
  ArrowRight,
  CircleAlert,
} from "lucide-react";
import { useLive } from "@/lib/live";
import { useSession } from "@/lib/session";
import { api } from "@/lib/api";
import { fmtDate, amount, shortId } from "@/lib/format";
import {
  Status,
  Feedback,
  Empty,
  PageHeader,
  NewInvoice,
  CopyButton,
} from "@/components/ui";
import { InvoiceTable } from "@/components/Invoices";
import { WalletState } from "@/components/WalletState";
import { LocalHome } from "@/components/LocalHome";
export default function Page() {
  return useSession().network === "local" ? <LocalHome /> : <Overview />;
}
function Overview() {
  const stats = useLive(api.summary, 8000),
    bills = useLive(api.recentInvoices, 8000),
    payments = useLive(api.recentPayments, 8000);
  const { invoice, admin } = useSession(),
    s = stats.data?.summary,
    w = stats.data?.wallet;
  const ready = w?.status === "synced",
    started = s && s.total_invoices > 0;
  const first = bills.data?.items.find((i) => i.status === "pending");
  return (
    <>
      <PageHeader title="Overview">
        {invoice && ready && <NewInvoice />}
      </PageHeader>
      <Feedback state={stats} />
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
            <Link href="/settings/wallet">
              {ready ? <CheckCircle2 /> : <Wallet />}
              {ready
                ? "Wallet synced"
                : w?.status === "syncing"
                  ? "Check wallet sync"
                  : admin
                    ? "Connect wallet"
                    : "Wallet settings"}
            </Link>
            {started ? (
              <Link href="/invoices">
                <CheckCircle2 />
                Invoices created
              </Link>
            ) : ready && invoice ? (
              <Link href="/invoices/create">
                <ReceiptText />
                Create invoice
              </Link>
            ) : (
              <span>
                <ReceiptText />
                Create invoice
              </span>
            )}
            {first ? (
              <Link href={"/invoices/" + first.id}>
                <ArrowUpRight />
                Open pending invoice
              </Link>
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
            <span>
              <ArrowUpRight />
              Total sales
            </span>
            <strong>
              {amount(s.total_sales_fiat)} <em>{s.currency}</em>
            </strong>
            <small>Paid invoices in {s.currency}</small>
          </div>
          <div>
            <span>
              <ArrowDownLeft />
              Received ZEC
            </span>
            <strong>{s.total_received_zec}</strong>
            <small>ZEC received</small>
          </div>
          <Link href="/invoices">
            <span>
              <ReceiptText />
              Invoices
            </span>
            <strong>{s.total_invoices}</strong>
            <small>
              {s.paid_invoices} paid · {s.pending_invoices} pending
            </small>
          </Link>
          <Link href="/invoices?status=review_required">
            <span>
              <CircleAlert />
              Needs review
            </span>
            <strong>{s.review_required}</strong>
            <small>
              View invoices <ArrowRight />
            </small>
          </Link>
        </section>
      )}
      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Recent invoices</h2>
            <Link href="/invoices" className="inline">
              View all
              <ArrowRight />
            </Link>
          </div>
          <Feedback state={bills} />
          {bills.data &&
            (bills.data.items.length ? (
              <InvoiceTable
                items={bills.data.items.slice(0, 5)}
                refresh={bills.refresh}
                compact
              />
            ) : (
              <Empty>Invoices will appear here once created.</Empty>
            ))}
        </section>
        {stats.data && (
          <section className="panel pad stack">
            <WalletState wallet={w} />
            {w && w.status !== "disconnected" && (
              <Link className="btn secondary" href="/settings/wallet">
                Wallet settings
                <ArrowUpRight />
              </Link>
            )}
          </section>
        )}
      </div>
      <section className="panel">
        <div className="panel-head">
          <h2>Recent payments</h2>
        </div>
        <Feedback state={payments} />
        {payments.data &&
          (payments.data.items.length ? (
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
                  {payments.data.items.map((p) => (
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
                        <small>{p.pool}</small>
                      </td>
                      <td>
                        {p.invoice_id ? (
                          <Link href={"/invoices/" + p.invoice_id}>
                            #{shortId(p.invoice_id)}
                          </Link>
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
          ))}
      </section>
    </>
  );
}
