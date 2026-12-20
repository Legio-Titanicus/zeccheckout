import { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Send,
  ShieldCheck,
  Store,
  Wallet as WalletIcon,
  Webhook as WebhookIcon,
  XCircle,
} from "lucide-react";
import { CURRENCIES } from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type {
  ApiKey,
  AppConfig,
  Merchant,
  ServiceProbe,
  TelegramLink,
  TelegramStatus,
  Wallet,
  Webhook,
} from "@/lib/types";
import { Alert, CheckboxField, CopyField, StatusPill } from "./ui";

type SubTab = "wallet" | "business" | "integrations" | "connection";

export function SettingsView({
  initialSub,
  merchant,
  wallet,
  config,
  onRefresh,
}: {
  initialSub?: string;
  merchant: Merchant | null;
  wallet: Wallet | null;
  config: AppConfig;
  onRefresh: () => Promise<void>;
}) {
  const [sub, setSub] = useState<SubTab>(
    initialSub === "business" ||
      initialSub === "integrations" ||
      initialSub === "connection"
      ? initialSub
      : "wallet",
  );

  useEffect(() => {
    if (
      initialSub === "wallet" ||
      initialSub === "business" ||
      initialSub === "integrations" ||
      initialSub === "connection"
    ) {
      setSub(initialSub);
    }
  }, [initialSub]);

  const tabs: { id: SubTab; label: string; icon: typeof WalletIcon }[] = [
    { id: "wallet", label: "Wallet", icon: WalletIcon },
    { id: "business", label: "Business", icon: Store },
    { id: "integrations", label: "API & Webhooks", icon: KeyRound },
    { id: "connection", label: "Preferences", icon: Globe },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="mt-0.5 text-[13.5px] text-[#596476]">
          Manage your viewing key, workspace profile, API keys, and payment
          preferences.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-[#dfddd8] pb-3.5">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setSub(id)}
            className={`btn btn-sm ${
              sub === id ? "btn-primary" : "btn-secondary"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {sub === "wallet" && (
        <WalletSection wallet={wallet} onRefresh={onRefresh} />
      )}
      {sub === "business" && (
        <BusinessSection merchant={merchant} onRefresh={onRefresh} />
      )}
      {sub === "integrations" && <IntegrationsSection />}
      {sub === "connection" && (
        <PreferencesSection config={config} onRefresh={onRefresh} />
      )}
    </div>
  );
}

function WalletSection({
  wallet,
  onRefresh,
}: {
  wallet: Wallet | null;
  onRefresh: () => Promise<void>;
}) {
  const [ufvk, setUfvk] = useState("");
  const [birthday, setBirthday] = useState("");
  const [consent, setConsent] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await desktopApi.connectWallet({
        ufvk: ufvk.trim(),
        consent,
        birthday_height: birthday ? Number(birthday) : undefined,
      });
      setUfvk("");
      setBirthday("");
      setConsent(false);
      setNotice("Viewing key saved.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await desktopApi.disconnectWallet();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid lg:grid-cols-[1.2fr_0.8fr] gap-5 items-start">
      <section className="panel p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-head text-base font-bold text-[#1b2231]">
            View-only Zcash wallet
          </h2>
          {wallet && wallet.status !== "disconnected" && (
            <StatusPill status={wallet.status} />
          )}
        </div>

        <Alert>{error}</Alert>
        <Alert tone="success">{notice}</Alert>

        {wallet && wallet.status !== "disconnected" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#b7e4cc] bg-[#def5e9]/45 px-4 py-3.5">
              <div>
                <div className="text-sm font-semibold text-[#146646]">
                  Viewing key connected
                </div>
                {wallet.key_fingerprint && (
                  <div className="text-xs text-[#146646]/80 mt-0.5">
                    Fingerprint: <code>{wallet.key_fingerprint}</code>
                  </div>
                )}
              </div>
              <StatusPill status={wallet.status} />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={disconnect}
              className="btn btn-danger btn-sm"
            >
              Disconnect wallet
            </button>
          </div>
        ) : (
          <form onSubmit={connect} className="space-y-4">
            <label className="field-label">
              Unified Full Viewing Key (UFVK)
              <div className="relative">
                <input
                  className="input pr-11 font-mono text-xs"
                  type={showKey ? "text" : "password"}
                  required
                  value={ufvk}
                  onChange={(e) => setUfvk(e.target.value)}
                  placeholder="Paste your Unified Full Viewing Key…"
                  spellCheck={false}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#596476] hover:bg-[#f2efe9] hover:text-[#1b2231]"
                  aria-label={showKey ? "Hide key" : "Show key"}
                >
                  {showKey ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </label>
            <label className="field-label">
              Wallet start height (optional)
              <input
                className="input"
                type="number"
                min={0}
                value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
                placeholder="Block height when the wallet was created"
              />
              <span className="field-hint">
                Leave blank to scan from recent blocks.
              </span>
            </label>
            <CheckboxField checked={consent} onChange={setConsent} required>
              I understand that a viewing key reveals incoming payment activity
              and cannot authorize spending.
            </CheckboxField>
            <button
              type="submit"
              disabled={busy || !consent || !ufvk.trim()}
              className="btn btn-primary"
            >
              {busy ? "Saving…" : "Connect wallet"}
            </button>
          </form>
        )}
      </section>

      <section className="panel p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2 text-[#1b2231]">
          <ShieldCheck className="h-5 w-5 text-[#146646] shrink-0" />
          <h2 className="font-head text-base font-bold">View-only security</h2>
        </div>
        <p className="text-[13px] text-[#596476] leading-relaxed">
          A Unified Full Viewing Key only lets Tally detect incoming payments.
          It can never spend or move funds from your wallet.
        </p>
        <p className="text-[13px] text-[#596476] leading-relaxed">
          Never enter a seed phrase or private spending key. Keys that grant
          spending access are automatically rejected.
        </p>
      </section>
    </div>
  );
}

function BusinessSection({
  merchant,
  onRefresh,
}: {
  merchant: Merchant | null;
  onRefresh: () => Promise<void>;
}) {
  const [name, setName] = useState(merchant?.name ?? "");
  const [email, setEmail] = useState(merchant?.email ?? "");
  const [description, setDescription] = useState(merchant?.description ?? "");
  const [currency, setCurrency] = useState(merchant?.default_currency ?? "KZT");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!merchant) return;
    setName(merchant.name);
    setEmail(merchant.email);
    setDescription(merchant.description);
    setCurrency(merchant.default_currency);
  }, [merchant]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSaved(false);
    setBusy(true);
    try {
      await desktopApi.updateMerchant({
        name,
        email,
        description,
        default_currency: currency,
      });
      setSaved(true);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      onChange={() => setSaved(false)}
      className="panel p-5 sm:p-6 max-w-xl space-y-4"
    >
      <h2 className="font-head text-base font-bold text-[#1b2231]">
        Business profile
      </h2>
      <label className="field-label">
        Business name
        <input
          className="input"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="field-label">
        Contact email
        <input
          className="input"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="support@example.com"
        />
      </label>
      <label className="field-label">
        Description
        <textarea
          className="input"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Shown to customers on receipts"
        />
      </label>
      <label className="field-label">
        Default currency
        <select
          className="input"
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
        >
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <span className="field-hint">
          Applies to new invoices. Existing invoices keep their original
          amounts.
        </span>
      </label>
      <Alert>{error}</Alert>
      {saved && <Alert tone="success">Profile changes saved.</Alert>}
      <button type="submit" disabled={busy} className="btn btn-primary">
        {busy ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}

function IntegrationsSection() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [hooks, setHooks] = useState<Webhook[]>([]);
  const [tg, setTg] = useState<TelegramStatus | null>(null);
  const [tgLink, setTgLink] = useState<TelegramLink | null>(null);
  const [keyName, setKeyName] = useState("");
  const [hookUrl, setHookUrl] = useState("");
  const [newSecret, setNewSecret] = useState<{
    label: string;
    value: string;
  } | null>(null);
  const [error, setError] = useState("");

  async function load() {
    const [k, w, t] = await Promise.all([
      desktopApi.apiKeys(),
      desktopApi.webhooks(),
      desktopApi.telegram().catch(() => null),
    ]);
    setKeys(k.items);
    setHooks(w.items);
    setTg(t);
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function addKey(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const created = await desktopApi.createApiKey(keyName);
      setKeyName("");
      if (created.key) {
        setNewSecret({ label: "New API key (shown once)", value: created.key });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function addHook(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const created = await desktopApi.createWebhook(hookUrl);
      setHookUrl("");
      if (created.secret) {
        setNewSecret({
          label: "Webhook signing secret (shown once)",
          value: created.secret,
        });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="space-y-5">
      <Alert>{error}</Alert>
      {newSecret && (
        <div className="panel p-4 border-[#b7e4cc] bg-[#def5e9]/35 space-y-2">
          <CopyField label={newSecret.label} value={newSecret.value} />
          <button
            type="button"
            className="text-xs font-semibold text-[#146646] hover:underline"
            onClick={() => setNewSecret(null)}
          >
            I have saved this secret — dismiss
          </button>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-5 items-start">
        <section className="panel p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#903e57]" />
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              API keys
            </h2>
          </div>
          <form onSubmit={addKey} className="flex flex-col sm:flex-row gap-2.5">
            <input
              className="input flex-1"
              required
              placeholder="Point of sale terminal"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
            />
            <button type="submit" className="btn btn-primary shrink-0">
              Create key
            </button>
          </form>
          <div className="divide-y divide-[#efede9] text-xs">
            {keys.length === 0 && (
              <p className="text-[#596476] py-3">No API keys created yet.</p>
            )}
            {keys.map((k) => (
              <div
                key={k.id}
                className="flex items-center justify-between py-3 gap-3"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#1b2231] truncate">
                    {k.name}
                  </div>
                  <code className="text-[#596476]">{k.key_prefix}…</code>
                </div>
                {k.revoked_at ? (
                  <StatusPill status="inactive" />
                ) : (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm shrink-0"
                    onClick={() => desktopApi.revokeApiKey(k.id).then(load)}
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="panel p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2">
            <WebhookIcon className="h-4 w-4 text-[#903e57]" />
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              Webhooks
            </h2>
          </div>
          <form onSubmit={addHook} className="flex flex-col sm:flex-row gap-2.5">
            <input
              className="input flex-1"
              type="url"
              required
              placeholder="https://store.example/webhooks"
              value={hookUrl}
              onChange={(e) => setHookUrl(e.target.value)}
            />
            <button type="submit" className="btn btn-primary shrink-0">
              Add URL
            </button>
          </form>
          <div className="divide-y divide-[#efede9] text-xs">
            {hooks.length === 0 && (
              <p className="text-[#596476] py-3">No webhooks configured.</p>
            )}
            {hooks.map((w) => (
              <div
                key={w.id}
                className="flex items-center justify-between py-3 gap-3"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[#1b2231] truncate">
                    {w.url}
                  </div>
                  <div className="text-[#596476] mt-0.5 truncate">
                    {w.subscribed_events.join(", ")}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm shrink-0"
                  onClick={() => desktopApi.deleteWebhook(w.id).then(load)}
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Send className="h-4 w-4 text-[#903e57]" />
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              Telegram notifications
            </h2>
          </div>
          {tg && (
            <StatusPill status={tg.enabled ? "active" : "inactive"} />
          )}
        </div>
        {!tg ? (
          <p className="text-xs text-[#596476]">
            Telegram status unavailable.
          </p>
        ) : !tg.enabled ? (
          <p className="text-xs text-[#596476]">
            Telegram bot notifications are not enabled on this server.
          </p>
        ) : (
          <div className="space-y-3">
            <p className="text-[13px] text-[#596476]">
              Linked chats: <strong className="text-[#1b2231]">{tg.linked_chats}</strong>
              {tg.bot_username ? ` · @${tg.bot_username}` : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={async () => {
                  setError("");
                  try {
                    setTgLink(await desktopApi.linkTelegram());
                    await load();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Link a chat
              </button>
              {tg.linked_chats > 0 && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    setError("");
                    try {
                      await desktopApi.unlinkTelegram();
                      setTgLink(null);
                      await load();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  Unlink chats
                </button>
              )}
            </div>
            {tgLink && (
              <div className="rounded-xl border border-[#dfddd8] bg-[#f8f6f2] p-4 space-y-2.5">
                <CopyField label="One-time link code" value={tgLink.code} />
                {tgLink.deep_link && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => desktopApi.openExternal(tgLink.deep_link)}
                  >
                    Open @{tgLink.bot_username || "bot"} in Telegram
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function PreferencesSection({
  config,
  onRefresh,
}: {
  config: AppConfig;
  onRefresh: () => Promise<void>;
}) {
  const [form, setForm] = useState<AppConfig>(config);
  const [probes, setProbes] = useState<ServiceProbe[]>([]);
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setForm(config);
  }, [config]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      await desktopApi.saveConfig(form);
      setSaved(true);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function checkConnection() {
    setProbing(true);
    setError("");
    try {
      setProbes(await desktopApi.probeBackend());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  }

  return (
    <div className="grid lg:grid-cols-2 gap-5 items-start">
      <form
        onSubmit={save}
        onChange={() => setSaved(false)}
        className="panel p-5 sm:p-6 space-y-4"
      >
        <h2 className="font-head text-base font-bold text-[#1b2231]">
          Payment gateway
        </h2>
        <label className="field-label">
          Server URL
          <input
            className="input"
            type="url"
            required
            value={form.gateway_url}
            onChange={(e) =>
              setForm({ ...form, gateway_url: e.target.value })
            }
            placeholder="https://89-169-152-151.sslip.io/api/v1"
          />
          <span className="field-hint">
            Accounts, invoices, products, and wallet status sync with this
            server.
          </span>
        </label>
        <Alert>{error}</Alert>
        {saved && <Alert tone="success">Server settings saved.</Alert>}
        <button type="submit" disabled={saving} className="btn btn-primary">
          {saving ? "Saving…" : "Save settings"}
        </button>
      </form>

      <section className="panel p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-head text-base font-bold text-[#1b2231]">
            Service status
          </h2>
          <button
            type="button"
            disabled={probing}
            onClick={checkConnection}
            className="btn btn-secondary btn-sm"
          >
            <Activity className="h-3.5 w-3.5" />
            {probing ? "Checking…" : "Check status"}
          </button>
        </div>
        <p className="text-[13px] text-[#596476]">
          Verify connectivity to your configured payment gateway.
        </p>
        {probes.length === 0 ? (
          <div className="rounded-xl border border-[#dfddd8] bg-[#f8f6f2] px-4 py-5 text-center text-xs text-[#596476]">
            Run a status check to inspect endpoint availability.
          </div>
        ) : (
          <div className="space-y-2">
            {probes.map((p) => (
              <div
                key={p.name}
                className="flex items-start gap-2.5 rounded-xl border border-[#dfddd8] bg-[#f8f6f2] p-3 text-xs"
              >
                {p.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-[#146646] shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="h-4 w-4 text-[#a52f48] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[#1b2231]">
                    {p.ok ? "Reachable" : "Unavailable"}
                  </div>
                  <div className="text-[#596476] mt-0.5 break-all">
                    {p.target}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
