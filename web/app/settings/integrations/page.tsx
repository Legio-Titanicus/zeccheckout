"use client";
import { useState } from "react";
import { KeyRound, Webhook, Send } from "lucide-react";
import { api } from "@/lib/api";
import { useAction, useLive } from "@/lib/live";
import { fmtDate } from "@/lib/format";
import { useSession } from "@/lib/session";
import {
  Alert,
  Confirm,
  CopyButton,
  Feedback,
  Forbidden,
  Modal,
  Submit,
} from "@/components/ui";
const events = [
  "detected",
  "confirming",
  "paid",
  "underpaid",
  "overpaid",
  "expired",
  "cancelled",
  "review_required",
].map((s) => "invoice." + s);
function Create({
  hook = false,
  refresh,
}: {
  hook?: boolean;
  refresh: () => void;
}) {
  const [open, set] = useState(false),
    [secret, show] = useState(""),
    task = useAction();
  const title = hook ? "Create webhook" : "Create API key";
  function close() {
    if (!task.busy) {
      show("");
      set(false);
      task.setError("");
    }
  }
  return (
    <>
      <button className="btn" onClick={() => set(true)}>
        {title}
      </button>
      {open && (
        <Modal
          title={secret ? (hook ? "Signing secret" : "Your API key") : title}
          close={close}
        >
          {secret ? (
            <>
              <p>
                Copy and store this securely. You won’t be able to see it again.
              </p>
              <code className="secret">{secret}</code>
              <CopyButton value={secret} label="Copy secret" />
              <button className="btn" onClick={close}>
                Done
              </button>
            </>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget),
                  value = String(f.get("value")).trim();
                task.run(async () => {
                  if (hook)
                    show(
                      (
                        await api.createWebhook({
                          url: value,
                          events: f.getAll("event").map(String),
                        })
                      ).secret,
                    );
                  else show((await api.createApiKey({ name: value })).key);
                  refresh();
                });
              }}
            >
              {hook ? (
                <>
                  <label>
                    Endpoint URL
                    <input
                      type="url"
                      required
                      name="value"
                      pattern="https?://.+"
                      placeholder="https://example.com/payments"
                    />
                    <small>Use HTTPS in production.</small>
                  </label>
                  <fieldset className="choices">
                    <legend>Events · leave empty for all</legend>
                    {events.map((v) => (
                      <label className="check" key={v}>
                        <input name="event" value={v} type="checkbox" />
                        {v}
                      </label>
                    ))}
                  </fieldset>
                </>
              ) : (
                <label>
                  Key name
                  <input
                    required
                    name="value"
                    maxLength={100}
                    placeholder="Online store"
                  />
                </label>
              )}
              <Alert>{task.error}</Alert>
              <Submit busy={task.busy}>{title}</Submit>
            </form>
          )}
        </Modal>
      )}
    </>
  );
}
function Integrations() {
  const keys = useLive(api.apiKeys),
    hooks = useLive(api.webhooks),
    tg = useLive(api.telegram, 15000);
  const [link, set] = useState<Awaited<ReturnType<typeof api.telegramLink>>>(),
    task = useAction();
  return (
    <div className="stack integrations">
      <section className="panel pad stack">
        <div className="row">
          <h2 className="inline">
            <KeyRound />
            API keys
          </h2>
          <Create refresh={keys.refresh} />
        </div>
        <p>Send credentials only from your server.</p>
        <code className="secret">Authorization: Bearer &lt;API_KEY&gt;</code>
        <Feedback state={keys} />
        {keys.data?.items.map((k) => (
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
                  await api.revokeApiKey(k.id);
                  keys.refresh();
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
          <Create hook refresh={hooks.refresh} />
        </div>
        <p>Notify your server when invoice status changes.</p>
        <Feedback state={hooks} />
        {hooks.data?.items.map((h) => (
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
                await api.deleteWebhook(h.id);
                hooks.refresh();
              }}
            >
              Stop event delivery to this endpoint?
            </Confirm>
          </div>
        ))}
      </section>
      <section className="panel pad stack">
        <h2 className="inline">
          <Send />
          Telegram
        </h2>
        <Feedback state={tg} />
        {tg.data &&
          (tg.data.enabled ? (
            <>
              <p>{tg.data.linked_chats} linked chats</p>
              <div className="actions">
                <button
                  className="btn"
                  disabled={task.busy}
                  onClick={() =>
                    task.run(async () => set(await api.telegramLink()))
                  }
                >
                  Link Telegram
                </button>
                {tg.data.linked_chats > 0 && (
                  <Confirm
                    label="Unlink all"
                    action={async () => {
                      await api.telegramUnlink();
                      set(undefined);
                      tg.refresh();
                    }}
                  >
                    Disconnect every Telegram chat from this business.
                  </Confirm>
                )}
              </div>
              {link && (
                <Modal
                  title="Link Telegram"
                  close={() => {
                    set(undefined);
                    tg.refresh();
                  }}
                >
                  <code className="secret">{link.code}</code>
                  <p>Expires {fmtDate(link.expires_at, true)}</p>
                  <CopyButton value={link.code} label="Copy code" />
                  {link.deep_link.startsWith("https://t.me/") && (
                    <a
                      rel="noreferrer"
                      target="_blank"
                      href={link.deep_link}
                      className="btn"
                    >
                      Open bot
                    </a>
                  )}
                </Modal>
              )}
            </>
          ) : (
            <p>Telegram integration is not configured on this installation.</p>
          ))}
        <Alert>{task.error}</Alert>
      </section>
    </div>
  );
}
import { RequiresServer } from "@/components/LocalHome";
export default function Page() {
  const { admin, network } = useSession();
  if (network === "local") return <RequiresServer />;
  return admin ? <Integrations /> : <Forbidden />;
}
