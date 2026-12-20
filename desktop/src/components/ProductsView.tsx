import { useState } from "react";
import { Plus } from "lucide-react";
import { fmtFiat, validPrice } from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type { Product } from "@/lib/types";
import {
  Alert,
  Confirm,
  Currency,
  Empty,
  PageHeader,
  Status,
  Submit,
} from "./ui";

// Mirrors web/app/products/* layout exactly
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
  const [filter, setFilter] = useState("active");
  const [editing, setEditing] = useState<Product | "new" | null>(null);

  if (editing) {
    return (
      <ProductEditor
        product={editing === "new" ? null : editing}
        defaultCurrency={defaultCurrency}
        onBack={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await onRefresh();
        }}
      />
    );
  }

  const visible = products.filter((p) => {
    const matchText =
      !query.trim() ||
      p.name.toLowerCase().includes(query.trim().toLowerCase());
    const matchState =
      filter === "all"
        ? true
        : filter === "active"
          ? p.is_active
          : !p.is_active;
    return matchText && matchState;
  });

  return (
    <>
      <PageHeader title="Products">
        <button type="button" className="btn" onClick={() => setEditing("new")}>
          <Plus />
          Add product
        </button>
      </PageHeader>

      <section className="panel">
        <div className="toolbar">
          <div className="toolbar-search">
            <input
              type="search"
              placeholder="Search products…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            aria-label="Filter products"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="all">All products</option>
          </select>
        </div>

        {visible.length ? (
          <div className="records">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Price</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <button
                        type="button"
                        className="table-link"
                        onClick={() => setEditing(p)}
                      >
                        {p.name}
                      </button>
                      {p.description && <small>{p.description}</small>}
                    </td>
                    <td>
                      <b>{fmtFiat(p.price, p.currency)}</b>
                    </td>
                    <td>
                      <Status status={p.is_active ? "active" : "inactive"} />
                    </td>
                    <td>
                      <div className="actions">
                        <button
                          type="button"
                          className="row-link"
                          onClick={() => setEditing(p)}
                        >
                          Edit
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No products found.</Empty>
        )}
      </section>
    </>
  );
}

function ProductEditor({
  product,
  defaultCurrency,
  onBack,
  onSaved,
}: {
  product: Product | null;
  defaultCurrency: string;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(product?.name ?? "");
  const [price, setPrice] = useState(product?.price ?? "");
  const [currency, setCurrency] = useState(
    product?.currency ?? defaultCurrency ?? "KZT",
  );
  const [description, setDescription] = useState(product?.description ?? "");
  const [imageUrl, setImageUrl] = useState(product?.image_url ?? "");
  const [isActive, setIsActive] = useState(product?.is_active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!validPrice(price)) {
      setError("Enter a positive price with up to two decimals.");
      return;
    }
    setBusy(true);
    try {
      if (product) {
        await desktopApi.updateProduct(product.id, {
          name,
          description,
          price,
          currency,
          image_url: imageUrl,
          is_active: isActive,
        });
      } else {
        await desktopApi.createProduct({
          name,
          description,
          price,
          currency,
          image_url: imageUrl || undefined,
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
    <>
      <PageHeader
        title={product ? "Edit product" : "Add product"}
        backLabel="Products"
        onBack={onBack}
      />
      <form className="panel pad stack form-width" onSubmit={submit}>
        <label>
          Name
          <input
            required
            maxLength={255}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Espresso"
          />
        </label>
        <div className="fields">
          <label>
            Price
            <input
              required
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(",", "."))}
              placeholder="1500.00"
            />
          </label>
          <Currency value={currency} onChange={setCurrency} />
        </div>
        <label>
          Description
          <textarea
            maxLength={4000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional description"
          />
        </label>
        <label>
          Image URL
          <input
            type="url"
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="https://…"
          />
        </label>
        {product && (
          <label className="check">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Active in catalog
          </label>
        )}
        <Alert>{error}</Alert>
        <div className="actions">
          <Submit busy={busy}>
            {product ? "Save changes" : "Create product"}
          </Submit>
          {product && product.is_active && (
            <Confirm
              label="Deactivate"
              action={async () => {
                await desktopApi.deactivateProduct(product.id);
                onSaved();
              }}
            >
              Remove this product from new invoices? Existing invoices keep
              their snapshot.
            </Confirm>
          )}
        </div>
      </form>
    </>
  );
}
