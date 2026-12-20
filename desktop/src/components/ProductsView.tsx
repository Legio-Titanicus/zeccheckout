import { useState } from "react";
import { Package, Plus, Search, Pencil } from "lucide-react";
import { CURRENCIES, fmtFiat, validPrice } from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type { Product } from "@/lib/types";
import { Alert, CheckboxField, EmptyState, Modal, StatusPill } from "./ui";

export function ProductsView({
  products,
  defaultCurrency,
  onRefresh,
}: {
  products: Product[];
  defaultCurrency: string;
  onRefresh: () => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Product | "new" | null>(null);

  const visible = products.filter((p) => {
    const matchText =
      !query.trim() ||
      p.name.toLowerCase().includes(query.trim().toLowerCase());
    const matchActive = showArchived ? true : p.is_active;
    return matchText && matchActive;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="page-title">Products</h1>
          <p className="mt-0.5 text-[13.5px] text-[#596476]">
            Manage your catalog items and pricing.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setEditing("new")}
        >
          <Plus className="h-4 w-4" />
          Add product
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="h-4 w-4 text-[#596476] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            className="input pl-10"
            placeholder="Search products…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <CheckboxField
          inline
          checked={showArchived}
          onChange={setShowArchived}
        >
          Show inactive
        </CheckboxField>
      </div>

      <section className="panel overflow-hidden">
        {visible.length === 0 ? (
          <EmptyState
            icon={<Package className="h-5 w-5" />}
            title="No products found"
            description="Add catalog items so creating invoices takes seconds."
            action={
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setEditing("new")}
              >
                Add first product
              </button>
            }
          />
        ) : (
          <div className="table-shell">
            <table>
              <thead className="border-b border-[#dfddd8] bg-[#f8f6f2] text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
                <tr>
                  <th className="px-5 py-2.5">Product</th>
                  <th className="px-4 py-2.5">Price</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efede9]">
                {visible.map((p) => (
                  <tr key={p.id}>
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-[#1b2231]">
                        {p.name}
                      </div>
                      {p.description && (
                        <div className="text-xs text-[#596476] truncate max-w-md mt-0.5">
                          {p.description}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-[#1b2231] whitespace-nowrap">
                      {fmtFiat(p.price, p.currency)}
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusPill status={p.is_active ? "active" : "inactive"} />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setEditing(p)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ProductModal
        key={editing === "new" ? "new" : editing?.id ?? "closed"}
        product={editing}
        defaultCurrency={defaultCurrency}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await onRefresh();
        }}
      />
    </div>
  );
}

function ProductModal({
  product,
  defaultCurrency,
  onClose,
  onSaved,
}: {
  product: Product | "new" | null;
  defaultCurrency: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = product === "new";
  const initial = product && product !== "new" ? product : null;
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [price, setPrice] = useState(initial?.price ?? "");
  const [currency, setCurrency] = useState(
    initial?.currency ?? defaultCurrency ?? "KZT",
  );
  const [imageUrl, setImageUrl] = useState(initial?.image_url ?? "");
  const [isActive, setIsActive] = useState(initial?.is_active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!product) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!validPrice(price)) {
      setError("Enter a positive price with up to 2 decimal places.");
      return;
    }
    setBusy(true);
    try {
      if (isNew) {
        await desktopApi.createProduct({
          name,
          description,
          price,
          currency,
          image_url: imageUrl || undefined,
        });
      } else if (initial) {
        await desktopApi.updateProduct(initial.id, {
          name,
          description,
          price,
          currency,
          image_url: imageUrl,
          is_active: isActive,
        });
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(product)}
      title={isNew ? "Add product" : "Edit product"}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <label className="field-label">
          Name
          <input
            className="input"
            required
            maxLength={255}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Espresso"
          />
        </label>
        <div className="grid sm:grid-cols-2 gap-3.5">
          <label className="field-label">
            Price
            <input
              className="input"
              required
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="1500.00"
            />
          </label>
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
        </div>
        <label className="field-label">
          Description
          <textarea
            className="input"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional description"
          />
        </label>
        <label className="field-label">
          Image URL (optional)
          <input
            className="input"
            type="url"
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="https://…"
          />
        </label>
        {!isNew && (
          <CheckboxField checked={isActive} onChange={setIsActive}>
            Product is active and available for new invoices
          </CheckboxField>
        )}
        <Alert>{error}</Alert>
        <div className="flex flex-wrap justify-end gap-2.5 pt-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className="btn btn-primary">
            {busy ? "Saving…" : isNew ? "Create product" : "Save changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
