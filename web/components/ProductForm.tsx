"use client";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/api";
import type { Product } from "@/lib/types";
import { validPrice } from "@/lib/format";
import { useSession } from "@/lib/session";
import { useAction } from "@/lib/live";
import { Alert, Confirm, Currency, Submit } from "./ui";
export function Deactivate({
  product,
  done,
}: {
  product: Product;
  done: () => void;
}) {
  return (
    <Confirm
      label="Deactivate"
      action={async () => {
        await api.deactivateProduct(product.id);
        done();
      }}
    >
      Remove {product.name} from the selection for new invoices?
    </Confirm>
  );
}
export function ProductForm({ product: p }: { product?: Product }) {
  const { manage, merchant } = useSession(),
    router = useRouter(),
    task = useAction();
  const [currency, set] = useState(p?.currency || merchant.default_currency);
  const dirty = useRef(false);
  useEffect(() => {
    function leave(e: BeforeUnloadEvent) {
      if (dirty.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    function click(e: MouseEvent) {
      if (
        dirty.current &&
        e.target instanceof Element &&
        e.target.closest("a[href]") &&
        !confirm("Discard unsaved product changes?")
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    window.addEventListener("beforeunload", leave);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", leave);
      document.removeEventListener("click", click, true);
    };
  }, []);
  const done = () => {
    dirty.current = false;
    router.replace("/products");
  };
  function save(data: FormData) {
    const field = (k: string) => String(data.get(k) || "").trim();
    const body = {
      name: field("name"),
      description: field("description"),
      currency,
      price: field("price").replace(",", "."),
      image_url: field("image_url"),
    };
    if (!body.name || !validPrice(body.price)) {
      task.setError("Enter a name and positive price with up to two decimals.");
      return;
    }
    if (body.image_url && body.image_url !== p?.image_url) {
      try {
        const url = new URL(body.image_url);
        if (url.protocol !== "https:" || url.username || url.password)
          throw Error();
      } catch {
        task.setError("Use an HTTPS image URL without embedded credentials.");
        return;
      }
    }
    task.run(async () => {
      if (p)
        await api.updateProduct(p.id, {
          ...body,
          ...(!p.is_active ? { is_active: field("activate") === "on" } : {}),
        });
      else await api.createProduct(body);
      done();
    });
  }
  return (
    <form
      className="panel pad form-width stack"
      onChange={() => (dirty.current = true)}
      onSubmit={(e) => {
        e.preventDefault();
        save(new FormData(e.currentTarget));
      }}
    >
      <fieldset className="stack" disabled={!manage || task.busy}>
        <label>
          Product name
          <input required name="name" maxLength={255} defaultValue={p?.name} />
        </label>
        <div className="fields">
          <label>
            Unit price
            <input
              required
              name="price"
              inputMode="decimal"
              placeholder="0.00"
              defaultValue={p?.price}
            />
          </label>
          <Currency value={currency} onChange={set} />
        </div>
        <label>
          Description
          <textarea
            name="description"
            maxLength={4000}
            defaultValue={p?.description}
          />
        </label>
        <label>
          Image URL (optional)
          <input
            type="url"
            name="image_url"
            placeholder="https://…"
            defaultValue={p?.image_url || ""}
          />
        </label>
        {p && !p.is_active && (
          <label className="check">
            <input type="checkbox" name="activate" />
            Reactivate this product
          </label>
        )}
      </fieldset>
      <Alert>{task.error}</Alert>
      <div className="actions">
        {manage && (
          <Submit busy={task.busy}>{p ? "Save changes" : "Add product"}</Submit>
        )}
        <Link className="btn secondary" href="/products">
          {manage ? "Cancel" : "Back"}
        </Link>
        {manage && p?.is_active && <Deactivate product={p} done={done} />}
      </div>
    </form>
  );
}
