import {
  CheckCircle2,
  Plus,
  ReceiptText,
  ShieldCheck,
  Wallet as WalletIcon,
  ArrowUpRight,
} from "lucide-react";
import { amount, fmtDate, fmtFiat, shortId } from "@/lib/format";
import type { Invoice, PaymentRow, Summary, Wallet } from "@/lib/types";
import { CopyButton, EmptyState, StatusPill } from "./ui";

export function DashboardView({
  summary,
  wallet,
  invoices,
  payments,
  onNewInvoice,
  onOpenInvoice,
  onNavigate,
}: {
  summary: Summary | null;
  wallet: Wallet | null;
  invoices: Invoice[];
  payments: PaymentRow[];
  onNewInvoice: () => void;
  onOpenInvoice: (id: string) => void;
  onNavigate: (tab: "invoices" | "products" | "settings", sub?: string) => void;
}) {
  const walletReady = wallet?.status === "synced";
  const started = (summary?.total_invoices ?? 0) > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-head text-2xl font-bold text-[#1b2231]">
            Overview
          </h1>
          <p className="text-[13.5px] text-[#596476]">
            Monitor shielded ZEC settlements, invoice states, and viewing key
            status.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onNewInvoice}>
          <Plus className="h-4 w-4" />
          New invoice
        </button>
      </div>

      {/* Onboarding steps */}
      {(!walletReady || !started) && (
        <section className="panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              {!walletReady ? "Connect your view-only wallet" : "Ready for your first invoice"}
            </h2>
            <span className="text-xs font-medium text-[#596476]">
              Quick setup
            </span>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => onNavigate("settings", "wallet")}
              className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                walletReady
                  ? "border-[#b7e4cc] bg-[#def5e9]/50 text-[#146646]"
                  : "border-[#e4e2df] bg-[#f8f6f2] hover:border-[#c8c4be]"
              }`}
            >
              {walletReady ? (
                <CheckCircle2 className="h-5 w-5 shrink-0" />
              ) : (
                <WalletIcon className="h-5 w-5 shrink-0 text-[#903e57]" />
              )}
              <div>
                <div className="text-sm font-semibold">
                  {walletReady ? "UFVK validated" : "Connect UFVK"}
                </div>
                <div className="text-xs opacity-75">View-only access</div>
              </div>
            </button>

            <button
              type="button"
              onClick={onNewInvoice}
              className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                started
                  ? "border-[#b7e4cc] bg-[#def5e9]/50 text-[#146646]"
                  : "border-[#e4e2df] bg-[#f8f6f2] hover:border-[#c8c4be]"
              }`}
            >
              {started ? (
                <CheckCircle2 className="h-5 w-5 shrink-0" />
              ) : (
                <ReceiptText className="h-5 w-5 shrink-0 text-[#903e57]" />
              )}
              <div>
                <div className="text-sm font-semibold">
                  {started ? "Invoices created" : "Create invoice"}
                </div>
                <div className="text-xs opacity-75">ZIP-321 URI &amp; QR</div>
              </div>
            </button>

            <div className="flex items-center gap-3 rounded-xl border border-[#e4e2df] bg-[#f8f6f2] p-3.5">
              <ShieldCheck className="h-5 w-5 shrink-0 text-[#596476]" />
              <div>
                <div className="text-sm font-semibold text-[#1b2231]">
                  Track confirmations
                </div>
                <div className="text-xs text-[#596476]">
                  State machine verified
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* KPI Metrics */}
      <section className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-[#131b29] p-5 text-white shadow-sm">
          <div className="text-xs font-medium text-[#c1c9d7]">Total sales</div>
          <div className="mt-2 font-head text-2xl font-bold tracking-tight">
            {summary ? amount(summary.total_sales_fiat) : "0.00"}{" "}
            <span className="text-sm font-semibold text-[#efadbb]">
              {summary?.currency ?? "KZT"}
            </span>
          </div>
          <div className="mt-1 text-xs text-[#9aa5b8]">Paid invoices</div>
        </div>

        <div className="panel p-5">
          <div className="text-xs font-medium text-[#596476]">Received ZEC</div>
          <div className="mt-2 font-head text-2xl font-bold text-[#1b2231]">
            {summary?.total_received_zec ?? "0"}
          </div>
          <div className="mt-1 text-xs text-[#596476]">Shielded zatoshi total</div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate("invoices")}
          className="panel p-5 text-left transition hover:border-[#c8c4be]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#596476]">
            <span>Invoices</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </div>
          <div className="mt-2 font-head text-2xl font-bold text-[#1b2231]">
            {summary?.total_invoices ?? 0}
          </div>
          <div className="mt-1 text-xs text-[#596476]">
            {summary?.paid_invoices ?? 0} paid · {summary?.pending_invoices ?? 0}{" "}
            pending
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("invoices")}
          className="panel p-5 text-left transition hover:border-[#c8c4be]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#596476]">
            <span>Needs review</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </div>
          <div className="mt-2 font-head text-2xl font-bold text-[#903e57]">
            {summary?.review_required ?? 0}
          </div>
          <div className="mt-1 text-xs text-[#596476]">
            Late or cancelled payments
          </div>
        </button>
      </section>

      {/* Main grid */}
      <div className="grid lg:grid-cols-[1.6fr_1fr] gap-5">
        <section className="panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#e4e2df] px-5 py-4">
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              Recent invoices
            </h2>
            <button
              type="button"
              onClick={() => onNavigate("invoices")}
              className="text-xs font-semibold text-[#903e57] hover:underline"
            >
              View all
            </button>
          </div>
          {invoices.length === 0 ? (
            <EmptyState
              icon={<ReceiptText className="h-5 w-5" />}
              title="No invoices yet"
              description="Create your first invoice to lock a fiat-to-ZEC rate and generate a ZIP-321 QR code."
              action={
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={onNewInvoice}
                >
                  Create invoice
                </button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#e4e2df] bg-[#f8f6f2] text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
                  <tr>
                    <th className="px-5 py-2.5">Reference</th>
                    <th className="px-4 py-2.5">Amount</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-5 py-2.5 text-right">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#efede9]">
                  {invoices.slice(0, 6).map((inv) => (
                    <tr
                      key={inv.id}
                      onClick={() => onOpenInvoice(inv.id)}
                      className="cursor-pointer transition hover:bg-[#faf9f6]"
                    >
                      <td className="px-5 py-3">
                        <div className="font-semibold text-[#1b2231]">
                          {inv.external_reference || `#${shortId(inv.id)}`}
                        </div>
                        <div className="text-xs text-[#596476]">
                          {inv.items.length} item{inv.items.length === 1 ? "" : "s"}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#1b2231]">
                          {fmtFiat(inv.total_fiat, inv.currency)}
                        </div>
                        <div className="text-xs text-[#596476]">
                          {inv.amount_zec} ZEC
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill status={inv.status} />
                      </td>
                      <td className="px-5 py-3 text-right text-xs text-[#596476]">
                        {fmtDate(inv.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-head text-base font-bold text-[#1b2231]">
                Viewing key wallet
              </h2>
              {wallet && <StatusPill status={wallet.status} />}
            </div>
            {wallet && wallet.status !== "disconnected" ? (
              <dl className="space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#596476]">Network</dt>
                  <dd className="font-semibold uppercase text-[#1b2231]">
                    {wallet.network}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#596476]">Provider</dt>
                  <dd className="font-medium text-[#1b2231]">{wallet.provider}</dd>
                </div>
                {wallet.key_fingerprint && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#596476]">Fingerprint</dt>
                    <dd className="font-mono font-semibold text-[#1b2231]">
                      {wallet.key_fingerprint}
                    </dd>
                  </div>
                )}
                {wallet.birthday_height !== null && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#596476]">Birthday height</dt>
                    <dd className="font-mono text-[#1b2231]">
                      {wallet.birthday_height.toLocaleString()}
                    </dd>
                  </div>
                )}
              </dl>
            ) : (
              <p className="text-[13px] text-[#596476]">
                No UFVK connected yet. Connect a view-only key to validate it
                against the selected Zcash network or attach a remote scanner.
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn btn-secondary w-full"
            onClick={() => onNavigate("settings", "wallet")}
          >
            <WalletIcon className="h-4 w-4" />
            Manage wallet
          </button>
        </section>
      </div>

      {/* Recent payments */}
      <section className="panel overflow-hidden">
        <div className="border-b border-[#e4e2df] px-5 py-4">
          <h2 className="font-head text-base font-bold text-[#1b2231]">
            Recent payments
          </h2>
        </div>
        {payments.length === 0 ? (
          <div className="px-5 py-8 text-center text-[13px] text-[#596476]">
            No payment events recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#e4e2df] bg-[#f8f6f2] text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
                <tr>
                  <th className="px-5 py-2.5">Transaction</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5">Invoice</th>
                  <th className="px-5 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efede9]">
                {payments.slice(0, 8).map((p) => (
                  <tr key={p.id}>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <code className="text-xs font-medium text-[#1b2231]">
                          {shortId(p.transaction_id)}…
                        </code>
                        <CopyButton value={p.transaction_id} label="Copy" small />
                      </div>
                      <div className="text-xs text-[#596476]">
                        {fmtDate(p.detected_at)}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#1b2231]">
                        {p.amount_zec} ZEC
                      </div>
                      <div className="text-xs uppercase text-[#596476]">
                        {p.pool}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {p.invoice_id ? (
                        <button
                          type="button"
                          onClick={() => onOpenInvoice(p.invoice_id!)}
                          className="font-mono text-xs font-semibold text-[#903e57] hover:underline"
                        >
                          #{shortId(p.invoice_id)}
                        </button>
                      ) : (
                        <span className="text-xs text-[#596476]">Unmatched</span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <StatusPill status={p.status} />
                      <div className="text-xs text-[#596476]">
                        {p.confirmations} confirmation
                        {p.confirmations === 1 ? "" : "s"}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
