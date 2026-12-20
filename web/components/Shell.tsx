"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useRef, useEffect } from "react";
import {
  LayoutDashboard,
  PencilLine,
  ReceiptText,
  Package,
  Settings,
  LogOut,
  ChevronDown,
  Store,
} from "lucide-react";
import { SessionProvider, useSession } from "@/lib/session";
import { clearDraft } from "@/lib/draft";
import { api } from "@/lib/api";
import { useAction } from "@/lib/live";
import { Logo, NetBadge, Alert } from "./ui";
const nav = [
  ["/dashboard", "Overview", LayoutDashboard],
  ["/invoices", "Invoices", ReceiptText],
  ["/products", "Products", Package],
  ["/settings", "Settings", Settings],
] as const;
function Navigation() {
  const path = usePathname(),
    { user, merchant, role, network } = useSession(),
    task = useAction(),
    router = useRouter();
  const account = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const menu = account.current!;
    menu.open = false;
    function close(e: Event) {
      if (!menu.contains(e.target as Node)) menu.open = false;
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && menu.open) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
      document.removeEventListener("keydown", escape);
    };
  }, [path]);
  return (
    <header className="desk-bar">
      <div className="desk-inner">
        <Logo href="/dashboard" />
        <nav aria-label="Workspace">
          {nav.map(([href, label, Icon]) => (
            <Link
              key={href}
              href={
                href === "/settings"
                  ? network === "local"
                    ? "/settings/business"
                    : "/settings/wallet"
                  : href
              }
              aria-current={path.startsWith(href) ? "page" : undefined}
            >
              {network === "local" && href === "/dashboard" ? (
                <PencilLine />
              ) : (
                <Icon />
              )}
              {network === "local" && href === "/dashboard" ? "Draft" : label}
            </Link>
          ))}
        </nav>
        <div className="account">
          <NetBadge network={network} />
          <details ref={account}>
            <summary aria-label="Account menu">
              <span className="avatar">
                {(user.name || user.email).slice(0, 1).toUpperCase()}
              </span>
              <ChevronDown />
            </summary>
            <div className="profile">
              <b>{user.name}</b>
              <small>
                {user.email} · {role}
              </small>
              <Link href="/settings/business">
                <Store />
                {merchant.name}
              </Link>{" "}
              <button
                type="button"
                className="signout"
                disabled={task.busy}
                onClick={() =>
                  task.run(async () => {
                    await api.logout();
                    if (network === "local") clearDraft(merchant.id);
                    router.replace("/login");
                  })
                }
              >
                <LogOut />
                Sign out
              </button>
              <Alert>{task.error}</Alert>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}
function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="shell">
      <a className="skip" href="#content">
        Skip to content
      </a>
      <Navigation />{" "}
      <main id="content" className="content stack">
        {children}
      </main>
    </div>
  );
}
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <Frame>{children}</Frame>
    </SessionProvider>
  );
}
