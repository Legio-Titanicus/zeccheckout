"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  CircleCheck,
  ShieldCheck,
  Clock3,
  Wallet,
  TriangleAlert,
  Radio,
  FlaskConical,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { fmtDate, amount, subZec, mmss } from "@/lib/format";
import type { PublicInvoice } from "@/lib/types";
import { useAction, useLive } from "@/lib/live";
import {
  Logo,
  NetBadge,
  CopyField,
  Status,
  Alert,
  Feedback,
} from "@/components/ui";
import { Order } from "@/components/Order";

function Instructions({ bill: b }: { bill: PublicInvoice }) {
  const paid = b.status === "paid" || b.status === "overpaid";
  const waiting = b.status === "detected" || b.status === "confirming";
  const Icon = paid ? CircleCheck : waiting ? Radio : TriangleAlert;
  return (
    <div className={"outcome " + (paid ? "success" : "")}>
      <Icon />
      <h2>
        {paid
          ? "Payment received"
          : waiting
            ? "Waiting for confirmation"
            : b.status === "expired"
              ? "This invoice has expired"
              : b.status === "cancelled"
                ? "This invoice was cancelled"
                : "Merchant review needed"}
      </h2>
      <strong>{b.received_zec} ZEC</strong>
      {paid && b.paid_at && <p>{fmtDate(b.paid_at, true)}</p>}
      {b.status === "overpaid" && (
        <p>
          You sent {subZec(b.received_zec, b.amount_zec)} ZEC extra. Contact the
          merchant about the difference.
        </p>
      )}
      {waiting ? (
        <>
          <progress
            max={Math.max(1, b.required_confirmations)}
            value={b.confirmations}
          />
          <p>
            {b.confirmations} of {b.required_confirmations} confirmations.
            Please don’t send another payment.
          </p>
        </>
      ) : (
        !paid && (
          <p>
            Do not send more funds. If you already paid, check again or contact
            the merchant.
          </p>
        )
      )}
    </div>
  );
}
function Checkout({ token }: { token: string }) {
  const config = useLive(api.publicConfig);
  const live = useLive<PublicInvoice>(
    async (signal, last) =>
      last
        ? { ...last, ...(await api.checkoutStatus(token, signal)) }
        : api.checkout(token, signal),
    (b) =>
      b &&
      ["paid", "expired", "cancelled", "overpaid", "review_required"].includes(
        b.status,
      )
        ? 20000
        : 4000,
    token,
  );
  const [now, setNow] = useState(0),
    [qrError, failQR] = useState(false);
  const [tx, setTx] = useState(""),
    [uncertain, setUncertain] = useState(false);
  const task = useAction(),
    b = live.data;
  const exp = b?.expires_at,
    refresh = live.refresh;
  const payable = b?.status === "pending" || b?.status === "underpaid";
  useEffect(() => {
    if (!exp || !payable) return;
    const end = Date.parse(exp);
    function tick() {
      setNow(Date.now());
      if (Date.now() >= end) {
        clearInterval(clock);
        refresh();
      }
    }
    const clock = setInterval(tick, 1000);
    tick();
    return () => clearInterval(clock);
  }, [exp, payable, refresh]);
  const seconds = exp
    ? Math.max(
        0,
        Math.ceil((Date.parse(exp) - Math.max(now, Date.now())) / 1000),
      )
    : 0;
  const partial = b?.status === "underpaid";
  const due = b
    ? partial
      ? subZec(b.amount_zec, b.received_zec)
      : b.amount_zec
    : "0";
  const sending = Boolean(tx) || task.busy || uncertain;
  const allowed =
    payable && seconds > 0 && !sending && !live.error && due !== "0";
  const demo =
    config.data?.network === "testnet" &&
    config.data.demo_pay &&
    !config.error &&
    b?.network === "testnet";
  return (
    <main className="checkout">
      <header className="row">
        <Logo href={null} lightBackground />
        <NetBadge network={b?.network || config.data?.network} />
      </header>
      {!b ? (
        <section className="panel pad stack">
          {live.error && <h1>Payment link unavailable</h1>}
          <Feedback state={live} />
        </section>
      ) : (
        <section className="panel pay-grid">
          <div className="bill stack">
            <div className="row">
              <h1>{b.merchant_name}</h1>
              <button
                className="row-link"
                aria-label="Refresh status"
                title="Refresh status"
                onClick={refresh}
                disabled={live.busy}
              >
                Refresh
              </button>
            </div>
            <div>
              <div className="pay-amount">
                {amount(b.total_fiat)} <span>{b.currency}</span>
              </div>
              <div className="zec">{b.amount_zec} ZEC</div>
            </div>
            <div className="actions">
              <div aria-live="polite">
                <Status status={b.status} />
              </div>
              {payable && seconds > 0 && (
                <span className="timer">
                  <Clock3 />
                  Expires in {mmss(seconds)}
                </span>
              )}
            </div>
            <details className="order-details">
              <summary>Order details</summary>
              <Order bill={b} />
            </details>
          </div>
          <div className="pay-method stack">
            <Feedback state={live} />
            {allowed ? (
              <>
                {partial ? (
                  <>
                    <h2>Pay the remaining amount</h2>
                    <p>
                      Received {b.received_zec} ZEC. Send only the remaining{" "}
                      {due} ZEC manually to the address below.
                    </p>
                  </>
                ) : (
                  <>
                    {!qrError ? (
                      <img
                        className="qr"
                        width="224"
                        height="224"
                        src={api.qrUrl(token)}
                        alt="Scan with a Zcash wallet to pay"
                        onError={() => failQR(true)}
                      />
                    ) : (
                      <Alert>
                        QR unavailable. Open your wallet or copy the details
                        below.{" "}
                        <button
                          className="text-link"
                          onClick={() => failQR(false)}
                        >
                          Reload QR
                        </button>
                      </Alert>
                    )}
                    {b.payment_uri.startsWith("zcash:") && (
                      <a className="btn wallet-link" href={b.payment_uri}>
                        <Wallet />
                        Open in wallet
                      </a>
                    )}
                  </>
                )}
                <div>
                  <CopyField label="Address" value={b.receiving_address} />
                  <CopyField
                    label={partial ? "Remaining ZEC" : "Exact amount (ZEC)"}
                    value={due}
                  />
                </div>
              </>
            ) : !payable ? (
              !live.error && <Instructions bill={b} />
            ) : sending ? (
              <div className="stack">
                <h2>
                  {tx
                    ? "Transaction broadcast"
                    : task.busy
                      ? "Sending test payment…"
                      : "Checking transaction status"}
                </h2>
                <p>Wait for the network before sending another payment.</p>
                {tx && <CopyField label="Transaction ID" value={tx} />}
              </div>
            ) : (
              !live.error && (
                <Alert info>
                  Payment paused. Checking the invoice with the merchant. If
                  this continues, contact the merchant.
                </Alert>
              )
            )}
            {demo && allowed && !partial && (
              <div className="demo">
                <button
                  className="btn secondary"
                  disabled={task.busy}
                  onClick={() =>
                    task.run(
                      async () => {
                        const check = await api.checkoutStatus(token);
                        if (
                          check.status !== "pending" ||
                          Date.parse(check.expires_at) <= Date.now()
                        ) {
                          refresh();
                          return;
                        }
                        setTx((await api.demoPay(token)).txid);
                        refresh();
                      },
                      (e) => {
                        setUncertain(
                          !(e instanceof ApiError) || e.status === 409,
                        );
                        refresh();
                      },
                    )
                  }
                >
                  <FlaskConical />
                  Testnet demo payment
                </button>
                <small>Uses the server’s test wallet to send test funds.</small>
              </div>
            )}
            <Alert>{task.error}</Alert>
            {tx && !payable && (
              <CopyField label="Demo transaction ID" value={tx} />
            )}
          </div>
        </section>
      )}
      <footer>
        <ShieldCheck />
        Funds go directly to the merchant wallet. This gateway has no spending
        keys.
      </footer>
    </main>
  );
}
export default function Page() {
  const { token } = useParams<{ token: string }>();
  return <Checkout key={token} token={token} />;
}
