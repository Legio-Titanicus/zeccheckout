import { useEffect, useState } from "react";
import { Plus, Printer, Trash2 } from "lucide-react";
import {
  amount,
  decimal,
  fmtDate,
  fmtFiat,
  minor,
  shortId,
  subZec,
  validPrice,
} from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type { Invoice, InvoiceItemInput, Product, Wallet } from "@/lib/types";
import {
  Alert,
  Confirm,
  CopyButton,
  CopyField,
  Currency,
  Empty,
  PageHeader,
  Status,
  Submit,
} from "./ui";

const STATUS_OPTIONS = [
  "",
  "pending",
  "detected",
  "confirming",
  "paid",
  "underpaid",
  "overpaid",
  "expired",
  "cancelled",
  "review_required",
];

type Line = {
  key: number;
  productId: string;
  name: string;
  price: string;
  qty: string;
};

function lineTotal(line: Line) {
  return validPrice(line.price) && /^\d+$/.test(line.qty) && +line.qty >= 1 && +line.qty <= 10000
    ? minor(line.price) * BigInt(line.qty)
    : 0n;
}

export function InvoicesView({
  merchantName,
  invoices,
  products,
  wallet,
  defaultCurrency,
  selectedId,
  onSelect,
  onRefresh,
  onOpenCheckout,
  autoCreate,
  onClearAutoCreate,
  onGoWallet,
}: {
  merchantName: string;
  invoices: Invoice[];
  products: Product[];
  wallet: Wallet | null;
  defaultCurrency: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onRefresh: () => Promise<void>;
  onOpenCheckout: (token: string) => void;
  autoCreate: boolean;
  onClearAutoCreate: () => void;
  onGoWallet: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(autoCreate);

  useEffect(() => {
    if (autoCreate) {
      setCreating(true);
      onClearAutoCreate();
    }
  }, [autoCreate, onClearAutoCreate]);

  if (creating) {
    return (
      <InvoiceComposer
        merchantName={merchantName}
        products={products}
        wallet={wallet}
        defaultCurrency={defaultCurrency}
        onCancel={() => setCreating(false)}
        onGoWallet={onGoWallet}
        onCreated={async (inv) => {
          setCreating(false);
          await onRefresh();
          onSelect(inv.id);
        }}
      />
    );
  }

  if (selectedId) {
    return (
      <InvoiceDetail
        invoiceId={selectedId}
        initial={invoices.find((i) => i.id === selectedId) ?? null}
        onBack={() => onSelect(null)}
        onRefresh={onRefresh}
        onOpenCheckout={onOpenCheckout}
      />
    );
  }

  const visible = filter
    ? invoices.filter((i) => i.status === filter)
    : invoices;

  return (
    <>
      <PageHeader title="Invoices">
        <button type="button" className="btn" onClick={() => setCreating(true)}>
          <Plus />
          New invoice
        </button>
      </PageHeader>

      <section className="panel">
        <div className="toolbar">
          <select
            aria-label="Filter by status"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            {STATUS_OPTIONS.map((s) => (
              <option key={s || "all"} value={s}>
                {s ? s.replace(/_/g, " ") : "All statuses"}
              </option>
            ))}
          </select>
          <small>{visible.length} total</small>
        </div>

        {visible.length ? (
          <div className="records">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Link</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((inv) => (
                  <tr key={inv.id}>
                    <td>
                      <button
                        type="button"
                        className="table-link"
                        onClick={() => onSelect(inv.id)}
                      >
                        {inv.external_reference || "#" + shortId(inv.id)}
                      </button>
                      {inv.note && <small>{inv.note}</small>}
                    </td>
                    <td>
                      <b>{fmtFiat(inv.total_fiat, inv.currency)}</b>
                      <small>{inv.amount_zec} ZEC</small>
                    </td>
                    <td>
                      <Status status={inv.status} />
                    </td>
                    <td>
                      <small>{fmtDate(inv.created_at, true)}</small>
                    </td>
                    <td>
                      <div className="actions">
                        <CopyButton
                          small
                          label="Copy checkout link"
                          value={inv.checkout_url}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            {filter
              ? "No invoices match this filter."
              : "No invoices yet. Create your first invoice to get started."}
          </Empty>
        )}
      </section>
    </>
  );
}

// Mirrors web/components/InvoiceForm.tsx with live .composer + .proof + .slip receipt preview
function InvoiceComposer({
  merchantName,
  products,
  wallet,
  defaultCurrency,
  onCancel,
  onGoWallet,
  onCreated,
}: {
  merchantName: string;
  products: Product[];
  wallet: Wallet | null;
  defaultCurrency: string;
  onCancel: () => void;
  onGoWallet: () => void;
  onCreated: (inv: Invoice) => void;
}) {
  const [currency, setCurrency] = useState(defaultCurrency || "KZT");
  const [lines, setLines] = useState<Line[]>([
    { key: 0, productId: "", name: "", price: "", qty: "1" },
  ]);
  const [counter, setCounter] = useState(1);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ready = wallet?.status === "synced";
  const choices = products.filter(
    (p) => p.is_active && p.currency === currency,
  );
  const total = lines.reduce((sum, l) => sum + lineTotal(l), 0n);
  const complete = lines.every((l) => l.name.trim() && lineTotal(l) > 0n);

  function update(key: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!complete) {
      setError(
        "Enter an item name, positive price with up to two decimals, and a quantity between 1 and 10,000.",
      );
      return;
    }
    setError("");
    setBusy(true);
    try {
      const items: InvoiceItemInput[] = lines.map((l) =>
        l.productId
          ? { product_id: l.productId, quantity: Number(l.qty) }
          : {
              name: l.name.trim(),
              unit_price: decimal(minor(l.price)),
              quantity: Number(l.qty),
            },
      );
      const inv = await desktopApi.createInvoice({
        items,
        currency,
        external_reference: reference.trim() || undefined,
        note: note.trim() || undefined,
        idempotency_key: crypto.randomUUID(),
      });
      onCreated(inv);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="New invoice" backLabel="Invoices" onBack={onCancel} />
      {!ready && (
        <Alert info>
          {wallet?.status === "syncing"
            ? "Wallet is still syncing. Check again shortly."
            : "Connect a synced wallet to create invoices."}{" "}
          <button type="button" className="text-link" onClick={onGoWallet}>
            Wallet settings
          </button>
        </Alert>
      )}
      <form className="composer" onSubmit={submit}>
        <fieldset className="edit-order stack" disabled={busy}>
          <div className="row">
            <h2>Order details</h2>
            <Currency value={currency} onChange={setCurrency} />
          </div>

          {lines.map((l, index) => (
            <fieldset key={l.key} className="order-line stack">
              <legend className="sr-only">Item {index + 1}</legend>
              {(choices.length > 0 || lines.length > 1) && (
                <div className="row">
                  {choices.length > 0 ? (
                    <label className="grow">
                      Product
                      <select
                        value={l.productId}
                        onChange={(e) => {
                          const p = choices.find((x) => x.id === e.target.value);
                          update(l.key, {
                            productId: p?.id || "",
                            name: p?.name || "",
                            price: p?.price || "",
                          });
                        }}
                      >
                        <option value="">Custom item</option>
                        {choices.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {fmtFiat(p.price, currency)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <b>Item {index + 1}</b>
                  )}
                  {lines.length > 1 && (
                    <button
                      type="button"
                      className="icon danger self-end"
                      aria-label={"Remove item " + (index + 1)}
                      onClick={() =>
                        setLines(lines.filter((a) => a.key !== l.key))
                      }
                    >
                      <Trash2 />
                    </button>
                  )}
                </div>
              )}

              {!l.productId && (
                <label>
                  Item name
                  <input
                    required
                    maxLength={255}
                    placeholder="e.g. Design consultation"
                    value={l.name}
                    onChange={(e) => update(l.key, { name: e.target.value })}
                  />
                </label>
              )}

              <div className="fields">
                <label>
                  Unit price ({currency})
                  <input
                    inputMode="decimal"
                    maxLength={19}
                    required
                    readOnly={Boolean(l.productId)}
                    placeholder="0.00"
                    value={l.price}
                    onChange={(e) =>
                      update(l.key, { price: e.target.value.replace(",", ".") })
                    }
                  />
                </label>
                <label>
                  Quantity
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    required
                    value={l.qty}
                    onChange={(e) => update(l.key, { qty: e.target.value })}
                  />
                </label>
              </div>
            </fieldset>
          ))}

          <button
            type="button"
            className="add-line inline"
            onClick={() => {
              setLines([
                ...lines,
                { key: counter, productId: "", name: "", price: "", qty: "1" },
              ]);
              setCounter(counter + 1);
            }}
          >
            <Plus />
            Add item
          </button>

          <details className="order-extra">
            <summary>
              Reference &amp; note
              <Plus />
            </summary>
            <div className="stack">
              <label>
                Reference
                <input
                  maxLength={128}
                  placeholder="Order ID or table number"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
              <label>
                Note
                <textarea
                  maxLength={1000}
                  placeholder="Visible to your customer on the receipt"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </div>
          </details>

          <Alert>{error}</Alert>
        </fieldset>

        <aside id="preview" className="proof stack">
          <div className="slip stack">
            <div className="row">
              <b>{merchantName}</b>
              <span>{reference.trim() || "Preview"}</span>
            </div>
            <hr />
            <div className="stack" style={{ gap: 10 }}>
              {lines.map((l) => (
                <div className="slip-item" key={l.key}>
                  <span>
                    {l.name.trim() || "Item"} × {l.qty || 1}
                  </span>
                  <b>{fmtFiat(decimal(lineTotal(l)), currency)}</b>
                </div>
              ))}
            </div>
            {note.trim() && <p>{note.trim()}</p>}
            <hr />
            <div>
              <small>Total due</small>
              <div className="amount">
                {amount(decimal(total))} {currency}
              </div>
            </div>
          </div>
          <p>The ZEC rate locks when you create this invoice.</p>
          <Submit busy={busy} disabled={!complete || !ready}>
            Create invoice
          </Submit>
        </aside>
      </form>
    </>
  );
}

// Mirrors web/app/invoices/[id]/page.tsx layout exactly
function InvoiceDetail({
  invoiceId,
  initial,
  onBack,
  onRefresh,
  onOpenCheckout,
}: {
  invoiceId: string;
  initial: Invoice | null;
  onBack: () => void;
  onRefresh: () => Promise<void>;
  onOpenCheckout: (token: string) => void;
}) {
  const [inv, setInv] = useState<Invoice | null>(initial);
  const [error, setError] = useState("");

  async function load() {
    try {
      setInv(await desktopApi.invoice(invoiceId));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    load();
    const id = setInterval(load, 6000);
    return () => clearInterval(id);
  }, [invoiceId]);

  return (
    <>
      <PageHeader
        title={
          inv
            ? inv.external_reference || "#" + shortId(inv.id)
            : "Invoice"
        }
        backLabel="Invoices"
        onBack={onBack}
      >
        {inv && <Status status={inv.status} />}
      </PageHeader>
      <Alert>{error}</Alert>
      {inv && (
        <div className="split">
          <section className="panel pad stack">
            <h2>Order details</h2>
            {inv.items && inv.items.length > 0 && (
              <div className="order">
                {inv.items.map((item, idx) => (
                  <div className="row" key={idx}>
                    <div>
                      <b>{item.product_name}</b>
                      <small>
                        {amount(item.unit_price)} × {item.quantity}
                      </small>
                    </div>
                    <b>
                      {amount(item.total_price)} {inv.currency}
                    </b>
                  </div>
                ))}
              </div>
            )}
            <CopyField value={inv.id} label="Invoice ID" />
            <dl>
              <dt>Created</dt>
              <dd>{fmtDate(inv.created_at, true)}</dd>
              <dt>Expires</dt>
              <dd>{fmtDate(inv.expires_at, true)}</dd>
              {inv.paid_at && (
                <>
                  <dt>Paid</dt>
                  <dd>{fmtDate(inv.paid_at, true)}</dd>
                </>
              )}
              <dt>Rate per ZEC</dt>
              <dd>
                {inv.exchange_rate} {inv.currency}
              </dd>
              <dt>Confirmations (highest)</dt>
              <dd>{inv.confirmations}</dd>
            </dl>
            {inv.note && <p className="note">{inv.note}</p>}
            {inv.status === "pending" && (
              <div>
                <Confirm
                  label="Cancel invoice"
                  action={async () => {
                    const updated = await desktopApi.cancelInvoice(inv.id);
                    setInv(updated);
                    await onRefresh();
                  }}
                >
                  Customers will no longer be able to pay this invoice.
                </Confirm>
              </div>
            )}
          </section>

          <section className="panel pad stack">
            <div className="row">
              <h2>Payment</h2>
              <button
                type="button"
                className="row-link"
                onClick={() => window.print()}
              >
                <Printer />
              </button>
            </div>
            <div>
              <h2 className="amount">{fmtFiat(inv.total_fiat, inv.currency)}</h2>
              <p>{inv.amount_zec} ZEC</p>
            </div>
            <dl>
              <dt>Received</dt>
              <dd>{inv.received_zec} ZEC</dd>
              {inv.status === "underpaid" && (
                <>
                  <dt>Remaining</dt>
                  <dd>{subZec(inv.amount_zec, inv.received_zec)} ZEC</dd>
                </>
              )}
              {inv.status === "overpaid" && (
                <>
                  <dt>Extra</dt>
                  <dd>{subZec(inv.received_zec, inv.amount_zec)} ZEC</dd>
                </>
              )}
            </dl>
            <CopyField label="Receiving address" value={inv.receiving_address} />
            <CopyButton
              primary
              label="Copy checkout link"
              value={inv.checkout_url}
            />
            <button
              type="button"
              className="btn secondary"
              onClick={() => onOpenCheckout(inv.public_token)}
            >
              Open checkout
            </button>
          </section>
        </div>
      )}
    </>
  );
}
