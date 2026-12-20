# Tally — ZecCheckout Desktop (Node.js + Rust + Tauri v2)

Native desktop WebView application built from [`Legio-Titanicus/zeccheckout`](https://github.com/Legio-Titanicus/zeccheckout) using **Node.js + React + Vite + Tailwind CSS v4** for the UI and **Rust + SQLite + Tauri v2** for the backend.

## Structure

```text
zeccheckout-desktop/
├── Cargo.toml                     # Cargo workspace (zeccheckout-core + src-tauri)
├── crates/zeccheckout-core/       # Pure Rust backend (no WebKit dependency)
│   └── src/
│       ├── auth.rs                # Argon2id password hashing + email/name validation
│       ├── gateway.rs             # Remote /api/v1 proxy + /healthz /readyz / gRPC TCP probes
│       ├── payment.rs             # Invoice state machine (ported from backend/internal/payment)
│       ├── pricing.rs             # Exact integer fiat <-> ZEC math (ceil zatoshi) + CoinGecko
│       ├── repo.rs                # Inspector for zeccheckout repository folders
│       ├── store.rs               # Embedded SQLite merchant store (rusqlite bundled)
│       ├── types.rs               # Shared Serde domain models
│       ├── wallet.rs              # View-only UFVK validator (refuses seed phrases & spending keys)
│       └── zip321.rs              # ZIP-321 payment URI encoder + SVG QR generator
├── src-tauri/                     # Tauri v2 WebView shell & IPC commands
│   ├── tauri.conf.json
│   ├── capabilities/default.json
│   ├── icons/
│   └── src/{main.rs,lib.rs}
└── src/                           # React 19 + TypeScript + Tailwind v4 UI (Tally palette)
    ├── App.tsx
    ├── components/                # Auth, Dashboard, Invoices, CheckoutModal, Products, Settings
    └── lib/                       # Tauri IPC bridge, types, formatters
```

## Mapping to `zeccheckout` repository folders

| Repo folder | How this desktop app integrates it |
|---|---|
| `web/` | Reuses Tally branding (`tally-logo-on-dark.svg`, `tally-logo-on-light.svg`, `icon.svg`), palette, Inter/Manrope self-hosted fonts, types, and formatting logic inside a Vite + React SPA for Tauri WebView. |
| `backend/` | Ports exact pricing (`internal/pricing`), invoice/payment state machine (`internal/payment`), Argon2id auth, API keys (`zck_…`), webhook HTTPS/SSRF guards, and remote `/api/v1` proxy support. |
| `zip321/` | Ports ZIP-321 URI encoding and zatoshi parsing into Rust (`crates/zeccheckout-core/src/zip321.rs`) plus SVG QR generation. |
| `scanner/` & `proto/` | Probes the Rust `WalletScanner` gRPC endpoint (`127.0.0.1:50051`) and inspects `proto/scanner.proto` RPCs inside **Settings → Stack & Repo**. |
| `docs/`, `deploy/`, `scripts/`, `demopay/` | Listed with live file counts in the built-in Repository Inspector. |

## Prerequisites & Commands

On Arch Linux, Tauri v2 requires `webkit2gtk-4.1`:

```bash
sudo pacman -S webkit2gtk-4.1
```

Then from `zeccheckout-desktop/`:

```bash
npm install
npm run test:rust      # runs cargo test -p zeccheckout-core (no WebKit needed)
npm run test:web       # runs frontend formatter unit tests
npm run build          # TypeScript check + Vite production bundle to dist/
npm run tauri:dev      # launches native Tauri WebView desktop window
npm run tauri:build    # builds release desktop bundle
```

## Security notes

- Non-custodial: only view-only UFVKs (`uviewtest1…` / `uview1…`) are accepted. Seed phrases, `xprv`, `zxviews`, and `secret-extended-key` strings are refused.
- Local UFVKs are stored only as a SHA-256 fingerprint preview in SQLite; full compact-block scanning requires the repository's `scanner/` gRPC service.
- Passwords are hashed with **Argon2id**. API keys and webhook secrets are stored only as SHA-256 hashes and shown once on creation.
- Local state-machine payment buttons inside an invoice detail view test the Rust state machine offline and never broadcast real transactions.
