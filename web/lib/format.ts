import type { InvoiceStatus } from "./types";

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  pending: "Pending", detected: "Detected", confirming: "Confirming", paid: "Paid", underpaid: "Underpaid",
  overpaid: "Overpaid", expired: "Expired", cancelled: "Cancelled", review_required: "Needs review",
};

export const STATUS_STYLE: Record<InvoiceStatus, string> = {
  pending: "bg-amber-100 text-amber-900",
  detected: "bg-sky-100 text-sky-900",
  confirming: "bg-sky-100 text-sky-900",
  paid: "bg-emerald-100 text-emerald-900",
  underpaid: "bg-orange-100 text-orange-900",
  overpaid: "bg-violet-100 text-violet-900",
  expired: "bg-slate-100 text-slate-600",
  cancelled: "bg-slate-100 text-slate-600",
  review_required: "bg-rose-100 text-rose-900",
};

export const fmtDate = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";

export const fmtFiat = (v: string, cur: string) => {
  const n = Number(v);
  return `${Number.isFinite(n) ? n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v} ${cur}`;
};

export const shortId = (id: string) => id.slice(0, 8);

export function mmss(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ZEC decimals are strings end to end: never parsed to floats for display of exact amounts.
export function subZec(a: string, b: string): string {
  const toZat = (s: string) => { const [w, f = ""] = s.split("."); return BigInt(w || "0") * 100000000n + BigInt((f + "00000000").slice(0, 8)); };
  const d = toZat(a) - toZat(b);
  if (d <= 0n) return "0";
  const w = d / 100000000n, f = String(d % 100000000n).padStart(8, "0").replace(/0+$/, "");
  return f ? `${w}.${f}` : `${w}`;
}
