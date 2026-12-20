use serde::Serialize;
use serde_json::{json, Value};
use tauri::{Manager, State};
use zeccheckout_core::gateway::{
    normalize_api_urls, probe_services, ApiClient, DEFAULT_API_BASE_URL,
};
use zeccheckout_core::store::Store;
use zeccheckout_core::types::{AppConfig, InvoiceItemInput, ServiceProbe};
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
    api: ApiClient,
}

impl AppState {
    fn persist_session(&self) {
        let _ = self.store.save_api_session(&self.api.snapshot_session());
    }

    fn capture_first_merchant(&self, session_json: &Value) {
        if let Some(mid) = session_json
            .get("workspaces")
            .and_then(|w| w.as_array())
            .and_then(|arr| arr.first())
            .and_then(|ws| ws.get("merchant_id"))
            .and_then(|v| v.as_str())
        {
            self.api.set_merchant_id(Some(mid.to_string()));
        }
    }
}

fn enc(s: &str) -> String {
    s.bytes()
        .flat_map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                vec![b as char]
            }
            _ => format!("%{b:02X}").chars().collect(),
        })
        .collect()
}

// ---- Config & Health

#[tauri::command]
fn get_config(state: State<'_, AppState>) -> CmdResult<AppConfig> {
    let mut cfg = state.store.load_config()?;
    if cfg.gateway_url.trim().is_empty() || cfg.gateway_url.contains("localhost") {
        cfg.gateway_url = DEFAULT_API_BASE_URL.to_string();
    }
    Ok(cfg)
}

#[tauri::command]
fn save_config(state: State<'_, AppState>, mut config: AppConfig) -> CmdResult<AppConfig> {
    let (_, api_base) = normalize_api_urls(&config.gateway_url);
    config.gateway_url = api_base.clone();
    state.api.set_base_url(&api_base);
    Ok(state.store.save_config(&config)?)
}

#[tauri::command]
async fn probe_backend(state: State<'_, AppState>) -> CmdResult<Vec<ServiceProbe>> {
    Ok(probe_services(&state.api.base_url(), "").await)
}

// ---- Auth (`docs/openapi.yaml`: /auth/*)

#[tauri::command]
async fn auth_register(
    state: State<'_, AppState>,
    email: String,
    password: String,
    name: String,
    business_name: String,
) -> CmdResult<Value> {
    let res = state
        .api
        .post_json(
            "/auth/register",
            json!({
                "email": email.trim(),
                "password": password,
                "name": name.trim(),
                "business_name": business_name.trim(),
            }),
        )
        .await?;
    state.capture_first_merchant(&res);
    state.persist_session();
    Ok(res)
}

#[tauri::command]
async fn auth_login(
    state: State<'_, AppState>,
    email: String,
    password: String,
) -> CmdResult<Value> {
    let res = state
        .api
        .post_json(
            "/auth/login",
            json!({
                "email": email.trim(),
                "password": password,
            }),
        )
        .await?;
    state.capture_first_merchant(&res);
    state.persist_session();
    Ok(res)
}

#[tauri::command]
async fn auth_logout(state: State<'_, AppState>) -> CmdResult<()> {
    let _ = state.api.post_json("/auth/logout", json!({})).await;
    state.api.clear_session();
    state.persist_session();
    Ok(())
}

#[tauri::command]
async fn auth_logout_all(state: State<'_, AppState>) -> CmdResult<()> {
    let _ = state.api.post_json("/auth/logout-all", json!({})).await;
    state.api.clear_session();
    state.persist_session();
    Ok(())
}

#[tauri::command]
async fn auth_me(state: State<'_, AppState>) -> CmdResult<Value> {
    if !state.api.snapshot_session().has_auth() {
        return Err(CoreError::Unauthorized("Sign in required".into()).into());
    }
    let res = state.api.get_json("/auth/me").await;
    match res {
        Ok(val) => {
            state.capture_first_merchant(&val);
            state.persist_session();
            Ok(val)
        }
        Err(e) => {
            if matches!(e, CoreError::Unauthorized(_)) {
                state.api.clear_session();
                state.persist_session();
            }
            Err(e.into())
        }
    }
}

// ---- Dashboard & Merchant

#[tauri::command]
async fn get_dashboard_summary(state: State<'_, AppState>) -> CmdResult<Value> {
    let val = state.api.get_json("/dashboard/summary").await?;
    state.persist_session();
    Ok(val)
}

#[tauri::command]
async fn list_recent_invoices(state: State<'_, AppState>) -> CmdResult<Value> {
    Ok(state.api.get_json("/dashboard/recent-invoices").await?)
}

#[tauri::command]
async fn list_payments(state: State<'_, AppState>) -> CmdResult<Value> {
    Ok(state.api.get_json("/dashboard/payments").await?)
}

#[tauri::command]
async fn get_merchant(state: State<'_, AppState>) -> CmdResult<Value> {
    Ok(state.api.get_json("/merchant").await?)
}

#[tauri::command]
async fn update_merchant(
    state: State<'_, AppState>,
    name: String,
    description: String,
    email: String,
    default_currency: String,
) -> CmdResult<Value> {
    let mut payload = serde_json::Map::new();
    payload.insert("name".into(), json!(name.trim()));
    payload.insert("description".into(), json!(description.trim()));
    if !email.trim().is_empty() {
        payload.insert("email".into(), json!(email.trim()));
    }
    payload.insert("default_currency".into(), json!(default_currency.trim().to_ascii_uppercase()));
    let res = state.api.patch_json("/merchant", Value::Object(payload)).await?;
    Ok(res.get("merchant").cloned().unwrap_or(res))
}

// ---- Wallet

#[tauri::command]
async fn get_wallet(state: State<'_, AppState>) -> CmdResult<Value> {
    Ok(state.api.get_json("/wallet").await?)
}

#[tauri::command]
async fn connect_wallet(
    state: State<'_, AppState>,
    ufvk: String,
    consent: bool,
    birthday_height: Option<u64>,
) -> CmdResult<Value> {
    let mut body = serde_json::Map::new();
    body.insert("ufvk".into(), json!(ufvk.trim()));
    body.insert("consent".into(), json!(consent));
    if let Some(h) = birthday_height {
        body.insert("birthday_height".into(), json!(h));
    }
    let res = state
        .api
        .post_json("/wallet/connect", Value::Object(body))
        .await?;
    Ok(res.get("wallet").cloned().unwrap_or(res))
}

#[tauri::command]
async fn disconnect_wallet(state: State<'_, AppState>) -> CmdResult<()> {
    let _ = state.api.post_json("/wallet/disconnect", json!({})).await?;
    Ok(())
}

// ---- Products

#[tauri::command]
async fn list_products(
    state: State<'_, AppState>,
    query: Option<String>,
    active: Option<bool>,
) -> CmdResult<Value> {
    let mut params = Vec::new();
    if let Some(q) = query.filter(|s| !s.trim().is_empty()) {
        params.push(format!("q={}", enc(q.trim())));
    }
    if let Some(a) = active {
        params.push(format!("active={a}"));
    }
    let path = if params.is_empty() {
        "/products".to_string()
    } else {
        format!("/products?{}", params.join("&"))
    };
    Ok(state.api.get_json(&path).await?)
}

#[tauri::command]
async fn get_product(state: State<'_, AppState>, id: String) -> CmdResult<Value> {
    Ok(state.api.get_json(&format!("/products/{}", enc(&id))).await?)
}

#[tauri::command]
async fn create_product(
    state: State<'_, AppState>,
    name: String,
    description: String,
    price: String,
    currency: String,
    image_url: Option<String>,
) -> CmdResult<Value> {
    let mut body = serde_json::Map::new();
    body.insert("name".into(), json!(name.trim()));
    if !description.trim().is_empty() {
        body.insert("description".into(), json!(description.trim()));
    }
    body.insert("price".into(), json!(price.trim()));
    body.insert("currency".into(), json!(currency.trim().to_ascii_uppercase()));
    if let Some(url) = image_url.filter(|s| !s.trim().is_empty()) {
        body.insert("image_url".into(), json!(url.trim()));
    }
    Ok(state.api.post_json("/products", Value::Object(body)).await?)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn update_product(
    state: State<'_, AppState>,
    id: String,
    name: Option<String>,
    description: Option<String>,
    price: Option<String>,
    currency: Option<String>,
    image_url: Option<String>,
    is_active: Option<bool>,
) -> CmdResult<Value> {
    let mut body = serde_json::Map::new();
    if let Some(v) = name {
        body.insert("name".into(), json!(v.trim()));
    }
    if let Some(v) = description {
        body.insert("description".into(), json!(v.trim()));
    }
    if let Some(v) = price {
        body.insert("price".into(), json!(v.trim()));
    }
    if let Some(v) = currency {
        body.insert("currency".into(), json!(v.trim().to_ascii_uppercase()));
    }
    if let Some(v) = image_url {
        body.insert("image_url".into(), json!(v.trim()));
    }
    if let Some(v) = is_active {
        body.insert("is_active".into(), json!(v));
    }
    Ok(state
        .api
        .patch_json(&format!("/products/{}", enc(&id)), Value::Object(body))
        .await?)
}

#[tauri::command]
async fn deactivate_product(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    let _ = state.api.delete(&format!("/products/{}", enc(&id))).await?;
    Ok(())
}

// ---- Invoices & Public Checkout

#[tauri::command]
async fn list_invoices(state: State<'_, AppState>, status: Option<String>) -> CmdResult<Value> {
    let path = match status.filter(|s| !s.trim().is_empty()) {
        Some(s) => format!("/invoices?status={}", enc(s.trim())),
        None => "/invoices".to_string(),
    };
    Ok(state.api.get_json(&path).await?)
}

#[tauri::command]
async fn get_invoice(state: State<'_, AppState>, id: String) -> CmdResult<Value> {
    Ok(state.api.get_json(&format!("/invoices/{}", enc(&id))).await?)
}

#[tauri::command]
async fn create_invoice(
    state: State<'_, AppState>,
    items: Vec<InvoiceItemInput>,
    currency: Option<String>,
    external_reference: Option<String>,
    note: Option<String>,
    idempotency_key: Option<String>,
    expires_in_seconds: Option<u32>,
) -> CmdResult<Value> {
    // Strict JSON schema per docs/openapi.yaml (unknown fields return 422)
    let strict_items: Vec<Value> = items
        .into_iter()
        .map(|it| {
            if let Some(pid) = it.product_id.filter(|s| !s.trim().is_empty()) {
                json!({
                    "product_id": pid.trim(),
                    "quantity": it.quantity,
                })
            } else {
                json!({
                    "name": it.name.unwrap_or_default().trim().to_string(),
                    "unit_price": it.unit_price.unwrap_or_default().trim().to_string(),
                    "quantity": it.quantity,
                })
            }
        })
        .collect();

    let mut body = serde_json::Map::new();
    body.insert("items".into(), Value::Array(strict_items));
    if let Some(cur) = currency.filter(|s| !s.trim().is_empty()) {
        body.insert("currency".into(), json!(cur.trim().to_ascii_uppercase()));
    }
    if let Some(ext) = external_reference.filter(|s| !s.trim().is_empty()) {
        body.insert("external_reference".into(), json!(ext.trim()));
    }
    if let Some(n) = note.filter(|s| !s.trim().is_empty()) {
        body.insert("note".into(), json!(n.trim()));
    }
    if let Some(exp) = expires_in_seconds.filter(|&s| s >= 60) {
        body.insert("expires_in_seconds".into(), json!(exp));
    }

    let headers = match idempotency_key.filter(|s| !s.trim().is_empty()) {
        Some(k) => vec![("Idempotency-Key".to_string(), k.trim().to_string())],
        None => Vec::new(),
    };
    Ok(state
        .api
        .post_json_with_headers("/invoices", Value::Object(body), &headers)
        .await?)
}

#[tauri::command]
async fn cancel_invoice(state: State<'_, AppState>, id: String) -> CmdResult<Value> {
    Ok(state
        .api
        .post_json(&format!("/invoices/{}/cancel", enc(&id)), json!({}))
        .await?)
}

#[tauri::command]
async fn get_public_checkout(state: State<'_, AppState>, token: String) -> CmdResult<Value> {
    Ok(state
        .api
        .get_json(&format!("/public/checkout/{}", enc(&token)))
        .await?)
}

#[tauri::command]
async fn get_public_checkout_status(state: State<'_, AppState>, token: String) -> CmdResult<Value> {
    Ok(state
        .api
        .get_json(&format!("/public/checkout/{}/status", enc(&token)))
        .await?)
}

#[tauri::command]
async fn get_checkout_qr(state: State<'_, AppState>, token: String) -> CmdResult<String> {
    Ok(state.api.fetch_qr_data_url(&token).await?)
}

#[tauri::command]
fn render_qr_svg(content: String, size: Option<u32>) -> CmdResult<String> {
    Ok(qr_svg(&content, size.unwrap_or(224))?)
}

// ---- Integrations (API keys, Webhooks, Telegram)

#[tauri::command]
async fn list_api_keys(state: State<'_, AppState>) -> CmdResult<Value> {
    Ok(state.api.get_json("/integrations/api-keys").await?)
}

#[tauri::command]
async fn create_api_key(state: State<'_, AppState>, name: String) -> CmdResult<Value> {
    Ok(state
        .api
        .post_json("/integrations/api-keys", json!({ "name": name.trim() }))
        .await?)
}

#[tauri::command]
async fn revoke_api_key(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    let _ = state
        .api
        .delete(&format!("/integrations/api-keys/{}", enc(&id)))
        .await?;
    Ok(())
}

#[tauri::command]
async fn list_webhooks(state: State<'_, AppState>) -> CmdResult<Value> {
    Ok(state.api.get_json("/integrations/webhooks").await?)
}

#[tauri::command]
async fn create_webhook(
    state: State<'_, AppState>,
    url: String,
    events: Vec<String>,
) -> CmdResult<Value> {
    let mut body = serde_json::Map::new();
    body.insert("url".into(), json!(url.trim()));
    if !events.is_empty() {
        body.insert("events".into(), json!(events));
    }
    Ok(state
        .api
        .post_json("/integrations/webhooks", Value::Object(body))
        .await?)
}

#[tauri::command]
async fn delete_webhook(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    let _ = state
        .api
        .delete(&format!("/integrations/webhooks/{}", enc(&id)))
        .await?;
    Ok(())
}

#[tauri::command]
async fn get_telegram_status(state: State<'_, AppState>) -> CmdResult<Value> {
    Ok(state.api.get_json("/integrations/telegram").await?)
}

#[tauri::command]
async fn link_telegram(state: State<'_, AppState>) -> CmdResult<Value> {
    Ok(state
        .api
        .post_json("/integrations/telegram/link", json!({}))
        .await?)
}

#[tauri::command]
async fn unlink_telegram(state: State<'_, AppState>) -> CmdResult<()> {
    let _ = state.api.delete("/integrations/telegram").await?;
    Ok(())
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
            let db_path = data_dir.join("tally-config.sqlite");
            let store = Store::open(db_path).expect("failed to initialize config store");
            let cfg = store.load_config().unwrap_or_default();
            let initial_url = if cfg.gateway_url.trim().is_empty()
                || cfg.gateway_url.contains("localhost")
            {
                DEFAULT_API_BASE_URL.to_string()
            } else {
                cfg.gateway_url
            };
            let saved_session = store.load_api_session().unwrap_or_default();
            let api = ApiClient::new(&initial_url, saved_session)
                .expect("failed to initialize API client");
            app.manage(AppState { store, api });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            probe_backend,
            auth_register,
            auth_login,
            auth_logout,
            auth_logout_all,
            auth_me,
            get_dashboard_summary,
            list_recent_invoices,
            list_payments,
            get_merchant,
            update_merchant,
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
            get_public_checkout,
            get_public_checkout_status,
            get_checkout_qr,
            render_qr_svg,
            list_api_keys,
            create_api_key,
            revoke_api_key,
            list_webhooks,
            create_webhook,
            delete_webhook,
            get_telegram_status,
            link_telegram,
            unlink_telegram,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tally");
}
