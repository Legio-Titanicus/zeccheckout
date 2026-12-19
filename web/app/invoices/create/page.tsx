"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { fmtFiat } from "@/lib/format";
import type { Product } from "@/lib/types";
import { Alert, Field, PageHeader, Spinner } from "@/components/ui";

interface Line { key: number; product_id: string; name: string; price: string; qty: number }

export default function CreateInvoice() {
  const router = useRouter();
  const [products, setProducts] = useState<Product[]>([]);
  const [lines, setLines] = useState<Line[]>([{ key: 1, product_id: "", name: "", price: "", qty: 1 }]);
  const [note, setNote] = useState(""); const [ref, setRef] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const idem = useRef(crypto.randomUUID()); // one key per form: a double click can never create two invoices
  useEffect(() => { api.products({ active: "true", limit: 200 }).then((r) => setProducts(r.items)).catch(() => {}); }, []);

  const upd = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const pick = (key: number, id: string) => {
    const pr = products.find((x) => x.id === id);
    upd(key, pr ? { product_id: id, name: pr.name, price: pr.price } : { product_id: "", name: "", price: "" });
  };
  const total = useMemo(() => lines.reduce((s, l) => s + (Number(l.price) || 0) * l.qty, 0), [lines]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      const items = lines.map((l) => l.product_id ? { product_id: l.product_id, quantity: l.qty } : { name: l.name, unit_price: l.price, quantity: l.qty });
      const inv = await api.createInvoice({ items, note: note || undefined, external_reference: ref || undefined }, idem.current);
      router.replace(`/invoices/${inv.id}`);
    } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); setBusy(false); }
  }

  return (
    <>
      <PageHeader title="New invoice" sub="The ZEC amount is locked at the current rate when you create it." />
      <form onSubmit={submit} className="card max-w-3xl space-y-5">
        {err && <Alert>{err}</Alert>}
        <div className="space-y-3">
          {lines.map((l) => (
            <div key={l.key} className="grid grid-cols-[1fr_7rem_5rem_2rem] items-end gap-2 max-sm:grid-cols-2">
              <Field label="Item">
                <select className="input mb-1.5" aria-label="Product" value={l.product_id} onChange={(e) => pick(l.key, e.target.value)}>
                  <option value="">Custom item…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name} — {fmtFiat(p.price, p.currency)}</option>)}
                </select>
                {!l.product_id && <input className="input" required placeholder="Item name" value={l.name} onChange={(e) => upd(l.key, { name: e.target.value })} />}
              </Field>
              <Field label="Price"><input className="input" required disabled={!!l.product_id} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={l.price} onChange={(e) => upd(l.key, { price: e.target.value })} /></Field>
              <Field label="Qty"><input className="input" type="number" min={1} max={10000} required value={l.qty} onChange={(e) => upd(l.key, { qty: Math.max(1, Number(e.target.value) || 1) })} /></Field>
              <button type="button" className="btn-ghost btn-sm mb-0.5" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>✕</button>
            </div>
          ))}
          <button type="button" className="btn-ghost btn-sm" onClick={() => setLines([...lines, { key: Math.max(...lines.map((l) => l.key)) + 1, product_id: "", name: "", price: "", qty: 1 }])}>+ Add line</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Your reference" hint="Optional, e.g. an order number."><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} /></Field>
          <Field label="Note for the customer"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
        </div>
        <div className="flex items-center justify-between border-t border-line pt-4">
          <div className="text-lg font-bold text-ink">Total ≈ {fmtFiat(String(total), "KZT")}</div>
          <button className="btn" disabled={busy}>{busy && <Spinner light />}Create invoice</button>
        </div>
      </form>
    </>
  );
}
