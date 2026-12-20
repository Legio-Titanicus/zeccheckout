import { useEffect, useState } from "react";
import { CircleCheck, Clock3, ShieldCheck, Wallet } from "lucide-react";
import { amount, fmtDate, mmss, subZec } from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type { PublicInvoice } from "@/lib/types";
import { CopyField, Logo, Modal, NetBadge, StatusPill } from "./ui";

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
  const [qrSvg, setQrSvg] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !token) return;
    let active = true;
    setError("");
    desktopApi
      .publicCheckout(token)
      .then(async (b) => {
        if (!active) return;
        setBill(b);
        const svg = await desktopApi.renderQrSvg(b.payment_uri, 210);
        if (active) setQrSvg(svg);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      active = false;
    };
  }, [open, token]);

  useEffect(() => {
    if (!bill) return;
    const end = Date.parse(bill.expires_at);
    const tick = () => setSeconds(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [bill]);

  const paid = bill?.status === "paid" || bill?.status === "overpaid";
  const payable = bill?.status === "pending" || bill?.status === "underpaid";
  const partial = bill?.status === "underpaid";
  const due = bill
    ? partial
      ? subZec(bill.amount_zec, bill.received_zec)
      : bill.amount_zec
    : "0";

  return (
    <Modal open={open} title="Customer checkout preview" onClose={onClose} wide>
      {error && (
        <p className="text-sm text-[#a52f48] font-medium">{error}</p>
      )}
      {bill && (
        <div className="space-y-5">
          <div className="flex items-center justify-between border-b border-[#e4e2df] pb-3">
            <Logo light />
            <NetBadge network={bill.network} />
          </div>

          <div className="grid md:grid-cols-[1fr_1fr] gap-6">
            <div className="space-y-4">
              <div>
                <div className="text-sm font-semibold text-[#596476]">
                  {bill.merchant_name}
                </div>
                <div className="font-head text-3xl font-bold text-[#1b2231] mt-1">
                  {amount(bill.total_fiat)}{" "}
                  <span className="text-base text-[#596476]">
                    {bill.currency}
                  </span>
                </div>
                <div className="text-sm font-semibold text-[#903e57]">
                  {bill.amount_zec} ZEC
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <StatusPill status={bill.status} />
                {payable && seconds > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#596476]">
                    <Clock3 className="h-3.5 w-3.5" />
                    Expires in {mmss(seconds)}
                  </span>
                )}
              </div>

              <div className="rounded-xl border border-[#e4e2df] bg-[#f8f6f2] p-3.5 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#596476]">
                  Order items
                </div>
                {bill.items.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex justify-between gap-3 text-xs text-[#1b2231]"
                  >
                    <span>
                      {item.product_name} × {item.quantity}
                    </span>
                    <span className="font-semibold">
                      {amount(item.total_price)} {bill.currency}
                    </span>
                  </div>
                ))}
                {bill.note && (
                  <div className="border-t border-[#e4e2df] pt-2 text-xs text-[#596476]">
                    {bill.note}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col items-center justify-center gap-4">
              {paid ? (
                <div className="flex flex-col items-center text-center gap-2 py-6">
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
              ) : (
                <>
                  {qrSvg && (
                    <div
                      className="rounded-2xl border border-[#e4e2df] bg-white p-3 shadow-sm"
                      dangerouslySetInnerHTML={{ __html: qrSvg }}
                    />
                  )}
                  <button
                    type="button"
                    className="btn btn-primary w-full"
                    onClick={() => desktopApi.openExternal(bill.payment_uri)}
                  >
                    <Wallet className="h-4 w-4" />
                    Open in Zcash wallet (ZIP-321)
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

          <div className="flex items-center gap-2 border-t border-[#e4e2df] pt-3 text-xs text-[#596476]">
            <ShieldCheck className="h-4 w-4 text-[#146646] shrink-0" />
            <span>
              Funds go directly to the merchant wallet. This desktop app never
              requests or stores spending keys.
            </span>
          </div>
        </div>
      )}
    </Modal>
  );
}
