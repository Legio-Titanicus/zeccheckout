import { useEffect, useState } from "react";
import { CircleCheck, Clock3, Radio, ShieldCheck, Wallet } from "lucide-react";
import { amount, fmtDate, mmss, subZec } from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type { PublicInvoice } from "@/lib/types";
import { CopyField, Logo, Modal, StatusPill } from "./ui";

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

  useEffect(() => {
    if (!open || !token) return;
    let active = true;
    setError("");
    setQrImg("");
    setQrSvg("");
    desktopApi
      .publicCheckout(token)
      .then(async (b) => {
        if (!active) return;
        setBill(b);
        try {
          const dataUrl = await desktopApi.checkoutQr(token);
          if (active) setQrImg(dataUrl);
        } catch {
          const svg = await desktopApi.renderQrSvg(b.payment_uri, 204);
          if (active) setQrSvg(svg);
        }
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      active = false;
    };
  }, [open, token]);

  // Poll /public/checkout/{token}/status every 4s while awaiting confirmations
  useEffect(() => {
    if (!open || !token || !bill) return;
    const terminal = ["paid", "overpaid", "expired", "cancelled", "review_required"].includes(
      bill.status,
    );
    const id = setInterval(
      () => {
        desktopApi
          .publicCheckoutStatus(token)
          .then((st) => {
            setBill((prev) => (prev ? { ...prev, ...st } : prev));
          })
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

  const paid = bill?.status === "paid" || bill?.status === "overpaid";
  const waiting = bill?.status === "detected" || bill?.status === "confirming";
  const payable = bill?.status === "pending" || bill?.status === "underpaid";
  const partial = bill?.status === "underpaid";
  const due = bill
    ? partial
      ? subZec(bill.amount_zec, bill.received_zec)
      : bill.amount_zec
    : "0";

  return (
    <Modal open={open} title="Customer checkout" onClose={onClose} wide>
      {error && (
        <p className="text-sm text-[#a52f48] font-medium">{error}</p>
      )}
      {bill && (
        <div className="space-y-5">
          <div className="flex items-center justify-between border-b border-[#dfddd8] pb-3.5">
            <Logo light />
            <StatusPill status={bill.status} />
          </div>

          <div className="grid md:grid-cols-2 gap-6 items-start">
            <div className="space-y-4">
              <div>
                <div className="text-sm font-semibold text-[#596476]">
                  {bill.merchant_name}
                </div>
                <div className="font-head text-3xl font-bold text-[#1b2231] mt-1">
                  {amount(bill.total_fiat)}{" "}
                  <span className="text-base font-semibold text-[#596476]">
                    {bill.currency}
                  </span>
                </div>
                <div className="text-sm font-semibold text-[#903e57] mt-0.5">
                  {bill.amount_zec} ZEC
                </div>
              </div>

              {payable && seconds > 0 && (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[#f2efe9] px-3 py-1 text-xs font-medium text-[#1b2231]">
                  <Clock3 className="h-3.5 w-3.5 text-[#596476]" />
                  Expires in {mmss(seconds)}
                </div>
              )}

              <div className="rounded-xl border border-[#dfddd8] bg-[#f8f6f2] p-4 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
                  Order items
                </div>
                {bill.items.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex justify-between gap-3 text-[13px] text-[#1b2231]"
                  >
                    <span className="truncate">
                      {item.product_name} × {item.quantity}
                    </span>
                    <span className="font-semibold whitespace-nowrap">
                      {amount(item.total_price)} {bill.currency}
                    </span>
                  </div>
                ))}
                {bill.note && (
                  <div className="border-t border-[#dfddd8] pt-2 text-xs text-[#596476]">
                    {bill.note}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col items-center gap-4">
              {paid ? (
                <div className="flex flex-col items-center text-center gap-2 py-8">
                  <CircleCheck className="h-12 w-12 text-[#146646]" />
                  <h3 className="font-head text-lg font-bold text-[#1b2231]">
                    Payment received
                  </h3>
                  <p className="text-sm font-semibold text-[#146646]">
                    {bill.received_zec} ZEC
                  </p>
                  {bill.paid_at && (
                    <span className="text-xs text-[#596476]">
                      {fmtDate(bill.paid_at, true)}
                    </span>
                  )}
                </div>
              ) : waiting ? (
                <div className="flex flex-col items-center text-center gap-3 py-8 w-full">
                  <Radio className="h-10 w-10 text-[#903e57]" />
                  <h3 className="font-head text-lg font-bold text-[#1b2231]">
                    Waiting for confirmation
                  </h3>
                  <progress
                    className="w-48 h-2 accent-[#131b29]"
                    max={Math.max(1, bill.required_confirmations)}
                    value={bill.confirmations}
                  />
                  <p className="text-xs text-[#596476]">
                    {bill.confirmations} of {bill.required_confirmations}{" "}
                    confirmations.
                  </p>
                </div>
              ) : (
                <>
                  {qrImg ? (
                    <div className="rounded-2xl border border-[#dfddd8] bg-white p-3 shadow-sm">
                      <img
                        src={qrImg}
                        alt="Scan with a Zcash wallet to pay"
                        className="h-[204px] w-[204px] block"
                      />
                    </div>
                  ) : qrSvg ? (
                    <div
                      className="rounded-2xl border border-[#dfddd8] bg-white p-3 shadow-sm"
                      dangerouslySetInnerHTML={{ __html: qrSvg }}
                    />
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-primary w-full"
                    onClick={() => desktopApi.openExternal(bill.payment_uri)}
                  >
                    <Wallet className="h-4 w-4" />
                    Open in Zcash wallet
                  </button>
                  <div className="w-full space-y-2.5">
                    <CopyField
                      label="Receiving address"
                      value={bill.receiving_address}
                    />
                    <CopyField
                      label={partial ? "Remaining ZEC" : "Exact amount (ZEC)"}
                      value={due}
                    />
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 border-t border-[#dfddd8] pt-3.5 text-xs text-[#596476]">
            <ShieldCheck className="h-4 w-4 text-[#146646] shrink-0" />
            <span>
              Funds go directly to the merchant wallet. No spending keys are
              ever stored.
            </span>
          </div>
        </div>
      )}
    </Modal>
  );
}
