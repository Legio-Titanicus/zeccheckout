//! Embedded SQLite store for ZecCheckout Desktop local mode.

use std::path::Path;
use std::sync::{Arc, Mutex};

use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::auth::{
    hash_password, random_token_hex, sha256_hex, validate_email, validate_name, validate_password,
    verify_password,
};
use crate::payment::{
    self, EvalInput, PaymentItem, STATUS_CANCELLED, STATUS_EXPIRED, STATUS_PAID, STATUS_PENDING,
    STATUS_REVIEW_REQUIRED,
};
use crate::pricing::{
    derive_fallback_rate, fiat_to_zatoshi_ceil, format_scaled, format_zec, line_total,
    normalize_fiat_price, parse_scaled,
};
use crate::types::{
    ApiKey, AppConfig, CreatedApiKey, CreatedWebhook, Invoice, InvoiceItem, InvoiceItemInput,
    ListResponse, Merchant, PaymentRow, Product, PublicInvoice, Session, Summary, User, Wallet,
    Webhook, Workspace, SUPPORTED_CURRENCIES,
};
use crate::wallet::{local_preview_address, ufvk_fingerprint, validate_ufvk};
use crate::zip321::PaymentRequest;
use crate::{CoreError, CoreResult};

#[derive(Clone)]
pub struct Store {
    conn: Arc<Mutex<Connection>>,
}

struct SessionCtx {
    user_id: String,
    merchant_id: String,
    role: String,
}

impl Store {
    pub fn open(path: impl AsRef<Path>) -> CoreResult<Self> {
        if let Some(parent) = path.as_ref().parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| CoreError::Internal(format!("create data dir: {e}")))?;
            }
        }
        let conn = Connection::open(path)?;
        let store = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        store.migrate()?;
        Ok(store)
    }

    pub fn open_in_memory() -> CoreResult<Self> {
        let conn = Connection::open_in_memory()?;
        let store = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        store.migrate()?;
        Ok(store)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn migrate(&self) -> CoreResult<()> {
        let c = self.lock();
        c.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA journal_mode = WAL;
             PRAGMA busy_timeout = 5000;

             CREATE TABLE IF NOT EXISTS app_config (
               id INTEGER PRIMARY KEY CHECK (id = 1),
               json TEXT NOT NULL
             );

             CREATE TABLE IF NOT EXISTS users (
               id TEXT PRIMARY KEY,
               email TEXT NOT NULL UNIQUE,
               name TEXT NOT NULL,
               password_hash TEXT NOT NULL,
               created_at TEXT NOT NULL
             );

             CREATE TABLE IF NOT EXISTS merchants (
               id TEXT PRIMARY KEY,
               name TEXT NOT NULL,
               description TEXT NOT NULL DEFAULT '',
               email TEXT NOT NULL DEFAULT '',
               default_currency TEXT NOT NULL DEFAULT 'KZT',
               created_at TEXT NOT NULL
             );

             CREATE TABLE IF NOT EXISTS memberships (
               user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
               merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
               role TEXT NOT NULL DEFAULT 'owner',
               PRIMARY KEY (user_id, merchant_id)
             );

             CREATE TABLE IF NOT EXISTS sessions (
               token_hash TEXT PRIMARY KEY,
               user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
               merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
               expires_at TEXT NOT NULL,
               created_at TEXT NOT NULL
             );

             CREATE TABLE IF NOT EXISTS wallets (
               id TEXT PRIMARY KEY,
               merchant_id TEXT NOT NULL UNIQUE REFERENCES merchants(id) ON DELETE CASCADE,
               provider TEXT NOT NULL DEFAULT 'ufvk-view-only',
               network TEXT NOT NULL,
               status TEXT NOT NULL,
               birthday_height INTEGER,
               key_fingerprint TEXT NOT NULL,
               last_sync_height INTEGER,
               chain_tip INTEGER,
               last_sync_at TEXT,
               created_at TEXT NOT NULL
             );

             CREATE TABLE IF NOT EXISTS products (
               id TEXT PRIMARY KEY,
               merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
               name TEXT NOT NULL,
               description TEXT NOT NULL DEFAULT '',
               price TEXT NOT NULL,
               currency TEXT NOT NULL,
               image_url TEXT,
               is_active INTEGER NOT NULL DEFAULT 1,
               created_at TEXT NOT NULL,
               updated_at TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_products_merchant ON products(merchant_id);

             CREATE TABLE IF NOT EXISTS invoices (
               id TEXT PRIMARY KEY,
               merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
               public_token TEXT NOT NULL UNIQUE,
               idempotency_key TEXT,
               external_reference TEXT,
               note TEXT NOT NULL DEFAULT '',
               currency TEXT NOT NULL,
               total_fiat TEXT NOT NULL,
               exchange_rate TEXT NOT NULL,
               exchange_rate_source TEXT NOT NULL,
               amount_zatoshi INTEGER NOT NULL,
               received_zatoshi INTEGER NOT NULL DEFAULT 0,
               receiving_address TEXT NOT NULL,
               payment_uri TEXT NOT NULL,
               network TEXT NOT NULL,
               status TEXT NOT NULL,
               confirmations INTEGER NOT NULL DEFAULT 0,
               expires_at TEXT NOT NULL,
               paid_at TEXT,
               created_at TEXT NOT NULL,
               UNIQUE (merchant_id, idempotency_key)
             );
             CREATE INDEX IF NOT EXISTS idx_invoices_merchant ON invoices(merchant_id);

             CREATE TABLE IF NOT EXISTS invoice_items (
               id TEXT PRIMARY KEY,
               invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
               product_id TEXT,
               product_name TEXT NOT NULL,
               unit_price TEXT NOT NULL,
               quantity INTEGER NOT NULL,
               total_price TEXT NOT NULL
             );

             CREATE TABLE IF NOT EXISTS payments (
               id TEXT PRIMARY KEY,
               merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
               invoice_id TEXT REFERENCES invoices(id) ON DELETE SET NULL,
               transaction_id TEXT NOT NULL,
               pool TEXT NOT NULL DEFAULT 'orchard',
               amount_zatoshi INTEGER NOT NULL,
               block_height INTEGER NOT NULL DEFAULT 0,
               confirmations INTEGER NOT NULL DEFAULT 0,
               status TEXT NOT NULL,
               detected_at TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_payments_merchant ON payments(merchant_id);
             CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);

             CREATE TABLE IF NOT EXISTS api_keys (
               id TEXT PRIMARY KEY,
               merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
               name TEXT NOT NULL,
               key_prefix TEXT NOT NULL,
               key_hash TEXT NOT NULL UNIQUE,
               scopes TEXT NOT NULL,
               created_at TEXT NOT NULL,
               last_used_at TEXT,
               revoked_at TEXT
             );

             CREATE TABLE IF NOT EXISTS webhooks (
               id TEXT PRIMARY KEY,
               merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
               url TEXT NOT NULL,
               secret_hash TEXT NOT NULL,
               subscribed_events TEXT NOT NULL,
               is_active INTEGER NOT NULL DEFAULT 1,
               created_at TEXT NOT NULL
             );",
        )?;
        Ok(())
    }

    // ---- app config

    pub fn load_config(&self) -> CoreResult<AppConfig> {
        let c = self.lock();
        let json: Option<String> = c
            .query_row("SELECT json FROM app_config WHERE id = 1", [], |r| r.get(0))
            .optional()?;
        match json {
            Some(s) => Ok(serde_json::from_str(&s)?),
            None => Ok(AppConfig::default()),
        }
    }

    pub fn save_config(&self, cfg: &AppConfig) -> CoreResult<AppConfig> {
        let json = serde_json::to_string(cfg)?;
        self.lock().execute(
            "INSERT INTO app_config (id, json) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET json = excluded.json",
            params![json],
        )?;
        Ok(cfg.clone())
    }

    pub fn load_api_session(&self) -> CoreResult<crate::gateway::ApiSessionState> {
        let c = self.lock();
        c.execute(
            "CREATE TABLE IF NOT EXISTS api_session (
               id INTEGER PRIMARY KEY CHECK (id = 1),
               json TEXT NOT NULL
             )",
            [],
        )?;
        let json: Option<String> = c
            .query_row("SELECT json FROM api_session WHERE id = 1", [], |r| r.get(0))
            .optional()?;
        match json {
            Some(s) => Ok(serde_json::from_str(&s)?),
            None => Ok(crate::gateway::ApiSessionState::default()),
        }
    }

    pub fn save_api_session(&self, state: &crate::gateway::ApiSessionState) -> CoreResult<()> {
        let json = serde_json::to_string(state)?;
        let c = self.lock();
        c.execute(
            "CREATE TABLE IF NOT EXISTS api_session (
               id INTEGER PRIMARY KEY CHECK (id = 1),
               json TEXT NOT NULL
             )",
            [],
        )?;
        c.execute(
            "INSERT INTO api_session (id, json) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET json = excluded.json",
            params![json],
        )?;
        Ok(())
    }

    // ---- auth & sessions

    pub fn register(
        &self,
        email: &str,
        password: &str,
        name: &str,
        business_name: &str,
    ) -> CoreResult<Session> {
        let email = validate_email(email)?;
        validate_password(password, true)?;
        let name = validate_name(name, "name")?;
        let business_name = validate_name(business_name, "business name")?;
        let hash = hash_password(password)?;
        let user_id = Uuid::new_v4().to_string();
        let merchant_id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let token = random_token_hex(32);
        let expires = (Utc::now() + Duration::days(30)).to_rfc3339();

        let c = self.lock();
        let exists: bool = c
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM users WHERE email = ?1)",
                params![email],
                |r| r.get(0),
            )?;
        if exists {
            return Err(CoreError::Conflict("Email already registered".into()));
        }
        c.execute(
            "INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?1,?2,?3,?4,?5)",
            params![user_id, email, name, hash, now],
        )?;
        c.execute(
            "INSERT INTO merchants (id, name, description, email, default_currency, created_at)
             VALUES (?1,?2,'',?3,'KZT',?4)",
            params![merchant_id, business_name, email, now],
        )?;
        c.execute(
            "INSERT INTO memberships (user_id, merchant_id, role) VALUES (?1,?2,'owner')",
            params![user_id, merchant_id],
        )?;
        c.execute(
            "INSERT INTO sessions (token_hash, user_id, merchant_id, expires_at, created_at)
             VALUES (?1,?2,?3,?4,?5)",
            params![sha256_hex(&token), user_id, merchant_id, expires, now],
        )?;

        Ok(Session {
            user: User {
                id: user_id,
                email,
                name,
            },
            workspaces: vec![Workspace {
                merchant_id,
                merchant_name: business_name,
                role: "owner".into(),
            }],
            token: Some(token),
        })
    }

    pub fn login(&self, email: &str, password: &str) -> CoreResult<Session> {
        let email = validate_email(email)?;
        validate_password(password, false)?;

        let (user_id, name, hash, merchant_id, merchant_name, role) = {
            let c = self.lock();
            let row = c
                .query_row(
                    "SELECT u.id, u.name, u.password_hash, m.id, m.name, mb.role
                     FROM users u
                     JOIN memberships mb ON mb.user_id = u.id
                     JOIN merchants m ON m.id = mb.merchant_id
                     WHERE u.email = ?1
                     LIMIT 1",
                    params![email],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, String>(3)?,
                            r.get::<_, String>(4)?,
                            r.get::<_, String>(5)?,
                        ))
                    },
                )
                .optional()?;
            match row {
                Some(r) => r,
                None => return Err(CoreError::Unauthorized("Invalid email or password".into())),
            }
        };

        if !verify_password(password, &hash) {
            return Err(CoreError::Unauthorized("Invalid email or password".into()));
        }

        let token = random_token_hex(32);
        let now = Utc::now().to_rfc3339();
        let expires = (Utc::now() + Duration::days(30)).to_rfc3339();
        self.lock().execute(
            "INSERT INTO sessions (token_hash, user_id, merchant_id, expires_at, created_at)
             VALUES (?1,?2,?3,?4,?5)",
            params![sha256_hex(&token), user_id, merchant_id, expires, now],
        )?;

        Ok(Session {
            user: User {
                id: user_id,
                email,
                name,
            },
            workspaces: vec![Workspace {
                merchant_id,
                merchant_name,
                role,
            }],
            token: Some(token),
        })
    }

    pub fn logout(&self, token: &str) -> CoreResult<()> {
        self.lock().execute(
            "DELETE FROM sessions WHERE token_hash = ?1",
            params![sha256_hex(token)],
        )?;
        Ok(())
    }

    pub fn logout_all(&self, token: &str) -> CoreResult<()> {
        let ctx = self.require_session(token)?;
        self.lock()
            .execute("DELETE FROM sessions WHERE user_id = ?1", params![ctx.user_id])?;
        Ok(())
    }

    fn require_session(&self, token: &str) -> CoreResult<SessionCtx> {
        if token.trim().is_empty() {
            return Err(CoreError::Unauthorized("Sign in required".into()));
        }
        let c = self.lock();
        let row = c
            .query_row(
                "SELECT s.user_id, s.merchant_id, mb.role, s.expires_at
                 FROM sessions s
                 JOIN memberships mb ON mb.user_id = s.user_id AND mb.merchant_id = s.merchant_id
                 WHERE s.token_hash = ?1",
                params![sha256_hex(token)],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()?;
        let Some((user_id, merchant_id, role, expires_at)) = row else {
            return Err(CoreError::Unauthorized("Sign in required".into()));
        };
        if let Ok(exp) = DateTime::parse_from_rfc3339(&expires_at) {
            if exp < Utc::now() {
                let _ = c.execute(
                    "DELETE FROM sessions WHERE token_hash = ?1",
                    params![sha256_hex(token)],
                );
                return Err(CoreError::Unauthorized("Session expired".into()));
            }
        }
        Ok(SessionCtx {
            user_id,
            merchant_id,
            role,
        })
    }

    pub fn me(&self, token: &str) -> CoreResult<Session> {
        let ctx = self.require_session(token)?;
        let c = self.lock();
        let user = c.query_row(
            "SELECT id, email, name FROM users WHERE id = ?1",
            params![ctx.user_id],
            |r| {
                Ok(User {
                    id: r.get(0)?,
                    email: r.get(1)?,
                    name: r.get(2)?,
                })
            },
        )?;
        let merchant_name: String = c.query_row(
            "SELECT name FROM merchants WHERE id = ?1",
            params![ctx.merchant_id],
            |r| r.get(0),
        )?;
        Ok(Session {
            user,
            workspaces: vec![Workspace {
                merchant_id: ctx.merchant_id,
                merchant_name,
                role: ctx.role,
            }],
            token: None,
        })
    }

    // ---- merchant

    pub fn get_merchant(&self, token: &str) -> CoreResult<(Merchant, String)> {
        let ctx = self.require_session(token)?;
        let c = self.lock();
        let m = c.query_row(
            "SELECT id, name, description, email, default_currency FROM merchants WHERE id = ?1",
            params![ctx.merchant_id],
            |r| {
                Ok(Merchant {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    email: r.get(3)?,
                    default_currency: r.get(4)?,
                })
            },
        )?;
        Ok((m, ctx.role))
    }

    pub fn update_merchant(
        &self,
        token: &str,
        name: &str,
        description: &str,
        email: &str,
        default_currency: &str,
    ) -> CoreResult<Merchant> {
        let ctx = self.require_session(token)?;
        let name = name.trim();
        if name.is_empty() || name.len() > 255 {
            return Err(CoreError::Validation("invalid workspace name".into()));
        }
        if description.len() > 2000 {
            return Err(CoreError::Validation("description too long".into()));
        }
        let clean_email = if email.trim().is_empty() {
            String::new()
        } else {
            validate_email(email)?
        };
        let cur = default_currency.trim().to_ascii_uppercase();
        if !SUPPORTED_CURRENCIES.contains(&cur.as_str()) {
            return Err(CoreError::Validation(format!("unsupported currency: {cur}")));
        }
        self.lock().execute(
            "UPDATE merchants SET name = ?1, description = ?2, email = ?3, default_currency = ?4
             WHERE id = ?5",
            params![name, description.trim(), clean_email, cur, ctx.merchant_id],
        )?;
        Ok(Merchant {
            id: ctx.merchant_id,
            name: name.to_string(),
            description: description.trim().to_string(),
            email: clean_email,
            default_currency: cur,
        })
    }

    // ---- wallet (view-only UFVK)

    pub fn get_wallet(&self, token: &str) -> CoreResult<Option<Wallet>> {
        let ctx = self.require_session(token)?;
        let c = self.lock();
        c.query_row(
            "SELECT id, provider, network, status, last_sync_height, last_sync_at, chain_tip,
                    birthday_height, key_fingerprint, created_at
             FROM wallets WHERE merchant_id = ?1",
            params![ctx.merchant_id],
            |r| {
                Ok(Wallet {
                    id: r.get(0)?,
                    provider: r.get(1)?,
                    network: r.get(2)?,
                    status: r.get(3)?,
                    last_sync_height: r.get(4)?,
                    last_sync_at: r.get(5)?,
                    chain_tip: r.get(6)?,
                    birthday_height: r.get(7)?,
                    key_fingerprint: r.get(8)?,
                    created_at: r.get(9)?,
                })
            },
        )
        .optional()
        .map_err(CoreError::from)
    }

    pub fn connect_wallet(
        &self,
        token: &str,
        ufvk: &str,
        consent: bool,
        birthday_height: Option<u64>,
    ) -> CoreResult<Wallet> {
        let ctx = self.require_session(token)?;
        if !consent {
            return Err(CoreError::Validation(
                "Consent is required to register a view-only key".into(),
            ));
        }
        let cfg = self.load_config()?;
        let valid_key = validate_ufvk(ufvk, &cfg.network)?;
        let fp = ufvk_fingerprint(&valid_key);
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let status = "synced";
        self.lock().execute(
            "INSERT INTO wallets (id, merchant_id, provider, network, status, birthday_height,
                                  key_fingerprint, last_sync_height, chain_tip, last_sync_at, created_at)
             VALUES (?1,?2,'ufvk-local-validated',?3,?4,?5,?6,?7,?7,?8,?8)
             ON CONFLICT(merchant_id) DO UPDATE SET
               network = excluded.network,
               status = excluded.status,
               birthday_height = excluded.birthday_height,
               key_fingerprint = excluded.key_fingerprint,
               last_sync_at = excluded.last_sync_at",
            params![id, ctx.merchant_id, cfg.network, status, birthday_height, fp, birthday_height, now],
        )?;
        self.get_wallet(token)?
            .ok_or_else(|| CoreError::Internal("wallet missing after connect".into()))
    }

    pub fn disconnect_wallet(&self, token: &str) -> CoreResult<()> {
        let ctx = self.require_session(token)?;
        self.lock().execute(
            "UPDATE wallets SET status = 'disconnected' WHERE merchant_id = ?1",
            params![ctx.merchant_id],
        )?;
        Ok(())
    }

    // ---- products

    pub fn list_products(
        &self,
        token: &str,
        query: Option<&str>,
        active: Option<bool>,
    ) -> CoreResult<ListResponse<Product>> {
        let ctx = self.require_session(token)?;
        let c = self.lock();
        let mut st = c.prepare(
            "SELECT id, name, description, price, currency, image_url, is_active, created_at, updated_at
             FROM products WHERE merchant_id = ?1 ORDER BY updated_at DESC",
        )?;
        let q = query.unwrap_or("").trim().to_ascii_lowercase();
        let items: Vec<Product> = st
            .query_map(params![ctx.merchant_id], |r| {
                Ok(Product {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    price: r.get(3)?,
                    currency: r.get(4)?,
                    image_url: r.get(5)?,
                    is_active: r.get::<_, i64>(6)? != 0,
                    created_at: r.get(7)?,
                    updated_at: r.get(8)?,
                })
            })?
            .filter_map(Result::ok)
            .filter(|p| {
                (q.is_empty() || p.name.to_ascii_lowercase().contains(&q))
                    && active.map(|a| p.is_active == a).unwrap_or(true)
            })
            .collect();
        let total = items.len();
        Ok(ListResponse { items, total })
    }

    pub fn get_product(&self, token: &str, id: &str) -> CoreResult<Product> {
        let ctx = self.require_session(token)?;
        self.lock()
            .query_row(
                "SELECT id, name, description, price, currency, image_url, is_active, created_at, updated_at
                 FROM products WHERE id = ?1 AND merchant_id = ?2",
                params![id, ctx.merchant_id],
                |r| {
                    Ok(Product {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        description: r.get(2)?,
                        price: r.get(3)?,
                        currency: r.get(4)?,
                        image_url: r.get(5)?,
                        is_active: r.get::<_, i64>(6)? != 0,
                        created_at: r.get(7)?,
                        updated_at: r.get(8)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| CoreError::NotFound("Product not found".into()))
    }

    pub fn create_product(
        &self,
        token: &str,
        name: &str,
        description: &str,
        price: &str,
        currency: &str,
        image_url: Option<&str>,
    ) -> CoreResult<Product> {
        let ctx = self.require_session(token)?;
        let name = name.trim();
        if name.is_empty() || name.len() > 255 {
            return Err(CoreError::Validation("invalid product name".into()));
        }
        let price = normalize_fiat_price(price)?;
        let cur = currency.trim().to_ascii_uppercase();
        if !SUPPORTED_CURRENCIES.contains(&cur.as_str()) {
            return Err(CoreError::Validation(format!("unsupported currency: {cur}")));
        }
        let img = image_url
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| {
                if !s.starts_with("https://") {
                    return Err(CoreError::Validation("image URL must use https://".into()));
                }
                Ok(s.to_string())
            })
            .transpose()?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        self.lock().execute(
            "INSERT INTO products (id, merchant_id, name, description, price, currency, image_url, is_active, created_at, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,1,?8,?8)",
            params![id, ctx.merchant_id, name, description.trim(), price, cur, img, now],
        )?;
        Ok(Product {
            id,
            name: name.to_string(),
            description: description.trim().to_string(),
            price,
            currency: cur,
            image_url: img,
            is_active: true,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_product(
        &self,
        token: &str,
        id: &str,
        name: Option<&str>,
        description: Option<&str>,
        price: Option<&str>,
        currency: Option<&str>,
        image_url: Option<&str>,
        is_active: Option<bool>,
    ) -> CoreResult<Product> {
        let existing = self.get_product(token, id)?;
        let ctx = self.require_session(token)?;
        let name = name.unwrap_or(&existing.name).trim();
        if name.is_empty() || name.len() > 255 {
            return Err(CoreError::Validation("invalid product name".into()));
        }
        let description = description.unwrap_or(&existing.description).trim();
        let price = match price {
            Some(p) => normalize_fiat_price(p)?,
            None => existing.price.clone(),
        };
        let cur = currency
            .unwrap_or(&existing.currency)
            .trim()
            .to_ascii_uppercase();
        if !SUPPORTED_CURRENCIES.contains(&cur.as_str()) {
            return Err(CoreError::Validation(format!("unsupported currency: {cur}")));
        }
        let img = match image_url {
            Some(s) if s.trim().is_empty() => None,
            Some(s) => {
                if !s.trim().starts_with("https://") {
                    return Err(CoreError::Validation("image URL must use https://".into()));
                }
                Some(s.trim().to_string())
            }
            None => existing.image_url.clone(),
        };
        let active = is_active.unwrap_or(existing.is_active);
        let now = Utc::now().to_rfc3339();
        self.lock().execute(
            "UPDATE products SET name=?1, description=?2, price=?3, currency=?4, image_url=?5, is_active=?6, updated_at=?7
             WHERE id=?8 AND merchant_id=?9",
            params![name, description, price, cur, img, if active { 1 } else { 0 }, now, id, ctx.merchant_id],
        )?;
        Ok(Product {
            id: existing.id,
            name: name.to_string(),
            description: description.to_string(),
            price,
            currency: cur,
            image_url: img,
            is_active: active,
            created_at: existing.created_at,
            updated_at: now,
        })
    }

    pub fn deactivate_product(&self, token: &str, id: &str) -> CoreResult<()> {
        let _ = self.update_product(token, id, None, None, None, None, None, Some(false))?;
        Ok(())
    }

    // ---- invoices & payment state machine

    pub fn create_invoice(
        &self,
        token: &str,
        inputs: &[InvoiceItemInput],
        currency: Option<&str>,
        external_reference: Option<&str>,
        note: Option<&str>,
        idempotency_key: Option<&str>,
        rate_override: Option<(String, String)>,
    ) -> CoreResult<Invoice> {
        let ctx = self.require_session(token)?;
        let (merchant, _) = self.get_merchant(token)?;
        let cfg = self.load_config()?;

        if let Some(idem) = idempotency_key.filter(|s| !s.trim().is_empty()) {
            let existing: Option<String> = self
                .lock()
                .query_row(
                    "SELECT id FROM invoices WHERE merchant_id = ?1 AND idempotency_key = ?2",
                    params![ctx.merchant_id, idem.trim()],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(inv_id) = existing {
                return self.get_invoice(token, &inv_id);
            }
        }

        if inputs.is_empty() {
            return Err(CoreError::Validation(
                "Invoice requires at least one line item".into(),
            ));
        }
        let inv_currency = currency
            .unwrap_or(&merchant.default_currency)
            .trim()
            .to_ascii_uppercase();
        if !SUPPORTED_CURRENCIES.contains(&inv_currency.as_str()) {
            return Err(CoreError::Validation(format!(
                "unsupported currency: {inv_currency}"
            )));
        }

        let mut items = Vec::with_capacity(inputs.len());
        let mut total_minor = 0_i128;
        for item in inputs {
            if item.quantity == 0 || item.quantity > 10_000 {
                return Err(CoreError::Validation("invalid item quantity".into()));
            }
            let (pid, pname, unit_price) = if let Some(product_id) = item
                .product_id
                .as_deref()
                .filter(|s| !s.trim().is_empty())
            {
                let p = self.get_product(token, product_id)?;
                if !p.currency.eq_ignore_ascii_case(&inv_currency) {
                    return Err(CoreError::Validation(format!(
                        "Product '{}' is priced in {}, expected {}",
                        p.name, p.currency, inv_currency
                    )));
                }
                (Some(p.id), p.name, p.price)
            } else {
                let n = item.name.as_deref().unwrap_or("").trim();
                if n.is_empty() {
                    return Err(CoreError::Validation("item name is required".into()));
                }
                let pr = item
                    .unit_price
                    .as_deref()
                    .ok_or_else(|| CoreError::Validation("unit price is required".into()))?;
                (None, n.to_string(), normalize_fiat_price(pr)?)
            };
            let lt = line_total(&unit_price, item.quantity)?;
            total_minor += parse_scaled(&lt, 2)?;
            items.push(InvoiceItem {
                product_id: pid,
                product_name: pname,
                unit_price,
                quantity: item.quantity,
                total_price: lt,
            });
        }

        let total_fiat = format_scaled(total_minor, 2);
        let (rate_val, rate_src) = match rate_override {
            Some(pair) => pair,
            None => derive_fallback_rate(&inv_currency, &cfg.fixed_rate_kzt_per_zec)?,
        };
        let amount_zatoshi = fiat_to_zatoshi_ceil(&total_fiat, &rate_val)?;

        let id = Uuid::new_v4().to_string();
        let public_token = random_token_hex(16);
        let receiving_address = local_preview_address(&cfg.network, &id);
        let memo_text = external_reference
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&id[..8]);
        let payment_uri = PaymentRequest {
            address: receiving_address.clone(),
            zatoshis: amount_zatoshi as u64,
            memo: format!("inv:{memo_text}").into_bytes(),
            message: format!("{} ({total_fiat} {inv_currency})", merchant.name),
        }
        .uri()?;

        let now = Utc::now();
        let expires_at = now + Duration::minutes(cfg.invoice_ttl_minutes.max(1) as i64);
        let now_s = now.to_rfc3339();
        let exp_s = expires_at.to_rfc3339();
        let ext_ref = external_reference
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let clean_note = note.unwrap_or("").trim().to_string();
        let clean_idem = idempotency_key
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        {
            let c = self.lock();
            c.execute(
                "INSERT INTO invoices (
                   id, merchant_id, public_token, idempotency_key, external_reference, note,
                   currency, total_fiat, exchange_rate, exchange_rate_source, amount_zatoshi,
                   received_zatoshi, receiving_address, payment_uri, network, status,
                   confirmations, expires_at, paid_at, created_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,0,?12,?13,?14,?15,0,?16,NULL,?17)",
                params![
                    id,
                    ctx.merchant_id,
                    public_token,
                    clean_idem,
                    ext_ref,
                    clean_note,
                    inv_currency,
                    total_fiat,
                    rate_val,
                    rate_src,
                    amount_zatoshi,
                    receiving_address,
                    payment_uri,
                    cfg.network,
                    STATUS_PENDING,
                    exp_s,
                    now_s,
                ],
            )?;
            for item in &items {
                c.execute(
                    "INSERT INTO invoice_items (id, invoice_id, product_id, product_name, unit_price, quantity, total_price)
                     VALUES (?1,?2,?3,?4,?5,?6,?7)",
                    params![
                        Uuid::new_v4().to_string(),
                        id,
                        item.product_id,
                        item.product_name,
                        item.unit_price,
                        item.quantity,
                        item.total_price,
                    ],
                )?;
            }
        }

        Ok(Invoice {
            id: id.clone(),
            checkout_url: format!("http://127.0.0.1/checkout/{public_token}"),
            public_token,
            external_reference: ext_ref,
            note: clean_note,
            currency: inv_currency,
            total_fiat,
            exchange_rate: rate_val,
            exchange_rate_source: rate_src,
            amount_zatoshi,
            amount_zec: format_zec(amount_zatoshi),
            received_zatoshi: 0,
            received_zec: "0".into(),
            receiving_address,
            payment_uri,
            network: cfg.network,
            status: STATUS_PENDING.into(),
            expires_at: exp_s,
            paid_at: None,
            created_at: now_s,
            confirmations: 0,
            items,
        })
    }

    fn load_items_for_invoice(c: &Connection, invoice_id: &str) -> CoreResult<Vec<InvoiceItem>> {
        let mut st = c.prepare(
            "SELECT product_id, product_name, unit_price, quantity, total_price
             FROM invoice_items WHERE invoice_id = ?1",
        )?;
        let rows = st
            .query_map(params![invoice_id], |r| {
                Ok(InvoiceItem {
                    product_id: r.get(0)?,
                    product_name: r.get(1)?,
                    unit_price: r.get(2)?,
                    quantity: r.get(3)?,
                    total_price: r.get(4)?,
                })
            })?
            .filter_map(Result::ok)
            .collect();
        Ok(rows)
    }

    fn invoice_from_row(c: &Connection, r: &rusqlite::Row) -> rusqlite::Result<Invoice> {
        let id: String = r.get(0)?;
        let public_token: String = r.get(1)?;
        let amount_zatoshi: i64 = r.get(8)?;
        let received_zatoshi: i64 = r.get(9)?;
        let items = Self::load_items_for_invoice(c, &id).unwrap_or_default();
        Ok(Invoice {
            id,
            checkout_url: format!("http://127.0.0.1/checkout/{public_token}"),
            public_token,
            external_reference: r.get(2)?,
            note: r.get(3)?,
            currency: r.get(4)?,
            total_fiat: r.get(5)?,
            exchange_rate: r.get(6)?,
            exchange_rate_source: r.get(7)?,
            amount_zatoshi,
            amount_zec: format_zec(amount_zatoshi),
            received_zatoshi,
            received_zec: format_zec(received_zatoshi),
            receiving_address: r.get(10)?,
            payment_uri: r.get(11)?,
            network: r.get(12)?,
            status: r.get(13)?,
            confirmations: r.get(14)?,
            expires_at: r.get(15)?,
            paid_at: r.get(16)?,
            created_at: r.get(17)?,
            items,
        })
    }

    const INV_COLS: &'static str = "id, public_token, external_reference, note, currency, total_fiat,
        exchange_rate, exchange_rate_source, amount_zatoshi, received_zatoshi, receiving_address,
        payment_uri, network, status, confirmations, expires_at, paid_at, created_at";

    fn refresh_invoice_state_locked(c: &Connection, invoice_id: &str) -> CoreResult<()> {
        let row = c
            .query_row(
                "SELECT status, amount_zatoshi, expires_at, paid_at FROM invoices WHERE id = ?1",
                params![invoice_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, Option<String>>(3)?,
                    ))
                },
            )
            .optional()?;
        let Some((status, amount_zatoshi, expires_s, existing_paid_at)) = row else {
            return Ok(());
        };
        let expires_at = DateTime::parse_from_rfc3339(&expires_s)
            .map(|d| d.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());

        let mut st = c.prepare(
            "SELECT amount_zatoshi, status, detected_at, confirmations
             FROM payments WHERE invoice_id = ?1",
        )?;
        let mut items = Vec::new();
        let mut max_conf = 0_i64;
        let mapped = st.query_map(params![invoice_id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
            ))
        })?;
        for row in mapped.flatten() {
            let dt = DateTime::parse_from_rfc3339(&row.2)
                .map(|d| d.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());
            if row.1 != payment::PAY_REMOVED && row.3 > max_conf {
                max_conf = row.3;
            }
            items.push(PaymentItem {
                zatoshi: row.0,
                status: row.1,
                detected_at: dt,
            });
        }
        let res = payment::evaluate(&EvalInput {
            current_status: status,
            amount_zatoshi,
            expires_at,
            payments: items,
            now: Utc::now(),
            late_grace: Duration::minutes(2),
        });
        let paid_at = if res.paid {
            existing_paid_at.or_else(|| Some(Utc::now().to_rfc3339()))
        } else {
            None
        };
        c.execute(
            "UPDATE invoices SET status = ?1, received_zatoshi = ?2, confirmations = ?3, paid_at = ?4
             WHERE id = ?5",
            params![res.status, res.received_zatoshi, max_conf, paid_at, invoice_id],
        )?;
        Ok(())
    }

    pub fn list_invoices(
        &self,
        token: &str,
        status_filter: Option<&str>,
    ) -> CoreResult<ListResponse<Invoice>> {
        let ctx = self.require_session(token)?;
        let c = self.lock();
        let ids: Vec<String> = c
            .prepare("SELECT id FROM invoices WHERE merchant_id = ?1")?
            .query_map(params![ctx.merchant_id], |r| r.get(0))?
            .filter_map(Result::ok)
            .collect();
        for id in &ids {
            let _ = Self::refresh_invoice_state_locked(&c, id);
        }
        let mut st = c.prepare(&format!(
            "SELECT {} FROM invoices WHERE merchant_id = ?1 ORDER BY created_at DESC",
            Self::INV_COLS
        ))?;
        let st_filter = status_filter.unwrap_or("").trim();
        let items: Vec<Invoice> = st
            .query_map(params![ctx.merchant_id], |r| Self::invoice_from_row(&c, r))?
            .filter_map(Result::ok)
            .filter(|inv| st_filter.is_empty() || inv.status == st_filter)
            .collect();
        let total = items.len();
        Ok(ListResponse { items, total })
    }

    pub fn get_invoice(&self, token: &str, id: &str) -> CoreResult<Invoice> {
        let ctx = self.require_session(token)?;
        let c = self.lock();
        let _ = Self::refresh_invoice_state_locked(&c, id);
        c.query_row(
            &format!(
                "SELECT {} FROM invoices WHERE id = ?1 AND merchant_id = ?2",
                Self::INV_COLS
            ),
            params![id, ctx.merchant_id],
            |r| Self::invoice_from_row(&c, r),
        )
        .optional()?
        .ok_or_else(|| CoreError::NotFound("Invoice not found".into()))
    }

    pub fn get_public_checkout(&self, public_token: &str) -> CoreResult<PublicInvoice> {
        let cfg = self.load_config()?;
        let c = self.lock();
        let pair = c
            .query_row(
                "SELECT id, merchant_id FROM invoices WHERE public_token = ?1",
                params![public_token],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?;
        let Some((inv_id, merchant_id)) = pair else {
            return Err(CoreError::NotFound("Checkout link not found".into()));
        };
        let _ = Self::refresh_invoice_state_locked(&c, &inv_id);
        let inv = c.query_row(
            &format!("SELECT {} FROM invoices WHERE id = ?1", Self::INV_COLS),
            params![inv_id],
            |r| Self::invoice_from_row(&c, r),
        )?;
        let merchant_name: String = c.query_row(
            "SELECT name FROM merchants WHERE id = ?1",
            params![merchant_id],
            |r| r.get(0),
        )?;
        Ok(PublicInvoice {
            invoice_id: inv.id,
            token: inv.public_token,
            merchant_name,
            status: inv.status,
            currency: inv.currency,
            total_fiat: inv.total_fiat,
            amount_zec: inv.amount_zec,
            amount_zatoshi: inv.amount_zatoshi,
            received_zec: inv.received_zec,
            confirmations: inv.confirmations,
            required_confirmations: cfg.required_confirmations as i64,
            receiving_address: inv.receiving_address,
            payment_uri: inv.payment_uri,
            network: inv.network,
            note: inv.note,
            expires_at: inv.expires_at,
            paid_at: inv.paid_at,
            items: inv.items,
        })
    }

    pub fn cancel_invoice(&self, token: &str, id: &str) -> CoreResult<Invoice> {
        let inv = self.get_invoice(token, id)?;
        if inv.status == STATUS_PAID || inv.status == STATUS_CANCELLED || inv.status == STATUS_EXPIRED {
            return Err(CoreError::Conflict(format!(
                "Cannot cancel an invoice in status '{}'",
                inv.status
            )));
        }
        let ctx = self.require_session(token)?;
        self.lock().execute(
            "UPDATE invoices SET status = ?1 WHERE id = ?2 AND merchant_id = ?3",
            params![STATUS_CANCELLED, id, ctx.merchant_id],
        )?;
        self.get_invoice(token, id)
    }

    /// Records a payment event for a local invoice and re-evaluates the state machine.
    pub fn record_payment(
        &self,
        token: &str,
        invoice_id: &str,
        amount_zatoshi: i64,
        confirmations: i64,
        pool: &str,
    ) -> CoreResult<Invoice> {
        let ctx = self.require_session(token)?;
        if amount_zatoshi <= 0 {
            return Err(CoreError::Validation("payment amount must be positive".into()));
        }
        let cfg = self.load_config()?;
        let status = payment::payment_status(
            false,
            if confirmations > 0 { 1 } else { 0 },
            confirmations,
            cfg.required_confirmations as i64,
        );
        let txid = random_token_hex(32);
        let now = Utc::now().to_rfc3339();
        {
            let c = self.lock();
            let exists: bool = c.query_row(
                "SELECT EXISTS(SELECT 1 FROM invoices WHERE id = ?1 AND merchant_id = ?2)",
                params![invoice_id, ctx.merchant_id],
                |r| r.get(0),
            )?;
            if !exists {
                return Err(CoreError::NotFound("Invoice not found".into()));
            }
            c.execute(
                "INSERT INTO payments (id, merchant_id, invoice_id, transaction_id, pool, amount_zatoshi, block_height, confirmations, status, detected_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
                params![
                    Uuid::new_v4().to_string(),
                    ctx.merchant_id,
                    invoice_id,
                    txid,
                    pool,
                    amount_zatoshi,
                    if confirmations > 0 { 2_900_000_i64 } else { 0_i64 },
                    confirmations,
                    status,
                    now,
                ],
            )?;
            Self::refresh_invoice_state_locked(&c, invoice_id)?;
        }
        self.get_invoice(token, invoice_id)
    }

    pub fn list_payments(&self, token: &str) -> CoreResult<ListResponse<PaymentRow>> {
        let ctx = self.require_session(token)?;
        let c = self.lock();
        let mut st = c.prepare(
            "SELECT id, invoice_id, transaction_id, pool, amount_zatoshi, confirmations, block_height, status, detected_at
             FROM payments WHERE merchant_id = ?1 ORDER BY detected_at DESC LIMIT 100",
        )?;
        let items: Vec<PaymentRow> = st
            .query_map(params![ctx.merchant_id], |r| {
                let zat: i64 = r.get(4)?;
                Ok(PaymentRow {
                    id: r.get(0)?,
                    invoice_id: r.get(1)?,
                    transaction_id: r.get(2)?,
                    pool: r.get(3)?,
                    amount_zatoshi: zat,
                    amount_zec: format_zec(zat),
                    confirmations: r.get(5)?,
                    block_height: r.get(6)?,
                    status: r.get(7)?,
                    detected_at: r.get(8)?,
                })
            })?
            .filter_map(Result::ok)
            .collect();
        let total = items.len();
        Ok(ListResponse { items, total })
    }

    // ---- dashboard

    pub fn dashboard_summary(&self, token: &str) -> CoreResult<(Summary, Option<Wallet>)> {
        let (merchant, _) = self.get_merchant(token)?;
        let wallet = self.get_wallet(token)?;
        let invoices = self.list_invoices(token, None)?;
        let mut paid_invoices = 0_i64;
        let mut pending_invoices = 0_i64;
        let mut review_required = 0_i64;
        let mut total_sales_minor = 0_i128;
        let mut total_received_zatoshi = 0_i64;
        for inv in &invoices.items {
            total_received_zatoshi += inv.received_zatoshi;
            match inv.status.as_str() {
                STATUS_PAID | "overpaid" => {
                    paid_invoices += 1;
                    if inv.currency == merchant.default_currency {
                        total_sales_minor += parse_scaled(&inv.total_fiat, 2).unwrap_or(0);
                    }
                }
                STATUS_PENDING | "detected" | "confirming" | "underpaid" => {
                    pending_invoices += 1;
                }
                STATUS_REVIEW_REQUIRED => {
                    review_required += 1;
                }
                STATUS_EXPIRED | STATUS_CANCELLED => {}
                _ => {}
            }
        }
        Ok((
            Summary {
                currency: merchant.default_currency,
                total_invoices: invoices.total as i64,
                paid_invoices,
                pending_invoices,
                total_sales_fiat: format_scaled(total_sales_minor, 2),
                total_received_zec: format_zec(total_received_zatoshi),
                review_required,
            },
            wallet,
        ))
    }

    // ---- integrations: API keys & webhooks

    pub fn list_api_keys(&self, token: &str) -> CoreResult<ListResponse<ApiKey>> {
        let ctx = self.require_session(token)?;
        let c = self.lock();
        let mut st = c.prepare(
            "SELECT id, name, key_prefix, scopes, created_at, last_used_at, revoked_at
             FROM api_keys WHERE merchant_id = ?1 ORDER BY created_at DESC",
        )?;
        let items: Vec<ApiKey> = st
            .query_map(params![ctx.merchant_id], |r| {
                let scopes_s: String = r.get(3)?;
                Ok(ApiKey {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    key_prefix: r.get(2)?,
                    scopes: serde_json::from_str(&scopes_s).unwrap_or_default(),
                    created_at: r.get(4)?,
                    last_used_at: r.get(5)?,
                    revoked_at: r.get(6)?,
                })
            })?
            .filter_map(Result::ok)
            .collect();
        let total = items.len();
        Ok(ListResponse { items, total })
    }

    pub fn create_api_key(&self, token: &str, name: &str) -> CoreResult<CreatedApiKey> {
        let ctx = self.require_session(token)?;
        let name = name.trim();
        if name.is_empty() || name.len() > 100 {
            return Err(CoreError::Validation("API key name is required".into()));
        }
        let raw_key = format!("zck_{}", random_token_hex(24));
        let prefix = raw_key[..12].to_string();
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let scopes = vec![
            "invoices:read".to_string(),
            "invoices:write".to_string(),
            "products:read".to_string(),
        ];
        self.lock().execute(
            "INSERT INTO api_keys (id, merchant_id, name, key_prefix, key_hash, scopes, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![
                id,
                ctx.merchant_id,
                name,
                prefix,
                sha256_hex(&raw_key),
                serde_json::to_string(&scopes)?,
                now
            ],
        )?;
        Ok(CreatedApiKey {
            api_key: ApiKey {
                id,
                name: name.to_string(),
                key_prefix: prefix,
                scopes,
                created_at: now,
                last_used_at: None,
                revoked_at: None,
            },
            key: raw_key,
        })
    }

    pub fn revoke_api_key(&self, token: &str, id: &str) -> CoreResult<()> {
        let ctx = self.require_session(token)?;
        let now = Utc::now().to_rfc3339();
        self.lock().execute(
            "UPDATE api_keys SET revoked_at = ?1 WHERE id = ?2 AND merchant_id = ?3",
            params![now, id, ctx.merchant_id],
        )?;
        Ok(())
    }

    pub fn list_webhooks(&self, token: &str) -> CoreResult<ListResponse<Webhook>> {
        let ctx = self.require_session(token)?;
        let c = self.lock();
        let mut st = c.prepare(
            "SELECT id, url, subscribed_events, is_active, created_at
             FROM webhooks WHERE merchant_id = ?1 ORDER BY created_at DESC",
        )?;
        let items: Vec<Webhook> = st
            .query_map(params![ctx.merchant_id], |r| {
                let events_s: String = r.get(2)?;
                Ok(Webhook {
                    id: r.get(0)?,
                    url: r.get(1)?,
                    subscribed_events: serde_json::from_str(&events_s).unwrap_or_default(),
                    is_active: r.get::<_, i64>(3)? != 0,
                    created_at: r.get(4)?,
                })
            })?
            .filter_map(Result::ok)
            .collect();
        let total = items.len();
        Ok(ListResponse { items, total })
    }

    pub fn create_webhook(
        &self,
        token: &str,
        url_s: &str,
        events: &[String],
    ) -> CoreResult<CreatedWebhook> {
        let ctx = self.require_session(token)?;
        let parsed = url::Url::parse(url_s.trim())
            .map_err(|_| CoreError::Validation("invalid webhook URL".into()))?;
        if parsed.scheme() != "https" {
            return Err(CoreError::Validation("Webhook URL must use https://".into()));
        }
        let host = parsed.host_str().unwrap_or("");
        if host == "localhost" || host == "127.0.0.1" || host == "::1" || host.starts_with("10.") {
            return Err(CoreError::Validation(
                "Private and loopback webhook targets are refused (SSRF protection)".into(),
            ));
        }
        let chosen = if events.is_empty() {
            vec![
                "invoice.paid".to_string(),
                "invoice.underpaid".to_string(),
                "invoice.overpaid".to_string(),
                "invoice.expired".to_string(),
            ]
        } else {
            events.to_vec()
        };
        let secret = format!("whsec_{}", random_token_hex(24));
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        self.lock().execute(
            "INSERT INTO webhooks (id, merchant_id, url, secret_hash, subscribed_events, is_active, created_at)
             VALUES (?1,?2,?3,?4,?5,1,?6)",
            params![
                id,
                ctx.merchant_id,
                parsed.as_str(),
                sha256_hex(&secret),
                serde_json::to_string(&chosen)?,
                now
            ],
        )?;
        Ok(CreatedWebhook {
            webhook: Webhook {
                id,
                url: parsed.to_string(),
                subscribed_events: chosen,
                is_active: true,
                created_at: now,
            },
            secret,
        })
    }

    pub fn delete_webhook(&self, token: &str, id: &str) -> CoreResult<()> {
        let ctx = self.require_session(token)?;
        self.lock().execute(
            "DELETE FROM webhooks WHERE id = ?1 AND merchant_id = ?2",
            params![id, ctx.merchant_id],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_merchant_lifecycle_works() {
        let store = Store::open_in_memory().unwrap();
        let session = store
            .register("alice@example.com", "strong-pass-123", "Alice", "Almaty Coffee")
            .unwrap();
        let token = session.token.unwrap();

        let prod = store
            .create_product(&token, "Cappuccino", "Single origin", "1500", "KZT", None)
            .unwrap();
        assert_eq!(prod.price, "1500.00");

        let inv = store
            .create_invoice(
                &token,
                &[InvoiceItemInput {
                    product_id: Some(prod.id.clone()),
                    name: None,
                    unit_price: None,
                    quantity: 2,
                }],
                Some("KZT"),
                Some("ORD-1"),
                Some("Window seat"),
                Some("idem-1"),
                Some(("30000".into(), "test".into())),
            )
            .unwrap();
        assert_eq!(inv.total_fiat, "3000.00");
        assert_eq!(inv.amount_zatoshi, 10_000_000);
        assert_eq!(inv.amount_zec, "0.1");
        assert!(inv.payment_uri.starts_with("zcash:"));

        // Idempotent retry returns the same invoice
        let retry = store
            .create_invoice(
                &token,
                &[InvoiceItemInput {
                    product_id: Some(prod.id),
                    name: None,
                    unit_price: None,
                    quantity: 2,
                }],
                Some("KZT"),
                Some("ORD-1"),
                None,
                Some("idem-1"),
                None,
            )
            .unwrap();
        assert_eq!(retry.id, inv.id);

        // Partial then completing payment transitions pending -> underpaid -> paid
        let inv2 = store.record_payment(&token, &inv.id, 4_000_000, 1, "orchard").unwrap();
        assert_eq!(inv2.status, "underpaid");
        let inv3 = store.record_payment(&token, &inv.id, 6_000_000, 2, "orchard").unwrap();
        assert_eq!(inv3.status, "paid");

        let (summary, _) = store.dashboard_summary(&token).unwrap();
        assert_eq!(summary.paid_invoices, 1);
        assert_eq!(summary.total_sales_fiat, "3000.00");
        assert_eq!(summary.total_received_zec, "0.1");
    }

    #[test]
    fn api_key_and_webhook_ssrf_guard() {
        let store = Store::open_in_memory().unwrap();
        let tok = store
            .register("bob@example.com", "strong-pass-456", "Bob", "Tea House")
            .unwrap()
            .token
            .unwrap();
        let k = store.create_api_key(&tok, "POS Terminal").unwrap();
        assert!(k.key.starts_with("zck_"));
        assert!(store.create_webhook(&tok, "http://127.0.0.1/hook", &[]).is_err());
        assert!(store.create_webhook(&tok, "https://127.0.0.1/hook", &[]).is_err());
        let wh = store.create_webhook(&tok, "https://merchant.example/hooks/zec", &[]).unwrap();
        assert!(wh.secret.starts_with("whsec_"));
    }
}
