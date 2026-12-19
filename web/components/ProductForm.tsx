"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import type { Product } from "@/lib/types";
import { Alert, Field, Spinner } from "./ui";

export function ProductForm({ product }: { product?: Product }) {
  const router = useRouter();
  const [f, setF] = useState({ name: product?.name ?? "", description: product?.description ?? "", price: product?.price ?? "", currency: product?.currency ?? "KZT", image_url: product?.image_url ?? "", is_active: product?.is_active ?? true });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      const body = { name: f.name, description: f.description, price: f.price, currency: f.currency, image_url: f.image_url || undefined };
      if (product) await api.updateProduct(product.id, { ...body, image_url: f.image_url, is_active: f.is_active }); else await api.createProduct(body);
      router.replace("/products");
    } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); setBusy(false); }
  }
  async function deactivate() {
    if (!product) return; setBusy(true);
    try { await api.deactivateProduct(product.id); router.replace("/products"); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="card max-w-xl space-y-4">
      {err && <Alert>{err}</Alert>}
      <Field label="Name"><input className="input" required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Cappuccino" /></Field>
      <Field label="Description"><textarea className="input" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="grid grid-cols-[1fr_8rem] gap-3">
        <Field label="Price" hint="Decimal amount, up to 2 digits after the point."><input className="input" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} placeholder="25000" /></Field>
        <Field label="Currency"><select className="input" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{["KZT", "USD", "EUR", "RUB"].map((c) => <option key={c}>{c}</option>)}</select></Field>
      </div>
      <Field label="Image URL" hint="Optional, https only."><input className="input" type="url" value={f.image_url} onChange={(e) => setF({ ...f, image_url: e.target.value })} /></Field>
      {product && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Active (available for new invoices)</label>}
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={busy}>{busy && <Spinner light />}{product ? "Save changes" : "Create product"}</button>
        <button type="button" className="btn-ghost" onClick={() => router.back()}>Cancel</button>
        {product?.is_active && <button type="button" className="btn-danger ml-auto" onClick={deactivate} disabled={busy}>Deactivate</button>}
      </div>
    </form>
  );
}
