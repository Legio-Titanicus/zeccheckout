"use client";
import { useState } from "react";
import { STATUS_LABEL, STATUS_STYLE } from "@/lib/format";
import type { InvoiceStatus } from "@/lib/types";

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <a href={href} className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-ink hover:text-ink">
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-[#7a73ff] via-accent to-accent-dark text-[15px] text-white shadow-[0_4px_10px_rgba(99,91,255,.4)]">Z</span>
      ZecCheckout
    </a>
  );
}

export function NetBadge({ network }: { network?: string }) {
  if (!network) return null;
  return <span className="rounded-full border border-line bg-white px-2.5 py-0.5 text-xs font-semibold text-muted">{network}</span>;
}

export function StatusPill({ status }: { status: InvoiceStatus }) {
  return <span className={`pill ${STATUS_STYLE[status] ?? "bg-slate-100 text-slate-600"}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export function Alert({ kind = "err", children }: { kind?: "err" | "ok" | "warn"; children: React.ReactNode }) {
  return <div role={kind === "err" ? "alert" : "status"} className={`alert alert-${kind}`}>{children}</div>;
}

export function PageHeader({ title, sub, action }: { title: string; sub?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-2xl font-bold">{title}</h1>{sub && <p className="mt-1 text-muted">{sub}</p>}</div>
      {action}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-[#cfd7df] bg-white/60 px-6 py-12 text-center">
      <div className="font-semibold text-ink">{title}</div>
      {children && <div className="mt-2 text-sm text-muted">{children}</div>}
    </div>
  );
}

export function Spinner({ light }: { light?: boolean }) { return <span className={`spinner ${light ? "light" : ""}`} aria-hidden />; }

export function CopyField({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div>
      <div className="label">{label}</div>
      <div className="flex items-start gap-2">
        <div className={`min-w-0 flex-1 rounded-md border border-line bg-bg px-3 py-2 text-ink ${mono ? "mono" : "text-sm break-all"}`}>{value}</div>
        <button type="button" className="btn-ghost btn-sm shrink-0" onClick={async () => {
          try { await navigator.clipboard.writeText(value); } catch {
            const t = document.createElement("textarea"); t.value = value; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove();
          }
          setDone(true); setTimeout(() => setDone(false), 1500);
        }}>{done ? "Copied" : "Copy"}</button>
      </div>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <div><label className="label">{label}</label>{children}{hint && <p className="hint">{hint}</p>}</div>;
}
