import { invoke } from "@tauri-apps/api/core";
import type {
  ApiKey,
  AppConfig,
  Invoice,
  InvoiceItemInput,
  ListResponse,
  Merchant,
  PaymentRow,
  Product,
  PublicInvoice,
  RepoOverview,
  ServiceProbe,
  Session,
  Summary,
  Wallet,
  Webhook,
} from "./types";

export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri) {
    throw new AppError(
      503,
      "This action requires the native Tauri desktop runtime (Rust + SQLite backend).",
    );
  }
  try {
    return await invoke<T>(cmd, args);
  } catch (err: unknown) {
    if (err && typeof err === "object" && "error" in err) {
      const e = err as { status?: number; error: string };
      throw new AppError(e.status ?? 500, e.error);
    }
    throw new AppError(500, String(err));
  }
}

export const desktopApi = {
  // Config & diagnostics
  getConfig: () => call<AppConfig>("get_config"),
  saveConfig: (config: AppConfig) => call<AppConfig>("save_config", { config }),
  probeBackend: () => call<ServiceProbe[]>("probe_backend"),
  repoOverview: (customRoot?: string) =>
    call<RepoOverview>("get_repo_overview", { customRoot: customRoot || null }),
  fetchSpotRate: (currency: string) =>
    call<[string, string]>("fetch_spot_rate", { currency }),

  // Auth
  register: (payload: {
    email: string;
    password: string;
    name: string;
    business_name: string;
  }) =>
    call<Session>("auth_register", {
      email: payload.email,
      password: payload.password,
      name: payload.name,
      businessName: payload.business_name,
    }),
  login: (payload: { email: string; password: string }) =>
    call<Session>("auth_login", payload),
  logout: () => call<void>("auth_logout"),
  me: () => call<Session>("auth_me"),

  // Merchant & Dashboard
  merchant: () =>
    call<{ merchant: Merchant; role: string; network: string }>("get_merchant"),
  updateMerchant: (payload: {
    name: string;
    description: string;
    email: string;
    default_currency: string;
  }) =>
    call<Merchant>("update_merchant", {
      name: payload.name,
      description: payload.description,
      email: payload.email,
      defaultCurrency: payload.default_currency,
    }),
  summary: () =>
    call<{ summary: Summary; wallet: Wallet | null }>("get_dashboard_summary"),
  payments: () => call<ListResponse<PaymentRow>>("list_payments"),

  // Wallet
  wallet: () => call<{ wallet: Wallet | null; network: string }>("get_wallet"),
  connectWallet: (payload: {
    ufvk: string;
    consent: boolean;
    birthday_height?: number;
  }) =>
    call<Wallet>("connect_wallet", {
      ufvk: payload.ufvk,
      consent: payload.consent,
      birthdayHeight: payload.birthday_height ?? null,
    }),
  disconnectWallet: () => call<void>("disconnect_wallet"),

  // Products
  products: (opts: { query?: string; active?: boolean } = {}) =>
    call<ListResponse<Product>>("list_products", {
      query: opts.query ?? null,
      active: opts.active ?? null,
    }),
  createProduct: (payload: {
    name: string;
    description: string;
    price: string;
    currency: string;
    image_url?: string;
  }) =>
    call<Product>("create_product", {
      name: payload.name,
      description: payload.description,
      price: payload.price,
      currency: payload.currency,
      imageUrl: payload.image_url ?? null,
    }),
  updateProduct: (
    id: string,
    payload: Partial<{
      name: string;
      description: string;
      price: string;
      currency: string;
      image_url: string;
      is_active: boolean;
    }>,
  ) =>
    call<Product>("update_product", {
      id,
      name: payload.name ?? null,
      description: payload.description ?? null,
      price: payload.price ?? null,
      currency: payload.currency ?? null,
      imageUrl: payload.image_url ?? null,
      isActive: payload.is_active ?? null,
    }),
  deactivateProduct: (id: string) => call<void>("deactivate_product", { id }),

  // Invoices & Checkout
  invoices: (status?: string) =>
    call<ListResponse<Invoice>>("list_invoices", { status: status || null }),
  invoice: (id: string) => call<Invoice>("get_invoice", { id }),
  createInvoice: (payload: {
    items: InvoiceItemInput[];
    currency?: string;
    external_reference?: string;
    note?: string;
    idempotency_key?: string;
    use_live_rate?: boolean;
  }) =>
    call<Invoice>("create_invoice", {
      items: payload.items,
      currency: payload.currency ?? null,
      externalReference: payload.external_reference ?? null,
      note: payload.note ?? null,
      idempotencyKey: payload.idempotency_key ?? null,
      useLiveRate: payload.use_live_rate ?? false,
    }),
  cancelInvoice: (id: string) => call<Invoice>("cancel_invoice", { id }),
  simulatePayment: (payload: {
    invoice_id: string;
    amount_zatoshi: number;
    confirmations: number;
    pool?: string;
  }) =>
    call<Invoice>("simulate_payment_event", {
      invoiceId: payload.invoice_id,
      amountZatoshi: payload.amount_zatoshi,
      confirmations: payload.confirmations,
      pool: payload.pool ?? "orchard",
    }),
  publicCheckout: (token: string) =>
    call<PublicInvoice>("get_public_checkout", { token }),
  renderQrSvg: (content: string, size = 224) =>
    call<string>("render_qr_svg", { content, size }),

  // Integrations
  apiKeys: () => call<ListResponse<ApiKey>>("list_api_keys"),
  createApiKey: (name: string) => call<ApiKey>("create_api_key", { name }),
  revokeApiKey: (id: string) => call<void>("revoke_api_key", { id }),
  webhooks: () => call<ListResponse<Webhook>>("list_webhooks"),
  createWebhook: (url: string, events: string[] = []) =>
    call<Webhook>("create_webhook", { url, events }),
  deleteWebhook: (id: string) => call<void>("delete_webhook", { id }),

  // Open external / zcash: links safely
  openExternal: async (target: string) => {
    if (isTauri) {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(target);
    } else {
      window.open(target, "_blank", "noopener,noreferrer");
    }
  },
};
