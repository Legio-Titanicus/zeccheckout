export type Role = "owner" | "admin" | "manager" | "cashier" | "viewer";

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Workspace {
  merchant_id: string;
  merchant_name: string;
  role: Role;
}

export interface Session {
  user: User;
  workspaces: Workspace[];
}

export interface Merchant {
  id: string;
  name: string;
  description: string;
  email: string;
  default_currency: string;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  price: string;
  currency: string;
  image_url: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type InvoiceStatus =
  | "pending"
  | "detected"
  | "confirming"
  | "paid"
  | "underpaid"
  | "overpaid"
  | "expired"
  | "cancelled"
  | "review_required";

export interface InvoiceItem {
  product_id: string | null;
  product_name: string;
  unit_price: string;
  quantity: number;
  total_price: string;
}

export interface InvoiceItemInput {
  product_id?: string | null;
  name?: string | null;
  unit_price?: string | null;
  quantity: number;
}

export interface Invoice {
  id: string;
  public_token: string;
  external_reference: string | null;
  note: string;
  currency: string;
  total_fiat: string;
  exchange_rate: string;
  exchange_rate_source: string;
  amount_zatoshi: number;
  amount_zec: string;
  received_zatoshi: number;
  received_zec: string;
  receiving_address: string;
  payment_uri: string;
  network?: string;
  status: InvoiceStatus;
  expires_at: string;
  paid_at: string | null;
  created_at: string;
  confirmations: number;
  checkout_url: string;
  items?: InvoiceItem[];
}

export interface PublicInvoice {
  invoice_id: string;
  token: string;
  merchant_name: string;
  status: InvoiceStatus;
  currency: string;
  total_fiat: string;
  amount_zec: string;
  amount_zatoshi: number;
  received_zec: string;
  confirmations: number;
  required_confirmations: number;
  receiving_address: string;
  payment_uri: string;
  network?: string;
  note: string;
  expires_at: string;
  paid_at: string | null;
  items: InvoiceItem[];
}

export interface CheckoutStatus {
  invoice_id: string;
  status: InvoiceStatus;
  amount_zec: string;
  received_zec: string;
  confirmations: number;
  required_confirmations: number;
  expires_at: string;
  paid_at: string | null;
}

export interface Wallet {
  id: string;
  provider?: string;
  network?: string;
  status: "syncing" | "synced" | "error" | "disconnected";
  last_sync_height: number | null;
  last_sync_at: string | null;
  chain_tip?: number | null;
  birthday_height?: number | null;
  key_fingerprint?: string | null;
  created_at: string;
}

export interface Summary {
  currency: string;
  total_invoices: number;
  paid_invoices: number;
  pending_invoices: number;
  total_sales_fiat: string;
  total_received_zec: string;
  review_required: number;
}

export interface PaymentRow {
  id: string;
  invoice_id: string | null;
  transaction_id: string;
  pool: string;
  amount_zec: string;
  confirmations: number;
  status: string;
  detected_at: string;
}

export interface ApiKey {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  key?: string;
}

export interface Webhook {
  id: string;
  url: string;
  subscribed_events: string[];
  is_active: boolean;
  created_at: string;
  secret?: string;
}

export interface TelegramStatus {
  enabled: boolean;
  bot_username: string;
  linked_chats: number;
}

export interface TelegramLink {
  code: string;
  expires_at: string;
  bot_username: string;
  deep_link: string;
}

export interface ListResponse<T> {
  items: T[];
  total: number;
}

export interface AppConfig {
  mode: "local" | "remote";
  network: string;
  gateway_url: string;
  scanner_grpc_addr: string;
  repo_path: string;
  fixed_rate_kzt_per_zec: string;
  invoice_ttl_minutes: number;
  required_confirmations: number;
}

export interface ServiceProbe {
  name: string;
  target: string;
  ok: boolean;
  detail: string;
}
