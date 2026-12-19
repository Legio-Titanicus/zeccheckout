"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmtDate, fmtFiat, shortId, STATUS_LABEL } from "@/lib/format";
import type { Invoice } from "@/lib/types";
import { Alert, Empty, PageHeader, StatusPill } from "@/components/ui";

export default function Invoices() {
  const [items, setItems] = useState<Invoice[]>([]); const [status, setStatus] = useState(""); const [err, setErr] = useState(""); const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    const load = async () => { try { const r = await api.invoices({ status }); if (live) { setItems(r.items); setErr(""); setLoaded(true); } } catch (e) { if (live) setErr(e instanceof Error ? e.message : "Failed"); } };
    void load(); const t = setInterval(load, 5000); return () => { live = false; clearInterval(t); };
  }, [status]);

  return (
    <>
      <PageHeader title="Invoices" action={<Link href="/invoices/create" className="btn">New invoice</Link>} />
      <div className="mb-4"><select className="input max-w-[14rem]" aria-label="Status filter" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All statuses</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {err && <Alert>{err}</Alert>}
      {loaded && items.length === 0 ? <Empty title="No invoices">Nothing matches this filter yet.</Empty> : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm2"><table className="w-full">
          <thead className="border-b border-line"><tr><th className="th">Invoice</th><th className="th">Created</th><th className="th">Amount</th><th className="th">ZEC</th><th className="th">Received</th><th className="th">Status</th></tr></thead>
          <tbody>{items.map((i) => <tr key={i.id} className="border-b border-line last:border-0 hover:bg-bg">
            <td className="td"><Link href={`/invoices/${i.id}`} className="mono">{shortId(i.id)}</Link></td><td className="td">{fmtDate(i.created_at)}</td>
            <td className="td">{fmtFiat(i.total_fiat, i.currency)}</td><td className="td">{i.amount_zec}</td><td className="td">{i.received_zec}</td><td className="td"><StatusPill status={i.status} /></td></tr>)}</tbody>
        </table></div>
      )}
    </>
  );
}
