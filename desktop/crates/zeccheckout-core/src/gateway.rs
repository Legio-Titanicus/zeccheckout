//! OpenAPI v1 HTTP client for ZecCheckout (`docs/openapi.yaml`).
//! Handles cookie auth (`zc_access`, `zc_refresh`, `zc_csrf`), `Origin`, `X-CSRF-Token`,
//! `X-Merchant-ID`, automatic token rotation on 401, and strict JSON error mapping.

use std::sync::{Arc, RwLock};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, CONTENT_TYPE, COOKIE, ORIGIN, SET_COOKIE};
use reqwest::{Client, Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::types::ServiceProbe;
use crate::{CoreError, CoreResult};

pub const DEFAULT_API_BASE_URL: &str = "https://89-169-152-151.sslip.io/api/v1";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ApiSessionState {
    pub access_token: Option<String>,
    pub refresh_token: Option<String>,
    pub csrf_token: Option<String>,
    pub merchant_id: Option<String>,
}

impl ApiSessionState {
    pub fn has_auth(&self) -> bool {
        self.access_token.is_some() || self.refresh_token.is_some()
    }

    pub fn clear_tokens(&mut self) {
        self.access_token = None;
        self.refresh_token = None;
        self.csrf_token = None;
        self.merchant_id = None;
    }

    fn apply_set_cookies(&mut self, headers: &HeaderMap) {
        for raw in headers.get_all(SET_COOKIE) {
            let Ok(text) = raw.to_str() else {
                continue;
            };
            let Some((pair, rest)) = text
                .split_once(';')
                .map(|(p, r)| (p, r))
                .or(Some((text, "")))
            else {
                continue;
            };
            let Some((name, val)) = pair.split_once('=') else {
                continue;
            };
            let name = name.trim();
            let val = val.trim();
            let lower_rest = rest.to_ascii_lowercase();
            let expired = val.is_empty()
                || lower_rest.contains("max-age=0")
                || lower_rest.contains("max-age=-");

            let target = match name {
                "zc_access" => &mut self.access_token,
                "zc_refresh" => &mut self.refresh_token,
                "zc_csrf" => &mut self.csrf_token,
                _ => continue,
            };
            *target = if expired { None } else { Some(val.to_string()) };
        }
    }

    fn cookie_header(&self, include_refresh: bool) -> Option<String> {
        let mut parts = Vec::new();
        if let Some(a) = &self.access_token {
            parts.push(format!("zc_access={a}"));
        }
        if include_refresh {
            if let Some(r) = &self.refresh_token {
                parts.push(format!("zc_refresh={r}"));
            }
        }
        if let Some(c) = &self.csrf_token {
            parts.push(format!("zc_csrf={c}"));
        }
        if parts.is_empty() {
            None
        } else {
            Some(parts.join("; "))
        }
    }
}

/// Normalizes either `https://host` or `https://host/api/v1` into `(origin, api_base)`.
pub fn normalize_api_urls(input: &str) -> (String, String) {
    let raw = input.trim().trim_end_matches('/');
    let base_input = if raw.is_empty() {
        DEFAULT_API_BASE_URL
    } else {
        raw
    };
    let api_base = if base_input.ends_with("/api/v1") {
        base_input.to_string()
    } else {
        format!("{base_input}/api/v1")
    };
    let origin = api_base
        .strip_suffix("/api/v1")
        .unwrap_or(&api_base)
        .to_string();
    (origin, api_base)
}

#[derive(Clone)]
pub struct ApiClient {
    http: Client,
    api_base: Arc<RwLock<String>>,
    session: Arc<RwLock<ApiSessionState>>,
}

impl ApiClient {
    pub fn new(base_url: &str, initial_session: ApiSessionState) -> CoreResult<Self> {
        let http = Client::builder()
            .timeout(Duration::from_secs(25))
            .build()?;
        let (_, api_base) = normalize_api_urls(base_url);
        Ok(Self {
            http,
            api_base: Arc::new(RwLock::new(api_base)),
            session: Arc::new(RwLock::new(initial_session)),
        })
    }

    pub fn set_base_url(&self, base_url: &str) {
        let (_, api_base) = normalize_api_urls(base_url);
        *self.api_base.write().unwrap_or_else(|p| p.into_inner()) = api_base;
    }

    pub fn base_url(&self) -> String {
        self.api_base.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn origin(&self) -> String {
        let (origin, _) = normalize_api_urls(&self.base_url());
        origin
    }

    pub fn snapshot_session(&self) -> ApiSessionState {
        self.session.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn clear_session(&self) {
        self.session
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .clear_tokens();
    }

    pub fn set_merchant_id(&self, merchant_id: Option<String>) {
        self.session
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .merchant_id = merchant_id;
    }

    fn build_request(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
        extra_headers: &[(String, String)],
    ) -> CoreResult<reqwest::RequestBuilder> {
        let (origin, api_base) = normalize_api_urls(&self.base_url());
        let rel = if path.starts_with('/') {
            path.to_string()
        } else {
            format!("/{path}")
        };
        let url = format!("{api_base}{rel}");
        let include_refresh = rel.starts_with("/auth/");
        let is_mutating = !matches!(method, Method::GET | Method::HEAD | Method::OPTIONS);

        let session = self.snapshot_session();
        let mut req = self
            .http
            .request(method, &url)
            .header(ACCEPT, "application/json");

        if let Some(cookie) = session.cookie_header(include_refresh) {
            if let Ok(v) = HeaderValue::from_str(&cookie) {
                req = req.header(COOKIE, v);
            }
        }
        if is_mutating {
            if let Ok(v) = HeaderValue::from_str(&origin) {
                req = req.header(ORIGIN, v);
            }
            if let Some(csrf) = &session.csrf_token {
                if let Ok(v) = HeaderValue::from_str(csrf) {
                    req = req.header("X-CSRF-Token", v);
                }
            }
        }
        if let Some(mid) = &session.merchant_id {
            if !rel.starts_with("/auth/") && !rel.starts_with("/public/") {
                if let Ok(v) = HeaderValue::from_str(mid) {
                    req = req.header("X-Merchant-ID", v);
                }
            }
        }
        for (k, v) in extra_headers {
            req = req.header(k.as_str(), v.as_str());
        }
        if let Some(json) = body {
            req = req.header(CONTENT_TYPE, "application/json").json(json);
        }
        Ok(req)
    }

    async fn try_refresh(&self) -> bool {
        let session = self.snapshot_session();
        if session.refresh_token.is_none() || session.csrf_token.is_none() {
            return false;
        }
        let Ok(req) = self.build_request(Method::POST, "/auth/refresh", Some(&serde_json::json!({})), &[]) else {
            return false;
        };
        let Ok(resp) = req.send().await else {
            return false;
        };
        {
            let mut guard = self.session.write().unwrap_or_else(|p| p.into_inner());
            guard.apply_set_cookies(resp.headers());
        }
        resp.status().is_success()
    }

    pub async fn request_json(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
        extra_headers: &[(String, String)],
    ) -> CoreResult<Value> {
        let mut resp = self
            .build_request(method.clone(), path, body.as_ref(), extra_headers)?
            .send()
            .await
            .map_err(|e| CoreError::Unavailable(format!("Unable to reach server: {e}")))?;

        {
            let mut guard = self.session.write().unwrap_or_else(|p| p.into_inner());
            guard.apply_set_cookies(resp.headers());
        }

        let is_private = (!path.starts_with("/auth/") || path == "/auth/me")
            && !path.starts_with("/public/");
        if resp.status() == StatusCode::UNAUTHORIZED && is_private && self.try_refresh().await {
            resp = self
                .build_request(method, path, body.as_ref(), extra_headers)?
                .send()
                .await
                .map_err(|e| CoreError::Unavailable(format!("Unable to reach server: {e}")))?;
            let mut guard = self.session.write().unwrap_or_else(|p| p.into_inner());
            guard.apply_set_cookies(resp.headers());
        }

        let status = resp.status();
        if status == StatusCode::NO_CONTENT {
            return Ok(serde_json::json!({}));
        }
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            let msg = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_string))
                .unwrap_or_else(|| format!("Request failed (HTTP {})", status.as_u16()));
            return Err(map_status_error(status, msg));
        }
        if text.trim().is_empty() {
            return Ok(serde_json::json!({}));
        }
        serde_json::from_str(&text).map_err(|e| CoreError::Internal(format!("Invalid response: {e}")))
    }

    pub async fn get_json(&self, path: &str) -> CoreResult<Value> {
        self.request_json(Method::GET, path, None, &[]).await
    }

    pub async fn post_json(&self, path: &str, body: Value) -> CoreResult<Value> {
        self.request_json(Method::POST, path, Some(body), &[]).await
    }

    pub async fn post_json_with_headers(
        &self,
        path: &str,
        body: Value,
        headers: &[(String, String)],
    ) -> CoreResult<Value> {
        self.request_json(Method::POST, path, Some(body), headers).await
    }

    pub async fn patch_json(&self, path: &str, body: Value) -> CoreResult<Value> {
        self.request_json(Method::PATCH, path, Some(body), &[]).await
    }

    pub async fn delete(&self, path: &str) -> CoreResult<Value> {
        self.request_json(Method::DELETE, path, None, &[]).await
    }

    /// Fetches `/public/checkout/{token}/qr.png` and returns a `data:image/png;base64,...` URI.
    pub async fn fetch_qr_data_url(&self, token: &str) -> CoreResult<String> {
        let (_, api_base) = normalize_api_urls(&self.base_url());
        let encoded: String = url::form_urlencoded::byte_serialize(token.as_bytes()).collect();
        let url = format!("{api_base}/public/checkout/{encoded}/qr.png");
        let resp = self
            .http
            .get(&url)
            .send()
            .await
            .map_err(|e| CoreError::Unavailable(format!("QR fetch failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(CoreError::Unavailable(format!(
                "QR unavailable (HTTP {})",
                resp.status().as_u16()
            )));
        }
        let bytes = resp.bytes().await?;
        Ok(format!("data:image/png;base64,{}", BASE64.encode(bytes)))
    }
}

fn map_status_error(status: StatusCode, msg: String) -> CoreError {
    match status.as_u16() {
        401 => CoreError::Unauthorized(msg),
        403 => CoreError::Forbidden(msg),
        404 => CoreError::NotFound(msg),
        409 => CoreError::Conflict(msg),
        422 => CoreError::Validation(msg),
        429 => CoreError::Unavailable(format!("Too many requests. {msg}")),
        _ => CoreError::Unavailable(msg),
    }
}

pub fn build_http_client() -> CoreResult<Client> {
    Ok(Client::builder()
        .timeout(Duration::from_secs(10))
        .build()?)
}

/// Checks the API gateway using `/api/v1/public/config` (matches nginx routing in `docs/openapi.yaml`).
pub async fn probe_services(gateway_url: &str, _scanner_grpc_addr: &str) -> Vec<ServiceProbe> {
    let (_, api_base) = normalize_api_urls(gateway_url);
    let client = match build_http_client() {
        Ok(c) => c,
        Err(e) => {
            return vec![ServiceProbe {
                name: "Gateway".into(),
                target: api_base,
                ok: false,
                detail: e.to_string(),
            }];
        }
    };

    let url = format!("{api_base}/public/config");
    match client.get(&url).send().await {
        Ok(resp) => {
            let code = resp.status();
            let ok = code.is_success();
            let detail = if ok {
                "Online".into()
            } else {
                format!("HTTP {}", code.as_u16())
            };
            vec![ServiceProbe {
                name: "Payment gateway".into(),
                target: api_base,
                ok,
                detail,
            }]
        }
        Err(e) => vec![ServiceProbe {
            name: "Payment gateway".into(),
            target: api_base,
            ok: false,
            detail: format!("unreachable: {e}"),
        }],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_origin_and_api_base() {
        let (o1, b1) = normalize_api_urls("https://89-169-152-151.sslip.io");
        assert_eq!(o1, "https://89-169-152-151.sslip.io");
        assert_eq!(b1, "https://89-169-152-151.sslip.io/api/v1");

        let (o2, b2) = normalize_api_urls("https://89-169-152-151.sslip.io/api/v1/");
        assert_eq!(o2, "https://89-169-152-151.sslip.io");
        assert_eq!(b2, "https://89-169-152-151.sslip.io/api/v1");
    }

    #[test]
    fn parses_set_cookies_and_builds_header() {
        let mut s = ApiSessionState::default();
        let mut h = HeaderMap::new();
        h.append(
            SET_COOKIE,
            HeaderValue::from_static("zc_access=abc123; Path=/; HttpOnly; Secure"),
        );
        h.append(
            SET_COOKIE,
            HeaderValue::from_static("zc_refresh=ref456; Path=/api/v1/auth; HttpOnly"),
        );
        h.append(
            SET_COOKIE,
            HeaderValue::from_static("zc_csrf=tok789; Path=/; SameSite=Lax"),
        );
        s.apply_set_cookies(&h);

        assert_eq!(s.access_token.as_deref(), Some("abc123"));
        assert_eq!(s.refresh_token.as_deref(), Some("ref456"));
        assert_eq!(s.csrf_token.as_deref(), Some("tok789"));
        assert_eq!(
            s.cookie_header(false).as_deref(),
            Some("zc_access=abc123; zc_csrf=tok789")
        );
        assert_eq!(
            s.cookie_header(true).as_deref(),
            Some("zc_access=abc123; zc_refresh=ref456; zc_csrf=tok789")
        );

        let mut clear = HeaderMap::new();
        clear.append(
            SET_COOKIE,
            HeaderValue::from_static("zc_access=; Path=/; Max-Age=0"),
        );
        s.apply_set_cookies(&clear);
        assert!(s.access_token.is_none());
    }
}
