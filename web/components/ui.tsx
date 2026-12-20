"use client";
import Link from "next/link";
import { useState, useEffect, useRef, useId, type ReactNode } from "react";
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
  Plus,
  Link2,
} from "lucide-react";
import { brand } from "@/lib/brand";
import { currencies, fmtDate, STATUS_LABEL } from "@/lib/format";
import { useAction } from "@/lib/live";
import { ShineButton } from "./archi";
type Children = { children: ReactNode };
export function Logo({ href = "/" }: { href?: string | null }) {
  const content = (
    <>
      {brand.logoSrc ? (
        <img src={brand.logoSrc} alt="" width={30} height={30} />
      ) : (
        <span aria-hidden className="mark">
          {brand.name[0]}
        </span>
      )}
      {brand.name}
    </>
  );
  return href ? (
    <Link className="logo" href={href}>
      {content}
    </Link>
  ) : (
    <span className="logo">{content}</span>
  );
}
export function NetBadge({ network }: { network?: string }) {
  return network ? (
    <span className="net">
      <i />
      {network === "testnet"
        ? "Testnet"
        : network === "mainnet"
          ? "Mainnet"
          : network === "local"
            ? "Local"
            : network}
    </span>
  ) : null;
}
export function PageHeader({
  title,
  children,
  back,
}: {
  title: string;
  children?: ReactNode;
  back?: string;
}) {
  return (
    <header className="page-head">
      {back && (
        <Link className="back-link" href={back}>
          {back === "/products" ? "Products" : "Invoices"}
        </Link>
      )}
      <h1>{title}</h1>
      {children}
    </header>
  );
}
export function NewInvoice({ preview = false }: { preview?: boolean }) {
  return (
    <Link className="btn" href="/invoices/create">
      <Plus />
      {preview ? "Preview invoice" : "New invoice"}
    </Link>
  );
}
export function Alert({
  children,
  info = false,
}: {
  children?: ReactNode;
  info?: boolean;
}) {
  return children ? (
    <div
      className={"alert " + (info ? "info" : "")}
      role={info ? "status" : "alert"}
    >
      {children}
    </div>
  ) : null;
}
export function Feedback({
  state,
}: {
  state: {
    error?: string;
    updated?: number;
    data?: unknown;
    refresh: () => void;
  };
}) {
  if (state.error)
    return (
      <Alert>
        {state.updated
          ? "Could not refresh. Showing data from " +
            fmtDate(new Date(state.updated).toISOString()) +
            ". "
          : null}
        {state.error}{" "}
        <button type="button" className="text-link" onClick={state.refresh}>
          Retry
        </button>
      </Alert>
    );
  return state.data === undefined ? (
    <div className="skeleton" role="status" aria-label="Loading…" />
  ) : null;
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
    STATUS_LABEL[status as keyof typeof STATUS_LABEL] ??
    (status === "removed"
      ? "Payment removed"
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
    if (result) {
      if (result === "Copy manually") return;
      const timer = setTimeout(() => set(""), 1900);
      return () => clearTimeout(timer);
    }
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
    <>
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
      {result === "Copy manually" && (
        <input
          readOnly
          aria-label={label}
          value={value}
          onFocus={(e) => e.target.select()}
          onBlur={() => set("")}
        />
      )}
    </>
  );
}
export function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="copy-field">
      <div>
        <small>{label}</small>
        <code title={value}>
          {value.length > 32
            ? value.slice(0, 14) + "…" + value.slice(-9)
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
        {currencies.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
    </label>
  );
}
export function Modal({
  title,
  close,
  children,
  className = "",
}: Children & { title: string; close: () => void; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      className={className}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="pad stack">
        <div className="row">
          <h2 id={id}>{title}</h2>
          <button
            type="button"
            className="icon"
            onClick={close}
            aria-label="Close"
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Confirm({
  label,
  children,
  action,
  className = "danger",
  trigger,
}: Children & {
  action: () => Promise<void>;
  label: string;
  className?: string;
  trigger?: ReactNode;
}) {
  const [open, set] = useState(false),
    task = useAction();
  const close = () => {
    if (!task.busy) set(false);
  };
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        className={className}
        onClick={() => {
          task.setError("");
          set(true);
        }}
      >
        {trigger || label}
      </button>
      {open && (
        <Modal title={label + "?"} close={close}>
          <div>{children}</div>
          <Alert>{task.error}</Alert>
          <div className="actions">
            <button type="button" className="btn secondary" onClick={close}>
              Go back
            </button>
            <button
              type="button"
              disabled={task.busy}
              className="btn destructive"
              onClick={() =>
                task.run(async () => {
                  await action();
                  set(false);
                })
              }
            >
              {task.busy ? "Working…" : label}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
export function Submit({
  busy,
  children,
  disabled = false,
}: Children & { busy: boolean; disabled?: boolean }) {
  return (
    <ShineButton type="submit" disabled={busy || disabled}>
      {busy ? (
        <>
          <LoaderCircle className="spin" />
          Working…
        </>
      ) : (
        children
      )}
    </ShineButton>
  );
}
export function Forbidden() {
  return (
    <div className="panel pad stack">
      <h2>Access restricted</h2>
      <p>Ask your workspace owner for permission to use this page.</p>
      <Link href="/dashboard" className="text-link">
        Return to overview
      </Link>
    </div>
  );
}
export function Empty({ children }: Children) {
  return <div className="empty">{children}</div>;
}
