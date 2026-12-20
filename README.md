# ZecCheckout

Non-custodial Zcash payment gateway for merchants — built for the **Zcash Build Weekend** hackathon and specified in [`TZ.md`](TZ.md).

A merchant prices goods in **KZT** (or USD/EUR/RUB), the customer pays in **shielded ZEC**, and the money goes straight to the merchant's own wallet. The gateway only holds a **Unified Full Viewing Key (UFVK)**: it can *see* incoming payments, it can never spend them. Spending keys and seed phrases are never requested, stored or logged — the API refuses them.

**Every invoice gets its own receiving address**, derived from the viewing key. Payments are matched to invoices by that address, so shielded payments need no memo and there is no ambiguity between customers.

> **Network: Zcash testnet.** Everything below was built and verified against the real testnet. Mainnet is a configuration switch (`ZCASH_NETWORK=mainnet`, `CONFIRMATIONS=10`) but has **not** been tested.

## Quick start

```bash
cp .env.example .env            # defaults work for a local testnet demo
docker compose up -d --build    # builds the images locally (or pulls them from Docker Hub without --build)
open http://localhost           # the only published port
```

Register a merchant, then **Settings → Wallet** and paste a *testnet* UFVK (`uviewtest1…`). Create a product, create an invoice, open its checkout link.

To pay without a second wallet, start the demo payer (a throw-away testnet wallet, `zecd`) and set `DEMO_PAY=1` in `.env`:

```bash
docker compose --profile demo up -d zecd
scripts/demo.sh init            # once: creates the demo wallet; fund its address from a Zcash testnet faucet
scripts/demo.sh balance
scripts/demo.sh pay http://localhost/checkout/<token>     # or press "Pay now" on the checkout page
```

`scripts/e2e.py [UFVK_FILE]` runs the whole §24.4 scenario against a live stack (register → connect wallet → product → invoice → real payment → paid → dashboard).

Profiles: `--profile node` adds your own **Zebra + lightwalletd** (set `LIGHTWALLETD_URL=http://lightwalletd:9067`; initial sync takes hours and tens of GB). `--profile demo` adds the demo payer.

## Architecture

```
 Internet ──► reverse-proxy (nginx, the only published port)
                 ├── /api/*  ──► api  (Go, net/http) ──┐
                 └── /*      ──► frontend (Next.js)    │  network "app" (internal, no outside access)
                                                       ├──► postgres
              worker (Go) ◄── gRPC event stream ◄──────┤
                 │  └─ invoice/payment state machine, expiry, rates, webhooks, Telegram bot
                 └────────────────────────────────────► wallet-scanner (Rust, private gRPC)
                                                          │  network "zcash"
                                                          └──► lightwalletd ──► zebra   (or a public lightwalletd)
```

| Service | Tech | Role |
|---|---|---|
| `frontend` | Next.js + Tailwind | merchant dashboard and public checkout |
| `api` | Go `net/http` + `ServeMux`, `slog`, pgx | REST `/api/v1`, auth, products, invoices, public checkout |
| `worker` | Go | consumes scanner events with a durable cursor, updates invoices, expires them, refreshes rates, delivers webhooks, runs the Telegram bot |
| `wallet-scanner` | Rust, `zcash_client_backend` + `zcash_client_sqlite`, tonic | holds viewing keys (view-only accounts), syncs, hands out unique addresses, detects payments, reorg-aware event journal |
| `postgres` | PostgreSQL 17 | all business data, goose migrations |
| `reverse-proxy` | nginx | routing, rate limits, security headers, optional TLS (certificates in `./certs`) |
| `zebra`, `lightwalletd` | official images, profile `node` | own full node (optional) |

Networks: `public` (proxy, api, frontend), `app` (internal: api, worker, postgres, scanner gRPC), `zcash` (scanner ↔ lightwalletd ↔ zebra). Volumes: `postgres_data`, `zebra_data`, `lightwalletd_data`, `wallet_scanner_data`, `app_secrets`.

### How a payment flows
1. Merchant connects a UFVK → API forwards it **only** to the scanner (`RegisterWallet`); PostgreSQL never stores it.
2. Invoice creation: price × quantity in fiat → live rate (CoinGecko, cached, with fallback) → ZEC rounded **up** to whole zatoshi → scanner issues a fresh unique address → ZIP-321 URI + QR.
3. Scanner syncs compact blocks, sees an output to that address, emits `PAYMENT_DETECTED` / `UPDATED` / `CONFIRMED` / `REMOVED` events (journal with sequence numbers).
4. Worker applies each event **idempotently** in one DB transaction together with its cursor, then re-evaluates the invoice from all its live payments: `pending → detected → confirming → paid`, or `underpaid` / `overpaid`. If a reorg removes a payment, the invoice is recalculated from what remains (`paid_at` is cleared). Money that arrives for a cancelled invoice, or after expiry (beyond a 2-minute scanner-lag grace) without having been covered in time, is stored and shown as a payment and moves the invoice to `review_required` for a human decision — it is never silently discarded.

Invoice statuses: `pending, detected, confirming, paid, underpaid, overpaid, expired, cancelled, review_required`.

## Security model
* Passwords: Argon2id. Sessions: 15-minute **EdDSA (Ed25519) JWT** + opaque **rotating refresh token** (only its hash is stored; reuse of a rotated token revokes every session). Tokens live in **HttpOnly** cookies; the readable CSRF cookie is checked against `X-CSRF-Token`, and `Origin` must be on the allow-list for every state-changing request.
* Every private route resolves the merchant from the session and checks the member's role (`owner > admin > manager > cashier > viewer`); merchant data is isolated by construction (tests cover cross-merchant access).
* API keys (`zck_…`, only the SHA-256 is stored) can create/read invoices and read products — nothing else. Webhooks are signed `HMAC-SHA256(secret, "<timestamp>.<body>")`, retried with backoff, and refuse private/loopback targets at connect time (SSRF).
* Scanner gRPC lives on an internal Docker network with no published port. The UFVK is never returned by the API and never logged.
* Secrets (JWT private key, DB password) are generated on first start by the `secrets-init` service into a root-only volume and mounted read-only; nothing is baked into images.
* Amounts are integer zatoshi everywhere (no floats); fiat arithmetic uses decimals.

## API (v1)
All under `/api/v1`. Public: `GET /public/checkout/{token}` (+`/status`, `/qr.png`), `GET /public/config`. Auth: `POST /auth/{register,login,refresh,logout,logout-all}`, `GET /auth/me`. Private: `/dashboard/*`, `/merchant`, `/wallet[/connect|/status|/disconnect]`, `/products`, `/invoices` (`Idempotency-Key` supported), `/integrations/{api-keys,webhooks,telegram}`.

```bash
curl -X POST http://localhost/api/v1/invoices \
  -H "Authorization: Bearer zck_…" -H "Idempotency-Key: order-17" -H "Content-Type: application/json" \
  -d '{"items":[{"name":"Order 17","unit_price":"2500","quantity":1}],"external_reference":"order-17"}'
```

## Telegram bot (optional)
Set `TELEGRAM_BOT_TOKEN`. In **Settings → Integrations → Telegram** press *Link a chat* (one-time code, 10 min), then `/start CODE` in the bot. Commands: `/invoice 1500 cappuccino`, `/list`, `/unlink`; paid/underpaid/overpaid notifications arrive automatically. The bot is just another client of the same services.

## Operations
* `scripts/backup.sh` — `pg_dump` + SQLite **online backup** of the scanner state + secrets; `scripts/restore-check.sh DIR` restores it into a scratch Postgres and integrity-checks the SQLite files without touching the live stack.
* Production on Rocky Linux 10 with TLS, images from a registry: [`docs/DEPLOY-ROCKY.md`](docs/DEPLOY-ROCKY.md).
* REST API specification (OpenAPI 3.1, every endpoint, auth, roles, errors, webhooks): [`docs/openapi.yaml`](docs/openapi.yaml). Validated with `openapi-spec-validator` and checked against live responses.
* Health: `/healthz`, `/readyz` (Postgres + scanner), container healthchecks on every service.

## Tests
```bash
go test -race ./backend/...                                              # unit tests
TEST_DATABASE_URL=postgres://… go test -race -p 1 ./backend/...          # + integration tests on real PostgreSQL (drops the schema!)
(cd scanner && cargo test)                                                # scanner journal/store
python3 scripts/e2e.py                                                    # live testnet end to end
```
Covered: JWT/refresh rotation and reuse detection, password policy, CSRF/Origin, roles and merchant isolation, pricing and round-up, invoice state machine (partial, over, replay, reorg, late payment), idempotent invoice creation, API keys, webhook signing/retry/SSRF, Telegram link codes, migrations. Verified live on testnet: real shielded payments detected, confirmed and reconciled (`scripts/e2e.py`, browser run through nginx).

## AI agents: MCP server

`/app/mcp` lets an LLM agent (Claude Code, Claude Desktop, …) read a checkout, **pay it in ZEC from its own local testnet wallet** under a locally enforced spending policy (testnet only, per-payment and daily limits, mandatory `max_amount_zec`, trusted gateway only, dry-run before payment, each invoice paid once) and, with an API key, create and manage invoices. It runs on the agent's machine, so no spending key ever touches the gateway. See [`docs/MCP.md`](docs/MCP.md); verified by `scripts/e2e_mcp.py`.

## Hackathon disclosures (Zcash Build Weekend)

**Network:** Zcash **testnet** (TAZ). Mainnet is a configuration switch but was not tested. No real funds are involved.

**Team:** TODO(team): names/contacts of the team members.   **License:** TODO(team): project license.

**What comes from Zcash and what from this application**
* Zcash provides: shielded transactions, unified addresses with diversified receivers (one fresh address per invoice), Unified Full Viewing Keys (view-only access), the lightwalletd compact-block protocol, ZIP-321 payment URIs.
* The application provides: pricing in fiat and rate locking, the invoice and payment state machine (partial/over/late payments, reorg handling), accounts and merchant isolation, dashboard, API keys, webhooks and the Telegram bot.
* **Private:** amounts, senders and recipients stay on-chain shielded. The gateway sees only incoming payments to addresses derived from the merchant's viewing key, and nothing else. It cannot spend. **Not private:** the merchant's own database knows invoice amounts and payment times; a lightwalletd operator learns which blocks a scanner downloads; the viewing key is stored unencrypted in the scanner volume.

**Pre-event work:** a small prototype of the same idea (single Go service, stateless scan through a Rust sidecar, Telegram bot, minimal web page; *ZecPay*) was built on Dec 18, 2026, before the event started. Everything described above — Postgres-backed multi-merchant backend, the `zcash_client_sqlite` based scanner and its gRPC contract, auth, products, KZT pricing, worker, integrations, the new frontend, Docker/TLS deployment and docs — was written during Build Weekend according to [`TZ.md`](TZ.md). The prototype code was deleted from the repository; its ZIP-321 encoder (`zip321/`) and demo-wallet client (`demopay/`) were kept.

**Reused components and their licenses:** `librustzcash` crates (`zcash_client_backend`, `zcash_client_sqlite`, `zcash_keys`, MIT/Apache-2.0), `tonic`/`prost`, Zebra and lightwalletd (official images, MIT/Apache-2.0 and MIT), `zecd` demo wallet (testnet payer only), CoinGecko public API for rates, PostgreSQL, nginx, Next.js/React/Tailwind, Go libraries (pgx, goose, golang-jwt, x/crypto, shopspring/decimal, go-qrcode). Each keeps its own license.

**AI assistance:** the code, tests and documentation were written with substantial help from Claude (Anthropic) under the direction of the team, who ran, verified and are responsible for the result. The payments shown in demos are real testnet transactions (see `scripts/e2e.py`, `scripts/e2e_edge.py`), not mocks.

## Honest limitations
* **Verified on a real Rocky Linux 10.3 server** (Yandex Cloud): install from Docker Hub images with only `compose.yaml` + `.env`, full payment scenario, HTTPS with a Let's Encrypt certificate. **Not verified:** the `node` profile on that server, mainnet, and a full Zebra sync (the `node` profile was started and verified to boot and feed lightwalletd, not synced to tip).
* The UFVK is stored by the scanner in `wallet.sqlite` **unencrypted at rest** (the library offers no encryption). It cannot spend funds, but it reveals incoming payment history — use an encrypted disk/volume and restrict host access.
* Roles beyond `owner` are enforced by the API, but there is no team-invitation UI yet; registration creates the owner. Export, multiple simultaneous wallets per merchant, and webhook delivery logs in the UI are not implemented.
* Shielded payment amounts to unique addresses are matched exactly; the gateway does not support transparent payments.
* Rates come from CoinGecko (cached); if it is unreachable and no `FIXED_RATE_KZT_PER_ZEC` fallback is set, invoice creation fails with a clear error rather than using a stale rate.
