import { useState, type ReactNode } from "react";
import { Check, Copy, AlertTriangle, Info, X } from "lucide-react";
import { STATUS_LABEL, brand } from "@/lib/format";
import type { InvoiceStatus } from "@/lib/types";

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none shrink-0">
      <img
        src={light ? brand.logoLight : brand.logoDark}
        alt="Tally"
        className="h-7 w-auto"
      />
    </span>
  );
}

const EXTRA_STATUS_LABEL: Record<string, string> = {
  active: "Active",
  inactive: "Inactive",
  synced: "Connected",
  syncing: "Syncing",
  confirmed: "Confirmed",
  removed: "Removed",
  error: "Error",
  disconnected: "Disconnected",
};

export function StatusPill({ status }: { status: string }) {
  const label =
    EXTRA_STATUS_LABEL[status] ??
    STATUS_LABEL[status as InvoiceStatus] ??
    status.replace(/_/g, " ");
  const style =
    status === "paid" ||
    status === "overpaid" ||
    status === "confirmed" ||
    status === "synced" ||
    status === "active"
      ? "bg-[#def5e9] text-[#146646]"
      : status === "pending" ||
          status === "detected" ||
          status === "confirming" ||
          status === "syncing"
        ? "bg-[#fff5df] text-[#8a5600]"
        : status === "underpaid" ||
            status === "review_required" ||
            status === "error"
          ? "bg-[#faecf0] text-[#a52f48]"
          : "bg-[#efede9] text-[#596476]";
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${style}`}
    >
      {label}
    </span>
  );
}

export function CheckboxField({
  checked,
  onChange,
  children,
  required = false,
  inline = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  required?: boolean;
  inline?: boolean;
}) {
  return (
    <label className={inline ? "checkbox-inline" : "checkbox-row"}>
      <input
        type="checkbox"
        className="checkbox"
        checked={checked}
        required={required}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="leading-snug">{children}</span>
    </label>
  );
}

export function Alert({
  children,
  tone = "error",
}: {
  children?: ReactNode;
  tone?: "error" | "info" | "success";
}) {
  if (!children) return null;
  const cls =
    tone === "success"
      ? "bg-[#def5e9] text-[#146646] border-[#b7e4cc]"
      : tone === "info"
        ? "bg-[#f3f1ed] text-[#1b2231] border-[#dfddd8]"
        : "bg-[#fdf1f4] text-[#a52f48] border-[#f0cbd4]";
  const Icon = tone === "info" || tone === "success" ? Info : AlertTriangle;
  return (
    <div
      role="alert"
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] leading-snug ${cls}`}
    >
      <Icon className="h-4 w-4 shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0 break-words">{children}</div>
    </div>
  );
}

export function CopyButton({
  value,
  label = "Copy",
  small = false,
  className = "",
}: {
  value: string;
  label?: string;
  small?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  async function handle() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button
      type="button"
      onClick={handle}
      className={`btn btn-secondary ${small ? "btn-sm" : ""} ${className}`}
      title={label}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-[#146646]" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
        {label}
      </div>
      <div className="flex items-center gap-2 rounded-xl border border-[#dfddd8] bg-[#f8f6f2] px-3 py-2">
        <code className="flex-1 min-w-0 truncate text-xs text-[#1b2231]">
          {value}
        </code>
        <CopyButton value={value} label="Copy" small />
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f3f1ed] text-[#596476]">
        {icon}
      </div>
      <h3 className="font-head text-base font-bold text-[#1b2231]">{title}</h3>
      <p className="mt-1 max-w-sm text-[13px] text-[#596476]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  wide = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#131b29]/55 p-3 sm:p-5 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`panel max-h-[92vh] w-full flex flex-col overflow-hidden shadow-2xl ${
          wide ? "max-w-3xl" : "max-w-lg"
        }`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#dfddd8] bg-white px-5 py-4 shrink-0">
          <h2 className="font-head text-lg font-bold text-[#1b2231] truncate">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#596476] hover:bg-[#f3f1ed] hover:text-[#1b2231]"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-5 sm:p-6">{children}</div>
      </div>
    </div>
  );
}
