import Link from "next/link";
import { ArrowDown, ArrowUpRight, Eye, KeyRound, ArrowUp } from "lucide-react";
import { Logo } from "@/components/ui";
import { SlideIconButton } from "@/components/archi";
import { Printer, Rosette, Mint } from "@/components/Print";
import {
  Walkthrough,
  Motion,
  Developer,
  SiteMenu,
} from "@/components/Walkthrough";
import { RotatingPlusAccordion } from "@/components/Faq";
import Network from "@/components/Network";
import { brand } from "@/lib/brand";
import "@/components/faq.css";
import "./landing.css";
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
    question: "Can I try this on Testnet?",
    answer:
      "Yes. Connect a Testnet viewing key on a Testnet installation, create an invoice and pay it with a separate Testnet wallet. Test coins have no monetary value.",
  },
];
export default function Home() {
  return (
    <main className="landing scene" id="top">
      <Motion />
      <section className="opening">
        <header className="bounds mast">
          <Logo />
          <nav>
            <a href="#how">How it works</a>
            <a href="#privacy">Privacy</a>
            <a href="#developers">Developers</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="actions">
            <Link href="/login">Sign in</Link>
            <SlideIconButton className="light" href="/register">
              Get started
            </SlideIconButton>
            <SiteMenu />
          </div>
        </header>
        <div className="bounds first">
          <div className="lead">
            <Network />
            <h1>
              Get paid in
              <br />
              <em>Zcash.</em>
            </h1>
            <p>
              Price an invoice in your currency. Send a link and receive
              shielded ZEC directly in your wallet.
            </p>
            <div className="actions">
              <SlideIconButton className="accent" href="/register">
                Create merchant account
              </SlideIconButton>
              <a className="quiet-link" href="#how">
                See how <ArrowDown />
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
          <a href="#how">
            <ArrowDown /> Follow a payment
          </a>
          <span>
            KZT / USD / EUR / RUB <i /> ZEC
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
              Read the privacy notes <ArrowDown />
            </a>
          </div>
        </div>
      </section>
      <Developer />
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
            Your first
            <br />
            <em>Zcash invoice.</em>
          </h2>
          <SlideIconButton href="/register" className="accent">
            Create merchant account
          </SlideIconButton>
        </div>
      </section>
      <footer>
        <div className="bounds row">
          <Logo />
          <div className="actions">
            <Link href="/login">Sign in</Link>
            <a
              className="inline"
              href={brand.repo}
              target="_blank"
              rel="noreferrer"
            >
              GitHub
              <ArrowUpRight />
            </a>
            <a href="#top" className="inline">
              Back to top <ArrowUp />
            </a>
          </div>
        </div>
      </footer>
    </main>
  );
}
