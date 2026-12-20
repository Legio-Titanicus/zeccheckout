import { useEffect, useState } from "react";
import { CircleCheck, Clock3, Radio, ShieldCheck, TriangleAlert, Wallet } from "lucide-react";
import { amount, fmtDate, mmss, subZec } from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type { PublicInvoice } from "@/lib/types";
import { Alert, CopyField, Logo, Modal, Status } from "./ui";

// Mirrors web/app/checkout/[token]/page.tsx layout exactly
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

export function CheckoutModal({
  token,
  open,
  onClose,
}: {
  token: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const [bill, setBill] = useState<PublicInvoice | null>(null);
  const [qrImg, setQrImg] = useState("");
  const [qrSvg, setQrSvg] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");

  async function load() {
    if (!token) return;
    setError("");
    try {
      const b = await desktopApi.publicCheckout(token);
      setBill(b);
      try {
        setQrImg(await desktopApi.checkoutQr(token));
      } catch {
        setQrSvg(await desktopApi.renderQrSvg(b.payment_uri, 224));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    if (!open || !token) return;
    setQrImg("");
    setQrSvg("");
    load();
  }, [open, token]);

  useEffect(() => {
    if (!open || !token || !bill) return;
    const terminal = [
      "paid",
      "overpaid",
      "expired",
      "cancelled",
      "review_required",
    ].includes(bill.status);
    const id = setInterval(
      () => {
        desktopApi
          .publicCheckoutStatus(token)
          .then((st) => setBill((prev) => (prev ? { ...prev, ...st } : prev)))
          .catch(() => {});
      },
      terminal ? 20000 : 4000,
    );
    return () => clearInterval(id);
  }, [open, token, bill?.status]);

  useEffect(() => {
    if (!bill) return;
    const end = Date.parse(bill.expires_at);
    const tick = () => setSeconds(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [bill?.expires_at]);

  const payable = bill?.status === "pending" || bill?.status === "underpaid";
  const partial = bill?.status === "underpaid";
  const due = bill
    ? partial
      ? subZec(bill.amount_zec, bill.received_zec)
      : bill.amount_zec
    : "0";

  return (
    <Modal open={open} title="Checkout" onClose={onClose} wide>
      <div className="stack" style={{ marginTop: 8 }}>
        <div className="row">
          <Logo lightBackground />
          {bill && (
            <button type="button" className="row-link" onClick={load}>
              Refresh
            </button>
          )}
        </div>
        <Alert>{error}</Alert>
        {bill && (
          <section className="panel pay-grid">
            <div className="bill stack">
              <h1>{bill.merchant_name}</h1>
              <div>
                <div className="pay-amount">
                  {amount(bill.total_fiat)} <span>{bill.currency}</span>
                </div>
                <div className="zec">{bill.amount_zec} ZEC</div>
              </div>
              <div className="actions">
                <Status status={bill.status} />
                {payable && seconds > 0 && (
                  <span className="timer">
                    <Clock3 />
                    Expires in {mmss(seconds)}
                  </span>
                )}
              </div>
              <details className="order-details" open>
                <summary>Order details</summary>
                <div className="order">
                  {bill.items.map((item, idx) => (
                    <div className="row" key={idx}>
                      <div>
                        <b>{item.product_name}</b>
                        <small>
                          {amount(item.unit_price)} × {item.quantity}
                        </small>
                      </div>
                      <b>
                        {amount(item.total_price)} {bill.currency}
                      </b>
                    </div>
                  ))}
                  {bill.note && <p className="note">{bill.note}</p>}
                </div>
              </details>
            </div>
            <div className="pay-method stack">
              {payable && seconds > 0 ? (
                <>
                  {partial && (
                    <>
                      <h2>Pay the remaining amount</h2>
                      <p>
                        Received {bill.received_zec} ZEC. Send only the
                        remaining {due} ZEC to the address below.
                      </p>
                    </>
                  )}
                  {qrImg ? (
                    <img
                      className="qr"
                      width={224}
                      height={224}
                      src={qrImg}
                      alt="Scan with a Zcash wallet to pay"
                    />
                  ) : qrSvg ? (
                    <div
                      className="qr"
                      dangerouslySetInnerHTML={{ __html: qrSvg }}
                    />
                  ) : null}
                  {bill.payment_uri.startsWith("zcash:") && (
                    <button
                      type="button"
                      className="btn wallet-link"
                      onClick={() => desktopApi.openExternal(bill.payment_uri)}
                    >
                      <Wallet />
                      Open in wallet
                    </button>
                  )}
                  <div>
                    <CopyField label="Address" value={bill.receiving_address} />
                    <CopyField
                      label={partial ? "Remaining ZEC" : "Exact amount (ZEC)"}
                      value={due}
                    />
                  </div>
                </>
              ) : (
                <Instructions bill={bill} />
              )}
            </div>
          </section>
        )}
        <footer>
          <ShieldCheck />
          Funds go directly to the merchant wallet. No spending keys are stored.
        </footer>
      </div>
    </Modal>
  );
}
