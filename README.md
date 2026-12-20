<div align="center">

<img src="web/app/icon.svg" width="96" alt="Tally logo">

# Tally

**Non-custodial Zcash payment gateway for merchants**

Prices goods in KZT, USD, EUR or RUB, gives every invoice its own shielded address<br>and sends funds straight to your wallet — the gateway can only watch, never spend.

![Go](https://img.shields.io/badge/Go-1.27-00ADD8?logo=go&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-2024-000000?logo=rust&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![Zcash](https://img.shields.io/badge/Zcash-Testnet-F4B728?logo=zcash&logoColor=black)

[Quick start](#quick-start) · [API spec](docs/openapi.yaml) · [MCP server](docs/MCP.md) · [Deploy guide](docs/DEPLOY-ROCKY.md) · [TZ](TZ.md)

</div>

Tally is a self-hosted checkout and invoice gateway for merchants accepting shielded ZEC. A merchant prices items in **KZT** (or USD/EUR/RUB), the customer scans a ZIP-321 QR code and pays in **shielded ZEC**, and the funds arrive directly in the merchant's own wallet.

Built for the **Zcash Build Weekend** hackathon and specified in [`TZ.md`](TZ.md).

> **The rule behind everything: the gateway only holds a Unified Full Viewing Key (UFVK).** It can *see* incoming payments and match them to unique addresses, and it can never spend them. Spending keys and seed phrases are never requested, stored or logged — the API refuses them.

> ⚠️ **Network: Zcash testnet.** Everything below was built and verified against the real testnet. Mainnet is a configuration switch (`ZCASH_NETWORK=mainnet`, `CONFIRMATIONS=10`) but has **not** been tested. No real funds are involved.

**Contents:** [What it does](#what-it-does) · [How it works](#how-it-works) · [Architecture](#architecture) · [Quick start](#quick-start) · [API](#api) · [Telegram & MCP](#telegram-and-mcp) · [Operations & deploy](#operations-and-deploy) · [Configuration](#configuration) · [Security & privacy](#security-and-privacy) · [Limitations](#known-limitations) · [Layout](#repository-layout) · [Disclosures & team](#disclosures-and-team)

## What it does

| Area | What you get |
|---|---|
| **Invoices & checkout** | Price goods in KZT, USD, EUR or RUB with live CoinGecko rates (cached, expiring quotes) and optional fixed-rate fallback. Generates a public checkout page with a ZIP-321 payment URI and QR code. |
| **View-only wallet** | Merchant connects a UFVK (`uviewtest1…`); the API forwards it only to the Rust scanner. PostgreSQL never stores the viewing key, and the API never returns or logs it. |
| **Unique addresses** | Every invoice gets its own diversified shielded receiving address derived from the UFVK. Payments match by address — no memo needed and no ambiguity between customers. |
| **Payment engine** | Reorg-aware event journal with sequence numbers. Worker applies `PAYMENT_DETECTED`, `UPDATED`, `CONFIRMED` and `REMOVED` events idempotently inside a single DB transaction. |
| **Exact money math** | Amounts are integer zatoshi everywhere (no floats), rounded **up** when converting from fiat; fiat arithmetic uses decimals. |
| **Products & dashboard** | Product catalog, merchant settings, invoice listing/cancellation, payment feed and summary metrics isolated per merchant with RBAC (`owner > admin > manager > cashier > viewer`). |
| **API keys & webhooks** | Scoped bearer keys (`zck_…`, SHA-256 stored) for creating/reading invoices and reading products. Webhooks signed with `HMAC-SHA256`, retried with backoff and SSRF-protected at connect time. |
| **Telegram bot** | Optional bot for creating invoices (`/invoice`), listing recent ones (`/list`), linking chats with one-time codes and receiving instant payment notifications. |
| **AI agents (MCP)** | Local stdio [Model Context Protocol](docs/MCP.md) server (`/app/mcp`) that lets an agent read checkouts, issue invoices and pay in ZEC from its own local testnet wallet under strict spending limits. |
| **Desktop app** | Companion Tauri v2 + Rust + React desktop application in [`desktop/`](desktop/README.md) using the same Tally UI and OpenAPI v1 contract. |
| **Optional full node** | Compose profile `--profile node` adds **Zebra + lightwalletd** so you do not have to rely on a public lightwalletd server. |

## How it works

```mermaid
flowchart LR
    A["Merchant creates invoice<br/>(fiat price × qty)"] --> B["Rate quote<br/>CoinGecko / fixed"]
    B --> C["Wallet scanner (Rust)<br/>derives unique address"]
    C --> D["ZIP-321 URI + QR<br/>public checkout"]
    D --> E["Customer pays<br/>shielded ZEC"]
    E --> F["Compact-block sync<br/>event journal"]
    F --> G["Worker (Go)<br/>idempotent DB tx"]
    G --> H{"Re-evaluate invoice"}
    H -- covered --> I["paid / confirming"]
    H -- mismatch --> J["underpaid / overpaid"]
    H -- "cancelled or late" --> K["review_required"]
    I --> L["Webhook & Telegram"]
```

If a reorg removes a payment, the invoice is recalculated from the live payments that remain (`paid_at` is cleared). Funds arriving for a cancelled invoice, or after expiry beyond a 2-minute scanner-lag grace period, are kept and flagged as `review_required` for a human decision rather than silently discarded.

Invoice statuses: `pending`, `detected`, `confirming`, `paid`, `underpaid`, `overpaid`, `expired`, `cancelled`, `review_required`.

## Architecture

```
 Internet ──► reverse-proxy (nginx, the only published port)
                 ├── /api/*  ──► api (Go, net/http)     ──┐
                 └── /*      ──► frontend (Next.js 16)    │  network "app" (internal, no outside access)
                                                          ├──► postgres 17
              worker (Go) ◄── gRPC event stream ◄─────────┤
                 │  └─ state machine, expiry, rates, webhooks, Telegram bot
                 └───────────────────────────────────────► wallet-scanner (Rust, private gRPC)
                                                             │  network "zcash"
                                                             └──► lightwalletd ──► zebra  (or public lightwalletd)
```

| Service | Tech | Role |
|---|---|---|
| `frontend` | Next.js 16 + Tailwind v4 | Merchant dashboard and public checkout |
| `api` | Go `net/http` + `ServeMux`, `slog`, pgx | REST `/api/v1`, auth, products, invoices, public checkout |
| `worker` | Go | Consumes scanner events with a durable cursor, updates invoices, expires them, refreshes rates, delivers webhooks, runs the Telegram bot |
| `wallet-scanner` | Rust, `zcash_client_backend` + `zcash_client_sqlite`, tonic | Holds view-only UFVK accounts, syncs compact blocks, derives unique addresses, detects payments, emits reorg-aware event journal |
| `postgres` | PostgreSQL 17 | All business data, goose migrations |
| `reverse-proxy` | nginx | Routing, rate limits, security headers, optional TLS (certificates in `./certs`) |
| `zebra`, `lightwalletd` | official images (`--profile node`) | Optional own Zcash full node |
| `zecd` | `ghcr.io/zecrocks/zecd` (`--profile demo`) | Optional throw-away testnet payer wallet for demos |

Networks: `public` (proxy, api, worker, frontend), `app` (internal: api, worker, postgres, scanner gRPC), `zcash` (scanner ↔ lightwalletd ↔ zebra). Volumes: `postgres_data`, `zebra_data`, `lightwalletd_data`, `wallet_scanner_data`, `app_secrets`, `zecd-data`.

Why this stack: Go gives small static binaries and fast tests for pricing, auth and state-machine logic; Rust reuses official `librustzcash` crates (`zcash_client_backend`, `zcash_client_sqlite`, `zcash_keys`) for shielded scanning; PostgreSQL with goose keeps invoice and event updates transactional; Next.js provides a fast merchant dashboard and public checkout; nginx terminates TLS and enforces rate limits before traffic reaches Go.

## Quick start

Requirements: Docker with compose v2. Go ≥ 1.27, Rust, and Node ≥ 26 are only needed for running tests outside Docker.

```bash
cp .env.example .env            # defaults work for a local testnet demo
docker compose up -d --build    # builds images locally (omit --build to pull from Docker Hub)
open http://localhost           # the only published port
```

Register a merchant, open **Settings → Wallet**, and paste a *testnet* UFVK (`uviewtest1…`). Create a product, create an invoice, and open its checkout link.

### Demo payer (testnet only)

To pay without a second wallet, start the throw-away `zecd` testnet payer and set `DEMO_PAY=1` in `.env`:

```bash
docker compose --profile demo up -d zecd
scripts/demo.sh init                                      # once: creates the demo wallet; fund from a testnet faucet
scripts/demo.sh balance
scripts/demo.sh pay http://localhost/checkout/<token>     # or press "Pay now" on the checkout page
```

Profiles: `--profile node` adds your own **Zebra + lightwalletd** (set `LIGHTWALLETD_URL=http://lightwalletd:9067`; initial sync takes hours and tens of GB). `--profile demo` adds the demo payer.

### Tests

```bash
go test -race ./backend/...                                        # Go unit tests
TEST_DATABASE_URL=postgres://… go test -race -p 1 ./backend/...    # + PostgreSQL integration tests (drops schema!)
(cd scanner && cargo test)                                         # scanner journal/store tests
python3 scripts/e2e.py [UFVK_FILE]                                 # live testnet end-to-end flow
```

Covered: JWT/refresh rotation and reuse detection, password policy, CSRF/Origin, roles and merchant isolation, pricing and round-up, invoice state machine (partial, over, replay, reorg, late payment), idempotent invoice creation, API keys, webhook signing/retry/SSRF, Telegram link codes and migrations.

## API

All routes live under `/api/v1`; the OpenAPI 3.1 contract is [`docs/openapi.yaml`](docs/openapi.yaml) (validated with `openapi-spec-validator` and checked against live responses).

| Group | Endpoints |
|---|---|
| Health | `GET /healthz`, `GET /readyz` (Postgres + scanner) |
| Public checkout | `GET /public/checkout/{token}` (`+ /status`, `/qr.png`), `GET /public/config`, `POST /public/checkout/{token}/demo-pay` |
| Auth | `POST /auth/{register,login,refresh,logout,logout-all}`, `GET /auth/me` |
| Dashboard & merchant | `GET /dashboard/{summary,recent-invoices,payments}`, `GET`/`PATCH /merchant` |
| Wallet | `POST /wallet/connect`, `GET /wallet` (`/wallet/status`), `POST /wallet/disconnect` |
| Products & invoices | `/products`, `/products/{id}`, `/invoices` (`Idempotency-Key` supported), `/invoices/{id}`, `POST /invoices/{id}/cancel` |
| Integrations | `/integrations/api-keys`, `/integrations/webhooks`, `/integrations/telegram` (`/link`) |

```bash
curl -X POST http://localhost/api/v1/invoices \
  -H "Authorization: Bearer zck_…" -H "Idempotency-Key: order-17" -H "Content-Type: application/json" \
  -d '{"items":[{"name":"Order 17","unit_price":"2500","quantity":1}],"external_reference":"order-17"}'
```

## Telegram and MCP

- **Telegram bot (optional):** set `TELEGRAM_BOT_TOKEN`. In **Settings → Integrations → Telegram**, press *Link a chat* (one-time code, 10 min) and send `/start CODE` to the bot. Commands: `/invoice 1500 cappuccino`, `/list`, `/unlink`; paid/underpaid/overpaid notifications arrive automatically.
- **AI agents (MCP server):** `/app/mcp` (source in `backend/cmd/mcp`) lets an LLM agent read a checkout, **pay it in ZEC from its own local testnet wallet** under code-enforced policy limits (testnet only, per-payment and daily caps, mandatory `max_amount_zec`, trusted gateway only, dry-run before payment, pay once) and manage invoices with an API key. It runs on the agent's machine, so no spending key touches the gateway. See [`docs/MCP.md`](docs/MCP.md); verified by `scripts/e2e_mcp.py`.

## Operations and deploy

- **Backups:** `scripts/backup.sh` performs a `pg_dump` + SQLite **online backup** of the scanner state + secrets. `scripts/restore-check.sh DIR` restores into a scratch Postgres and integrity-checks the SQLite files without touching the live stack.
- **Production deployment:** Rocky Linux 10 with SELinux enforcing, firewalld, Let's Encrypt TLS and Docker Hub images (no source code on the server) — see [`docs/DEPLOY-ROCKY.md`](docs/DEPLOY-ROCKY.md).
- **Healthchecks:** `/healthz`, `/readyz` (Postgres + scanner) and container healthchecks on every service.

## Configuration

Everything is read from `.env` (see [`.env.example`](.env.example)); secrets are never committed.

| Variable | Meaning |
|---|---|
| `APP_ENV` | `development` or `production` (enables secure cookies and https-only webhooks) |
| `LOG_LEVEL` | Log verbosity (`info`, `debug`, …) |
| `PUBLIC_URL`, `ALLOWED_ORIGINS` | Public base URL for checkout links and extra allowed CORS origins |
| `HTTP_PORT`, `HTTPS_PORT` | Published reverse-proxy ports (TLS activates when certs exist in `./certs`) |
| `REGISTRY`, `TAG` | Docker Hub namespace and image tag |
| `ZCASH_NETWORK`, `CONFIRMATIONS` | `testnet` (verified) or `mainnet` (untested); confirmations required (`1` testnet / `10` mainnet) |
| `LIGHTWALLETD_URL`, `SYNC_INTERVAL_SECS` | Upstream lightwalletd endpoint and scanner polling interval |
| `INVOICE_TTL` | Invoice expiry window (default `15m`) |
| `RATE_PROVIDER`, `COINGECKO_URL`, `FIXED_RATE_KZT_PER_ZEC` | Exchange-rate source (`coingecko` or `fixed`) and optional fallback rate |
| `TELEGRAM_BOT_TOKEN` | Token from `@BotFather` (empty disables the bot) |
| `DEMO_PAY`, `ZECD_RPC_PASSWORD` | Testnet-only "Pay now" button and demo payer RPC password |
| `ZEBRA_NETWORK` | Network for the optional `--profile node` Zebra instance (`Testnet` / `Mainnet`) |

## Security and privacy

- **Auth & sessions:** Argon2id password hashing; 15-minute **EdDSA (Ed25519) JWT** + opaque **rotating refresh tokens** (hash stored only; reuse of a rotated token revokes all sessions). Tokens live in `HttpOnly` cookies; CSRF cookie is checked against `X-CSRF-Token`, and `Origin` is allow-listed on state-changing requests.
- **Isolation & RBAC:** Every private route resolves the merchant from the session and checks role (`owner > admin > manager > cashier > viewer`). Cross-merchant isolation is covered by integration tests.
- **Integrations:** API keys (`zck_…`, SHA-256 stored only) can create/read invoices and read products — nothing else. Webhooks are signed `HMAC-SHA256(secret, "<timestamp>.<body>")`, retried with backoff and refuse private/loopback targets at connect time (SSRF).
- **Network & secrets:** Scanner gRPC runs on an internal Docker network with no published port. First-start `secrets-init` generates the Ed25519 JWT key and DB password into a root-only volume mounted read-only; nothing is baked into images.
- **Private vs not private:** Amounts, senders and recipients stay shielded on-chain, and the gateway cannot spend. However, the merchant's database records invoice amounts and payment times, a public `lightwalletd` operator learns which blocks the scanner downloads, and the viewing key is stored unencrypted in the scanner volume.

## Known limitations

- **Verified on a real Rocky Linux 10.3 server** (Yandex Cloud) using Docker Hub images, full testnet payment flow and Let's Encrypt HTTPS. **Not verified:** the `node` profile synced to tip, and mainnet.
- The UFVK is stored by the scanner in `wallet.sqlite` **unencrypted at rest** (the library offers no encryption). It cannot spend funds, but it reveals incoming payment history — use an encrypted disk/volume and restrict host access.
- Roles beyond `owner` are enforced by the API, but there is no team-invitation UI yet. CSV export, multiple simultaneous wallets per merchant and webhook delivery logs in the UI are not implemented.
- Only shielded payments matched by unique address are supported; transparent payments are not supported.
- Rates come from CoinGecko (cached); if unreachable and `FIXED_RATE_KZT_PER_ZEC` is not set, invoice creation fails with a clear error rather than using a stale rate.

## Repository layout

```
backend/   Go API, worker, MCP server, migrations (goose), internal/<module>
scanner/   Rust wallet scanner (zcash_client_backend, zcash_client_sqlite, tonic)
proto/     gRPC contract between backend and wallet-scanner
web/       Next.js 16 merchant dashboard and public checkout (see web/FRONTEND.md)
desktop/   Tauri v2 + Rust + React desktop app (see desktop/README.md)
zip321/    ZIP-321 payment URI encoder
demopay/   Testnet demo-wallet client (zecd)
deploy/    nginx configs, TLS selector, proxy Dockerfile
scripts/   backup, restore-check, demo payer, proto codegen, e2e tests
docs/      openapi.yaml, DEPLOY-ROCKY.md, MCP.md
compose.yaml   Full Docker stack (profiles: node, demo)
TZ.md          Project specification
```

## Disclosures and team

**What comes from Zcash vs this application:**
- *Zcash provides:* shielded transactions, unified addresses with diversified receivers, Unified Full Viewing Keys (view-only access), the lightwalletd compact-block protocol and ZIP-321 payment URIs.
- *Tally provides:* fiat pricing and rate locking, the invoice/payment state machine (partial, overpaid, late, reorg), multi-merchant accounts and isolation, dashboard, API keys, webhooks, Telegram bot, MCP server and desktop app.

**Pre-event work:** a small prototype (*ZecPay*, single Go service + stateless Rust sidecar) was built on Dec 18, 2026 before Zcash Build Weekend started. Everything described above — Postgres-backed multi-merchant backend, `zcash_client_sqlite` scanner and gRPC contract, auth, products, KZT pricing, worker, integrations, frontend, Docker/TLS deployment and docs — was built during Build Weekend per [`TZ.md`](TZ.md). The prototype code was removed; `zip321/` and `demopay/` were kept.

**Reused components & licenses:** `librustzcash` crates (`zcash_client_backend`, `zcash_client_sqlite`, `zcash_keys`, MIT/Apache-2.0), `tonic`/`prost`, Zebra and lightwalletd (MIT/Apache-2.0 and MIT), `zecd` (testnet payer only), CoinGecko public API, PostgreSQL, nginx, Next.js/React/Tailwind, Go libraries (`pgx`, `goose`, `golang-jwt`, `x/crypto`, `shopspring/decimal`, `go-qrcode`). Each keeps its own license.

**AI assistance:** code, tests and documentation were written with substantial assistance from Claude (Anthropic) under the direction of the team, who ran, verified and are responsible for the result. Demo payments are real testnet transactions (`scripts/e2e.py`, `scripts/e2e_edge.py`, `scripts/e2e_mcp.py`), not mocks.

| Field | Value |
|---|---|
| Team | TODO(team): names / contacts of the team members |
| License | TODO(team): project license |
