"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { Product } from "@/lib/types";
import { decimal, minor, fmtFiat, validPrice } from "@/lib/format";
import { useSession } from "@/lib/session";
import { useAction, useLive } from "@/lib/live";
import {
  Alert,
  Currency,
  Feedback,
  Forbidden,
  Modal,
  PageHeader,
  Submit,
} from "@/components/ui";

type Line = {
  key: number;
  product?: Product;
  name: string;
  price: string;
  qty: string;
};
const fresh = (key: number): Line => ({ key, name: "", price: "", qty: "1" });
function lineTotal(line: Line) {
  return validPrice(line.price) && /^\d+$/.test(line.qty) && +line.qty <= 10000
    ? minor(line.price) * BigInt(line.qty)
    : 0n;
}
async function catalog(signal: AbortSignal) {
  const items: Product[] = [];
  while (!signal.aborted) {
    const page = await api.products(
      { active: "true", offset: items.length, limit: 200 },
      signal,
    );
    items.push(...page.items);
    if (!page.items.length || items.length >= page.total) break;
  }
  return items;
}
function Form() {
  const { merchant, admin, network } = useSession(),
    router = useRouter();
  const local = network === "local";
  const wallet = useLive(api.wallet, local ? 0 : 9000),
    products = useLive(catalog),
    task = useAction();
  const [currency, setCurrency] = useState(merchant.default_currency),
    [next, setNext] = useState("");
  const [lines, setLines] = useState<Line[]>([fresh(0)]),
    counter = useRef(1);
  const [note, setNote] = useState(""),
    [reference, setReference] = useState("");
  const [created, markCreated] = useState(false);
  const intent = useRef<{ key: string; json: string } | null>(null);
  const total = lines.reduce((sum, line) => sum + lineTotal(line), 0n);
  const ready = wallet.data?.wallet?.status === "synced" && !wallet.error;
  const choices =
    products.data?.filter((p) => p.is_active && p.currency === currency) ?? [];
  const outdated = lines.some(
    (l) =>
      l.product &&
      !choices.some((p) => p.id === l.product?.id && p.price === l.price),
  );
  function update(key: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }
  function change(c: string) {
    if (lines.some((l) => l.product || l.price)) setNext(c);
    else setCurrency(c);
  }
  async function create() {
    if (!ready || outdated) return;
    if (lines.some((l) => !l.name.trim() || !lineTotal(l))) {
      task.setError(
        "Enter an item name, positive price with up to two decimals and a whole quantity between 1 and 10,000.",
      );
      return;
    }
    const body = {
      currency,
      note,
      external_reference: reference.trim(),
      items: lines.map((l) =>
        l.product
          ? { product_id: l.product.id, quantity: +l.qty }
          : {
              name: l.name.trim(),
              quantity: +l.qty,
              unit_price: decimal(minor(l.price)),
            },
      ),
    };
    const json = JSON.stringify(body);
    if (intent.current?.json !== json)
      intent.current = { json, key: crypto.randomUUID() };
    const result = await api.createInvoice(body, intent.current.key);
    markCreated(true);
    router.replace("/invoices/" + result.id);
  }
  return (
    <>
      <PageHeader
        title={local ? "Preview invoice" : "New invoice"}
        back="/invoices"
      />
      <Feedback state={wallet} />
      {local ? (
        <p>
          Try your catalog and check totals here. Creating a payment link
          requires the Zcash backend.
        </p>
      ) : (
        wallet.data &&
        !ready && (
          <Alert info>
            {wallet.data.wallet?.status === "syncing"
              ? "Wallet is still syncing. Check again shortly."
              : admin
                ? "Connect a synced wallet to create invoices."
                : "Ask an admin to connect a synced wallet."}{" "}
            <Link className="text-link" href="/settings/wallet">
              Wallet settings
            </Link>
          </Alert>
        )
      )}
      <form
        className="split"
        onSubmit={(e) => {
          e.preventDefault();
          task.run(create, (e) => {
            if (e instanceof ApiError && e.status === 409) wallet.refresh();
          });
        }}
      >
        <fieldset className="panel pad stack" disabled={task.busy}>
          <div className="row">
            <h2>Line items</h2>
            <Currency value={currency} onChange={change} />
          </div>
          <Feedback state={products} />
          {lines.map((l, index) => (
            <fieldset key={l.key} className="line stack">
              <legend className="sr-only">Item {index + 1}</legend>
              <div className="row">
                <label className="grow">
                  Product
                  <select
                    value={l.product?.id || ""}
                    onChange={(e) => {
                      const product = choices.find(
                        (p) => p.id === e.target.value,
                      );
                      update(l.key, {
                        product,
                        name: product?.name || "",
                        price: product?.price || "",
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
              {!l.product && (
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
                    required
                    readOnly={!!l.product}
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
                    min="1"
                    max="10000"
                    step="1"
                    required
                    value={l.qty}
                    onChange={(e) => update(l.key, { qty: e.target.value })}
                  />
                </label>
              </div>
              <b className="text-right">
                {fmtFiat(decimal(lineTotal(l)), currency)}
              </b>
            </fieldset>
          ))}
          <button
            className="btn secondary"
            type="button"
            disabled={lines.length >= 50}
            onClick={() => setLines([...lines, fresh(counter.current++)])}
          >
            <Plus />
            Add item
          </button>
          <label>
            Reference (optional)
            <input
              maxLength={200}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
          <label>
            Note to customer (optional)
            <textarea
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <small>
              Visible at checkout. Leave out personal or sensitive information.
            </small>
          </label>
        </fieldset>
        <section className="panel pad stack sticky-card">
          <h2>Order summary</h2>
          {lines.map((l) => (
            <div className="row" key={l.key}>
              <span>
                {l.qty} × {l.name || "Custom item"}
              </span>
              <b>{fmtFiat(decimal(lineTotal(l)), currency)}</b>
            </div>
          ))}
          <hr />
          <div>
            <small>Estimated total</small>
            <div className="amount">{fmtFiat(decimal(total), currency)}</div>
          </div>
          {!local && (
            <p>The ZEC amount and rate are set when the invoice is created.</p>
          )}
          <Alert>
            {outdated
              ? "A product changed. Remove it or select the latest price."
              : task.error}
          </Alert>
          {local ? (
            <Link href="/products" className="btn secondary">
              Back to catalog
            </Link>
          ) : (
            <Submit busy={task.busy} disabled={created || !ready || outdated}>
              Create invoice
            </Submit>
          )}
        </section>
      </form>
      {next && (
        <Modal title={"Switch to " + next + "?"} close={() => setNext("")}>
          <p>
            Catalog items will be removed and custom prices cleared. No amounts
            will be converted.
          </p>
          <div className="actions">
            <button className="btn secondary" onClick={() => setNext("")}>
              Keep {currency}
            </button>
            <button
              className="btn"
              onClick={() => {
                const custom = lines
                  .filter((l) => !l.product)
                  .map((l) => ({ ...l, price: "" }));
                setLines(custom.length ? custom : [fresh(counter.current++)]);
                setCurrency(next);
                setNext("");
              }}
            >
              Switch currency
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
export default function Page() {
  return useSession().invoice ? <Form /> : <Forbidden />;
}
