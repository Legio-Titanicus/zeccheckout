import { Check, Coffee, Link2 } from "lucide-react";

// Example receipt card copied from web/components/Preview.tsx
export function Receipt({ step = 2 }: { step?: number }) {
  const Icon = [Coffee, Link2, Check][step];
  return (
    <div className="paper">
      <div className="paper-top row">
        <b className="inline">
          <span className="shop">
            <Coffee />
          </span>
          Alma Coffee
        </b>
        <span className="example">Example</span>
      </div>
      <div className="paper-body">
        <span className={"seal " + (step === 2 ? "" : "draft")}>
          <Icon />
        </span>
        <b>{["Invoice created", "Checkout ready", "Payment received"][step]}</b>
        <div className="paper-amount">
          12,500.00 <span>KZT</span>
        </div>
        <span className="paper-zec">0.08500000 ZEC</span>
      </div>
      <div className="tear" />
      <div className="paper-foot">
        <div className="row">
          <span>Invoice</span>
          <b>#AC-2048</b>
        </div>
        <div className="row">
          <span>Payment method</span>
          <b className="inline">
            <span className="currency-z">Z</span>Shielded Zcash
          </b>
        </div>
        <div className="bars" aria-hidden="true" />
      </div>
    </div>
  );
}
