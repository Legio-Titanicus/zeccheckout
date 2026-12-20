"use client";
import { useState } from "react";
import { Eye, EyeOff, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useLive, useAction } from "@/lib/live";
import {
  Alert,
  Confirm,
  Feedback,
  NetBadge,
  NewInvoice,
  Submit,
} from "@/components/ui";
import { WalletState } from "@/components/WalletState";
import { RequiresServer } from "@/components/LocalHome";
export default function Page() {
  return useSession().network === "local" ? (
    <RequiresServer wallet />
  ) : (
    <WalletPage />
  );
}
function WalletPage() {
  const { admin, invoice, network } = useSession(),
    state = useLive(api.wallet, 8000),
    task = useAction();
  const [key, setKey] = useState(""),
    [show, reveal] = useState(false),
    [consent, accept] = useState(false);
  const prefix = network === "testnet" ? "uviewtest1" : "uview1",
    w = state.data?.wallet;
  const valid =
    key.trim().startsWith(prefix) &&
    !/\s/.test(key.trim()) &&
    key.trim().length > prefix.length;
  function connect(data: FormData) {
    if (consent && valid)
      task.run(async () => {
        const birth = String(data.get("birthday") || "");
        await api.connectWallet({
          ufvk: key.trim(),
          consent,
          ...(birth ? { birthday_height: Number(birth) } : {}),
        });
        setKey("");
        accept(false);
        reveal(false);
        state.refresh();
      }, state.refresh);
  }
  return (
    <div className="split">
      <section className="panel pad stack">
        <div className="row">
          <NetBadge network={network} />
          <button
            className="icon"
            disabled={state.busy}
            onClick={state.refresh}
            aria-label="Refresh wallet"
          >
            <RefreshCw />
          </button>
        </div>
        <Feedback state={state} />
        {state.data &&
          (w && w.status !== "disconnected" ? (
            <>
              <WalletState wallet={w} />
              <div className="actions">
                {w.status === "synced" && invoice && <NewInvoice />}
                {admin && (
                  <Confirm
                    label="Disconnect wallet"
                    action={async () => {
                      await api.disconnectWallet();
                      state.refresh();
                    }}
                  >
                    New invoices will be unavailable. The scanner may retain
                    this account and viewing key to reconcile previous payments.
                  </Confirm>
                )}
              </div>
            </>
          ) : admin ? (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                connect(new FormData(e.currentTarget));
              }}
            >
              <h2>Connect a viewing key</h2>
              <label htmlFor="ufvk">Unified Full Viewing Key (UFVK)</label>
              <div className="secret-input">
                <input
                  type={show ? "text" : "password"}
                  id="ufvk"
                  maxLength={4096}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={prefix + "…"}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="icon"
                  aria-label={show ? "Hide key" : "Reveal key"}
                  onClick={() => reveal(!show)}
                >
                  {show ? <EyeOff /> : <Eye />}
                </button>
              </div>
              {key && !valid && (
                <Alert>
                  Enter a single {network} viewing key starting with {prefix}.
                </Alert>
              )}
              <label>
                Birthday height (optional)
                <input
                  type="number"
                  min={0}
                  max={4294967295}
                  name="birthday"
                  placeholder="Wallet creation block"
                />
                <small>
                  The scanner starts here. A later block can skip older
                  payments.
                </small>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  required
                  checked={consent}
                  onChange={(e) => accept(e.target.checked)}
                />
                I understand that the scanner can view account activity and
                consent to sharing this viewing key.
              </label>
              <Alert>{task.error}</Alert>
              <Submit busy={task.busy} disabled={!valid || !consent}>
                Connect wallet
              </Submit>
            </form>
          ) : (
            <p>Ask your administrator to connect a wallet.</p>
          ))}
      </section>
      <section className="panel pad stack">
        <h2 className="inline">
          <ShieldCheck />
          View-only access
        </h2>
        <p>
          A viewing key lets the scanner see account activity beyond individual
          invoices. It cannot authorize spending.
        </p>
        <p>Never enter a seed phrase or spending key.</p>
        <Alert info>
          The scanner stores viewing keys unencrypted.{" "}
          {network === "testnet" ? "Use a dedicated testnet account." : ""}
        </Alert>
      </section>
    </div>
  );
}
