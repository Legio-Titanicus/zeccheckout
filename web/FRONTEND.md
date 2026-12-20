# ZecCheckout merchant frontend

This directory replaces web/ at Legio-Titanicus/zeccheckout revision 24c2ee33f742c24a2c02e55f73fadb5831e928c7. Keep the existing Go API, scanner and nginx configuration together. The app never falls back to sample API data. The receipt on the landing and authentication screens is an illustration.

## Local accounts

Use Node 26. From web/ run npm ci and npm run local. Open http://127.0.0.1:3344/register and use a dedicated local password. The local launcher binds only to 127.0.0.1. PORT can override 3344.

The opt-in development server stores accounts, salted scrypt password hashes, session digests, profiles and products in .local/accounts.sqlite. This directory is ignored by Git and Docker. Keep the database private. Local accounts are separate from deployed accounts. The session cookie lasts seven days or until logout. Registration checks the email format and looks up MX records for the domain via DNS. No verification mail is sent. This check requires internet access and does not establish ownership. Login does not need DNS.

Local mode opens a printable invoice draft. With browser storage enabled, the draft survives navigation and reloads in this tab. Clear draft or sign out in that tab to discard it. A local preview cannot accept payments. Live invoices, checkout, wallet access and integrations need the original Go API and scanner. No payment is simulated. The workspace name initially matches the user name and can be edited in Settings → Profile.

## Run with the Go API

Use Node 26. From web/ run npm ci and npm run dev for frontend development. A standalone Next server serves the UI only. To use accounts, wallet and checkout, serve /api/v1 on the same origin via the repository nginx setup. The existing Compose build supplies this path. See the root README for local Testnet setup. Do not use production credentials or mainnet funds for demos.

## Verification

Run from web/

    npm ci
    npm run build
    npx tsc --noEmit --incremental false
    node --test tests/*.test.mjs

The optional browser suite needs Chrome and Playwright. Install Playwright separately for QA with npm install --no-save --package-lock=false playwright. Start the frontend in another terminal. BASE defaults to http://127.0.0.1:3000. Set CAPTURE=1 to save screenshots to the current directory.

    node tests/browser.cjs all
    node tests/browser.cjs flow
    node tests/browser.cjs mobile

The suite intercepts API calls only in its isolated browser. It checks overflow across eight widths, mixed line items, currency filtering, idempotent retry, all invoice states, role restrictions and secret dismissal. Its QR placeholder checks layout only. Confirm scanning, cookies, wallet sync and payment detection separately with the real Testnet stack. Check that a late payment after cancellation remains under review across repeated backend evaluations. The UI follows the response and cannot restore a lost cancellation marker. Disconnecting a wallet may retain account data. The scanner stores viewing keys unencrypted.

## Demo route

Allow 20 seconds for the value proposition on /, 25 seconds for /settings/wallet, 35 seconds to create a catalog invoice, 30 seconds to open checkout, 40 seconds to show payment progress, and 30 seconds for /dashboard. Use a disposable testnet account. If blocks take longer, identify a separate previously confirmed invoice as a backup. Never record keys or customer links.

## Design

English interface. Change the name and logo in lib/brand.ts, favicon in app/icon.svg and palette in app/globals.css. Manrope and Inter are self-hosted. The Shine Button and Lift Card in components/archi.tsx and components/archi.css adapt the requested ARCHI UI components from https://github.com/trsvar4i/archi-ui/tree/4a24b1b340f058ed8e4bb0210bee949a1d0985ce/src/components. The upstream registry identifies them as original ARCHI UI work. The package is marked UNLICENSED. Confirm redistribution rights with the owner before publishing.

## Landing motion

Headings use upright Manrope throughout. The landing page uses a CSS receipt printer, SVG linework and a sticky product walkthrough. Users can select a step directly. Short screens and reduced-motion preferences get an unpinned walkthrough. The CSS and SVG coin responds to scrolling and mouse movement. Reduced motion, data saver, at most four reported logical cores or at most 4 GB of reported device memory switch to a flat coin and manual steps. The FAQ adapts the Rotating Plus Accordion from the ARCHI UI revision above. The order and interactive desktop preview use illustrative data. The public landing page does not call the merchant API.

## Windows installer

The links download public/downloads/Tally_0.1.0_x64-setup.exe on click. The installer is unsigned. The browser suite verifies the filename and SHA-256 of both downloads without running the executable. Update the filename, release details and test digest when replacing the installer.
