"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AppShell } from "@/components/Shell";

const TABS = [["/settings/wallet", "Wallet"], ["/settings/business", "Business"], ["/settings/integrations", "Integrations"]];

export default function Layout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <AppShell>
      <div className="mb-6 flex gap-5 border-b border-line">
        {TABS.map(([h, l]) => <Link key={h} href={h} className={`-mb-px border-b-2 pb-2.5 text-sm font-semibold ${path.startsWith(h) ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}>{l}</Link>)}
      </div>
      {children}
    </AppShell>
  );
}
