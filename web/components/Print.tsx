import { Check, Coffee } from "lucide-react";
import { brand } from "@/lib/brand";

// Banknote-style linework. Reuse one curve at different angles.
export function Rosette({ id }: { id: string }) {
  return (
    <svg
      className="rosette"
      aria-hidden="true"
      viewBox="-400 -400 800 800"
      fill="none"
    >
      <defs>
        <ellipse id={id} cx="118" cy="0" rx="250" ry="138" />
      </defs>
      {Array.from({ length: 120 }, (_, i) => (
        <use
          key={i}
          href={"#" + id}
          transform={"rotate(" + i * 3 + ")"}
          stroke="currentColor"
          strokeWidth=".65"
        />
      ))}
      <circle
        r="378"
        stroke="currentColor"
        strokeDasharray="1 7"
        strokeWidth="5"
      />
    </svg>
  );
}

export function Printer() {
  return (
    <div className="press" aria-label="Example receipt from Alma Coffee">
      <div className="housing">
        <div className="cap">
          <b>{brand.name}</b>
          <div className="vents" />
          <i />
        </div>
        <div className="slot" />
      </div>
      <div className="chute">
        <div className="ticket">
          <div className="t-brand">
            <Coffee /> Alma Coffee
          </div>
          <div className="t-meta">
            <span>#AC-2048</span>
            <span>Example</span>
          </div>
          <div className="t-lines">
            <div>
              2 × Flat white<span>3,500</span>
            </div>
            <div>
              1 × House blend<span>9,000</span>
            </div>
          </div>
          <div className="t-total">
            12,500 <span>KZT</span>
          </div>
          <div className="t-zec">0.08500000 ZEC</div>
          <div className="t-stamp">
            <Check />
            Paid
          </div>
          <div className="bars" />
        </div>
      </div>
    </div>
  );
}
