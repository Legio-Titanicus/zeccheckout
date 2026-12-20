"use client";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  Menu,
  X,
  Coffee,
  Link2,
  ShieldCheck,
  ReceiptText,
} from "lucide-react";
import { Logo } from "./ui";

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
    const device = navigator as Navigator & {
      deviceMemory?: number;
      connection?: { saveData: boolean };
    };
    const lite =
      !!device.connection?.saveData ||
      (device.deviceMemory ?? 8) <= 4 ||
      (device.hardwareConcurrency || 8) <= 4;
    const root = hero.closest(".scene")!;
    let frame = 0,
      x = 0,
      y = 0;
    function put(node: HTMLElement, name: string, n: number) {
      const v = n.toFixed(3);
      if (node.style.getPropertyValue(name) !== v)
        node.style.setProperty(name, v);
    }
    function paint() {
      frame = 0;
      const still = lite || reduced.matches;
      root.classList.toggle("still", still);
      const h = hero.getBoundingClientRect(),
        v = vault.getBoundingClientRect(),
        f = end.getBoundingClientRect();
      put(hero, "--travel", still ? 0 : clamp(-h.top / h.height));
      put(hero, "--x", still ? 0 : x);
      put(hero, "--y", still ? 0 : y);
      put(
        vault,
        "--open",
        still ? 1 : clamp((innerHeight - v.top) / (innerHeight * 0.77)),
      );
      put(
        end,
        "--finish",
        still ? 0 : clamp((innerHeight - f.top) / innerHeight),
      );
    }
    function queue() {
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function tilt(e: PointerEvent) {
      if (lite || reduced.matches || e.pointerType !== "mouse") return;
      x = e.clientX / innerWidth - 0.5;
      y = e.clientY / innerHeight - 0.5;
      queue();
    }
    function reset() {
      x = y = 0;
      queue();
    }
    function scroll() {
      if (!lite && !reduced.matches) queue();
    }
    paint();
    addEventListener("scroll", scroll, { passive: true });
    addEventListener("resize", queue);
    reduced.addEventListener("change", queue);
    hero.addEventListener("pointermove", tilt);
    hero.addEventListener("pointerleave", reset);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", scroll);
      removeEventListener("resize", queue);
      reduced.removeEventListener("change", queue);
      hero.removeEventListener("pointermove", tilt);
      hero.removeEventListener("pointerleave", reset);
    };
  }, []);
  return null;
}
export function SiteMenu() {
  return (
    <div className="phone-links">
      <button
        type="button"
        popoverTarget="sections"
        aria-label="Open navigation"
      >
        <Menu />
      </button>
      <div
        popover="auto"
        id="sections"
        onClick={(e) => {
          if ((e.target as Element).closest("a")) e.currentTarget.hidePopover();
        }}
      >
        <button
          type="button"
          popoverTarget="sections"
          aria-label="Close navigation"
        >
          <X />
        </button>
        <a href="#how">How it works</a>
        <a href="#privacy">Privacy</a>
        <a href="#app">Desktop app</a>
        <a href="#faq">FAQ</a>
      </div>
    </div>
  );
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
      if (box.closest(".still") || !pinned(box)) return;
      const rect = box.getBoundingClientRect();
      const p = clamp(
        -rect.top / (rect.height - box.firstElementChild!.clientHeight),
      );
      const value = p.toFixed(3);
      if (box.style.getPropertyValue("--position") === value) return;
      box.style.setProperty("--position", value);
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
              Wallet privacy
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

const screens = [
  {
    name: "Overview",
    label: "Total sales",
    value: "23,250 KZT",
    rows: [
      ["Paid invoices", "3"],
      ["Awaiting payment", "1"],
      ["Needs review", "0"],
    ],
  },
  {
    name: "Invoices",
    label: "Latest invoice",
    value: "#AC-2048",
    rows: [
      ["12,500 KZT", "Paid"],
      ["1,750 KZT", "Pending"],
      ["9,000 KZT", "Paid"],
    ],
  },
  {
    name: "Products",
    label: "Catalog",
    value: "3 products",
    rows: [
      ["Flat white", "1,750 KZT"],
      ["House blend", "9,000 KZT"],
      ["Espresso", "1,200 KZT"],
    ],
  },
];
export function DesktopPreview() {
  const [active, setActive] = useState(0);
  const screen = screens[active];
  return (
    <section id="app" className="app-tour">
      <div className="bounds duo">
        <div className="chapter">
          <span className="eyebrow">Desktop app</span>
          <h2>
            Behind
            <br />
            <em>the counter.</em>
          </h2>
          <p>
            Save your products and prices in Tally. When someone pays, follow
            the invoice from the first transfer to confirmation.
          </p>
          <p>Explore a sample store using the tabs in the preview.</p>
        </div>
        <div className="app-frame">
          <div className="app-title">
            <Logo href={null} />
            <span>Alma Coffee · Example</span>
          </div>
          <div className="app-tabs" role="group" aria-label="Preview screen">
            {screens.map(({ name }, i) => (
              <button
                key={name}
                type="button"
                aria-pressed={active === i}
                onClick={() => setActive(i)}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="app-sample" aria-live="polite" aria-atomic="true">
            <small>{screen.label}</small>
            <strong>{screen.value}</strong>
            <dl>
              {screen.rows.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}
