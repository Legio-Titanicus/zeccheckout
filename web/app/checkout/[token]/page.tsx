"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmtFiat, mmss, subZec } from "@/lib/format";
import type { PublicInvoice } from "@/lib/types";
import { Alert, CopyField, Logo, NetBadge, Spinner } from "@/components/ui";

const DONE = ["paid", "overpaid"];

export default function Checkout() {
  const { token } = useParams<{ token: string }>();
  const [inv, setInv] = useState<PublicInvoice>(); const [err, setErr] = useState(""); const [now, setNow] = useState(Date.now());
  const [demo, setDemo] = useState(false); const [paying, setPaying] = useState(false); const [payErr, setPayErr] = useState(""); const [txid, setTxid] = useState("");

  const load = useCallback(async () => { try { setInv(await api.checkout(token)); setErr(""); } catch (e) { setErr(e instanceof Error ? e.message : "Failed to load"); } }, [token]);
  useEffect(() => { void load(); api.publicConfig().then((c) => setDemo(c.demo_pay)).catch(() => {}); }, [load]);
  // Poll lightweight status every 3 s; the full invoice is reloaded only when the status changes.
  useEffect(() => {
    if (!inv || ["expired", "cancelled", ...DONE].includes(inv.status)) return;
    const t = setInterval(async () => {
      try {
        const s = await api.checkoutStatus(token);
        setInv((cur) => cur ? { ...cur, status: s.status, received_zec: s.received_zec, confirmations: s.confirmations, paid_at: s.paid_at } : cur);
      } catch { /* transient: keep the last known state */ }
    }, 3000);
    return () => clearInterval(t);
  }, [inv?.status, token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  if (err && !inv) return <Shell><div className="card text-center"><h1 className="text-xl font-bold">Invoice not found</h1><p className="mt-2">This payment link is invalid or has been removed.</p></div></Shell>;
  if (!inv) return <Shell><div className="grid place-items-center py-20"><Spinner /></div></Shell>;

  const left = (new Date(inv.expires_at).getTime() - now) / 1000;
  const remaining = subZec(inv.amount_zec, inv.received_zec);
  const open = inv.status === "pending" || inv.status === "underpaid";
  const waiting = inv.status === "detected" || inv.status === "confirming";

  return (
    <Shell net={inv.network}>
      <div className="card">
        <div className="text-center">
          <div className="text-sm font-semibold text-muted">{inv.merchant_name}</div>
          <div className="mt-1 text-3xl font-bold text-ink">{fmtFiat(inv.total_fiat, inv.currency)}</div>
          <div className="mt-1 text-lg">≈ <b className="text-ink">{inv.amount_zec} ZEC</b></div>
        </div>

        {DONE.includes(inv.status) && (
          <div className="mt-6 text-center">
            <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-3xl text-emerald-700">✓</div>
            <div className="text-xl font-bold text-ink">Payment received</div>
            <p className="mt-1">Thank you! {inv.merchant_name} has been paid {inv.received_zec} ZEC.{inv.status === "overpaid" && " You paid slightly more than required; contact the merchant if you need the difference back."}</p>
          </div>
        )}
        {waiting && (
          <div className="mt-6 text-center"><div className="mx-auto mb-3"><Spinner /></div>
            <div className="text-lg font-bold text-ink">Payment detected</div>
            <p className="mt-1">Waiting for confirmation ({inv.confirmations}/{inv.required_confirmations}). You can close this page — the merchant is notified automatically.</p></div>
        )}
        {inv.status === "expired" && <div className="mt-6"><Alert kind="warn">This invoice has expired. Please ask {inv.merchant_name} for a new one. If you already paid, the merchant can still see your payment.</Alert></div>}
        {inv.status === "cancelled" && <div className="mt-6"><Alert kind="warn">This invoice was cancelled by the merchant.</Alert></div>}
        {inv.status === "review_required" && <div className="mt-6"><Alert kind="warn">Your payment needs a manual check by the merchant. Please contact {inv.merchant_name}.</Alert></div>}

        {open && (
          <div className="mt-6 space-y-4">
            {inv.status === "underpaid" && <Alert kind="warn">Received {inv.received_zec} ZEC so far. Please send the remaining <b>{remaining} ZEC</b> to the same address.</Alert>}
            <div className="mx-auto w-56 rounded-lg border border-line bg-white p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={api.qrUrl(token)} alt="Payment QR code" width={208} height={208} className="block h-auto w-full" />
            </div>
            <div className="text-center text-sm">Scan with a Zcash wallet · expires in <b className={left < 60 ? "text-red-700" : "text-ink"}>{mmss(left)}</b></div>
            <a href={inv.payment_uri} className="btn w-full">Open in wallet</a>
            <CopyField label="Address" value={inv.receiving_address} />
            <CopyField label="Amount (ZEC)" value={inv.status === "underpaid" ? remaining : inv.amount_zec} />
            <p className="hint">This address was created for this invoice only. Do not reuse it for other payments. Sent from a shielded wallet? No memo is needed.</p>
            {demo && (
              <div className="border-t border-line pt-4">
                {payErr && <div className="mb-2"><Alert>{payErr}</Alert></div>}
                {txid && <div className="mb-2"><Alert kind="ok">Sent on testnet: <span className="mono">{txid.slice(0, 20)}…</span></Alert></div>}
                <button className="btn-ghost w-full" disabled={paying || !!txid} onClick={async () => {
                  setPaying(true); setPayErr("");
                  try { setTxid((await api.demoPay(token)).txid); } catch (e) { setPayErr(e instanceof Error ? e.message : "Payment failed"); }
                  setPaying(false);
                }}>{paying && <Spinner />}{paying ? "Sending from the demo wallet…" : "Pay now (testnet demo wallet)"}</button>
              </div>
            )}
          </div>
        )}

        {inv.items.length > 0 && (
          <details className="mt-6 border-t border-line pt-4 text-sm"><summary className="cursor-pointer font-semibold text-ink">Order details</summary>
            <table className="mt-2 w-full"><tbody>{inv.items.map((it, i) => <tr key={i}><td className="py-1">{it.product_name} × {it.quantity}</td><td className="py-1 text-right">{fmtFiat(it.total_price, inv.currency)}</td></tr>)}</tbody></table>
            {inv.note && <p className="mt-2 text-muted">{inv.note}</p>}
          </details>
        )}
      </div>
      <p className="mt-4 text-center text-xs text-muted">Non-custodial: funds go directly to the merchant’s wallet. Payments are private by design.</p>
    </Shell>
  );
}

function Shell({ children, net }: { children: React.ReactNode; net?: string }) {
  return (
    <div className="page">
      <div className="banner" />
      <div className="mx-auto max-w-[480px] px-4 py-8">
        <div className="mb-5 flex items-center justify-between"><Logo /><NetBadge network={net} /></div>
        {children}
      </div>
    </div>
  );
}
