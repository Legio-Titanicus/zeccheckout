"use client";
import { WalletCards, Cable } from "lucide-react";
import Link from "next/link";
export function RequiresServer({ wallet = false }: { wallet?: boolean }) {
  const Icon = wallet ? WalletCards : Cable;
  return (
    <section className="panel pad stack form-width">
      <h2 className="inline">
        <Icon />
        {wallet ? "Wallet connection" : "Integrations"}
      </h2>
      <p>
        {wallet
          ? "The local workspace has no Zcash scanner. Connect the full backend to link a viewing key and receive payments."
          : "API keys, webhooks and Telegram require the full backend. You can still manage your profile and products locally."}
      </p>
      <Link className="text-link" href="/settings/business">
        Edit workspace
      </Link>
    </section>
  );
}
