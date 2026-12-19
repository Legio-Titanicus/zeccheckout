import Link from "next/link";
import { Logo } from "@/components/ui";

export default function Home() {
  return (
    <div className="page">
      <div className="banner" />
      <header className="mx-auto flex max-w-[1080px] items-center justify-between px-6 py-5">
        <Logo />
        <div className="flex gap-2"><Link href="/login" className="btn-ghost">Sign in</Link><Link href="/register" className="btn">Get started</Link></div>
      </header>
      <section className="mx-auto max-w-[1080px] px-6 pb-20 pt-14 text-center">
        <h1 className="mx-auto max-w-3xl text-[clamp(32px,5.4vw,52px)] font-bold leading-[1.08]">
          Accept <span className="bg-gradient-to-r from-accent via-[#a960ee] to-[#ff5a8a] bg-clip-text text-transparent">shielded Zcash</span> payments. Keep your keys.
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-lg">Price in tenge, get paid in ZEC. Every invoice gets its own address, derived from a view-only key — the gateway can see payments but can never move your money.</p>
        <div className="mt-8 flex justify-center gap-3"><Link href="/register" className="btn">Create merchant account</Link><Link href="/login" className="btn-ghost">Sign in</Link></div>
        <div className="mx-auto mt-14 grid max-w-4xl gap-4 text-left sm:grid-cols-3">
          {[["Non-custodial", "Only a Unified Full Viewing Key is connected. Spending keys and seed phrases are never requested."],
            ["Unique address per invoice", "Payments are matched by the address, so shielded payments need no memo and no guesswork."],
            ["KZT pricing", "Quote in KZT, USD, EUR or RUB; the ZEC amount is locked at a live rate for the invoice lifetime."]].map(([t, d]) => (
            <div key={t} className="card-flat"><div className="font-semibold text-ink">{t}</div><p className="mt-1.5 text-sm">{d}</p></div>
          ))}
        </div>
      </section>
    </div>
  );
}
