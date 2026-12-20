import { useState, useEffect, type ReactNode } from "react";
import {
  Check,
  Copy,
  Clock3,
  LoaderCircle,
  TriangleAlert,
  CircleCheck,
  CircleX,
  Radio,
  X,
  Link2,
} from "lucide-react";
import { CURRENCIES, STATUS_LABEL, brand } from "@/lib/format";
import type { InvoiceStatus } from "@/lib/types";

export function Logo({ lightBackground = false }: { lightBackground?: boolean }) {
  return (
    <span className="logo">
      <img
        src={lightBackground ? brand.logoLight : brand.logoDark}
        alt={brand.name}
        width={108}
        height={49}
      />
    </span>
  );
}

export function PageHeader({
  title,
  children,
  backLabel,
  onBack,
}: {
  title: string;
  children?: ReactNode;
  backLabel?: string;
  onBack?: () => void;
}) {
  return (
    <header className="page-head">
      {onBack && backLabel && (
        <button type="button" className="back-link" onClick={onBack}>
          {backLabel}
        </button>
      )}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function Alert({
  children,
  info = false,
  tone,
}: {
  children?: ReactNode;
  info?: boolean;
  tone?: "error" | "info" | "success";
}) {
  if (!children) return null;
  const isInfo = info || tone === "info" || tone === "success";
  return (
    <div
      className={"alert " + (isInfo ? "info" : "")}
      role={isInfo ? "status" : "alert"}
    >
      {children}
    </div>
  );
}

export function Status({ status }: { status: string }) {
  const [kind, Icon] = (
    ["paid", "confirmed", "synced", "active"].includes(status)
      ? ["good", CircleCheck]
      : ["pending", "syncing", "underpaid"].includes(status)
        ? ["wait", Clock3]
        : ["confirming", "detected", "overpaid"].includes(status)
          ? ["blue", Radio]
          : ["review_required", "error", "removed"].includes(status)
            ? ["bad", TriangleAlert]
            : ["neutral", CircleX]
  ) as [string, typeof Check];
  const label =
    STATUS_LABEL[status as InvoiceStatus] ??
    (status === "removed"
      ? "Payment removed"
      : status === "synced"
        ? "Connected"
        : status[0]?.toUpperCase() + status.slice(1));
  return (
    <span className={"badge " + kind}>
      <Icon />
      {label}
    </span>
  );
}

export function CopyButton({
  value,
  label = "Copy",
  small = false,
  primary = false,
}: {
  value: string;
  label?: string;
  small?: boolean;
  primary?: boolean;
}) {
  const [result, set] = useState("");
  useEffect(() => {
    if (!result || result === "Copy manually") return;
    const timer = setTimeout(() => set(""), 1900);
    return () => clearTimeout(timer);
  }, [result]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      set("Copied");
    } catch {
      set("Copy manually");
    }
  }

  return (
    <button
      type="button"
      className={small ? "icon" : primary ? "btn" : "btn secondary"}
      aria-label={result || label}
      title={result || label}
      onClick={copy}
    >
      {result === "Copied" ? <Check /> : primary ? <Link2 /> : <Copy />}
      <span aria-live="polite" className={small && !result ? "sr-only" : ""}>
        {result || label}
      </span>
    </button>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="copy-field">
      <div>
        <small>{label}</small>
        <code title={value}>
          {value.length > 34
            ? value.slice(0, 14) + "…" + value.slice(-10)
            : value}
        </code>
      </div>
      <CopyButton small label={"Copy " + label.toLowerCase()} value={value} />
    </div>
  );
}

export function Currency({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (s: string) => void;
  disabled?: boolean;
}) {
  return (
    <label>
      Currency
      <select
        name="currency"
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {CURRENCIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </label>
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
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={"modal-card " + (wide ? "wide" : "")}>
        <div className={wide ? "checkout" : "pad stack"}>
          <header className="row">
            <h2>{title}</h2>
            <button
              type="button"
              className="icon"
              onClick={onClose}
              aria-label="Close"
            >
              <X />
            </button>
          </header>
          {children}
        </div>
      </div>
    </div>
  );
}

export function Confirm({
  label,
  children,
  action,
  className = "danger",
}: {
  children: ReactNode;
  action: () => Promise<void>;
  label: string;
  className?: string;
}) {
  const [open, set] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => {
    if (!busy) set(false);
  };
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setError("");
          set(true);
        }}
      >
        {label}
      </button>
      <Modal open={open} title={label + "?"} onClose={close}>
        <div>{children}</div>
        <Alert>{error}</Alert>
        <div className="actions">
          <button type="button" className="btn secondary" onClick={close}>
            Go back
          </button>
          <button
            type="button"
            disabled={busy}
            className="btn destructive"
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await action();
                set(false);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Working…" : label}
          </button>
        </div>
      </Modal>
    </>
  );
}

export function Submit({
  busy,
  children,
  disabled = false,
  className = "",
}: {
  busy: boolean;
  children: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="submit"
      className={"btn " + className}
      disabled={busy || disabled}
    >
      {busy ? (
        <>
          <LoaderCircle className="spin" />
          Working…
        </>
      ) : (
        children
      )}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
