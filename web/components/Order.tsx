import type { Invoice, PublicInvoice } from "@/lib/types";
import { fmtFiat } from "@/lib/format";
export function Order({ bill }: { bill: Invoice | PublicInvoice }) {
  return (
    <div className="order">
      {bill.items?.map((line, i) => (
        <div key={i} className="row">
          <div>
            {line.product_name}
            <small>
              {line.quantity} × {fmtFiat(line.unit_price, bill.currency)}
            </small>
          </div>
          <strong>{fmtFiat(line.total_price, bill.currency)}</strong>
        </div>
      ))}
      <div className="row">
        <b>Total</b>
        <b>{fmtFiat(bill.total_fiat, bill.currency)}</b>
      </div>
      {bill.note && <p className="note">{bill.note}</p>}
    </div>
  );
}
