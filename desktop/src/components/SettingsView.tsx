import { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, ShieldCheck, Webhook } from "lucide-react";
import { fmtDate } from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type {
  ApiKey,
  AppConfig,
  Merchant,
  ServiceProbe,
  TelegramLink,
  TelegramStatus,
  Wallet,
  Webhook as WebhookType,
} from "@/lib/types";
import {
  Alert,
  Confirm,
  CopyButton,
  Currency,
  Modal,
  PageHeader,
  Submit,
} from "./ui";
import { WalletState } from "./WalletState";

type SubTab = "wallet" | "business" | "integrations" | "server";

const WEBHOOK_EVENTS = [
  "detected",
  "confirming",
  "paid",
  "underpaid",
  "overpaid",
  "expired",
  "cancelled",
  "review_required",
].map((s) => "invoice." + s);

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
      initialSub === "server"
      ? initialSub
      : "wallet",
  );

  useEffect(() => {
    if (
      initialSub === "wallet" ||
      initialSub === "business" ||
      initialSub === "integrations" ||
      initialSub === "server"
    ) {
      setSub(initialSub);
    }
  }, [initialSub]);

  return (
    <>
      <PageHeader title="Settings" />
      <nav className="tabs" aria-label="Settings">
        <button
          type="button"
          aria-current={sub === "wallet" ? "page" : undefined}
          onClick={() => setSub("wallet")}
        >
          Wallet
        </button>
        <button
          type="button"
          aria-current={sub === "business" ? "page" : undefined}
          onClick={() => setSub("business")}
        >
          Business
        </button>
        <button
          type="button"
          aria-current={sub === "integrations" ? "page" : undefined}
          onClick={() => setSub("integrations")}
        >
          Integrations
        </button>
        <button
          type="button"
          aria-current={sub === "server" ? "page" : undefined}
          onClick={() => setSub("server")}
        >
          Server
        </button>
      </nav>

      {sub === "wallet" && (
        <WalletSection wallet={wallet} onRefresh={onRefresh} />
      )}
      {sub === "business" && (
        <BusinessSection merchant={merchant} onRefresh={onRefresh} />
      )}
      {sub === "integrations" && <IntegrationsSection />}
      {sub === "server" && (
        <ServerSection config={config} onRefresh={onRefresh} />
      )}
    </>
  );
}

// Mirrors web/app/settings/wallet/page.tsx
function WalletSection({
  wallet: w,
  onRefresh,
}: {
  wallet: Wallet | null;
  onRefresh: () => Promise<void>;
}) {
  const [key, setKey] = useState("");
  const [show, setShow] = useState(false);
  const [consent, setConsent] = useState(false);
  const [birthday, setBirthday] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    if (!consent || !key.trim()) return;
    setError("");
    setBusy(true);
    try {
      await desktopApi.connectWallet({
        ufvk: key.trim(),
        consent,
        birthday_height: birthday ? Number(birthday) : undefined,
      });
      setKey("");
      setConsent(false);
      setShow(false);
      setBirthday("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="split">
      <section className="panel pad stack">
        <div className="row">
          <span />
          <button type="button" className="row-link" onClick={onRefresh}>
            Refresh
          </button>
        </div>
        {w && w.status !== "disconnected" ? (
          <>
            <WalletState wallet={w} />
            <div className="actions">
              <Confirm
                label="Disconnect wallet"
                action={async () => {
                  await desktopApi.disconnectWallet();
                  await onRefresh();
                }}
              >
                New invoices will be unavailable until a viewing key is
                connected again.
              </Confirm>
            </div>
          </>
        ) : (
          <form className="stack" onSubmit={connect}>
            <h2>Connect a viewing key</h2>
            <label htmlFor="ufvk">Unified Full Viewing Key (UFVK)</label>
            <div className="secret-input">
              <input
                type={show ? "text" : "password"}
                id="ufvk"
                maxLength={4096}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="Paste your viewing key…"
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="new-password"
                required
              />
              <button
                type="button"
                className="icon"
                aria-label={show ? "Hide key" : "Reveal key"}
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff /> : <Eye />}
              </button>
            </div>
            <label>
              Birthday height (optional)
              <input
                type="number"
                min={0}
                max={4294967295}
                value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
                placeholder="Wallet creation block"
              />
              <small>
                Scanning starts here. A later block can skip older payments.
              </small>
            </label>
            <label className="check">
              <input
                type="checkbox"
                required
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              I understand that a viewing key lets the service view account
              activity and consent to sharing it.
            </label>
            <Alert>{error}</Alert>
            <Submit busy={busy} disabled={!key.trim() || !consent}>
              Connect wallet
            </Submit>
          </form>
        )}
      </section>

      <section className="panel pad stack">
        <h2 className="inline">
          <ShieldCheck />
          View-only access
        </h2>
        <p>
          A viewing key only reveals incoming payments. It cannot authorize
          spending.
        </p>
        <p>Never enter a seed phrase or spending key.</p>
      </section>
    </div>
  );
}

// Mirrors web/app/settings/business/page.tsx
function BusinessSection({
  merchant: m,
  onRefresh,
}: {
  merchant: Merchant | null;
  onRefresh: () => Promise<void>;
}) {
  const [name, setName] = useState(m?.name ?? "");
  const [email, setEmail] = useState(m?.email ?? "");
  const [description, setDescription] = useState(m?.description ?? "");
  const [cur, setCur] = useState(m?.default_currency ?? "KZT");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!m) return;
    setName(m.name);
    setEmail(m.email);
    setDescription(m.description);
    setCur(m.default_currency);
  }, [m]);

  return (
    <form
      className="panel pad stack form-width"
      onChange={() => setSaved(false)}
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        setSaved(false);
        setBusy(true);
        try {
          await desktopApi.updateMerchant({
            name: name.trim(),
            description,
            email: email.trim(),
            default_currency: cur,
          });
          setSaved(true);
          await onRefresh();
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Workspace profile</h2>
      <label>
        Workspace name
        <input
          required
          maxLength={255}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label>
        Contact email
        <input
          type="email"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label>
        Description
        <textarea
          maxLength={2000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <Currency value={cur} onChange={setCur} />
      <p>
        This default applies to new invoices. Existing invoices keep their
        original amounts.
      </p>
      <Alert>{error}</Alert>
      {saved && <Alert info>Changes saved.</Alert>}
      <Submit busy={busy}>Save changes</Submit>
    </form>
  );
}

function CreateSecretModal({
  hook = false,
  onCreated,
}: {
  hook?: boolean;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState("");
  const [value, setValue] = useState("");
  const [events, setEvents] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function close() {
    if (busy) return;
    setSecret("");
    setValue("");
    setEvents([]);
    setError("");
    setOpen(false);
  }

  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        {hook ? "Create webhook" : "Create API key"}
      </button>
      <Modal
        open={open}
        title={
          secret
            ? hook
              ? "Signing secret"
              : "Your API key"
            : hook
              ? "Create webhook"
              : "Create API key"
        }
        onClose={close}
      >
        {secret ? (
          <>
            <p>
              Copy and store this securely. You won’t be able to see it again.
            </p>
            <code className="secret">{secret}</code>
            <CopyButton value={secret} label="Copy secret" />
            <button type="button" className="btn" onClick={close}>
              Done
            </button>
          </>
        ) : (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              try {
                if (hook) {
                  const res = await desktopApi.createWebhook(value.trim(), events);
                  setSecret(res.secret || "");
                } else {
                  const res = await desktopApi.createApiKey(value.trim());
                  setSecret(res.key || "");
                }
                onCreated();
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {hook ? (
              <>
                <label>
                  Endpoint URL
                  <input
                    type="url"
                    required
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="https://example.com/payments"
                  />
                  <small>Use HTTPS in production.</small>
                </label>
                <fieldset className="choices">
                  <legend>Events · leave empty for all</legend>
                  {WEBHOOK_EVENTS.map((ev) => (
                    <label className="check" key={ev}>
                      <input
                        type="checkbox"
                        checked={events.includes(ev)}
                        onChange={(e) =>
                          setEvents(
                            e.target.checked
                              ? [...events, ev]
                              : events.filter((x) => x !== ev),
                          )
                        }
                      />
                      {ev}
                    </label>
                  ))}
                </fieldset>
              </>
            ) : (
              <label>
                Key name
                <input
                  required
                  maxLength={100}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder="Online store"
                />
              </label>
            )}
            <Alert>{error}</Alert>
            <Submit busy={busy}>
              {hook ? "Create webhook" : "Create API key"}
            </Submit>
          </form>
        )}
      </Modal>
    </>
  );
}

// Mirrors web/app/settings/integrations/page.tsx
function IntegrationsSection() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [hooks, setHooks] = useState<WebhookType[]>([]);
  const [tg, setTg] = useState<TelegramStatus | null>(null);
  const [link, setLink] = useState<TelegramLink | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const [k, h, t] = await Promise.all([
      desktopApi.apiKeys().catch(() => ({ items: [], total: 0 })),
      desktopApi.webhooks().catch(() => ({ items: [], total: 0 })),
      desktopApi.telegram().catch(() => null),
    ]);
    setKeys(k.items);
    setHooks(h.items);
    setTg(t);
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="stack integrations">
      <section className="panel pad stack">
        <div className="row">
          <h2 className="inline">
            <KeyRound />
            API keys
          </h2>
          <CreateSecretModal onCreated={load} />
        </div>
        <p>Send credentials only from your server.</p>
        <code className="secret">Authorization: Bearer &lt;API_KEY&gt;</code>
        {keys.map((k) => (
          <div key={k.id} className="entry row">
            <div>
              <b>{k.name}</b> · {k.revoked_at ? "Revoked" : "Active"}
              <small>
                {k.key_prefix}… · Created {fmtDate(k.created_at, true)} · Last
                used {fmtDate(k.last_used_at, true)}
              </small>
            </div>
            {!k.revoked_at && (
              <Confirm
                label="Revoke"
                action={async () => {
                  await desktopApi.revokeApiKey(k.id);
                  await load();
                }}
              >
                Requests using {k.name} will stop working.
              </Confirm>
            )}
          </div>
        ))}
      </section>

      <section className="panel pad stack">
        <div className="row">
          <h2 className="inline">
            <Webhook />
            Webhooks
          </h2>
          <CreateSecretModal hook onCreated={load} />
        </div>
        <p>Notify your server when invoice status changes.</p>
        {hooks.map((h) => (
          <div key={h.id} className="entry row">
            <div>
              <b>{h.url}</b> · {h.is_active ? "Active" : "Inactive"}
              <small>
                {h.subscribed_events?.join(", ") || "All events"} ·{" "}
                {fmtDate(h.created_at, true)}
              </small>
            </div>
            <Confirm
              label="Delete"
              action={async () => {
                await desktopApi.deleteWebhook(h.id);
                await load();
              }}
            >
              Stop event delivery to this endpoint?
            </Confirm>
          </div>
        ))}
      </section>

      <section className="panel pad stack">
        <h2 className="inline">Telegram</h2>
        {tg &&
          (tg.enabled ? (
            <>
              <p>{tg.linked_chats} linked chats</p>
              <div className="actions">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    try {
                      setLink(await desktopApi.linkTelegram());
                    } catch (e) {
                      setError(e instanceof Error ? e.message : String(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Link Telegram
                </button>
                {tg.linked_chats > 0 && (
                  <Confirm
                    label="Unlink all"
                    action={async () => {
                      await desktopApi.unlinkTelegram();
                      setLink(null);
                      await load();
                    }}
                  >
                    Disconnect every Telegram chat from this business.
                  </Confirm>
                )}
              </div>
              <Modal
                open={Boolean(link)}
                title="Link Telegram"
                onClose={() => {
                  setLink(null);
                  load();
                }}
              >
                {link && (
                  <>
                    <code className="secret">{link.code}</code>
                    <p>Expires {fmtDate(link.expires_at, true)}</p>
                    <CopyButton value={link.code} label="Copy code" />
                    {link.deep_link.startsWith("https://t.me/") && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => desktopApi.openExternal(link.deep_link)}
                      >
                        Open bot
                      </button>
                    )}
                  </>
                )}
              </Modal>
            </>
          ) : (
            <p>Telegram integration is not enabled on this server.</p>
          ))}
        <Alert>{error}</Alert>
      </section>
    </div>
  );
}

function ServerSection({
  config,
  onRefresh,
}: {
  config: AppConfig;
  onRefresh: () => Promise<void>;
}) {
  const [url, setUrl] = useState(config.gateway_url);
  const [probes, setProbes] = useState<ServiceProbe[]>([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setUrl(config.gateway_url);
  }, [config.gateway_url]);

  return (
    <div className="split">
      <form
        className="panel pad stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setSaved(false);
          setError("");
          try {
            await desktopApi.saveConfig({ ...config, gateway_url: url });
            setSaved(true);
            await onRefresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>Server endpoint</h2>
        <label>
          Server URL
          <input
            type="url"
            required
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setSaved(false);
            }}
            placeholder="https://89-169-152-151.sslip.io/api/v1"
          />
          <small>
            Accounts, invoices, products, and wallet status sync with this
            server.
          </small>
        </label>
        <Alert>{error}</Alert>
        {saved && <Alert info>Server settings saved.</Alert>}
        <Submit busy={busy}>Save settings</Submit>
      </form>

      <section className="panel pad stack">
        <div className="row">
          <h2>Status</h2>
          <button
            type="button"
            className="btn secondary"
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              try {
                setProbes(await desktopApi.probeBackend());
              } finally {
                setChecking(false);
              }
            }}
          >
            {checking ? "Checking…" : "Check status"}
          </button>
        </div>
        {probes.map((p) => (
          <div className="entry row" key={p.name}>
            <div>
              <b>{p.ok ? "Reachable" : "Unavailable"}</b>
              <small>{p.target}</small>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
