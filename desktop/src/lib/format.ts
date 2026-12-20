import type { InvoiceStatus } from "./types";

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  pending: "Awaiting payment",
  detected: "Payment detected",
  confirming: "Confirming",
  paid: "Paid",
  underpaid: "Partial payment",
  overpaid: "Overpaid",
  expired: "Expired",
  cancelled: "Cancelled",
  review_required: "Needs review",
};

export const CURRENCIES = ["KZT", "USD", "EUR", "RUB"] as const;

export const shortId = (s: string) => s.slice(0, 8);

export const fmtDate = (s?: string | null, full = false) =>
  s
    ? new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        ...(full ? { year: "numeric", timeZoneName: "short" } : {}),
      }).format(new Date(s))
    : "—";

export function minor(s: string, scale = 2): bigint {
  const [whole, part = ""] = (s || "0").split(".");
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(part) || part.length > scale) {
    return 0n;
  }
  return BigInt(whole + part.padEnd(scale, "0"));
}

export function decimal(n: bigint, scale = 2): string {
  const digits = n.toString().padStart(scale + 1, "0");
  return digits.slice(0, -scale) + "." + digits.slice(-scale);
}

export function amount(s: string): string {
  const [w, d] = decimal(minor(s)).split(".");
  return BigInt(w).toLocaleString("en-US") + "." + d;
}

export const fmtFiat = (s: string, currency: string) =>
  `${amount(s)} ${currency}`;

export function subZec(a: string, b: string): string {
  const diff = minor(a, 8) - minor(b, 8);
  return diff <= 0n ? "0" : decimal(diff, 8).replace(/\.?0+$/, "");
}

export const mmss = (s: number) =>
  `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export const validPrice = (s: string) =>
  /^\d+(\.\d{1,2})?$/.test(s.trim()) && minor(s.trim()) > 0n;

export const brand = {
  name: "Tally",
  logoDark: "/tally-logo-on-dark.svg",
  logoLight: "/tally-logo-on-light.svg",
  repo: "https://github.com/Legio-Titanicus/zeccheckout",
};
