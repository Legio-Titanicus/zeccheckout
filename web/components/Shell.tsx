"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { SessionProvider, useSession } from "@/lib/session";
import { api } from "@/lib/api";
import { Logo, NetBadge } from "./ui";

const NAV = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/invoices", label: "Invoices" },
  { href: "/products", label: "Products" },
  { href: "/settings/wallet", label: "Settings", match: "/settings" },
];

function Frame({ children }: { children: React.ReactNode }) {
  const { session, logout } = useSession();
  const path = usePathname();
  const [net, setNet] = useState<string>();
  useEffect(() => { api.publicConfig().then((c) => setNet(c.network)).catch(() => {}); }, []);
  const ws = session?.workspaces[0];
  return (
    <div className="page">
      <div className="banner" />
      <header className="mx-auto flex max-w-[1080px] flex-wrap items-center justify-between gap-3 px-6 pt-5">
        <div className="flex items-center gap-3"><Logo href="/dashboard" /><NetBadge network={net} /></div>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-muted">{ws?.merchant_name} · {ws?.role}</span>
          <button className="btn-ghost btn-sm" onClick={logout}>Sign out</button>
        </div>
      </header>
      <nav className="mx-auto mt-5 flex max-w-[1080px] gap-1 px-6" aria-label="Main">
        {NAV.map((n) => {
          const on = path === n.href || path.startsWith(n.match ?? n.href);
          return <Link key={n.href} href={n.href} className={`rounded-md px-3.5 py-2 text-sm font-semibold ${on ? "bg-white text-ink shadow-sm2" : "text-muted hover:text-ink"}`}>{n.label}</Link>;
        })}
      </nav>
      <main className="mx-auto max-w-[1080px] px-6 pb-20 pt-6">{children}</main>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return <SessionProvider><Frame>{children}</Frame></SessionProvider>;
}
