"use client";
import Link from "next/link";
import { ChevronRight, Ban, ReceiptText } from "lucide-react";
import { api } from "@/lib/api";
import { fmtDate, fmtFiat, shortId } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { Invoice } from "@/lib/types";
import { Confirm, CopyButton, Status, Empty } from "./ui";
export const reference = (i: Invoice) =>
  i.external_reference || "#" + shortId(i.id);
export function CancelInvoice({
  invoice,
  refresh,
  small = false,
}: {
  invoice: Invoice;
  refresh: () => void;
  small?: boolean;
}) {
  const { manage } = useSession();
  if (!manage || invoice.status !== "pending") return null;
  return (
    <Confirm
      label="Cancel invoice"
      trigger={small ? <Ban /> : undefined}
      className={small ? "icon danger" : "danger"}
      action={async () => {
        try {
          await api.cancelInvoice(invoice.id);
        } finally {
          refresh();
        }
      }}
    >
      Stop accepting payments for {reference(invoice)}. A payment already in
      transit could still arrive.
    </Confirm>
  );
}
export function InvoiceTable({
  items,
  refresh,
  compact = false,
  filtered = false,
}: {
  items: Invoice[];
  refresh: () => void;
  compact?: boolean;
  filtered?: boolean;
}) {
  if (!items.length)
    return (
      <Empty>
        <ReceiptText />
        {filtered
          ? "No invoices match this status."
          : "Your first invoice starts here."}
      </Empty>
    );
  return (
    <div className="records">
      <table>
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Amount</th>
            <th>Status</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td>
                <Link href={"/invoices/" + i.id}>{reference(i)}</Link>
                <small>{fmtDate(i.created_at)}</small>
              </td>
              <td>
                <b>{fmtFiat(i.total_fiat, i.currency)}</b>
                <small>{i.amount_zec} ZEC</small>
              </td>
              <td>
                <Status status={i.status} />
              </td>
              <td>
                <div className="actions">
                  {!compact && (
                    <>
                      <CopyButton
                        value={i.checkout_url}
                        label="Copy checkout link"
                        small
                      />
                      <CancelInvoice invoice={i} refresh={refresh} small />
                    </>
                  )}
                  <Link
                    className="icon"
                    aria-label={"View " + reference(i)}
                    href={"/invoices/" + i.id}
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
  );
}
