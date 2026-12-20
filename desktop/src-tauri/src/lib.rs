use std::sync::Mutex;

use reqwest::Client;
use serde::Serialize;
use tauri::{Manager, State};
use zeccheckout_core::gateway::{build_http_client, probe_services, proxy_api_request};
use zeccheckout_core::pricing::fetch_coingecko_rate;
use zeccheckout_core::repo::inspect_repo;
use zeccheckout_core::store::Store;
use zeccheckout_core::types::{
    ApiKey, AppConfig, CreatedApiKey, CreatedWebhook, Invoice, InvoiceItemInput, ListResponse,
    Merchant, PaymentRow, Product, PublicInvoice, RepoOverview, ServiceProbe, Session, Summary,
    Wallet, Webhook,
};
use zeccheckout_core::zip321::qr_svg;
use zeccheckout_core::CoreError;

#[derive(Debug, Serialize)]
struct CmdError {
    status: u16,
    error: String,
}

impl From<CoreError> for CmdError {
    fn from(err: CoreError) -> Self {
        Self {
            status: err.status_code(),
            error: err.to_string(),
        }
    }
}

type CmdResult<T> = Result<T, CmdError>;

struct AppState {
    store: Store,
    http: Client,
    session_token: Mutex<Option<String>>,
}

impl AppState {
    fn token(&self) -> String {
        self.session_token
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
            .unwrap_or_default()
    }

    fn set_token(&self, token: Option<String>) {
        *self.session_token.lock().unwrap_or_else(|p| p.into_inner()) = token;
    }
}

// ---- Config & diagnostics

#[tauri::command]
fn get_config(state: State<'_, AppState>) -> CmdResult<AppConfig> {
    Ok(state.store.load_config()?)
}

#[tauri::command]
fn save_config(state: State<'_, AppState>, config: AppConfig) -> CmdResult<AppConfig> {
    Ok(state.store.save_config(&config)?)
}

#[tauri::command]
async fn probe_backend(state: State<'_, AppState>) -> CmdResult<Vec<ServiceProbe>> {
    let cfg = state.store.load_config()?;
    Ok(probe_services(&cfg.gateway_url, &cfg.scanner_grpc_addr).await)
}

#[tauri::command]
fn get_repo_overview(state: State<'_, AppState>, custom_root: Option<String>) -> CmdResult<RepoOverview> {
    let cfg = state.store.load_config()?;
    let root = custom_root.unwrap_or(cfg.repo_path);
    Ok(inspect_repo(&root))
}

#[tauri::command]
async fn proxy_remote(
    state: State<'_, AppState>,
    method: String,
    path: String,
    body: Option<serde_json::Value>,
) -> CmdResult<serde_json::Value> {
    let cfg = state.store.load_config()?;
    Ok(proxy_api_request(&state.http, &cfg.gateway_url, &method, &path, body).await?)
}

// ---- Auth

#[tauri::command]
fn auth_register(
    state: State<'_, AppState>,
    email: String,
    password: String,
    name: String,
    business_name: String,
) -> CmdResult<Session> {
    let mut session = state
        .store
        .register(&email, &password, &name, &business_name)?;
    state.set_token(session.token.take());
    Ok(session)
}

#[tauri::command]
fn auth_login(state: State<'_, AppState>, email: String, password: String) -> CmdResult<Session> {
    let mut session = state.store.login(&email, &password)?;
    state.set_token(session.token.take());
    Ok(session)
}

#[tauri::command]
fn auth_logout(state: State<'_, AppState>) -> CmdResult<()> {
    let tok = state.token();
    if !tok.is_empty() {
        let _ = state.store.logout(&tok);
    }
    state.set_token(None);
    Ok(())
}

#[tauri::command]
fn auth_me(state: State<'_, AppState>) -> CmdResult<Session> {
    Ok(state.store.me(&state.token())?)
}

// ---- Merchant & Dashboard

#[derive(Serialize)]
struct MerchantPayload {
    merchant: Merchant,
    role: String,
    network: String,
}

#[tauri::command]
fn get_merchant(state: State<'_, AppState>) -> CmdResult<MerchantPayload> {
    let cfg = state.store.load_config()?;
    let (merchant, role) = state.store.get_merchant(&state.token())?;
    Ok(MerchantPayload {
        merchant,
        role,
        network: cfg.network,
    })
}

#[tauri::command]
fn update_merchant(
    state: State<'_, AppState>,
    name: String,
    description: String,
    email: String,
    default_currency: String,
) -> CmdResult<Merchant> {
    Ok(state
        .store
        .update_merchant(&state.token(), &name, &description, &email, &default_currency)?)
}

#[derive(Serialize)]
struct DashboardPayload {
    summary: Summary,
    wallet: Option<Wallet>,
}

#[tauri::command]
fn get_dashboard_summary(state: State<'_, AppState>) -> CmdResult<DashboardPayload> {
    let (summary, wallet) = state.store.dashboard_summary(&state.token())?;
    Ok(DashboardPayload { summary, wallet })
}

#[tauri::command]
fn list_payments(state: State<'_, AppState>) -> CmdResult<ListResponse<PaymentRow>> {
    Ok(state.store.list_payments(&state.token())?)
}

// ---- Wallet

#[derive(Serialize)]
struct WalletPayload {
    wallet: Option<Wallet>,
    network: String,
}

#[tauri::command]
fn get_wallet(state: State<'_, AppState>) -> CmdResult<WalletPayload> {
    let cfg = state.store.load_config()?;
    let wallet = state.store.get_wallet(&state.token())?;
    Ok(WalletPayload {
        wallet,
        network: cfg.network,
    })
}

#[tauri::command]
fn connect_wallet(
    state: State<'_, AppState>,
    ufvk: String,
    consent: bool,
    birthday_height: Option<u64>,
) -> CmdResult<Wallet> {
    Ok(state
        .store
        .connect_wallet(&state.token(), &ufvk, consent, birthday_height)?)
}

#[tauri::command]
fn disconnect_wallet(state: State<'_, AppState>) -> CmdResult<()> {
    Ok(state.store.disconnect_wallet(&state.token())?)
}

// ---- Products

#[tauri::command]
fn list_products(
    state: State<'_, AppState>,
    query: Option<String>,
    active: Option<bool>,
) -> CmdResult<ListResponse<Product>> {
    Ok(state
        .store
        .list_products(&state.token(), query.as_deref(), active)?)
}

#[tauri::command]
fn get_product(state: State<'_, AppState>, id: String) -> CmdResult<Product> {
    Ok(state.store.get_product(&state.token(), &id)?)
}

#[tauri::command]
fn create_product(
    state: State<'_, AppState>,
    name: String,
    description: String,
    price: String,
    currency: String,
    image_url: Option<String>,
) -> CmdResult<Product> {
    Ok(state.store.create_product(
        &state.token(),
        &name,
        &description,
        &price,
        &currency,
        image_url.as_deref(),
    )?)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
fn update_product(
    state: State<'_, AppState>,
    id: String,
    name: Option<String>,
    description: Option<String>,
    price: Option<String>,
    currency: Option<String>,
    image_url: Option<String>,
    is_active: Option<bool>,
) -> CmdResult<Product> {
    Ok(state.store.update_product(
        &state.token(),
        &id,
        name.as_deref(),
        description.as_deref(),
        price.as_deref(),
        currency.as_deref(),
        image_url.as_deref(),
        is_active,
    )?)
}

#[tauri::command]
fn deactivate_product(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.store.deactivate_product(&state.token(), &id)?)
}

// ---- Invoices & Checkout

#[tauri::command]
fn list_invoices(
    state: State<'_, AppState>,
    status: Option<String>,
) -> CmdResult<ListResponse<Invoice>> {
    Ok(state.store.list_invoices(&state.token(), status.as_deref())?)
}

#[tauri::command]
fn get_invoice(state: State<'_, AppState>, id: String) -> CmdResult<Invoice> {
    Ok(state.store.get_invoice(&state.token(), &id)?)
}

#[tauri::command]
async fn create_invoice(
    state: State<'_, AppState>,
    items: Vec<InvoiceItemInput>,
    currency: Option<String>,
    external_reference: Option<String>,
    note: Option<String>,
    idempotency_key: Option<String>,
    use_live_rate: Option<bool>,
) -> CmdResult<Invoice> {
    let rate_override = if use_live_rate.unwrap_or(false) {
        let cur = match currency.as_deref() {
            Some(c) if !c.trim().is_empty() => c.to_string(),
            _ => state.store.get_merchant(&state.token())?.0.default_currency,
        };
        fetch_coingecko_rate(&cur).await.ok()
    } else {
        None
    };
    Ok(state.store.create_invoice(
        &state.token(),
        &items,
        currency.as_deref(),
        external_reference.as_deref(),
        note.as_deref(),
        idempotency_key.as_deref(),
        rate_override,
    )?)
}

#[tauri::command]
fn cancel_invoice(state: State<'_, AppState>, id: String) -> CmdResult<Invoice> {
    Ok(state.store.cancel_invoice(&state.token(), &id)?)
}

#[tauri::command]
fn simulate_payment_event(
    state: State<'_, AppState>,
    invoice_id: String,
    amount_zatoshi: i64,
    confirmations: i64,
    pool: Option<String>,
) -> CmdResult<Invoice> {
    Ok(state.store.record_payment(
        &state.token(),
        &invoice_id,
        amount_zatoshi,
        confirmations,
        pool.as_deref().unwrap_or("orchard"),
    )?)
}

#[tauri::command]
fn get_public_checkout(state: State<'_, AppState>, token: String) -> CmdResult<PublicInvoice> {
    Ok(state.store.get_public_checkout(&token)?)
}

#[tauri::command]
fn render_qr_svg(content: String, size: Option<u32>) -> CmdResult<String> {
    Ok(qr_svg(&content, size.unwrap_or(224))?)
}

#[tauri::command]
async fn fetch_spot_rate(currency: String) -> CmdResult<(String, String)> {
    Ok(fetch_coingecko_rate(&currency).await?)
}

// ---- Integrations

#[tauri::command]
fn list_api_keys(state: State<'_, AppState>) -> CmdResult<ListResponse<ApiKey>> {
    Ok(state.store.list_api_keys(&state.token())?)
}

#[tauri::command]
fn create_api_key(state: State<'_, AppState>, name: String) -> CmdResult<CreatedApiKey> {
    Ok(state.store.create_api_key(&state.token(), &name)?)
}

#[tauri::command]
fn revoke_api_key(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.store.revoke_api_key(&state.token(), &id)?)
}

#[tauri::command]
fn list_webhooks(state: State<'_, AppState>) -> CmdResult<ListResponse<Webhook>> {
    Ok(state.store.list_webhooks(&state.token())?)
}

#[tauri::command]
fn create_webhook(
    state: State<'_, AppState>,
    url: String,
    events: Vec<String>,
) -> CmdResult<CreatedWebhook> {
    Ok(state.store.create_webhook(&state.token(), &url, &events)?)
}

#[tauri::command]
fn delete_webhook(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.store.delete_webhook(&state.token(), &id)?)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::path::PathBuf::from(".local"));
            let db_path = data_dir.join("zeccheckout-desktop.sqlite");
            let store = Store::open(db_path).expect("failed to initialize SQLite store");
            let http = build_http_client().expect("failed to build HTTP client");
            app.manage(AppState {
                store,
                http,
                session_token: Mutex::new(None),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            probe_backend,
            get_repo_overview,
            proxy_remote,
            auth_register,
            auth_login,
            auth_logout,
            auth_me,
            get_merchant,
            update_merchant,
            get_dashboard_summary,
            list_payments,
            get_wallet,
            connect_wallet,
            disconnect_wallet,
            list_products,
            get_product,
            create_product,
            update_product,
            deactivate_product,
            list_invoices,
            get_invoice,
            create_invoice,
            cancel_invoice,
            simulate_payment_event,
            get_public_checkout,
            render_qr_svg,
            fetch_spot_rate,
            list_api_keys,
            create_api_key,
            revoke_api_key,
            list_webhooks,
            create_webhook,
            delete_webhook,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tally ZecCheckout Desktop");
}
