use serde::{Deserialize, Serialize};

pub const SUPPORTED_CURRENCIES: &[&str] = &["KZT", "USD", "EUR", "RUB"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub email: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Workspace {
    pub merchant_id: String,
    pub merchant_name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub user: User,
    pub workspaces: Vec<Workspace>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Merchant {
    pub id: String,
    pub name: String,
    pub description: String,
    pub email: String,
    pub default_currency: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Product {
    pub id: String,
    pub name: String,
    pub description: String,
    pub price: String,
    pub currency: String,
    pub image_url: Option<String>,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvoiceItem {
    pub product_id: Option<String>,
    pub product_name: String,
    pub unit_price: String,
    pub quantity: u32,
    pub total_price: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvoiceItemInput {
    pub product_id: Option<String>,
    pub name: Option<String>,
    pub unit_price: Option<String>,
    pub quantity: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Invoice {
    pub id: String,
    pub public_token: String,
    pub external_reference: Option<String>,
    pub note: String,
    pub currency: String,
    pub total_fiat: String,
    pub exchange_rate: String,
    pub exchange_rate_source: String,
    pub amount_zatoshi: i64,
    pub amount_zec: String,
    pub received_zatoshi: i64,
    pub received_zec: String,
    pub receiving_address: String,
    pub payment_uri: String,
    pub network: String,
    pub status: String,
    pub expires_at: String,
    pub paid_at: Option<String>,
    pub created_at: String,
    pub confirmations: i64,
    pub checkout_url: String,
    pub items: Vec<InvoiceItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicInvoice {
    pub invoice_id: String,
    pub token: String,
    pub merchant_name: String,
    pub status: String,
    pub currency: String,
    pub total_fiat: String,
    pub amount_zec: String,
    pub amount_zatoshi: i64,
    pub received_zec: String,
    pub confirmations: i64,
    pub required_confirmations: i64,
    pub receiving_address: String,
    pub payment_uri: String,
    pub network: String,
    pub note: String,
    pub expires_at: String,
    pub paid_at: Option<String>,
    pub items: Vec<InvoiceItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Wallet {
    pub id: String,
    pub provider: String,
    pub network: String,
    pub status: String,
    pub last_sync_height: Option<u64>,
    pub last_sync_at: Option<String>,
    pub chain_tip: Option<u64>,
    pub birthday_height: Option<u64>,
    pub key_fingerprint: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Summary {
    pub currency: String,
    pub total_invoices: i64,
    pub paid_invoices: i64,
    pub pending_invoices: i64,
    pub total_sales_fiat: String,
    pub total_received_zec: String,
    pub review_required: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaymentRow {
    pub id: String,
    pub invoice_id: Option<String>,
    pub transaction_id: String,
    pub pool: String,
    pub amount_zatoshi: i64,
    pub amount_zec: String,
    pub confirmations: i64,
    pub block_height: i64,
    pub status: String,
    pub detected_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiKey {
    pub id: String,
    pub name: String,
    pub key_prefix: String,
    pub scopes: Vec<String>,
    pub created_at: String,
    pub last_used_at: Option<String>,
    pub revoked_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreatedApiKey {
    #[serde(flatten)]
    pub api_key: ApiKey,
    pub key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Webhook {
    pub id: String,
    pub url: String,
    pub subscribed_events: Vec<String>,
    pub is_active: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreatedWebhook {
    #[serde(flatten)]
    pub webhook: Webhook,
    pub secret: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelegramStatus {
    pub enabled: bool,
    pub bot_username: String,
    pub linked_chats: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListResponse<T> {
    pub items: Vec<T>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AppMode {
    Local,
    Remote,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub mode: AppMode,
    pub network: String,
    pub gateway_url: String,
    pub scanner_grpc_addr: String,
    pub repo_path: String,
    pub fixed_rate_kzt_per_zec: String,
    pub invoice_ttl_minutes: u32,
    pub required_confirmations: u32,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            mode: AppMode::Remote,
            network: "testnet".into(),
            gateway_url: "https://89-169-152-151.sslip.io/api/v1".into(),
            scanner_grpc_addr: String::new(),
            repo_path: String::new(),
            fixed_rate_kzt_per_zec: "22500".into(),
            invoice_ttl_minutes: 15,
            required_confirmations: 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServiceProbe {
    pub name: String,
    pub target: String,
    pub ok: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoFolder {
    pub name: String,
    pub path: String,
    pub stack: String,
    pub role: String,
    pub file_count: usize,
    pub exists: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoOverview {
    pub root: String,
    pub valid: bool,
    pub folders: Vec<RepoFolder>,
    pub proto_services: Vec<String>,
    pub migrations: Vec<String>,
    pub web_routes: Vec<String>,
}
