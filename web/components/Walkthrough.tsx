"use client";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  ArrowUpRight,
  Coffee,
  Link2,
  ShieldCheck,
  ReceiptText,
  ArrowDown,
} from "lucide-react";
import { brand } from "@/lib/brand";
import { CopyButton } from "./ui";

const steps = [
  [
    "Price the order.",
    "Select items from your catalog or enter a custom price. The invoice fixes the ZEC amount when you create it.",
  ],
  [
    "Send one link.",
    "Each invoice gets its own address. Your customer scans the QR or opens a compatible wallet, without signing up.",
  ],
  [
    "Watch it clear.",
    "See when funds arrive and when the network confirms them. The payment goes straight to your wallet.",
  ],
];
const clamp = (x: number) => Math.max(0, Math.min(1, x));
export function Motion() {
  useEffect(() => {
    const hero = document.querySelector<HTMLElement>(".opening")!;
    const vault = document.querySelector<HTMLElement>(".vault")!;
    const end = document.querySelector<HTMLElement>(".last")!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    function paint() {
      frame = 0;
      const h = hero.getBoundingClientRect(),
        v = vault.getBoundingClientRect(),
        f = end.getBoundingClientRect();
      hero.style.setProperty(
        "--travel",
        String(reduced.matches ? 0 : clamp(-h.top / h.height)),
      );
      vault.style.setProperty(
        "--open",
        String(
          reduced.matches
            ? 1
            : clamp((innerHeight - v.top) / (innerHeight * 0.77)),
        ),
      );
      end.style.setProperty(
        "--finish",
        String(
          reduced.matches ? 0 : clamp((innerHeight - f.top) / innerHeight),
        ),
      );
    }
    function queue() {
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function tilt(e: PointerEvent) {
      if (reduced.matches || e.pointerType !== "mouse") return;
      const r = hero.getBoundingClientRect();
      hero.style.setProperty(
        "--x",
        String((e.clientX - r.left) / r.width - 0.5),
      );
      hero.style.setProperty(
        "--y",
        String((e.clientY - r.top) / r.height - 0.5),
      );
    }
    paint();
    addEventListener("scroll", queue, { passive: true });
    addEventListener("resize", queue);
    reduced.addEventListener("change", queue);
    hero.addEventListener("pointermove", tilt);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", queue);
      removeEventListener("resize", queue);
      reduced.removeEventListener("change", queue);
      hero.removeEventListener("pointermove", tilt);
    };
  }, []);
  return null;
}
function Sample({ index }: { index: number }) {
  return (
    <div className="sample">
      <div className="s-top">
        <b>
          <Coffee />
          Alma Coffee
        </b>
        <span>Example</span>
      </div>
      {index === 0 ? (
        <>
          <h3>New invoice</h3>
          <div className="s-line">
            <span>Flat white × 2</span>
            <b>3,500 KZT</b>
          </div>
          <div className="s-line">
            <span>House blend × 1</span>
            <b>9,000 KZT</b>
          </div>
          <div className="s-total">
            <ReceiptText />
            12,500 KZT
          </div>
        </>
      ) : index === 1 ? (
        <>
          <h3>Checkout</h3>
          <strong>0.08500000 ZEC</strong>
          <p>12,500 KZT</p>
          <div className="s-total">
            <Link2 />
            #AC-2048
          </div>
        </>
      ) : (
        <>
          <div className="s-ok">
            <Check />
          </div>
          <h3>Payment received</h3>
          <strong>0.08500000 ZEC</strong>
          <div className="s-total">
            <ShieldCheck />
            Confirmed
          </div>
        </>
      )}
    </div>
  );
}
export function Walkthrough() {
  const ref = useRef<HTMLElement>(null),
    [index, set] = useState(0);
  useEffect(() => {
    const box = ref.current!;
    let frame = 0;
    function paint() {
      frame = 0;
      const rect = box.getBoundingClientRect();
      if (!pinned(box)) return;
      const p = clamp(
        -rect.top / (rect.height - box.firstElementChild!.clientHeight),
      );
      box.style.setProperty("--position", String(p));
      set(Math.round(p * 2));
    }
    function queue() {
      if (!frame) frame = requestAnimationFrame(paint);
    }
    paint();
    addEventListener("scroll", queue, { passive: true });
    addEventListener("resize", queue);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", queue);
      removeEventListener("resize", queue);
    };
  }, []);
  function pinned(box: HTMLElement) {
    return getComputedStyle(box.firstElementChild!).position === "sticky";
  }
  function select(i: number) {
    const box = ref.current!;
    if (pinned(box))
      window.scrollTo({
        top:
          window.scrollY +
          box.getBoundingClientRect().top +
          ((box.offsetHeight - box.firstElementChild!.clientHeight) * i) / 2,
        behavior: "smooth",
      });
    else set(i);
  }
  return (
    <section className="journey" id="how" ref={ref}>
      <div className="stage">
        <div className="bounds duo">
          <div className="story">
            <span className="eyebrow">How it works</span>
            <h2>
              One order.
              <br />
              <em>Three steps.</em>
            </h2>
            <div className="track">
              {steps.map(([title, text], i) => (
                <div className={index === i ? "current" : ""} key={title}>
                  <button
                    type="button"
                    onClick={() => select(i)}
                    aria-expanded={index === i}
                    aria-controls={"step-" + i}
                  >
                    <span>0{i + 1}</span>
                    {title}
                  </button>
                  <p hidden={index !== i} id={"step-" + i}>
                    {text}
                  </p>
                </div>
              ))}
            </div>
            <a href="#privacy" className="skip-tour">
              Wallet privacy <ArrowDown />
            </a>
          </div>
          <div className="showroom">
            <div className="rails" />
            {steps.map(([key], i) => (
              <div
                key={key}
                className="slide"
                aria-hidden={index !== i}
                data-active={index === i}
                style={{ "--delta": i - index } as React.CSSProperties}
              >
                <Sample index={i} />
              </div>
            ))}
            <div className="meter">
              <div />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

const examples = [
  [
    "Invoices",
    "POST /api/v1/invoices",
    '{"currency":"KZT","external_reference":"AC-2048","items":[{"name":"Flat white","unit_price":"1750.00","quantity":2},{"name":"House blend","unit_price":"9000.00","quantity":1}]}',
  ],
  [
    "Webhooks",
    "POST /api/v1/integrations/webhooks",
    '{"url":"https://example.com/payment-events","events":["invoice.paid","invoice.underpaid","invoice.review_required"]}',
  ],
];
export function Developer() {
  const [active, set] = useState(0);
  const [, route, sample] = examples[active],
    body = JSON.stringify(JSON.parse(sample), null, 2);
  return (
    <section className="developer" id="developers">
      <div className="bounds duo">
        <div className="chapter">
          <span className="eyebrow">For developers</span>
          <h2>
            From your store
            <br />
            <em>to checkout.</em>
          </h2>
          <p>
            {active
              ? "Choose invoice events in Settings to notify your server. Webhook setup requires an admin session and CSRF token."
              : "Create invoices from your server with a bearer API key. Keep the same Idempotency-Key when retrying an order."}
          </p>
          <a
            href={brand.repo}
            className="inline"
            target="_blank"
            rel="noreferrer"
          >
            Explore on GitHub <ArrowUpRight />
          </a>
        </div>
        <div className="terminal">
          <div className="switcher">
            {examples.map(([label], i) => (
              <button
                type="button"
                key={label}
                aria-pressed={active === i}
                onClick={() => set(i)}
              >
                {label}
              </button>
            ))}
            <CopyButton small value={body} label="Copy request body" />
          </div>
          <div className="request">{route}</div>
          <pre>
            <code>
              {body
                .split(/("[^"]+"(?=:))/g)
                .map((piece, i) =>
                  i % 2 ? <span key={i}>{piece}</span> : piece,
                )}
            </code>
          </pre>
        </div>
      </div>
    </section>
  );
}
