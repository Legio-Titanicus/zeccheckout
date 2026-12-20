"use client";
import {
  Package,
  ArrowUpRight,
  ArrowRight,
  Plus,
  Store,
  Monitor,
  FileText,
  WalletCards,
  Cable,
} from "lucide-react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useLive } from "@/lib/live";
import { fmtFiat } from "@/lib/format";
import { Rosette } from "./Print";
import { Feedback, PageHeader } from "./ui";

export function LocalHome() {
  const { user, merchant } = useSession();
  const products = useLive((s) => api.products({ limit: 5 }, s));
  const list = products.data;
  return (
    <>
      <PageHeader title="Overview">
        <Link className="btn" href="/products/create">
          <Plus />
          Add product
        </Link>
      </PageHeader>
      <section className="welcome">
        <Rosette id="welcome-orbit" />
        <div>
          <span className="local-label">
            <Monitor />
            Local workspace
          </span>
          <h2>Welcome, {user.name.split(/\s+/)[0]}.</h2>
          <p>
            Set your default currency and build your catalog. Your products stay
            on this computer.
          </p>
          <Link className="inline" href="/settings/business">
            Edit workspace <ArrowUpRight />
          </Link>
        </div>
      </section>
      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Products{list ? " · " + list.total : ""}</h2>
            <Link href="/products" className="inline">
              View all <ArrowRight />
            </Link>
          </div>
          <Feedback state={products} />
          {list &&
            (!list.items.length ? (
              <div className="start-catalog">
                <Package />
                <h3>Your catalog is empty</h3>
                <p>Add a product to reuse its price on an invoice.</p>
                <Link className="text-link" href="/products/create">
                  Add your first product
                </Link>
              </div>
            ) : (
              list.items.map((p) => (
                <Link
                  className="catalog-entry"
                  key={p.id}
                  href={"/products/" + p.id}
                >
                  <Package />
                  <b>
                    {p.name}
                    {!p.is_active && <small>Inactive</small>}
                  </b>
                  <span>{fmtFiat(p.price, p.currency)}</span>
                  <ArrowUpRight />
                </Link>
              ))
            ))}
        </section>
        <section className="panel pad stack">
          <h2 className="inline">
            <Store />
            Workspace
          </h2>
          <dl>
            <dt>Name</dt>
            <dd>{merchant.name}</dd>
            <dt>Currency</dt>
            <dd>{merchant.default_currency}</dd>
          </dl>
          <hr />
          <p>To accept payments, connect this frontend to the Zcash backend.</p>
          <Link href="/invoices/create" className="btn secondary">
            <FileText />
            Preview invoice
          </Link>
        </section>
      </div>
    </>
  );
}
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
