import { useCallback, useEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  Package,
  ReceiptText,
  Settings,
  Store,
} from "lucide-react";
import { desktopApi, isTauri } from "./lib/tauri";
import type {
  AppConfig,
  Invoice,
  Merchant,
  PaymentRow,
  Product,
  Session,
  Summary,
  Wallet,
} from "./lib/types";
import { AuthView } from "./components/AuthView";
import { CheckoutModal } from "./components/CheckoutModal";
import { DashboardView } from "./components/DashboardView";
import { InvoicesView } from "./components/InvoicesView";
import { ProductsView } from "./components/ProductsView";
import { SettingsView } from "./components/SettingsView";
import { Logo } from "./components/ui";

type Tab = "dashboard" | "invoices" | "products" | "settings";

const DEFAULT_CONFIG: AppConfig = {
  mode: "remote",
  network: "testnet",
  gateway_url: "https://89-169-152-151.sslip.io/api/v1",
  scanner_grpc_addr: "",
  repo_path: "",
  fixed_rate_kzt_per_zec: "22500",
  invoice_ttl_minutes: 15,
  required_confirmations: 1,
};

export default function App() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [settingsSub, setSettingsSub] = useState<string>("wallet");
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    null,
  );
  const [autoCreateInvoice, setAutoCreateInvoice] = useState(false);
  const [checkoutToken, setCheckoutToken] = useState<string | null>(null);

  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [role, setRole] = useState<string>("owner");
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const accountMenu = useRef<HTMLDetailsElement>(null);

  const loadWorkspace = useCallback(async () => {
    if (!isTauri) return;
    const [cfg, mRes, dashRes, prodRes, invRes, payRes] = await Promise.all([
      desktopApi.getConfig(),
      desktopApi.merchant(),
      desktopApi.summary(),
      desktopApi.products(),
      desktopApi.invoices(),
      desktopApi.payments(),
    ]);
    setConfig(cfg);
    setMerchant(mRes.merchant);
    setRole(mRes.role || "owner");
    setSummary(dashRes.summary);
    setWallet(dashRes.wallet);
    setProducts(prodRes.items);
    setInvoices(invRes.items);
    setPayments(payRes.items);
  }, []);

  useEffect(() => {
    if (!isTauri) {
      setBooting(false);
      return;
    }
    Promise.all([
      desktopApi.getConfig().catch(() => DEFAULT_CONFIG),
      desktopApi.me().catch(() => null),
    ])
      .then(async ([cfg, me]) => {
        setConfig(cfg);
        if (me) {
          setSession(me);
          await loadWorkspace();
        }
      })
      .finally(() => setBooting(false));
  }, [loadWorkspace]);

  useEffect(() => {
    const menu = accountMenu.current;
    if (!menu) return;
    menu.open = false;
    function close(e: Event) {
      if (menu && !menu.contains(e.target as Node)) menu.open = false;
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && menu?.open) {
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
  }, [tab, session]);

  async function handleLogout() {
    await desktopApi.logout().catch(() => {});
    setSession(null);
    setMerchant(null);
    setWallet(null);
    setSummary(null);
    setProducts([]);
    setInvoices([]);
    setPayments([]);
    setSelectedInvoiceId(null);
  }

  function navigate(target: Tab, sub?: string) {
    setTab(target);
    if (sub) setSettingsSub(sub);
    if (target !== "invoices") {
      setSelectedInvoiceId(null);
      setAutoCreateInvoice(false);
    }
  }

  if (booting) {
    return (
      <div className="center-stage">
        <div className="skeleton" style={{ width: 280 }} aria-label="Loading…" />
      </div>
    );
  }

  if (!session) {
    return (
      <AuthView
        onAuthenticated={async (s) => {
          setSession(s);
          await loadWorkspace();
        }}
      />
    );
  }

  const navItems: { id: Tab; label: string; icon: typeof LayoutDashboard }[] = [
    { id: "dashboard", label: "Overview", icon: LayoutDashboard },
    { id: "invoices", label: "Invoices", icon: ReceiptText },
    { id: "products", label: "Products", icon: Package },
    { id: "settings", label: "Settings", icon: Settings },
  ];

  const businessName =
    merchant?.name ?? session.workspaces[0]?.merchant_name ?? "Workspace";

  return (
    <div className="shell">
      <a className="skip" href="#content">
        Skip to content
      </a>
      <header className="desk-bar no-print">
        <div className="desk-inner">
          <button
            type="button"
            className="logo"
            onClick={() => navigate("dashboard")}
            aria-label="Tally overview"
          >
            <Logo />
          </button>
          <nav aria-label="Workspace">
            {navItems.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? "page" : undefined}
                onClick={() => navigate(id)}
              >
                <Icon />
                {label}
              </button>
            ))}
          </nav>
          <div className="account">
            <details ref={accountMenu}>
              <summary aria-label="Account menu">
                <span className="avatar">
                  {(session.user.name || session.user.email)
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
              </summary>
              <div className="profile">
                <b>{session.user.name}</b>
                <small>
                  {session.user.email} · {role}
                </small>
                <button
                  type="button"
                  onClick={() => navigate("settings", "business")}
                >
                  <Store />
                  {businessName}
                </button>
                <button
                  type="button"
                  className="signout"
                  onClick={handleLogout}
                >
                  Sign out
                </button>
              </div>
            </details>
          </div>
        </div>
      </header>

      <main id="content" className="content stack">
        {tab === "dashboard" && (
          <DashboardView
            summary={summary}
            wallet={wallet}
            invoices={invoices}
            payments={payments}
            onNewInvoice={() => {
              setSelectedInvoiceId(null);
              setAutoCreateInvoice(true);
              setTab("invoices");
            }}
            onOpenInvoice={(id) => {
              setAutoCreateInvoice(false);
              setSelectedInvoiceId(id);
              setTab("invoices");
            }}
            onNavigate={(t, s) => navigate(t, s)}
          />
        )}

        {tab === "invoices" && (
          <InvoicesView
            merchantName={businessName}
            invoices={invoices}
            products={products}
            wallet={wallet}
            defaultCurrency={merchant?.default_currency ?? "KZT"}
            selectedId={selectedInvoiceId}
            onSelect={setSelectedInvoiceId}
            onRefresh={loadWorkspace}
            onOpenCheckout={(tok) => setCheckoutToken(tok)}
            autoCreate={autoCreateInvoice}
            onClearAutoCreate={() => setAutoCreateInvoice(false)}
            onGoWallet={() => navigate("settings", "wallet")}
          />
        )}

        {tab === "products" && (
          <ProductsView
            products={products}
            defaultCurrency={merchant?.default_currency ?? "KZT"}
            onRefresh={loadWorkspace}
          />
        )}

        {tab === "settings" && (
          <SettingsView
            initialSub={settingsSub}
            merchant={merchant}
            wallet={wallet}
            config={config}
            onRefresh={loadWorkspace}
          />
        )}
      </main>

      <CheckoutModal
        token={checkoutToken}
        open={Boolean(checkoutToken)}
        onClose={() => setCheckoutToken(null)}
      />
    </div>
  );
}
