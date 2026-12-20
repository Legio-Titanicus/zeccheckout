"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import {
  LayoutDashboard,
  ReceiptText,
  Package,
  Settings,
  Menu,
  LogOut,
  ChevronsUpDown,
  Store,
} from "lucide-react";
import { SessionProvider, useSession } from "@/lib/session";
import { api } from "@/lib/api";
import { useAction } from "@/lib/live";
import { Logo, NetBadge, Modal, Alert } from "./ui";
const nav = [
  ["/dashboard", "Overview", LayoutDashboard],
  ["/invoices", "Invoices", ReceiptText],
  ["/products", "Products", Package],
  ["/settings", "Settings", Settings],
] as const;
function Side() {
  const path = usePathname(),
    { user, merchant, role, network } = useSession(),
    task = useAction(),
    router = useRouter();
  return (
    <div className="side">
      <Logo href="/dashboard" />
      <Link
        className="workspace"
        href="/settings/business"
        aria-label={"Workspace settings for " + merchant.name}
      >
        <Store />
        <div>
          <small>Workspace</small>
          <b>{merchant.name}</b>
        </div>
      </Link>
      <nav aria-label="Workspace">
        {nav.map(([href, label, Icon]) => (
          <Link
            key={href}
            href={href === "/settings" ? "/settings/wallet" : href}
            aria-current={path.startsWith(href) ? "page" : undefined}
          >
            <Icon />
            {label}
          </Link>
        ))}
      </nav>
      <div className="side-end">
        <NetBadge network={network} />
        <details>
          <summary>
            <span className="avatar">
              {(user.name || user.email).slice(0, 1).toUpperCase()}
            </span>
            <div>
              {user.name || user.email}
              <small>{role}</small>
            </div>
            <ChevronsUpDown />
          </summary>
          <button
            type="button"
            className="signout"
            disabled={task.busy}
            onClick={() =>
              task.run(async () => {
                await api.logout();
                router.replace("/login");
              })
            }
          >
            <LogOut />
            Sign out
          </button>
          <Alert>{task.error}</Alert>
        </details>
      </div>
    </div>
  );
}
function Frame({ children }: { children: React.ReactNode }) {
  const [open, set] = useState(false),
    path = usePathname(),
    { network } = useSession();
  useEffect(() => set(false), [path]);
  return (
    <div className="shell">
      <a className="skip" href="#content">
        Skip to content
      </a>
      <aside>
        <Side />
      </aside>
      <div className="mobile-bar">
        <button
          type="button"
          className="icon"
          aria-label="Open menu"
          onClick={() => set(true)}
        >
          <Menu />
        </button>
        <Logo href="/dashboard" />
        <NetBadge network={network} />
      </div>
      {open && (
        <Modal className="drawer" title="Navigation" close={() => set(false)}>
          <Side />
        </Modal>
      )}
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
