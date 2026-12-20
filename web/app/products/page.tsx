"use client";
import { Suspense } from "react";
import Link from "next/link";
import { Plus, Package, Search, ChevronRight } from "lucide-react";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useLive } from "@/lib/live";
import { fmtFiat } from "@/lib/format";
import { PageHeader, Empty, Feedback, Status } from "@/components/ui";
import { Pager, useList } from "@/components/Listing";
import { Deactivate } from "@/components/ProductForm";
function List() {
  const { manage } = useSession(),
    list = useList(),
    q = list.params.get("q") || "",
    active = list.params.get("active") || "";
  const state = useLive(
    (s) =>
      api.products({ q, active, offset: list.offset, limit: list.limit }, s),
    0,
    list.params.toString(),
  );
  return (
    <section className="panel">
      <div className="toolbar">
        <form
          className="inline grow"
          onSubmit={(e) => {
            e.preventDefault();
            list.change({
              q: String(new FormData(e.currentTarget).get("q")).trim(),
            });
          }}
        >
          <input
            key={q}
            name="q"
            type="search"
            placeholder="Search products…"
            aria-label="Search products"
            defaultValue={q}
          />
          <button className="icon" aria-label="Search">
            <Search />
          </button>
        </form>
        <select
          aria-label="Availability"
          value={active}
          onChange={(e) => list.change({ active: e.target.value })}
        >
          <option value="">All products</option>
          <option value="true">Active</option>
          <option value="false">Inactive</option>
        </select>
      </div>
      <Feedback state={state} />
      {state.data && (
        <>
          {state.data.items.length ? (
            <div className="records">
              <table>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Unit price</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {state.data.items.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link className="inline" href={"/products/" + p.id}>
                          <Package />
                          {p.name}
                        </Link>
                      </td>
                      <td>{fmtFiat(p.price, p.currency)}</td>
                      <td>
                        <Status status={p.is_active ? "active" : "inactive"} />
                      </td>
                      <td>
                        <div className="actions">
                          {manage && p.is_active && (
                            <Deactivate product={p} done={state.refresh} />
                          )}
                          <Link
                            href={"/products/" + p.id}
                            aria-label={"Open " + p.name}
                            className="icon"
                          >
                            <ChevronRight />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>
              <Package />
              {q || active
                ? "No matching products."
                : "Add products to reuse prices on invoices."}
            </Empty>
          )}
          <Pager list={list} total={state.data.total} />
        </>
      )}
    </section>
  );
}
export default function Page() {
  return (
    <>
      <PageHeader title="Products">
        {useSession().manage && (
          <Link href="/products/create" className="btn">
            <Plus />
            Add product
          </Link>
        )}
      </PageHeader>
      <Suspense fallback={<div className="skeleton" />}>
        <List />
      </Suspense>
    </>
  );
}
