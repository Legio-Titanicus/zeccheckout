"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Alert, Field, Spinner } from "@/components/ui";

export default function Business() {
  const [f, setF] = useState({ name: "", description: "", email: "", default_currency: "KZT" });
  const [role, setRole] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false); const [loaded, setLoaded] = useState(false);
  useEffect(() => { api.merchant().then((r) => { setF({ name: r.merchant.name, description: r.merchant.description, email: r.merchant.email, default_currency: r.merchant.default_currency }); setRole(r.role); setLoaded(true); }).catch((e) => setErr(e instanceof Error ? e.message : "Failed")); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setOk(false); setBusy(true);
    try { await api.updateMerchant(f); setOk(true); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); }
    setBusy(false);
  }
  if (!loaded && !err) return null;
  const can = role === "owner" || role === "admin";
  return (
    <form onSubmit={save} className="card max-w-xl space-y-4">
      {err && <Alert>{err}</Alert>}{ok && <Alert kind="ok">Saved.</Alert>}
      <Field label="Business name" hint="Shown to customers on the checkout page."><input className="input" required disabled={!can} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Description"><textarea className="input" rows={2} disabled={!can} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <Field label="Contact email"><input className="input" type="email" disabled={!can} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Default currency"><select className="input max-w-[10rem]" disabled={!can} value={f.default_currency} onChange={(e) => setF({ ...f, default_currency: e.target.value })}>{["KZT", "USD", "EUR", "RUB"].map((c) => <option key={c}>{c}</option>)}</select></Field>
      {can ? <button className="btn" disabled={busy}>{busy && <Spinner light />}Save</button> : <p className="hint">Only owners and admins can change these settings.</p>}
    </form>
  );
}
