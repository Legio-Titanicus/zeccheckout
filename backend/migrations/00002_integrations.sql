-- +goose Up
-- One-time codes that link a Telegram chat to a merchant (created in the dashboard, redeemed with /start CODE).
CREATE TABLE telegram_link_codes (
    code_hash   TEXT PRIMARY KEY,
    merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at  TIMESTAMPTZ NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE IF EXISTS telegram_link_codes;
