-- +goose Up
-- +goose StatementBegin
CREATE TABLE users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email         VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name          VARCHAR(255) NOT NULL,
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE merchants (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name             VARCHAR(255) NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    email            VARCHAR(255) NOT NULL,
    default_currency VARCHAR(3) NOT NULL DEFAULT 'KZT',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE merchant_members (
    merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role        VARCHAR(32) NOT NULL CHECK (role IN ('owner','admin','manager','cashier','viewer')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (merchant_id, user_id)
);
CREATE INDEX merchant_members_user ON merchant_members(user_id);

CREATE TABLE refresh_sessions (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash   TEXT NOT NULL UNIQUE,
    expires_at   TIMESTAMPTZ NOT NULL,
    revoked_at   TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_agent   TEXT,
    ip_address   INET
);
CREATE INDEX refresh_sessions_user ON refresh_sessions(user_id);

CREATE TABLE products (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    name        VARCHAR(255) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price       NUMERIC(18,2) NOT NULL CHECK (price > 0),
    currency    VARCHAR(3) NOT NULL,
    image_url   TEXT,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX products_merchant ON products(merchant_id, is_active);

-- Only metadata: raw viewing keys are never stored here (they live only inside the scanner).
CREATE TABLE wallet_connections (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id        UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    provider           VARCHAR(50) NOT NULL DEFAULT 'zcash-ufvk',
    network            VARCHAR(32) NOT NULL,
    scanner_account_id TEXT NOT NULL UNIQUE,
    status             VARCHAR(32) NOT NULL,
    last_sync_height   BIGINT,
    last_sync_at       TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX wallet_connections_one_active ON wallet_connections(merchant_id) WHERE status <> 'disconnected';

CREATE TABLE exchange_rate_quotes (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    base_currency  VARCHAR(3) NOT NULL,
    quote_currency VARCHAR(3) NOT NULL,
    rate           NUMERIC(30,12) NOT NULL CHECK (rate > 0),
    source         VARCHAR(100) NOT NULL,
    fetched_at     TIMESTAMPTZ NOT NULL,
    expires_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX exchange_rate_quotes_pair ON exchange_rate_quotes(base_currency, quote_currency, fetched_at DESC);

CREATE TABLE invoices (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id          UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    public_token         TEXT NOT NULL UNIQUE,
    external_reference   TEXT,
    note                 TEXT NOT NULL DEFAULT '',
    currency             VARCHAR(3) NOT NULL,
    total_fiat           NUMERIC(18,2) NOT NULL,
    exchange_rate        NUMERIC(30,12) NOT NULL,
    exchange_rate_source TEXT NOT NULL,
    quote_id             UUID REFERENCES exchange_rate_quotes(id),
    amount_zatoshi       BIGINT NOT NULL CHECK (amount_zatoshi > 0),
    received_zatoshi     BIGINT NOT NULL DEFAULT 0,
    receiving_address    TEXT NOT NULL UNIQUE,
    payment_uri          TEXT NOT NULL,
    network              VARCHAR(32) NOT NULL,
    status               VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (status IN
        ('pending','detected','confirming','paid','underpaid','overpaid','expired','cancelled','review_required')),
    expires_at           TIMESTAMPTZ NOT NULL,
    paid_at              TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX invoices_merchant ON invoices(merchant_id, created_at DESC);
CREATE INDEX invoices_status ON invoices(status);
CREATE INDEX invoices_created ON invoices(created_at);
CREATE INDEX invoices_expires ON invoices(expires_at) WHERE status IN ('pending');

CREATE TABLE wallet_addresses (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_connection_id UUID NOT NULL REFERENCES wallet_connections(id) ON DELETE CASCADE,
    invoice_id           UUID REFERENCES invoices(id) ON DELETE SET NULL,
    address              TEXT NOT NULL UNIQUE,
    derivation_reference TEXT,
    network              VARCHAR(32) NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX wallet_addresses_invoice ON wallet_addresses(invoice_id) WHERE invoice_id IS NOT NULL;

CREATE TABLE invoice_items (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id   UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    product_id   UUID,
    product_name VARCHAR(255) NOT NULL,
    unit_price   NUMERIC(18,2) NOT NULL,
    quantity     INTEGER NOT NULL CHECK (quantity > 0),
    total_price  NUMERIC(18,2) NOT NULL
);
CREATE INDEX invoice_items_invoice ON invoice_items(invoice_id);

CREATE TABLE payments (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id           UUID REFERENCES invoices(id) ON DELETE SET NULL,
    wallet_connection_id UUID NOT NULL REFERENCES wallet_connections(id),
    scanner_payment_id   TEXT NOT NULL UNIQUE,
    transaction_id       TEXT,
    pool                 VARCHAR(32),
    output_reference     TEXT,
    receiving_address    TEXT,
    amount_zatoshi       BIGINT NOT NULL,
    confirmations        INTEGER NOT NULL DEFAULT 0,
    block_height         BIGINT,
    status               VARCHAR(32) NOT NULL CHECK (status IN ('detected','confirming','confirmed','removed')),
    detected_at          TIMESTAMPTZ NOT NULL,
    confirmed_at         TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX payments_invoice ON payments(invoice_id);
CREATE INDEX payments_wallet ON payments(wallet_connection_id, detected_at DESC);

CREATE TABLE api_keys (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id  UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    name         VARCHAR(100) NOT NULL,
    key_prefix   VARCHAR(16) NOT NULL,
    key_hash     TEXT NOT NULL UNIQUE,
    scopes       JSONB NOT NULL DEFAULT '[]',
    last_used_at TIMESTAMPTZ,
    expires_at   TIMESTAMPTZ,
    revoked_at   TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE webhook_endpoints (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id       UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    url               TEXT NOT NULL,
    secret            TEXT NOT NULL,
    subscribed_events JSONB NOT NULL DEFAULT '[]',
    is_active         BOOLEAN NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE webhook_deliveries (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    webhook_endpoint_id UUID NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
    event_id            UUID NOT NULL,
    event_type          VARCHAR(100) NOT NULL,
    payload             JSONB NOT NULL,
    status              VARCHAR(32) NOT NULL DEFAULT 'pending',
    attempts            INTEGER NOT NULL DEFAULT 0,
    response_code       INTEGER,
    next_retry_at       TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    delivered_at        TIMESTAMPTZ,
    UNIQUE (webhook_endpoint_id, event_id)
);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries(next_retry_at) WHERE status = 'pending';

-- Idempotent invoice creation through the API (Idempotency-Key header).
CREATE TABLE idempotency_keys (
    merchant_id  UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    key          TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    invoice_id   UUID REFERENCES invoices(id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (merchant_id, key)
);

-- Durable cursor of the worker in the scanner's event stream.
CREATE TABLE worker_cursors (
    name       TEXT PRIMARY KEY,
    seq        BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Telegram bot: which chat acts for which merchant workspace.
CREATE TABLE telegram_links (
    chat_id     BIGINT PRIMARY KEY,
    merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- +goose StatementEnd

-- +goose Down
DROP TABLE IF EXISTS telegram_links, worker_cursors, idempotency_keys, webhook_deliveries, webhook_endpoints, api_keys,
    payments, invoice_items, wallet_addresses, invoices, exchange_rate_quotes, wallet_connections, products,
    refresh_sessions, merchant_members, merchants, users;
