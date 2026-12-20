import { WalletCards } from "lucide-react";
import type { Wallet } from "@/lib/types";
import { fmtDate } from "@/lib/format";
import { Status } from "./ui";

// Copied from web/components/WalletState.tsx
export function WalletState({ wallet: w }: { wallet?: Wallet | null }) {
  return (
    <>
      <div className="row">
        <h2 className="inline">
          <WalletCards />
          Wallet
        </h2>
        <Status status={w?.status || "disconnected"} />
      </div>
      {w && w.status !== "disconnected" ? (
        <>
          <dl>
            <dt>Scanned height</dt>
            <dd>{w.last_sync_height?.toLocaleString("en-US") ?? "—"}</dd>
            {w.chain_tip != null && w.chain_tip > 0 && (
              <>
                <dt>Chain tip</dt>
                <dd>{w.chain_tip.toLocaleString("en-US")}</dd>
              </>
            )}
            <dt>Last sync</dt>
            <dd>{fmtDate(w.last_sync_at, true)}</dd>
          </dl>
          {w.status === "syncing" && (
            <p>Scanning the chain. Payments may take longer to appear.</p>
          )}
          {w.status === "error" && (
            <p>Sync interrupted. Refresh to check again.</p>
          )}
        </>
      ) : (
        <p>Connect a viewing key to track incoming payments.</p>
      )}
    </>
  );
}
