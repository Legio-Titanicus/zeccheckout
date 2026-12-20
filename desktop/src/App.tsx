import { useCallback, useEffect, useState } from "react";
import {
  LayoutDashboard,
  LogOut,
  Package,
  ReceiptText,
  Settings,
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
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);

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
    if (target !== "invoices") setSelectedInvoiceId(null);
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f8f6f2] text-sm text-[#596476]">
        Loading Tally…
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

  return (
    <div className="min-h-screen flex flex-col bg-[#f8f6f2]">
      <header className="sticky top-0 z-30 bg-[#131b29] text-white border-b border-white/10 no-print">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 min-h-[60px] flex flex-wrap items-center justify-between gap-3 py-2">
          <div className="flex items-center gap-4 sm:gap-6 min-w-0">
            <button
              type="button"
              onClick={() => navigate("dashboard")}
              className="flex items-center shrink-0"
            >
              <Logo />
            </button>
            <nav className="flex items-center gap-1" aria-label="Workspace">
              {navItems.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigate(id)}
                  className={`inline-flex items-center gap-2 rounded-lg px-2.5 sm:px-3 min-h-[36px] text-[13px] font-medium transition ${
                    tab === id
                      ? "bg-white/14 text-white"
                      : "text-[#c1c9d7] hover:bg-white/[0.07] hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden md:flex flex-col text-right leading-tight max-w-[200px]">
              <span className="text-xs font-semibold text-white truncate">
                {merchant?.name ?? session.workspaces[0]?.merchant_name}
              </span>
              <span className="text-[11px] text-[#9aa5b8] truncate">
                {session.user.email}
              </span>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#c1c9d7] hover:bg-white/10 hover:text-white"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 py-6 sm:py-8">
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
              setSelectedInvoiceId(id);
              setTab("invoices");
            }}
            onNavigate={(t, s) => navigate(t, s)}
          />
        )}

        {tab === "invoices" && (
          <InvoicesView
            invoices={invoices}
            products={products}
            defaultCurrency={merchant?.default_currency ?? "KZT"}
            selectedId={selectedInvoiceId}
            onSelect={setSelectedInvoiceId}
            onRefresh={loadWorkspace}
            onOpenCheckout={(tok) => setCheckoutToken(tok)}
            autoCreate={autoCreateInvoice}
            onClearAutoCreate={() => setAutoCreateInvoice(false)}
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
