import { Check, Coffee, Link2 } from "lucide-react";
export function Engraving() {
  return (
    <svg
      className="engraving"
      viewBox="0 0 1120 760"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="fade" x1="0" y1="0.4" x2="1" y2="0.2">
          <stop stopColor="currentColor" stopOpacity="0" />
          <stop offset=".37" stopColor="currentColor" stopOpacity=".42" />
          <stop offset=".8" stopColor="currentColor" stopOpacity=".85" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".54" />
        </linearGradient>
      </defs>
      <g stroke="url(#fade)" fill="none" strokeWidth=".85">
        {Array.from({ length: 76 }, (_, i) => (
          <path
            key={i}
            d={
              "M-50 " +
              (510 + i * 4) +
              " C260 " +
              (705 + i * 4) +
              " 310 " +
              (130 + i * 5.8) +
              " 650 " +
              (286 + i * 3.6) +
              " S1010 " +
              (170 + i * 4.8) +
              " 1190 " +
              (70 + i * 4)
            }
          />
        ))}
      </g>
      <g stroke="url(#fade)" fill="none" strokeWidth=".62" opacity=".56">
        {Array.from({ length: 42 }, (_, i) => (
          <path
            key={i}
            d={
              "M100 " +
              (700 + i * 3) +
              " C360 " +
              (380 + i * 5) +
              " 440 " +
              (710 - i * 3) +
              " 680 " +
              (500 - i * 3) +
              " S1050 " +
              (580 - i * 9) +
              " 1180 " +
              (580 - i * 7)
            }
          />
        ))}
      </g>
    </svg>
  );
}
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
export function Preview() {
  return (
    <div className="art">
      <Receipt />
    </div>
  );
}
