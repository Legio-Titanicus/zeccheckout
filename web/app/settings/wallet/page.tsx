"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import type { Wallet } from "@/lib/types";
import { Alert, Field, Spinner } from "@/components/ui";

export default function WalletSettings() {
  const [wallet, setWallet] = useState<Wallet | null>(); const [network, setNetwork] = useState("");
  const [ufvk, setUfvk] = useState(""); const [birthday, setBirthday] = useState(""); const [consent, setConsent] = useState(false);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  const load = useCallback(async () => { try { const r = await api.wallet(); setWallet(r.wallet ?? null); setNetwork(r.network); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); } }, []);
  useEffect(() => { void load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);

  async function connect(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await api.connectWallet({ ufvk: ufvk.trim(), consent, birthday_height: birthday ? Number(birthday) : undefined }); setUfvk(""); setConsent(false); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Failed"); }
    setBusy(false);
  }
  async function disconnect() {
    if (!confirm("Disconnect this wallet? Open invoices will no longer be detected.")) return;
    setBusy(true); try { await api.disconnectWallet(); await load(); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); } setBusy(false);
  }

  const pct = wallet?.last_sync_height && wallet.chain_tip ? Math.min(100, Math.floor((wallet.last_sync_height / wallet.chain_tip) * 100)) : null;
  return (
    <div className="max-w-2xl space-y-5">
      {err && <Alert>{err}</Alert>}
      {wallet === undefined ? null : wallet && wallet.status !== "disconnected" ? (
        <div className="card space-y-4">
          <div className="flex items-center justify-between"><h2 className="text-lg font-bold">Connected wallet</h2>
            <span className={`pill ${wallet.status === "synced" ? "bg-emerald-100 text-emerald-900" : wallet.status === "error" ? "bg-rose-100 text-rose-900" : "bg-sky-100 text-sky-900"}`}>{wallet.status}</span></div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-muted">Network</dt><dd className="font-semibold text-ink">{wallet.network}</dd></div>
            <div><dt className="text-muted">Connected</dt><dd>{fmtDate(wallet.created_at)}</dd></div>
            <div><dt className="text-muted">Synced to block</dt><dd>{wallet.last_sync_height ?? "—"}{wallet.chain_tip ? ` / ${wallet.chain_tip}` : ""}{pct !== null ? ` (${pct}%)` : ""}</dd></div>
            <div><dt className="text-muted">Last update</dt><dd>{fmtDate(wallet.last_sync_at)}</dd></div>
          </dl>
          <p className="text-sm">Only the viewing key is stored by the scanner. It is never shown again and can never spend funds. Payments go straight to your own wallet.</p>
          <button className="btn-danger" onClick={disconnect} disabled={busy}>Disconnect wallet</button>
        </div>
      ) : (
        <form onSubmit={connect} className="card space-y-4">
          <h2 className="text-lg font-bold">Connect your wallet</h2>
          <Alert kind="warn"><b>Never paste a seed phrase or spending key.</b> ZecCheckout only needs a <b>Unified Full Viewing Key (UFVK)</b>, which lets it see incoming payments but not spend them. Export it from your wallet (zecd: <code>export_viewing_key</code>; Zashi/Ywallet: “View key”).</Alert>
          <Field label={`Unified Full Viewing Key (${network || "…"})`} hint={network === "testnet" ? "Starts with uviewtest1…" : "Starts with uview1…"}>
            <textarea className="input mono" rows={4} required spellCheck={false} autoComplete="off" value={ufvk} onChange={(e) => setUfvk(e.target.value)} placeholder="uviewtest1…" />
          </Field>
          <Field label="Wallet birthday height (optional)" hint="Only blocks from this height are scanned. Leave empty to scan from shortly before now; set it if the wallet already has payments to detect.">
            <input className="input max-w-xs" inputMode="numeric" pattern="[0-9]*" value={birthday} onChange={(e) => setBirthday(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
            <span>I understand that this key lets ZecCheckout view my incoming payments and their amounts, and that I am giving it to the scanner service of this installation.</span></label>
          <button className="btn" disabled={busy || !consent}>{busy && <Spinner light />}Connect wallet</button>
        </form>
      )}
    </div>
  );
}
