"use client";
import { useState } from "react";
import { FilePlus2, Link2, Wallet, ChevronRight } from "lucide-react";
import { Receipt } from "./Preview";
const steps = [
  [
    FilePlus2,
    "Create an invoice",
    "Pick a product or enter a custom amount in KZT, USD, EUR or RUB. The invoice locks in the ZEC amount.",
  ],
  [
    Link2,
    "Share checkout",
    "Send a payment link. Customers can scan a QR code or open their Zcash wallet without signing up.",
  ],
  [
    Wallet,
    "Receive payment",
    "Follow confirmations in your dashboard. Funds arrive directly in your own Zcash wallet.",
  ],
] as const;
export function Walkthrough() {
  const [step, set] = useState(0);
  return (
    <section className="walk bounds" id="how">
      <div>
        <h2>How it works</h2>
        {steps.map(([Icon, title, copy], i) => (
          <div className="walk-step" key={title}>
            <button
              type="button"
              onClick={() => set(i)}
              aria-expanded={step === i}
              aria-controls={"step" + i}
            >
              <Icon />
              {title}
              <ChevronRight />
            </button>
            <p id={"step" + i} hidden={step !== i}>
              {copy}
            </p>
          </div>
        ))}
      </div>
      <div className="walk-art">
        <Receipt step={step} />
      </div>
    </section>
  );
}
