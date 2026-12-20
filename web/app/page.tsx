import Link from "next/link";
import { ShieldCheck, ScanLine, Activity, ArrowUpRight } from "lucide-react";
import { Logo } from "@/components/ui";
import { SlideIconButton, LiftCard } from "@/components/archi";
import { Engraving, Preview } from "@/components/Preview";
import { Walkthrough } from "@/components/Walkthrough";
import Network from "@/components/Network";
import { brand } from "@/lib/brand";
const benefits = [
  [
    ShieldCheck,
    "Keep control of your funds",
    "Payments go to your wallet. A viewing key lets you track them without sharing spending access.",
  ],
  [
    ScanLine,
    "One address per invoice",
    "Each checkout gets a unique Zcash address, so incoming payments match the right order.",
  ],
  [
    Activity,
    "Get payment updates",
    "See detections and confirmations in your dashboard or receive updates through webhooks.",
  ],
] as const;
export default function Home() {
  return (
    <main className="landing">
      <div className="cover">
        <Engraving />
        <header className="bounds mast">
          <Logo />
          <nav>
            <a href="#product">Product</a>
            <a href="#how">How it works</a>
          </nav>
          <div className="actions">
            <Link href="/login">Sign in</Link>
            <SlideIconButton className="light" href="/register">
              Get started
            </SlideIconButton>
          </div>
        </header>
        <div className="bounds hero">
          <div className="pitch">
            <Network />
            <h1>
              A better way
              <br />
              to get paid in
              <br />
              <em>Zcash.</em>
            </h1>
            <p>{brand.description}</p>
            <div className="actions">
              <SlideIconButton href="/register" className="accent">
                Create merchant account
              </SlideIconButton>
              <Link className="quiet-link" href="/login">
                Sign in
                <ArrowUpRight />
              </Link>
            </div>
          </div>
          <Preview />
        </div>
      </div>
      <section className="benefits bounds" id="product">
        {benefits.map(([Icon, title, copy]) => (
          <LiftCard key={title}>
            <span className="tile">
              <Icon />
            </span>
            <h2>{title}</h2>
            <p>{copy}</p>
          </LiftCard>
        ))}
      </section>
      <Walkthrough />
      <footer>
        <div className="bounds row">
          <Logo />
          <div className="actions">
            <Link href="/login">Sign in</Link>
            <Link href="/register">Get started</Link>
            <a
              className="inline"
              href={brand.repo}
              target="_blank"
              rel="noreferrer"
            >
              GitHub
              <ArrowUpRight />
            </a>
          </div>
        </div>
      </footer>
    </main>
  );
}
