import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ExternalLink,
  Plus,
  Printer,
  ReceiptText,
  Trash2,
  Zap,
} from "lucide-react";
import {
  CURRENCIES,
  amount,
  fmtDate,
  fmtFiat,
  shortId,
  subZec,
} from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type { Invoice, InvoiceItemInput, Product } from "@/lib/types";
import {
  Alert,
  CopyButton,
  CopyField,
  EmptyState,
  Modal,
  NetBadge,
  StatusPill,
} from "./ui";

const STATUS_TABS = [
  "",
  "pending",
  "detected",
  "confirming",
  "paid",
  "underpaid",
  "overpaid",
  "review_required",
  "expired",
  "cancelled",
] as const;

export function InvoicesView({
  invoices,
  products,
  defaultCurrency,
  selectedId,
  onSelect,
  onRefresh,
  onOpenCheckout,
  autoCreate,
  onClearAutoCreate,
}: {
  invoices: Invoice[];
  products: Product[];
  defaultCurrency: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onRefresh: () => Promise<void>;
  onOpenCheckout: (token: string) => void;
  autoCreate: boolean;
  onClearAutoCreate: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (autoCreate) {
      setCreating(true);
      onClearAutoCreate();
    }
  }, [autoCreate, onClearAutoCreate]);

  const selected = invoices.find((i) => i.id === selectedId) ?? null;
  const visible = filter
    ? invoices.filter((i) => i.status === filter)
    : invoices;

  if (selected) {
    return (
      <InvoiceDetail
        invoice={selected}
        onBack={() => onSelect(null)}
        onRefresh={onRefresh}
        onOpenCheckout={onOpenCheckout}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-head text-2xl font-bold text-[#1b2231]">
            Invoices
          </h1>
          <p className="text-[13.5px] text-[#596476]">
            Locked fiat-to-ZEC payment requests with ZIP-321 URIs and
            reconciliation state.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setCreating(true)}
        >
          <Plus className="h-4 w-4" />
          New invoice
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {STATUS_TABS.map((s) => (
          <button
            key={s || "all"}
            type="button"
            onClick={() => setFilter(s)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              filter === s
                ? "bg-[#131b29] text-white"
                : "bg-white border border-[#e4e2df] text-[#596476] hover:text-[#1b2231]"
            }`}
          >
            {s ? s.replace(/_/g, " ") : "All"}
          </button>
        ))}
      </div>

      <section className="panel overflow-hidden">
        {visible.length === 0 ? (
          <EmptyState
            icon={<ReceiptText className="h-5 w-5" />}
            title={filter ? "No matching invoices" : "No invoices yet"}
            description="Create an invoice from your product catalog or add custom line items."
            action={
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setCreating(true)}
              >
                Create invoice
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#e4e2df] bg-[#f8f6f2] text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
                <tr>
                  <th className="px-5 py-2.5">Reference</th>
                  <th className="px-4 py-2.5">Fiat</th>
                  <th className="px-4 py-2.5">ZEC</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-5 py-2.5 text-right">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efede9]">
                {visible.map((inv) => (
                  <tr
                    key={inv.id}
                    onClick={() => onSelect(inv.id)}
                    className="cursor-pointer transition hover:bg-[#faf9f6]"
                  >
                    <td className="px-5 py-3">
                      <div className="font-semibold text-[#1b2231]">
                        {inv.external_reference || `#${shortId(inv.id)}`}
                      </div>
                      <div className="text-xs text-[#596476]">
                        {inv.note || `${inv.items.length} line item(s)`}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#1b2231]">
                      {fmtFiat(inv.total_fiat, inv.currency)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#1b2231]">
                      {inv.amount_zec} ZEC
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill status={inv.status} />
                    </td>
                    <td className="px-5 py-3 text-right text-xs text-[#596476]">
                      {fmtDate(inv.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <CreateInvoiceModal
        open={creating}
        products={products}
        defaultCurrency={defaultCurrency}
        onClose={() => setCreating(false)}
        onCreated={async (inv) => {
          setCreating(false);
          await onRefresh();
          onSelect(inv.id);
        }}
      />
    </div>
  );
}

function InvoiceDetail({
  invoice: inv,
  onBack,
  onRefresh,
  onOpenCheckout,
}: {
  invoice: Invoice;
  onBack: () => void;
  onRefresh: () => Promise<void>;
  onOpenCheckout: (token: string) => void;
}) {
  const [qrSvg, setQrSvg] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    desktopApi
      .renderQrSvg(inv.payment_uri, 210)
      .then(setQrSvg)
      .catch(() => setQrSvg(""));
  }, [inv.payment_uri]);

  async function runAction(fn: () => Promise<unknown>) {
    setError("");
    setBusy(true);
    try {
      await fn();
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="btn btn-secondary btn-sm"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>
          <h1 className="font-head text-2xl font-bold text-[#1b2231]">
            {inv.external_reference || `Invoice #${shortId(inv.id)}`}
          </h1>
          <StatusPill status={inv.status} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => window.print()}
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onOpenCheckout(inv.public_token)}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Checkout view
          </button>
        </div>
      </div>

      <Alert>{error}</Alert>

      <div className="grid lg:grid-cols-[1.1fr_0.9fr] gap-5">
        <section className="panel p-6 space-y-5">
          <h2 className="font-head text-base font-bold text-[#1b2231]">
            Order details
          </h2>
          <div className="rounded-xl border border-[#e4e2df] bg-[#f8f6f2] divide-y divide-[#e4e2df]">
            {inv.items.map((item, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between px-4 py-2.5 text-sm"
              >
                <div>
                  <div className="font-medium text-[#1b2231]">
                    {item.product_name}
                  </div>
                  <div className="text-xs text-[#596476]">
                    {amount(item.unit_price)} × {item.quantity}
                  </div>
                </div>
                <div className="font-semibold text-[#1b2231]">
                  {fmtFiat(item.total_price, inv.currency)}
                </div>
              </div>
            ))}
          </div>

          <CopyField label="Invoice ID" value={inv.id} />

          <dl className="grid sm:grid-cols-2 gap-y-3 gap-x-6 text-xs">
            <div>
              <dt className="text-[#596476]">Created</dt>
              <dd className="font-semibold text-[#1b2231]">
                {fmtDate(inv.created_at, true)}
              </dd>
            </div>
            <div>
              <dt className="text-[#596476]">Expires</dt>
              <dd className="font-semibold text-[#1b2231]">
                {fmtDate(inv.expires_at, true)}
              </dd>
            </div>
            <div>
              <dt className="text-[#596476]">Locked rate (per ZEC)</dt>
              <dd className="font-semibold text-[#1b2231]">
                {inv.exchange_rate} {inv.currency}
              </dd>
            </div>
            <div>
              <dt className="text-[#596476]">Rate source</dt>
              <dd className="font-semibold text-[#1b2231]">
                {inv.exchange_rate_source}
              </dd>
            </div>
            <div>
              <dt className="text-[#596476]">Confirmations</dt>
              <dd className="font-semibold text-[#1b2231]">
                {inv.confirmations}
              </dd>
            </div>
            {inv.paid_at && (
              <div>
                <dt className="text-[#596476]">Paid at</dt>
                <dd className="font-semibold text-[#146646]">
                  {fmtDate(inv.paid_at, true)}
                </dd>
              </div>
            )}
          </dl>

          {inv.note && (
            <div className="text-xs text-[#596476] border-t border-[#e4e2df] pt-3">
              <strong className="text-[#1b2231]">Note:</strong> {inv.note}
            </div>
          )}

          {inv.status !== "paid" &&
            inv.status !== "cancelled" &&
            inv.status !== "expired" && (
              <div className="pt-2 no-print">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(() => desktopApi.cancelInvoice(inv.id))
                  }
                  className="btn btn-danger btn-sm"
                >
                  Cancel invoice
                </button>
              </div>
            )}
        </section>

        <section className="panel p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              Payment request
            </h2>
            <NetBadge network={inv.network} />
          </div>

          <div>
            <div className="font-head text-3xl font-bold text-[#1b2231]">
              {fmtFiat(inv.total_fiat, inv.currency)}
            </div>
            <div className="text-sm font-semibold text-[#903e57]">
              {inv.amount_zec} ZEC{" "}
              <span className="font-normal text-[#596476]">
                ({inv.amount_zatoshi.toLocaleString()} zatoshi)
              </span>
            </div>
          </div>

          <dl className="flex flex-wrap gap-6 text-xs border-y border-[#e4e2df] py-3">
            <div>
              <dt className="text-[#596476]">Received</dt>
              <dd className="font-semibold text-[#1b2231]">
                {inv.received_zec} ZEC
              </dd>
            </div>
            {inv.status === "underpaid" && (
              <div>
                <dt className="text-[#596476]">Remaining</dt>
                <dd className="font-semibold text-[#a52f48]">
                  {subZec(inv.amount_zec, inv.received_zec)} ZEC
                </dd>
              </div>
            )}
            {inv.status === "overpaid" && (
              <div>
                <dt className="text-[#596476]">Extra</dt>
                <dd className="font-semibold text-[#146646]">
                  {subZec(inv.received_zec, inv.amount_zec)} ZEC
                </dd>
              </div>
            )}
          </dl>

          {qrSvg && (
            <div className="flex justify-center">
              <div
                className="rounded-2xl border border-[#e4e2df] bg-white p-3"
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
            </div>
          )}

          <CopyField label="Receiving address" value={inv.receiving_address} />
          <CopyField label="ZIP-321 payment URI" value={inv.payment_uri} />

          <div className="flex flex-wrap gap-2">
            <CopyButton
              value={inv.checkout_url}
              label="Copy checkout link"
              small
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => desktopApi.openExternal(inv.payment_uri)}
            >
              Open in wallet
            </button>
          </div>

          {/* Local state-machine tester */}
          <div className="rounded-xl border border-dashed border-[#c8c4be] bg-[#f8f6f2] p-3.5 space-y-2.5 no-print">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
              <Zap className="h-3.5 w-3.5 text-[#903e57]" />
              Local state-machine test events
            </div>
            <p className="text-xs text-[#596476]">
              Exercises the Rust port of <code>backend/internal/payment</code>{" "}
              locally (does not broadcast on-chain).
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={busy}
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  runAction(() =>
                    desktopApi.simulatePayment({
                      invoice_id: inv.id,
                      amount_zatoshi: Math.max(
                        1,
                        Math.floor(inv.amount_zatoshi / 2),
                      ),
                      confirmations: 1,
                    }),
                  )
                }
              >
                Half (underpaid)
              </button>
              <button
                type="button"
                disabled={busy}
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  runAction(() =>
                    desktopApi.simulatePayment({
                      invoice_id: inv.id,
                      amount_zatoshi: Math.max(
                        1,
                        inv.amount_zatoshi - inv.received_zatoshi,
                      ),
                      confirmations: 0,
                    }),
                  )
                }
              >
                Mempool (detected)
              </button>
              <button
                type="button"
                disabled={busy}
                className="btn btn-accent btn-sm"
                onClick={() =>
                  runAction(() =>
                    desktopApi.simulatePayment({
                      invoice_id: inv.id,
                      amount_zatoshi: Math.max(
                        1,
                        inv.amount_zatoshi - inv.received_zatoshi,
                      ),
                      confirmations: 2,
                    }),
                  )
                }
              >
                Confirm exact (paid)
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function CreateInvoiceModal({
  open,
  products,
  defaultCurrency,
  onClose,
  onCreated,
}: {
  open: boolean;
  products: Product[];
  defaultCurrency: string;
  onClose: () => void;
  onCreated: (inv: Invoice) => void;
}) {
  const [currency, setCurrency] = useState(defaultCurrency || "KZT");
  const [extRef, setExtRef] = useState("");
  const [note, setNote] = useState("");
  const [useLiveRate, setUseLiveRate] = useState(true);
  const [lines, setLines] = useState<
    { product_id: string; name: string; unit_price: string; quantity: number }[]
  >([{ product_id: "", name: "", unit_price: "", quantity: 1 }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setCurrency(defaultCurrency || "KZT");
  }, [defaultCurrency]);

  const matchingProducts = products.filter(
    (p) => p.is_active && p.currency === currency,
  );

  function addLine() {
    setLines((prev) => [
      ...prev,
      { product_id: "", name: "", unit_price: "", quantity: 1 },
    ]);
  }

  function updateLine(
    idx: number,
    patch: Partial<(typeof lines)[number]>,
  ) {
    setLines((prev) =>
      prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)),
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const items: InvoiceItemInput[] = lines.map((l) =>
      l.product_id
        ? { product_id: l.product_id, quantity: l.quantity }
        : {
            name: l.name.trim(),
            unit_price: l.unit_price.trim(),
            quantity: l.quantity,
          },
    );
    setBusy(true);
    try {
      const inv = await desktopApi.createInvoice({
        items,
        currency,
        external_reference: extRef || undefined,
        note: note || undefined,
        idempotency_key: crypto.randomUUID(),
        use_live_rate: useLiveRate,
      });
      setExtRef("");
      setNote("");
      setLines([{ product_id: "", name: "", unit_price: "", quantity: 1 }]);
      onCreated(inv);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Create invoice" onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="field-label">
            Currency
            <select
              className="input"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="field-label">
            External reference (optional)
            <input
              className="input"
              value={extRef}
              onChange={(e) => setExtRef(e.target.value)}
              placeholder="ORDER-1042"
            />
          </label>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#596476]">
              Line items
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={addLine}
            >
              <Plus className="h-3.5 w-3.5" />
              Add item
            </button>
          </div>
          {lines.map((line, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-[#e4e2df] bg-[#f8f6f2] p-3 space-y-2.5"
            >
              <div className="flex items-center gap-2">
                <select
                  className="input"
                  value={line.product_id}
                  onChange={(e) =>
                    updateLine(idx, {
                      product_id: e.target.value,
                      name: "",
                      unit_price: "",
                    })
                  }
                >
                  <option value="">Custom item…</option>
                  {matchingProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {fmtFiat(p.price, p.currency)}
                    </option>
                  ))}
                </select>
                <input
                  className="input w-24 shrink-0"
                  type="number"
                  min={1}
                  max={10000}
                  value={line.quantity}
                  onChange={(e) =>
                    updateLine(idx, { quantity: Number(e.target.value) || 1 })
                  }
                  aria-label="Quantity"
                />
                {lines.length > 1 && (
                  <button
                    type="button"
                    className="rounded-lg p-2 text-[#a52f48] hover:bg-[#fdf1f4]"
                    onClick={() =>
                      setLines((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label="Remove item"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              {!line.product_id && (
                <div className="grid sm:grid-cols-[1.5fr_1fr] gap-2">
                  <input
                    className="input"
                    required
                    placeholder="Item name (e.g. Cappuccino)"
                    value={line.name}
                    onChange={(e) => updateLine(idx, { name: e.target.value })}
                  />
                  <input
                    className="input"
                    required
                    placeholder={`Unit price (${currency})`}
                    value={line.unit_price}
                    onChange={(e) =>
                      updateLine(idx, { unit_price: e.target.value })
                    }
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        <label className="field-label">
          Note (optional)
          <textarea
            className="input"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Displayed on checkout receipt"
          />
        </label>

        <label className="flex items-center gap-2 text-xs text-[#1b2231]">
          <input
            type="checkbox"
            checked={useLiveRate}
            onChange={(e) => setUseLiveRate(e.target.checked)}
          />
          Try live CoinGecko ZEC/{currency} spot rate first (falls back to
          configured local rate if offline)
        </label>

        <Alert>{error}</Alert>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className="btn btn-primary">
            {busy ? "Creating…" : "Create invoice"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
