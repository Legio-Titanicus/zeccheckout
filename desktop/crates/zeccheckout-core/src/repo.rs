//! Inspects the cloned Legio-Titanicus/zeccheckout repository folders.

use std::fs;
use std::path::{Path, PathBuf};

use crate::types::{RepoFolder, RepoOverview};

fn count_files(dir: &Path) -> usize {
    let mut total = 0;
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".git" || name == "node_modules" || name == "target" {
            continue;
        }
        if p.is_dir() {
            total += count_files(&p);
        } else {
            total += 1;
        }
    }
    total
}

fn find_default_repo_root() -> Option<PathBuf> {
    let cwd = std::env::current_dir().ok()?;
    for candidate in [
        cwd.join("zeccheckout"),
        cwd.join("../zeccheckout"),
        cwd.join("../../zeccheckout"),
        cwd.clone(),
    ] {
        if candidate.join("proto/scanner.proto").exists() && candidate.join("web/package.json").exists() {
            return candidate.canonicalize().ok().or(Some(candidate));
        }
    }
    None
}

pub fn inspect_repo(custom_root: &str) -> RepoOverview {
    let root_path = if !custom_root.trim().is_empty() {
        PathBuf::from(custom_root.trim())
    } else {
        find_default_repo_root().unwrap_or_else(|| PathBuf::from("../zeccheckout"))
    };

    let defs = [
        ("web", "Next.js 16 + React 19 + Tailwind", "Merchant dashboard, public checkout, local SQLite preview"),
        ("backend", "Go (net/http, pgx, goose)", "REST API /api/v1, worker, MCP server, Telegram bot, migrations"),
        ("scanner", "Rust (zcash_client_sqlite, tonic)", "View-only UFVK wallet scanner, diversified addresses, event journal"),
        ("proto", "Protocol Buffers (proto3)", "Private gRPC contract between Go backend/worker and Rust scanner"),
        ("zip321", "Go library", "ZIP-321 payment request URI encoder and zatoshi parser"),
        ("demopay", "Go client", "Optional testnet demo payer integration for zecd"),
        ("docs", "OpenAPI 3.1 + Markdown", "REST spec, MCP guide, Rocky Linux deployment docs"),
        ("deploy", "nginx + Shell", "Reverse proxy routing, rate limiting, TLS setup"),
        ("scripts", "Bash + Python", "Backup/restore checks, demo CLI, live testnet E2E tests"),
    ];

    let mut folders = Vec::new();
    for (name, stack, role) in defs {
        let p = root_path.join(name);
        let exists = p.is_dir();
        folders.push(RepoFolder {
            name: name.into(),
            path: p.to_string_lossy().into_owned(),
            stack: stack.into(),
            role: role.into(),
            file_count: if exists { count_files(&p) } else { 0 },
            exists,
        });
    }

    let proto_services = fs::read_to_string(root_path.join("proto/scanner.proto"))
        .map(|content| {
            content
                .lines()
                .filter_map(|l| {
                    let t = l.trim();
                    if t.starts_with("rpc ") {
                        t.strip_prefix("rpc ")
                            .and_then(|r| r.split('(').next())
                            .map(|s| s.trim().to_string())
                    } else {
                        None
                    }
                })
                .collect()
        })
        .unwrap_or_default();

    let migrations = fs::read_dir(root_path.join("backend/migrations"))
        .map(|entries| {
            let mut list: Vec<String> = entries
                .flatten()
                .map(|e| e.file_name().to_string_lossy().to_string())
                .filter(|n| n.ends_with(".sql"))
                .collect();
            list.sort();
            list
        })
        .unwrap_or_default();

    let mut web_routes = Vec::new();
    let app_dir = root_path.join("web/app");
    if app_dir.is_dir() {
        collect_routes(&app_dir, &app_dir, &mut web_routes);
        web_routes.sort();
    }

    let valid = root_path.join("proto/scanner.proto").exists()
        && root_path.join("backend").is_dir()
        && root_path.join("scanner").is_dir()
        && root_path.join("web").is_dir();

    RepoOverview {
        root: root_path.to_string_lossy().into_owned(),
        valid,
        folders,
        proto_services,
        migrations,
        web_routes,
    }
}

fn collect_routes(base: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_routes(base, &p, out);
        } else if p.file_name().and_then(|s| s.to_str()) == Some("page.tsx") {
            let rel = p.parent().and_then(|par| par.strip_prefix(base).ok());
            let route = match rel {
                Some(r) if !r.as_os_str().is_empty() => format!("/{}", r.to_string_lossy()),
                _ => "/".into(),
            };
            out.push(route);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inspects_missing_dir_gracefully() {
        let ov = inspect_repo("/nonexistent/path/xyz");
        assert!(!ov.valid);
        assert_eq!(ov.folders.len(), 9);
    }
}
