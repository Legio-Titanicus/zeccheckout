//! Remote ZecCheckout API gateway client and service health probes.

use std::time::Duration;

use reqwest::Client;
use tokio::net::TcpStream;

use crate::types::ServiceProbe;
use crate::{CoreError, CoreResult};

pub fn build_http_client() -> CoreResult<Client> {
    Ok(Client::builder()
        .timeout(Duration::from_secs(10))
        .cookie_store(true)
        .build()?)
}

/// Probes the remote Go API (`/healthz`, `/readyz`, `/api/v1/public/config`) and the Rust scanner gRPC port.
pub async fn probe_services(gateway_url: &str, scanner_grpc_addr: &str) -> Vec<ServiceProbe> {
    let base = gateway_url.trim().trim_end_matches('/');
    let mut probes = Vec::new();
    let client = match build_http_client() {
        Ok(c) => c,
        Err(e) => {
            probes.push(ServiceProbe {
                name: "HTTP Client".into(),
                target: base.into(),
                ok: false,
                detail: e.to_string(),
            });
            return probes;
        }
    };

    for (name, path) in [
        ("API Health", "/healthz"),
        ("API Readiness", "/readyz"),
        ("Public Config", "/api/v1/public/config"),
    ] {
        let url = format!("{base}{path}");
        match client.get(&url).send().await {
            Ok(resp) => {
                let code = resp.status();
                let body = resp.text().await.unwrap_or_default();
                let snippet: String = body.chars().take(120).collect();
                probes.push(ServiceProbe {
                    name: name.into(),
                    target: url,
                    ok: code.is_success(),
                    detail: format!("HTTP {code} {}", snippet.trim()),
                });
            }
            Err(e) => probes.push(ServiceProbe {
                name: name.into(),
                target: url,
                ok: false,
                detail: format!("unreachable: {e}"),
            }),
        }
    }

    let addr = scanner_grpc_addr.trim();
    if !addr.is_empty() {
        let tcp = tokio::time::timeout(Duration::from_secs(3), TcpStream::connect(addr)).await;
        match tcp {
            Ok(Ok(_)) => probes.push(ServiceProbe {
                name: "Wallet Scanner (gRPC TCP)".into(),
                target: addr.into(),
                ok: true,
                detail: "TCP port accepting connections".into(),
            }),
            Ok(Err(e)) => probes.push(ServiceProbe {
                name: "Wallet Scanner (gRPC TCP)".into(),
                target: addr.into(),
                ok: false,
                detail: format!("connect failed: {e}"),
            }),
            Err(_) => probes.push(ServiceProbe {
                name: "Wallet Scanner (gRPC TCP)".into(),
                target: addr.into(),
                ok: false,
                detail: "connection timed out".into(),
            }),
        }
    }

    probes
}

/// Proxies a JSON REST request to a remote ZecCheckout server (avoiding WebView CORS issues).
pub async fn proxy_api_request(
    client: &Client,
    gateway_url: &str,
    method: &str,
    path: &str,
    body: Option<serde_json::Value>,
) -> CoreResult<serde_json::Value> {
    let base = gateway_url.trim().trim_end_matches('/');
    let rel = if path.starts_with('/') {
        path.to_string()
    } else {
        format!("/{path}")
    };
    let url = format!("{base}/api/v1{rel}");
    let req_method = method
        .to_ascii_uppercase()
        .parse::<reqwest::Method>()
        .map_err(|_| CoreError::Validation(format!("unsupported method: {method}")))?;

    let mut req = client.request(req_method, &url).header("Origin", base);
    if let Some(json) = body {
        req = req.json(&json);
    }
    let resp = req.send().await?;
    let status = resp.status();
    if status.as_u16() == 204 {
        return Ok(serde_json::json!({ "ok": true }));
    }
    let text = resp.text().await?;
    if !status.is_success() {
        let msg = serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_string))
            .unwrap_or_else(|| format!("HTTP {status}"));
        return Err(match status.as_u16() {
            401 => CoreError::Unauthorized(msg),
            403 => CoreError::Forbidden(msg),
            404 => CoreError::NotFound(msg),
            409 => CoreError::Conflict(msg),
            422 => CoreError::Validation(msg),
            _ => CoreError::Unavailable(msg),
        });
    }
    serde_json::from_str(&text).map_err(CoreError::from)
}
