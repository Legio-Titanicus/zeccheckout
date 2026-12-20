"use client";
import { Suspense } from "react";
import { useList, Pager } from "@/components/Listing";
import { InvoiceTable } from "@/components/Invoices";
import { PageHeader, NewInvoice, Feedback } from "@/components/ui";
import { useSession } from "@/lib/session";
import { useLive } from "@/lib/live";
import { api } from "@/lib/api";
import { STATUS_LABEL } from "@/lib/format";
function List() {
  const list = useList(),
    status = list.params.get("status") || "";
  const state = useLive(
    (s) => api.invoices({ status, limit: list.limit, offset: list.offset }, s),
    10000,
    list.params.toString(),
  );
  return (
    <section className="panel">
      <div className="toolbar">
        <select
          aria-label="Invoice status"
          value={status}
          onChange={(e) => list.change({ status: e.target.value })}
        >
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABEL).map(([v, k]) => (
            <option value={v} key={v}>
              {k}
            </option>
          ))}
        </select>
      </div>
      <Feedback state={state} />
      {state.data && (
        <>
          <InvoiceTable
            items={state.data.items}
            refresh={state.refresh}
            filtered={!!status}
          />
          <Pager list={list} total={state.data.total} />
        </>
      )}
    </section>
  );
}
export default function Page() {
  const { invoice, network } = useSession();
  return (
    <>
      <PageHeader title="Invoices">
        {invoice && <NewInvoice preview={network === "local"} />}
      </PageHeader>
      {network === "local" && (
        <p>
          Preview orders using your local catalog. Sending invoices and
          collecting payments require the Zcash backend.
        </p>
      )}
      <Suspense fallback={<div className="skeleton" />}>
        <List />
      </Suspense>
    </>
  );
}
