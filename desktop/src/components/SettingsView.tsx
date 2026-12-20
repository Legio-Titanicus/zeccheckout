import { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderGit2,
  KeyRound,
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
  RepoOverview,
  ServiceProbe,
  Wallet,
  Webhook,
} from "@/lib/types";
import { Alert, CopyField, NetBadge, StatusPill } from "./ui";

type SubTab = "wallet" | "business" | "integrations" | "repo";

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
      initialSub === "repo"
      ? initialSub
      : "wallet",
  );

  useEffect(() => {
    if (
      initialSub === "wallet" ||
      initialSub === "business" ||
      initialSub === "integrations" ||
      initialSub === "repo"
    ) {
      setSub(initialSub);
    }
  }, [initialSub]);

  const tabs: { id: SubTab; label: string; icon: typeof WalletIcon }[] = [
    { id: "wallet", label: "Wallet (UFVK)", icon: WalletIcon },
    { id: "business", label: "Business", icon: Store },
    { id: "integrations", label: "API & Webhooks", icon: KeyRound },
    { id: "repo", label: "Stack & Repo", icon: FolderGit2 },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-head text-2xl font-bold text-[#1b2231]">
          Settings
        </h1>
        <p className="text-[13.5px] text-[#596476]">
          Manage your view-only Zcash key, workspace defaults, integrations, and
          connected ZecCheckout services.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-[#e4e2df] pb-3">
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
        <WalletSection wallet={wallet} network={config.network} onRefresh={onRefresh} />
      )}
      {sub === "business" && (
        <BusinessSection merchant={merchant} onRefresh={onRefresh} />
      )}
      {sub === "integrations" && <IntegrationsSection />}
      {sub === "repo" && (
        <RepoAndConnectionSection config={config} onRefresh={onRefresh} />
      )}
    </div>
  );
}

function WalletSection({
  wallet,
  network,
  onRefresh,
}: {
  wallet: Wallet | null;
  network: string;
  onRefresh: () => Promise<void>;
}) {
  const [ufvk, setUfvk] = useState("");
  const [birthday, setBirthday] = useState("");
  const [consent, setConsent] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const prefix = network === "mainnet" ? "uview1" : "uviewtest1";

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
      setConsent(false);
      setNotice("Unified Full Viewing Key validated and stored by fingerprint.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setError("");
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
    <div className="grid lg:grid-cols-[1.2fr_0.8fr] gap-5">
      <section className="panel p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-head text-base font-bold text-[#1b2231]">
            View-only Zcash wallet
          </h2>
          <NetBadge network={network} />
        </div>

        <Alert>{error}</Alert>
        <Alert tone="success">{notice}</Alert>

        {wallet && wallet.status !== "disconnected" ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border border-[#b7e4cc] bg-[#def5e9]/45 px-4 py-3">
              <div>
                <div className="text-sm font-semibold text-[#146646]">
                  Viewing key connected
                </div>
                <div className="text-xs text-[#146646]/80">
                  Fingerprint: <code>{wallet.key_fingerprint}</code>
                </div>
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
                  className="input pr-10 font-mono text-xs"
                  type={showKey ? "text" : "password"}
                  required
                  value={ufvk}
                  onChange={(e) => setUfvk(e.target.value)}
                  placeholder={`${prefix}…`}
                  spellCheck={false}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#596476]"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>
            <label className="field-label">
              Birthday height (optional)
              <input
                className="input"
                type="number"
                min={0}
                value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
                placeholder="Wallet creation block height"
              />
            </label>
            <label className="flex items-start gap-2.5 text-xs text-[#1b2231]">
              <input
                type="checkbox"
                required
                className="mt-0.5"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                I understand that a viewing key reveals incoming payment
                activity and cannot spend funds.
              </span>
            </label>
            <button
              type="submit"
              disabled={busy || !consent || !ufvk.trim()}
              className="btn btn-primary"
            >
              {busy ? "Validating…" : "Validate & connect UFVK"}
            </button>
          </form>
        )}
      </section>

      <section className="panel p-6 space-y-3">
        <div className="flex items-center gap-2 text-[#1b2231]">
          <ShieldCheck className="h-5 w-5 text-[#146646]" />
          <h2 className="font-head text-base font-bold">Non-custodial guard</h2>
        </div>
        <p className="text-[13px] text-[#596476]">
          The Rust backend validates bech32m charset and network prefix (
          <code>{prefix}</code>). Seed phrases, <code>xprv</code>,{" "}
          <code>zxviews</code>, and <code>secret-extended-key</code> values are
          immediately rejected.
        </p>
        <p className="text-[13px] text-[#596476]">
          For live compact-block scanning and real diversified addresses, run
          the repository&apos;s Rust <code>scanner/</code> gRPC service and
          verify connectivity under <strong>Stack &amp; Repo</strong>.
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
    <form onSubmit={submit} className="panel p-6 max-w-xl space-y-4">
      <h2 className="font-head text-base font-bold text-[#1b2231]">
        Workspace profile
      </h2>
      <label className="field-label">
        Workspace name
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
        />
      </label>
      <label className="field-label">
        Description
        <textarea
          className="input"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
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
  const [keyName, setKeyName] = useState("");
  const [hookUrl, setHookUrl] = useState("");
  const [newSecret, setNewSecret] = useState<{ label: string; value: string } | null>(null);
  const [error, setError] = useState("");

  async function load() {
    const [k, w] = await Promise.all([
      desktopApi.apiKeys(),
      desktopApi.webhooks(),
    ]);
    setKeys(k.items);
    setHooks(w.items);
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
          label: "Webhook HMAC signing secret (shown once)",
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

      <div className="grid lg:grid-cols-2 gap-5">
        <section className="panel p-5 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#903e57]" />
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              API keys (zck_…)
            </h2>
          </div>
          <form onSubmit={addKey} className="flex gap-2">
            <input
              className="input"
              required
              placeholder="POS Terminal"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              Create
            </button>
          </form>
          <div className="divide-y divide-[#efede9] text-xs">
            {keys.length === 0 && (
              <p className="text-[#596476] py-3">No API keys created.</p>
            )}
            {keys.map((k) => (
              <div
                key={k.id}
                className="flex items-center justify-between py-2.5 gap-2"
              >
                <div>
                  <div className="font-semibold text-[#1b2231]">{k.name}</div>
                  <code className="text-[#596476]">{k.key_prefix}…</code>
                </div>
                {k.revoked_at ? (
                  <StatusPill status="cancelled" />
                ) : (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => desktopApi.revokeApiKey(k.id).then(load)}
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="panel p-5 space-y-4">
          <div className="flex items-center gap-2">
            <WebhookIcon className="h-4 w-4 text-[#903e57]" />
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              Webhooks (HTTPS only)
            </h2>
          </div>
          <form onSubmit={addHook} className="flex gap-2">
            <input
              className="input"
              required
              placeholder="https://store.example/hooks/zec"
              value={hookUrl}
              onChange={(e) => setHookUrl(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              Add
            </button>
          </form>
          <div className="divide-y divide-[#efede9] text-xs">
            {hooks.length === 0 && (
              <p className="text-[#596476] py-3">No webhooks configured.</p>
            )}
            {hooks.map((w) => (
              <div
                key={w.id}
                className="flex items-center justify-between py-2.5 gap-2"
              >
                <div className="truncate">
                  <div className="font-medium text-[#1b2231] truncate">
                    {w.url}
                  </div>
                  <div className="text-[#596476]">
                    {w.subscribed_events.join(", ")}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => desktopApi.deleteWebhook(w.id).then(load)}
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function RepoAndConnectionSection({
  config,
  onRefresh,
}: {
  config: AppConfig;
  onRefresh: () => Promise<void>;
}) {
  const [form, setForm] = useState<AppConfig>(config);
  const [repo, setRepo] = useState<RepoOverview | null>(null);
  const [probes, setProbes] = useState<ServiceProbe[]>([]);
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setForm(config);
    desktopApi
      .repoOverview(config.repo_path)
      .then(setRepo)
      .catch(() => {});
  }, [config]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      await desktopApi.saveConfig(form);
      setSaved(true);
      const ov = await desktopApi.repoOverview(form.repo_path);
      setRepo(ov);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function runProbe() {
    setProbing(true);
    try {
      setProbes(await desktopApi.probeBackend());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid lg:grid-cols-2 gap-5">
        <form onSubmit={save} className="panel p-5 space-y-4">
          <h2 className="font-head text-base font-bold text-[#1b2231]">
            Gateway &amp; scanner configuration
          </h2>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="field-label">
              Zcash network
              <select
                className="input"
                value={form.network}
                onChange={(e) => setForm({ ...form, network: e.target.value })}
              >
                <option value="testnet">testnet</option>
                <option value="mainnet">mainnet</option>
              </select>
            </label>
            <label className="field-label">
              Fallback KZT / ZEC
              <input
                className="input"
                value={form.fixed_rate_kzt_per_zec}
                onChange={(e) =>
                  setForm({ ...form, fixed_rate_kzt_per_zec: e.target.value })
                }
              />
            </label>
          </div>
          <label className="field-label">
            Go API Gateway URL
            <input
              className="input"
              value={form.gateway_url}
              onChange={(e) =>
                setForm({ ...form, gateway_url: e.target.value })
              }
              placeholder="http://localhost"
            />
          </label>
          <label className="field-label">
            Rust WalletScanner gRPC address
            <input
              className="input font-mono text-xs"
              value={form.scanner_grpc_addr}
              onChange={(e) =>
                setForm({ ...form, scanner_grpc_addr: e.target.value })
              }
              placeholder="127.0.0.1:50051"
            />
          </label>
          <label className="field-label">
            Local zeccheckout repo path
            <input
              className="input font-mono text-xs"
              value={form.repo_path}
              onChange={(e) => setForm({ ...form, repo_path: e.target.value })}
              placeholder="../zeccheckout"
            />
          </label>
          <Alert>{error}</Alert>
          {saved && <Alert tone="success">Configuration saved.</Alert>}
          <button type="submit" disabled={saving} className="btn btn-primary">
            {saving ? "Saving…" : "Save configuration"}
          </button>
        </form>

        <section className="panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              Live service probes
            </h2>
            <button
              type="button"
              disabled={probing}
              onClick={runProbe}
              className="btn btn-secondary btn-sm"
            >
              <Activity className="h-3.5 w-3.5" />
              {probing ? "Probing…" : "Probe stack"}
            </button>
          </div>
          <p className="text-xs text-[#596476]">
            Checks <code>/healthz</code>, <code>/readyz</code>,{" "}
            <code>/api/v1/public/config</code>, and the Rust scanner gRPC TCP
            port directly from Rust.
          </p>
          <div className="space-y-2">
            {probes.map((p) => (
              <div
                key={p.name}
                className="flex items-start gap-2.5 rounded-xl border border-[#e4e2df] bg-[#f8f6f2] p-3 text-xs"
              >
                {p.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-[#146646] shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="h-4 w-4 text-[#a52f48] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[#1b2231]">{p.name}</div>
                  <code className="text-[11px] text-[#596476] break-all">
                    {p.target}
                  </code>
                  <div className="text-[#596476] mt-0.5">{p.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Repository folder overview */}
      <section className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e4e2df] px-5 py-4">
          <div>
            <h2 className="font-head text-base font-bold text-[#1b2231]">
              Repository folders (zeccheckout)
            </h2>
            {repo && (
              <code className="text-xs text-[#596476]">{repo.root}</code>
            )}
          </div>
          {repo && (
            <StatusPill status={repo.valid ? "synced" : "error"} />
          )}
        </div>
        {repo && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#e4e2df] bg-[#f8f6f2] text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
                  <tr>
                    <th className="px-5 py-2.5">Folder</th>
                    <th className="px-4 py-2.5">Tech stack</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-5 py-2.5 text-right">Files</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#efede9]">
                  {repo.folders.map((f) => (
                    <tr key={f.name}>
                      <td className="px-5 py-2.5 font-mono font-semibold text-[#1b2231]">
                        {f.name}/
                      </td>
                      <td className="px-4 py-2.5 text-[#596476]">{f.stack}</td>
                      <td className="px-4 py-2.5 text-[#1b2231]">{f.role}</td>
                      <td className="px-5 py-2.5 text-right font-mono text-[#596476]">
                        {f.exists ? f.file_count : "missing"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(repo.proto_services.length > 0 || repo.migrations.length > 0) && (
              <div className="grid md:grid-cols-2 gap-4 border-t border-[#e4e2df] bg-[#f8f6f2] p-5 text-xs">
                <div>
                  <div className="font-semibold uppercase tracking-wider text-[#596476] mb-1.5">
                    gRPC RPCs (proto/scanner.proto)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {repo.proto_services.map((rpc) => (
                      <code
                        key={rpc}
                        className="rounded-md bg-white border border-[#e4e2df] px-2 py-0.5 text-[#1b2231]"
                      >
                        {rpc}
                      </code>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="font-semibold uppercase tracking-wider text-[#596476] mb-1.5">
                    SQL Migrations (backend/migrations)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {repo.migrations.map((m) => (
                      <code
                        key={m}
                        className="rounded-md bg-white border border-[#e4e2df] px-2 py-0.5 text-[#1b2231]"
                      >
                        {m}
                      </code>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
