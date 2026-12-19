"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import type { ApiKey, Webhook } from "@/lib/types";
import { Alert, CopyField, Empty, Field } from "@/components/ui";

export default function Integrations() {
  const [keys, setKeys] = useState<ApiKey[]>([]); const [hooks, setHooks] = useState<Webhook[]>([]);
  const [name, setName] = useState(""); const [url, setUrl] = useState(""); const [err, setErr] = useState("");
  const [secret, setSecret] = useState<{ label: string; value: string }>();
  const [tg, setTg] = useState<{ enabled: boolean; bot_username: string; linked_chats: number }>();
  const [link, setLink] = useState<{ code: string; deep_link: string; expires_at: string }>();

  const load = useCallback(async () => {
    try { const [k, h, t] = await Promise.all([api.apiKeys(), api.webhooks(), api.telegram()]); setKeys(k.items); setHooks(h.items); setTg(t); setErr(""); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const run = (fn: () => Promise<unknown>) => async () => { try { await fn(); await load(); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); } };

  return (
    <div className="max-w-3xl space-y-8">
      {err && <Alert>{err}</Alert>}
      {secret && <Alert kind="ok"><div className="mb-2 font-semibold">{secret.label} — copy it now, it will not be shown again.</div><CopyField label="" value={secret.value} /></Alert>}

      <section>
        <h2 className="mb-1 text-lg font-bold">Telegram bot</h2>
        <p className="mb-3 text-sm">Create invoices from a chat (<code>/invoice 1500 cappuccino</code>) and get a message when they are paid. The bot cannot spend anything.</p>
        {tg && !tg.enabled ? <Alert kind="warn">The bot is not configured on this installation (set <code>TELEGRAM_BOT_TOKEN</code>).</Alert> : (
          <div className="card-flat space-y-3">
            <div className="text-sm">{tg?.linked_chats ? `${tg.linked_chats} chat(s) linked.` : "No chats linked yet."}</div>
            {link && <div className="space-y-2"><Alert kind="ok">Open <a href={link.deep_link} target="_blank" rel="noreferrer">{link.deep_link}</a> and press Start — or send <b>/start {link.code}</b> to @{tg?.bot_username}. The code works once for 10 minutes.</Alert></div>}
            <div className="flex gap-2">
              <button className="btn btn-sm" onClick={run(async () => setLink(await api.telegramLink()))}>{tg?.linked_chats ? "Link another chat" : "Link a chat"}</button>
              {!!tg?.linked_chats && <button className="btn-danger btn-sm" onClick={run(async () => { await api.telegramUnlink(); setLink(undefined); })}>Unlink all chats</button>}
            </div>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-1 text-lg font-bold">API keys</h2>
        <p className="mb-3 text-sm">Create invoices and read their status from your own backend: <code>Authorization: Bearer zck_…</code></p>
        <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { const k = await api.createApiKey({ name }); setSecret({ label: "API key", value: k.key }); setName(""); })(); }}>
          <input className="input" required placeholder="Key name, e.g. Online shop" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn shrink-0">Create key</button>
        </form>
        {keys.length === 0 ? <Empty title="No API keys" /> : <div className="rounded-xl bg-white shadow-sm2">{keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between border-b border-line px-4 py-3 last:border-0">
            <div><div className="font-semibold text-ink">{k.name} {k.revoked_at && <span className="pill bg-slate-100 text-slate-600">revoked</span>}</div><div className="mono text-muted">{k.key_prefix}… · created {fmtDate(k.created_at)}</div></div>
            {!k.revoked_at && <button className="btn-danger btn-sm" onClick={run(() => api.revokeApiKey(k.id))}>Revoke</button>}
          </div>))}</div>}
      </section>

      <section>
        <h2 className="mb-1 text-lg font-bold">Webhooks</h2>
        <p className="mb-3 text-sm">We POST invoice events (<code>invoice.paid</code>, <code>invoice.underpaid</code>, …) to your URL, signed with <code>X-ZecCheckout-Signature: sha256=HMAC(secret, "&lt;timestamp&gt;.&lt;body&gt;")</code> with the timestamp from <code>X-ZecCheckout-Timestamp</code>. Failed deliveries are retried with backoff.</p>
        <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { const h = await api.createWebhook({ url }); setSecret({ label: "Webhook signing secret", value: h.secret }); setUrl(""); })(); }}>
          <Field label=""><input className="input" required type="url" placeholder="https://shop.example.com/zeccheckout-webhook" value={url} onChange={(e) => setUrl(e.target.value)} /></Field><button className="btn mt-0 h-10 shrink-0 self-end">Add endpoint</button>
        </form>
        {hooks.length === 0 ? <Empty title="No webhook endpoints" /> : <div className="rounded-xl bg-white shadow-sm2">{hooks.map((h) => (
          <div key={h.id} className="flex items-center justify-between border-b border-line px-4 py-3 last:border-0">
            <div className="min-w-0"><div className="mono truncate font-semibold text-ink">{h.url}</div><div className="text-xs text-muted">{h.subscribed_events.join(", ")}</div></div>
            <button className="btn-danger btn-sm" onClick={run(() => api.deleteWebhook(h.id))}>Delete</button>
          </div>))}</div>}
      </section>
    </div>
  );
}
