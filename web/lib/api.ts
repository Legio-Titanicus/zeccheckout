// The only place that talks to the backend. Same-origin cookies carry the session; nothing is kept in
// localStorage/sessionStorage. State-changing calls send the CSRF token from the readable csrf cookie.
import type {
  ApiKey,
  Invoice,
  List,
  Merchant,
  PaymentRow,
  Product,
  PublicInvoice,
  Session,
  Summary,
  Wallet,
  Webhook,
} from "./types";

const BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAt = 0,
  ) {
    super(message);
  }
}

function csrfToken(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|; )zc_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

let refreshing: Promise<boolean> | null = null;
function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${BASE}/auth/refresh`, {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    credentials: "same-origin",
    headers: { "X-CSRF-Token": csrfToken() },
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

async function send(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<Response> {
  const h: Record<string, string> = { ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  if (method !== "GET") h["X-CSRF-Token"] = csrfToken();
  return fetch(`${BASE}${path}`, {
    signal: AbortSignal.any([
      AbortSignal.timeout(path.endsWith("/demo-pay") ? 180000 : 25000),
      ...(signal ? [signal] : []),
    ]),
    method,
    credentials: "same-origin",
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  let res = await send(method, path, body, headers, signal);
  const privateRoute =
    (!path.startsWith("/auth/") || path === "/auth/me") &&
    !path.startsWith("/public/");
  if (res.status === 401 && privateRoute) {
    if (csrfToken() && (await refreshSession()))
      res = await send(method, path, body, headers, signal);
  }
  if (res.status === 401 && privateRoute && !signal?.aborted)
    window.location.replace(
      "/login?next=" + encodeURIComponent(location.pathname),
    );
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (res.status === 429) {
    const retry = res.headers.get("Retry-After") || "30";
    const until = /^\d+$/.test(retry)
      ? Date.now() + Number(retry) * 1000
      : Date.parse(retry);
    throw new ApiError(
      429,
      "Too many requests. Please wait before retrying.",
      until || Date.now() + 30000,
    );
  }
  if (!data && res.ok) throw new ApiError(502, "Invalid response");
  if (!res.ok)
    throw new ApiError(
      res.status,
      data?.error || `Request failed (${res.status})`,
    );
  return data as T;
}

const get = <T>(p: string, signal?: AbortSignal) =>
  request<T>("GET", p, undefined, undefined, signal);
const post = <T>(p: string, b?: unknown, h?: Record<string, string>) =>
  request<T>("POST", p, b ?? {}, h);
const patch = <T>(p: string, b: unknown) => request<T>("PATCH", p, b);
const del = <T>(p: string) => request<T>("DELETE", p);
const qs = (o: Record<string, string | number | undefined>) => {
  const s = Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");
  return s ? `?${s}` : "";
};

export const api = {
  // auth
  register: (b: {
    email: string;
    password: string;
    name: string;
    business_name: string;
  }) => post<Session>("/auth/register", b),
  login: (b: { email: string; password: string }) =>
    post<Session>("/auth/login", b),
  logout: () => post<void>("/auth/logout"),
  logoutAll: () => post<void>("/auth/logout-all"),
  me: (signal?: AbortSignal) => get<Session>("/auth/me", signal),
  // dashboard
  summary: (signal?: AbortSignal) =>
    get<{ summary: Summary; wallet?: Wallet }>("/dashboard/summary", signal),
  recentInvoices: (signal?: AbortSignal) =>
    get<List<Invoice>>("/dashboard/recent-invoices", signal),
  recentPayments: (signal?: AbortSignal) =>
    get<List<PaymentRow>>("/dashboard/payments", signal),
  // merchant + wallet
  merchant: (signal?: AbortSignal) =>
    get<{ merchant: Merchant; role: string; network: string }>(
      "/merchant",
      signal,
    ),
  updateMerchant: (
    b: Partial<
      Pick<Merchant, "name" | "description" | "email" | "default_currency">
    >,
  ) => patch<{ merchant: Merchant }>("/merchant", b),
  wallet: (signal?: AbortSignal) =>
    get<{ wallet: Wallet | null; network: string }>("/wallet", signal),
  connectWallet: (b: {
    ufvk: string;
    consent: boolean;
    birthday_height?: number;
  }) => post<{ wallet: Wallet }>("/wallet/connect", b),
  disconnectWallet: () => post<void>("/wallet/disconnect"),
  // products
  products: (
    o: { q?: string; active?: string; limit?: number; offset?: number } = {},
    signal?: AbortSignal,
  ) => get<List<Product>>(`/products${qs(o)}`, signal),
  product: (id: string, signal?: AbortSignal) =>
    get<Product>(`/products/${encodeURIComponent(id)}`, signal),
  createProduct: (b: {
    name: string;
    description?: string;
    price: string;
    currency?: string;
    image_url?: string;
  }) => post<Product>("/products", b),
  updateProduct: (
    id: string,
    b: Partial<{
      name: string;
      description: string;
      price: string;
      currency: string;
      image_url: string;
      is_active: boolean;
    }>,
  ) => patch<Product>(`/products/${encodeURIComponent(id)}`, b),
  deactivateProduct: (id: string) =>
    del<void>(`/products/${encodeURIComponent(id)}`),
  // invoices
  invoices: (
    o: { status?: string; limit?: number; offset?: number } = {},
    signal?: AbortSignal,
  ) => get<List<Invoice>>(`/invoices${qs(o)}`, signal),
  invoice: (id: string, signal?: AbortSignal) =>
    get<Invoice>(`/invoices/${encodeURIComponent(id)}`, signal),
  createInvoice: (
    b: {
      items: {
        product_id?: string;
        name?: string;
        unit_price?: string;
        quantity: number;
      }[];
      currency?: string;
      external_reference?: string;
      note?: string;
    },
    idem: string,
  ) => post<Invoice>("/invoices", b, { "Idempotency-Key": idem }),
  cancelInvoice: (id: string) =>
    post<Invoice>(`/invoices/${encodeURIComponent(id)}/cancel`),
  // public checkout
  checkout: (token: string, signal?: AbortSignal) =>
    get<PublicInvoice>(`/public/checkout/${encodeURIComponent(token)}`, signal),
  checkoutStatus: (token: string, signal?: AbortSignal) =>
    get<{
      status: PublicInvoice["status"];
      received_zec: string;
      confirmations: number;
      required_confirmations: number;
      expires_at: string;
      paid_at: string | null;
    }>(`/public/checkout/${encodeURIComponent(token)}/status`, signal),
  publicConfig: (signal?: AbortSignal) =>
    get<{ network: string; demo_pay: boolean }>("/public/config", signal),
  demoPay: (token: string) =>
    post<{ txid: string }>(
      `/public/checkout/${encodeURIComponent(token)}/demo-pay`,
    ),
  qrUrl: (token: string) =>
    `${BASE}/public/checkout/${encodeURIComponent(token)}/qr.png`,
  // integrations
  apiKeys: (signal?: AbortSignal) =>
    get<List<ApiKey>>("/integrations/api-keys", signal),
  createApiKey: (b: { name: string }) =>
    post<ApiKey & { key: string }>("/integrations/api-keys", b),
  revokeApiKey: (id: string) =>
    del<void>(`/integrations/api-keys/${encodeURIComponent(id)}`),
  webhooks: (signal?: AbortSignal) =>
    get<List<Webhook>>("/integrations/webhooks", signal),
  createWebhook: (b: { url: string; events?: string[] }) =>
    post<Webhook & { secret: string }>("/integrations/webhooks", b),
  deleteWebhook: (id: string) =>
    del<void>(`/integrations/webhooks/${encodeURIComponent(id)}`),
  telegram: (signal?: AbortSignal) =>
    get<{ enabled: boolean; bot_username: string; linked_chats: number }>(
      "/integrations/telegram",
      signal,
    ),
  telegramLink: () =>
    post<{
      code: string;
      expires_at: string;
      bot_username: string;
      deep_link: string;
    }>("/integrations/telegram/link"),
  telegramUnlink: () => del<void>("/integrations/telegram"),
};
