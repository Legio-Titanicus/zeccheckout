"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmtFiat } from "@/lib/format";
import type { Product } from "@/lib/types";
import { Alert, Empty, PageHeader } from "@/components/ui";

export default function Products() {
  const [items, setItems] = useState<Product[]>([]); const [q, setQ] = useState(""); const [active, setActive] = useState("true");
  const [err, setErr] = useState(""); const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    try { setItems((await api.products({ q, active })).items); setErr(""); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); }
    setLoaded(true);
  }, [q, active]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  return (
    <>
      <PageHeader title="Products" sub="Your catalogue. Invoices snapshot the price at creation time." action={<Link href="/products/create" className="btn">New product</Link>} />
      <div className="mb-4 flex flex-wrap gap-3">
        <input className="input max-w-xs" placeholder="Search products" aria-label="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input max-w-[11rem]" aria-label="Filter" value={active} onChange={(e) => setActive(e.target.value)}>
          <option value="true">Active</option><option value="false">Inactive</option><option value="">All</option>
        </select>
      </div>
      {err && <Alert>{err}</Alert>}
      {loaded && !err && items.length === 0 ? <Empty title="No products">Add a product, or create invoices with ad-hoc items.</Empty> : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm2"><table className="w-full">
          <thead className="border-b border-line"><tr><th className="th">Name</th><th className="th">Price</th><th className="th">Status</th></tr></thead>
          <tbody>{items.map((p) => <tr key={p.id} className="border-b border-line last:border-0 hover:bg-bg">
            <td className="td"><Link href={`/products/${p.id}`} className="font-semibold">{p.name}</Link>{p.description && <div className="text-xs text-muted">{p.description}</div>}</td>
            <td className="td">{fmtFiat(p.price, p.currency)}</td>
            <td className="td"><span className={`pill ${p.is_active ? "bg-emerald-100 text-emerald-900" : "bg-slate-100 text-slate-600"}`}>{p.is_active ? "Active" : "Inactive"}</span></td></tr>)}</tbody>
        </table></div>
      )}
    </>
  );
}
