import { Eye, KeyRound } from "lucide-react";
import { Logo } from "@/components/ui";
import { Printer, Rosette, Mint } from "@/components/Print";
import {
  Walkthrough,
  Motion,
  DesktopPreview,
  SiteMenu,
} from "@/components/Walkthrough";
import { RotatingPlusAccordion } from "@/components/Faq";

import { brand } from "@/lib/brand";
import "@/components/faq.css";
import "./landing.css";
const title = "Tally for Windows — Accept Zcash payments";
const description =
  "Create invoices and track Zcash payments from your Windows desktop. Share a checkout link with customers on any device.";
export const metadata = {
  title,
  description,
  openGraph: { title, description },
};
const installer = "Tally_0.1.0_x64-setup.exe";
const questions = [
  {
    question: "Does my customer need an account?",
    answer:
      "No. Send the checkout link. Your customer can open it on any device and pay with a compatible Zcash wallet on the same network.",
  },
  {
    question: "Can I price an invoice in tenge?",
    answer:
      "Yes. Choose KZT, USD, EUR or RUB when you create an invoice. The customer sees both the original price and the exact ZEC amount to send.",
  },
  {
    question: "What if a customer sends too little?",
    answer:
      "Checkout shows how much arrived and the remaining ZEC amount. The customer can send the difference manually without paying the full invoice twice.",
  },
  {
    question: "What can the scanner see?",
    answer:
      "A Unified Full Viewing Key exposes account activity beyond individual invoices. The current scanner stores that key unencrypted and can retain it after disconnecting. Use a dedicated test wallet.",
  },
  {
    question: "How do I get Tally for Windows?",
    answer:
      "Choose Download for Windows to save the 64-bit installer. This release is unsigned. Your customers can open a payment link in their browser without installing Tally.",
  },
];
function Download() {
  const label = (
    <>
      <svg
        aria-hidden="true"
        viewBox="0 0 18 18"
        width="16"
        height="16"
        fill="currentColor"
      >
        <path d="M0 0h8.4v8.4H0zM9.6 0H18v8.4H9.6zM0 9.6h8.4V18H0zM9.6 9.6H18V18H9.6z" />
      </svg>
      Download for Windows
    </>
  );
  return (
    <div className="download-block">
      <a
        className="btn accent download-cta"
        href={"/downloads/" + installer}
        download={installer}
      >
        {label}
      </a>
      <span>v0.1.0 · x64 · 4.2 MB</span>
    </div>
  );
}
export default function Home() {
  return (
    <main className="landing scene" id="top">
      <Motion />
      <div className="tally-intro" aria-hidden="true">
        <div className="intro-seal">
          <Rosette id="intro-orbit" />
          <img src="/tally-mark.svg" width="72" height="72" alt="" />
        </div>
        <div className="intro-name">
          <img src={brand.logoSrc} alt="" width="200" height="88" />
        </div>
      </div>
      <section className="opening">
        <header className="bounds mast">
          <Logo />
          <nav>
            <a href="#how">How it works</a>
            <a href="#privacy">Privacy</a>
            <a href="#app">Desktop app</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="actions">
            <a className="btn light" href="#app">
              Preview app
            </a>
            <SiteMenu />
          </div>
        </header>
        <div className="bounds first">
          <div className="lead">
            <div className="platform-label">Tally for Windows</div>
            <h1>
              Get paid in
              <br />
              <em>Zcash.</em>
            </h1>
            <p>
              Create an invoice on your desktop. Send a link to your customer
              and receive ZEC directly in your wallet.
            </p>
            <div className="actions">
              <Download />
              <a className="quiet-link" href="#how">
                How it works
              </a>
            </div>
          </div>
          <div className="print-art">
            <Rosette id="orbit" />
            <Printer />
            <Mint />
          </div>
        </div>
        <div className="bounds folio">
          <a href="#privacy">Wallet privacy</a>
          <span>
            KZT · USD · EUR · RUB <i /> ZEC
          </span>
        </div>
      </section>
      <Walkthrough />
      <section className="custody" id="privacy">
        <div className="bounds duo">
          <div className="vault" aria-hidden="true">
            <Rosette id="intaglio" />
            <div className="plate back">
              <KeyRound />
              <span>Spending key</span>
              <b>Stays with you</b>
            </div>
            <div className="plate front">
              <Eye />
              <span>Viewing key</span>
              <b>Shared with scanner</b>
            </div>
          </div>
          <div className="chapter">
            <span className="eyebrow">Wallet privacy</span>
            <h2>
              See the payment.
              <br />
              <em>Keep the keys.</em>
            </h2>
            <p>
              The scanner uses a viewing key to match transfers to invoices.
              Only your wallet can authorize spending.
            </p>
            <p>
              A viewing key can reveal other account activity. Use a separate
              wallet for testing.
            </p>
            <a className="inline" href="#key-privacy">
              Read the privacy notes
            </a>
          </div>
        </div>
      </section>
      <DesktopPreview />
      <section className="bounds answers" id="faq">
        <div>
          <span className="eyebrow">FAQ</span>
          <h2>
            Before you
            <br />
            <em>get started.</em>
          </h2>
        </div>
        <RotatingPlusAccordion items={questions} />
      </section>
      <section className="last">
        <Rosette id="finish" />
        <div className="bounds">
          <h2>
            Tally for
            <br />
            <em>Windows.</em>
          </h2>
          <Download />
        </div>
      </section>
      <footer>
        <div className="bounds row">
          <Logo />
          <div className="actions">
            <a href="#app">Desktop app</a>
            <a
              className="inline"
              href={brand.repo}
              target="_blank"
              rel="noreferrer"
            >
              GitHub
            </a>
            <a href="#top" className="inline">
              Back to top
            </a>
          </div>
        </div>
      </footer>
    </main>
  );
}
