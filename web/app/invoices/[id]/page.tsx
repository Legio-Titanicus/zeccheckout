"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmtDate, fmtFiat } from "@/lib/format";
import type { Invoice } from "@/lib/types";
import { Alert, CopyField, PageHeader, StatusPill } from "@/components/ui";

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const [inv, setInv] = useState<Invoice>(); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setInv(await api.invoice(id)); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); } }, [id]);
  useEffect(() => { void load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);

  if (err) return <Alert>{err}</Alert>;
  if (!inv) return null;
  const open = inv.status === "pending";
  return (
    <>
      <PageHeader title={`Invoice ${inv.id.slice(0, 8)}`} action={<div className="flex gap-2">
        <Link href={`/checkout/${inv.public_token}`} target="_blank" className="btn-ghost">Open checkout</Link>
        {open && <button className="btn-danger" disabled={busy} onClick={async () => { setBusy(true); try { setInv(await api.cancelInvoice(inv.id)); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); } setBusy(false); }}>Cancel invoice</button>}
      </div>} />
      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="card space-y-4">
          <div className="flex items-center gap-3"><StatusPill status={inv.status} /><span className="text-sm text-muted">{inv.confirmations} confirmation(s)</span></div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <div><dt className="text-muted">Total</dt><dd className="font-semibold text-ink">{fmtFiat(inv.total_fiat, inv.currency)}</dd></div>
            <div><dt className="text-muted">Amount due</dt><dd className="font-semibold text-ink">{inv.amount_zec} ZEC</dd></div>
            <div><dt className="text-muted">Received</dt><dd className="font-semibold text-ink">{inv.received_zec} ZEC</dd></div>
            <div><dt className="text-muted">Rate</dt><dd>{inv.exchange_rate} {inv.currency}/ZEC · {inv.exchange_rate_source}</dd></div>
            <div><dt className="text-muted">Created</dt><dd>{fmtDate(inv.created_at)}</dd></div>
            <div><dt className="text-muted">Expires</dt><dd>{fmtDate(inv.expires_at)}</dd></div>
            {inv.paid_at && <div><dt className="text-muted">Paid</dt><dd>{fmtDate(inv.paid_at)}</dd></div>}
            {inv.external_reference && <div><dt className="text-muted">Reference</dt><dd>{inv.external_reference}</dd></div>}
          </dl>
          {inv.status === "review_required" && <Alert kind="warn">A payment for this invoice changed or could not be matched automatically. Check the transaction before fulfilling the order.</Alert>}
          {inv.status === "underpaid" && <Alert kind="warn">The customer paid less than required. They can send the remainder to the same address while the invoice is open.</Alert>}
          <div><div className="label">Items</div>
            <table className="w-full text-sm"><tbody>{inv.items?.map((it, i) => <tr key={i} className="border-b border-line last:border-0"><td className="py-2">{it.product_name}</td><td className="py-2 text-muted">{it.quantity} × {fmtFiat(it.unit_price, inv.currency)}</td><td className="py-2 text-right">{fmtFiat(it.total_price, inv.currency)}</td></tr>)}</tbody></table></div>
        </div>
        <div className="card space-y-4">
          <CopyField label="Checkout link" value={inv.checkout_url} mono={false} />
          <CopyField label="Receiving address (unique to this invoice)" value={inv.receiving_address} />
          <CopyField label="Payment URI (ZIP-321)" value={inv.payment_uri} />
        </div>
      </div>
    </>
  );
}
