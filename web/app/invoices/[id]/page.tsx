"use client";
import { useParams } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { api } from "@/lib/api";
import { useLive } from "@/lib/live";
import { fmtFiat, fmtDate, subZec } from "@/lib/format";
import { Order } from "@/components/Order";
import { CancelInvoice, reference } from "@/components/Invoices";
import {
  Status,
  NetBadge,
  PageHeader,
  Feedback,
  CopyButton,
  CopyField,
} from "@/components/ui";
export default function Page() {
  const { id } = useParams<{ id: string }>();
  const state = useLive((s) => api.invoice(id, s), 6000, id),
    i = state.data;
  return (
    <>
      <PageHeader title={i ? reference(i) : "Invoice"} back="/invoices">
        {i && <Status status={i.status} />}
      </PageHeader>
      <Feedback state={state} />
      {i && (
        <div className="split">
          <section className="panel pad stack">
            <h2>Order details</h2>
            <Order bill={i} />
            <CopyField value={i.id} label="Invoice ID" />
            <dl>
              <dt>Created</dt>
              <dd>{fmtDate(i.created_at, true)}</dd>
              <dt>Expires</dt>
              <dd>{fmtDate(i.expires_at, true)}</dd>
              {i.paid_at && (
                <>
                  <dt>Paid</dt>
                  <dd>{fmtDate(i.paid_at, true)}</dd>
                </>
              )}
              <dt>Rate per ZEC</dt>
              <dd>
                {i.exchange_rate} {i.currency}
              </dd>
              <dt>Source</dt>
              <dd>{i.exchange_rate_source}</dd>
              <dt>Confirmations (highest)</dt>
              <dd>{i.confirmations}</dd>
            </dl>
            <CancelInvoice invoice={i} refresh={state.refresh} />
          </section>
          <section className="panel pad stack">
            <div className="row">
              <h2>Payment</h2>
              <NetBadge network={i.network} />
            </div>
            <div>
              <h2 className="amount">{fmtFiat(i.total_fiat, i.currency)}</h2>
              <p>{i.amount_zec} ZEC</p>
            </div>
            <dl>
              <dt>Received</dt>
              <dd>{i.received_zec} ZEC</dd>
              {i.status === "underpaid" && (
                <>
                  <dt>Remaining</dt>
                  <dd>{subZec(i.amount_zec, i.received_zec)} ZEC</dd>
                </>
              )}
              {i.status === "overpaid" && (
                <>
                  <dt>Extra</dt>
                  <dd>{subZec(i.received_zec, i.amount_zec)} ZEC</dd>
                </>
              )}
            </dl>
            <CopyField label="Receiving address" value={i.receiving_address} />
            <CopyButton
              primary
              label="Copy checkout link"
              value={i.checkout_url}
            />
            <a
              className="btn secondary"
              target="_blank"
              rel="noreferrer"
              href={"/checkout/" + encodeURIComponent(i.public_token)}
            >
              Open checkout
              <ArrowUpRight />
            </a>
          </section>
        </div>
      )}
    </>
  );
}
