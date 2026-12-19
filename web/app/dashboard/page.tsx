"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmtDate, fmtFiat } from "@/lib/format";
import type { Invoice, PaymentRow, Summary, Wallet } from "@/lib/types";
import { Alert, Empty, PageHeader, StatusPill } from "@/components/ui";

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="card-flat"><div className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</div><div className="mt-1 text-2xl font-bold text-ink">{value}</div>{sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}</div>;
}

export default function Dashboard() {
  const [sum, setSum] = useState<Summary>(); const [wallet, setWallet] = useState<Wallet>();
  const [inv, setInv] = useState<Invoice[]>([]); const [pay, setPay] = useState<PaymentRow[]>([]); const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const [s, i, p] = await Promise.all([api.summary(), api.recentInvoices(), api.recentPayments()]);
        if (!live) return; setSum(s.summary); setWallet(s.wallet); setInv(i.items); setPay(p.items); setErr("");
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : "Failed to load"); }
    };
    void load(); const t = setInterval(load, 5000);
    return () => { live = false; clearInterval(t); };
  }, []);

  return (
    <>
      <PageHeader title="Dashboard" sub="Sales and payments at a glance." action={<Link href="/invoices/create" className="btn">New invoice</Link>} />
      {err && <div className="mb-4"><Alert>{err}</Alert></div>}
      {!wallet && sum && <div className="mb-4"><Alert kind="warn">No wallet connected yet — <Link href="/settings/wallet">connect your viewing key</Link> to start accepting payments.</Alert></div>}
      {wallet && wallet.status !== "synced" && <div className="mb-4"><Alert kind="warn">Wallet is {wallet.status}{wallet.last_sync_height ? ` (block ${wallet.last_sync_height}${wallet.chain_tip ? ` of ${wallet.chain_tip}` : ""})` : ""}. New payments appear once it has caught up.</Alert></div>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Total sales" value={sum ? fmtFiat(sum.total_sales_fiat, sum.currency) : "—"} sub="paid invoices" />
        <Stat label="Received" value={sum ? `${sum.total_received_zec} ZEC` : "—"} />
        <Stat label="Invoices" value={sum ? String(sum.total_invoices) : "—"} sub={sum ? `${sum.paid_invoices} paid · ${sum.pending_invoices} pending` : undefined} />
        <Stat label="Needs review" value={sum ? String(sum.review_required) : "—"} sub="mismatched or reorged payments" />
      </div>

      <h2 className="mb-3 mt-9 text-lg font-bold">Recent invoices</h2>
      {inv.length === 0 ? <Empty title="No invoices yet">Create your first invoice and share the checkout link.</Empty> : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm2"><table className="w-full">
          <thead className="border-b border-line"><tr><th className="th">Created</th><th className="th">Amount</th><th className="th">ZEC</th><th className="th">Status</th></tr></thead>
          <tbody>{inv.map((i) => <tr key={i.id} className="border-b border-line last:border-0 hover:bg-bg">
            <td className="td"><Link href={`/invoices/${i.id}`}>{fmtDate(i.created_at)}</Link></td>
            <td className="td">{fmtFiat(i.total_fiat, i.currency)}</td><td className="td">{i.amount_zec}</td><td className="td"><StatusPill status={i.status} /></td></tr>)}</tbody>
        </table></div>
      )}

      <h2 className="mb-3 mt-9 text-lg font-bold">Recent payments</h2>
      {pay.length === 0 ? <Empty title="No payments detected yet" /> : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm2"><table className="w-full">
          <thead className="border-b border-line"><tr><th className="th">Detected</th><th className="th">Transaction</th><th className="th">Pool</th><th className="th">Amount</th><th className="th">Invoice</th><th className="th">Conf.</th><th className="th">Status</th></tr></thead>
          <tbody>{pay.map((p) => <tr key={p.id} className="border-b border-line last:border-0">
            <td className="td">{fmtDate(p.detected_at)}</td><td className="td mono">{p.transaction_id.slice(0, 14)}…</td><td className="td">{p.pool}</td>
            <td className="td">{p.amount_zec} ZEC</td><td className="td">{p.invoice_id ? <Link href={`/invoices/${p.invoice_id}`}>open</Link> : <span className="text-muted">unmatched</span>}</td><td className="td">{p.confirmations}</td><td className="td">{p.status}</td></tr>)}</tbody>
        </table></div>
      )}
    </>
  );
}
