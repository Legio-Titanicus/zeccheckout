import { useState } from "react";
import { Package, Plus, Search, Pencil } from "lucide-react";
import { CURRENCIES, fmtFiat, validPrice } from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type { Product } from "@/lib/types";
import { Alert, EmptyState, Modal, StatusPill } from "./ui";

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
          <h1 className="font-head text-2xl font-bold text-[#1b2231]">
            Products
          </h1>
          <p className="text-[13.5px] text-[#596476]">
            Maintain your catalog with exact 2-decimal fiat pricing.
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

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-4 w-4 text-[#596476] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            className="input pl-9"
            placeholder="Search products…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-xs font-medium text-[#596476]">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          Show deactivated
        </label>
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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#e4e2df] bg-[#f8f6f2] text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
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
                    <td className="px-5 py-3">
                      <div className="font-semibold text-[#1b2231]">
                        {p.name}
                      </div>
                      {p.description && (
                        <div className="text-xs text-[#596476] truncate max-w-md">
                          {p.description}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#1b2231]">
                      {fmtFiat(p.price, p.currency)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill status={p.is_active ? "paid" : "cancelled"} />
                      <span className="sr-only">
                        {p.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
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
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="field-label">
            Price
            <input
              className="input"
              required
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
          Image URL (https:// optional)
          <input
            className="input"
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="https://..."
          />
        </label>
        {!isNew && (
          <label className="flex items-center gap-2 text-xs font-medium text-[#1b2231]">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Product is active and available for new invoices
          </label>
        )}
        <Alert>{error}</Alert>
        <div className="flex justify-end gap-2 pt-1">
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
