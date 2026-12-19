# ZecCheckout — Technical Specification v2.0

**Project type:** Zcash Merchant Payment Gateway  
**Document status:** Ready for development planning  
**Target network:** Zcash Testnet  
**Target deployment:** Rocky Linux + Docker Compose  
**Architecture:** Modular application + dedicated wallet-scanner service

---

# 1. Project Overview

## 1.1. Product Description

ZecCheckout is a payment infrastructure platform that allows small and medium-sized businesses to accept payments in Zcash (ZEC).

The platform provides a unified interface for managing products, creating invoices, generating payment links and QR codes, monitoring incoming payments, and integrating Zcash payments into external applications.

The main goal is to hide the technical complexity of blockchain integration from business owners.

A merchant should not need to understand blockchain synchronization, shielded transactions, wallet scanning, payment protocols, or transaction confirmation mechanisms.

ZecCheckout handles these operations behind a simple merchant dashboard and REST API.

## 1.2. Problem Statement

Businesses interested in accepting Zcash face several technical challenges:

- Managing Zcash receiving addresses.
- Converting local currency prices into ZEC.
- Generating payment requests compatible with Zcash wallets.
- Monitoring shielded payments.
- Matching incoming payments with invoices.
- Tracking transaction confirmations.
- Handling partial and excessive payments.
- Integrating Zcash payments into existing websites and applications.

ZecCheckout provides the infrastructure necessary to solve these problems.

## 1.3. Target Audience

The platform targets:

- Small retail stores.
- Cafés and restaurants.
- E-commerce businesses.
- Freelancers and independent professionals.
- SaaS platforms.
- Online service providers.
- Organizations accepting donations.

## 1.4. Product Value Proposition

A merchant must be able to:

1. Register a business.
2. Connect a Zcash wallet account.
3. Add products and services.
4. Create invoices in a familiar fiat currency.
5. Automatically calculate the required ZEC amount.
6. Generate ZIP-321 payment requests and QR codes.
7. Receive payments directly into the merchant's wallet.
8. Automatically detect incoming payments.
9. Track payment statuses.
10. View transaction history and sales statistics.

## 1.5. Custody Model

ZecCheckout follows a non-custodial receiving model.

The platform must not require merchants to transfer control of their funds to ZecCheckout.

The merchant retains the spending keys and the ability to spend received funds.

The platform uses read-only wallet information (a suitable viewing key) to:

- Derive or manage receiving addresses, subject to SDK capabilities.
- Synchronize incoming wallet data.
- Detect incoming shielded payments.
- Match detected payments with invoices.

Viewing keys are privacy-sensitive. Access to a viewing key may reveal wallet activity. Merchants should connect a dedicated business wallet account rather than a personal account.

**Spending keys and seed phrases must never be requested, stored, logged, or transmitted to ZecCheckout.**

For the initial Testnet implementation, a dedicated demo wallet may be provisioned through Docker Secrets.

---

# 2. Technology Stack

## 2.1. Backend API

**Language:** Go

**HTTP:** Standard library `net/http`.

Requirements:

- Use `net/http` for HTTP server implementation.
- Use `http.ServeMux` for route registration.
- Do not use Gin, Echo, Fiber, Chi, or other HTTP frameworks.
- Implement REST API.
- Use JSON for request and response bodies.
- Implement middleware using `http.Handler`.
- Implement graceful shutdown.
- Use `context.Context` for request cancellation and timeouts.
- Use structured logging with `log/slog`.
- Keep business logic outside HTTP handlers.

Recommended supporting libraries:

- `pgx` — PostgreSQL access.
- `golang-jwt/jwt` or another maintained JWT implementation.
- `goose` — database migrations.
- `testify` — testing, if useful.

## 2.2. Background Worker

**Language:** Go

The Worker is a separate executable responsible for:

- Receiving wallet scanner events.
- Reconciling payments.
- Updating invoice statuses.
- Handling invoice expiration.
- Updating exchange rates.
- Dispatching webhooks when implemented.

It must not perform long-running blockchain operations inside ordinary HTTP requests.

## 2.3. Frontend

**Framework:** Next.js

**Language:** TypeScript

Requirements:

- Next.js App Router.
- React Server Components where appropriate.
- Client Components for interactive functionality.
- Responsive design.
- Centralized API client.
- Typed request and response models.
- No direct database access.
- No wallet private keys in browser code.

Suggested styling:

- Tailwind CSS.
- Reusable component system.
- Consistent dashboard and checkout design.

## 2.4. Wallet Scanner

**Language:** Rust

The Wallet Scanner is a separate service responsible for Zcash light-wallet synchronization and incoming payment detection.

It must use existing Zcash libraries instead of implementing cryptographic protocols from scratch.

Primary libraries:

- `zcash_client_backend`.
- `zcash_client_sqlite`.
- `lightwalletd-tonic` feature of `zcash_client_backend`.
- `tonic` for the internal gRPC interface.

Responsibilities:

- Connect to lightwalletd.
- Synchronize compact blocks.
- Manage viewing-key-based wallet scanning.
- Discover incoming shielded outputs.
- Extract payment information available to the wallet.
- Maintain wallet synchronization state.
- Provide detected payment information to the Go Worker.

The exact compatible versions of these crates must be pinned in `Cargo.lock` after the initial integration proof of concept.

## 2.5. Blockchain Infrastructure

| Component | Technology | Purpose |
|---|---|---|
| Full Node | Zebra | Synchronize and validate the Zcash blockchain |
| Blockchain Gateway | lightwalletd | Provide compact blocks and blockchain data |
| Wallet Client | librustzcash | Scan wallet data and detect incoming payments |
| Wallet State | SQLite | Persist light-wallet synchronization state |

The application must use the official `zcash/lightwalletd` project.

The experimental lightwalletd-compatible gRPC server built directly into Zebra must not be used as the initial production dependency.

## 2.6. Database

**Main database:** PostgreSQL.

Requirements:

- UUID primary keys.
- Foreign key constraints.
- Indexed frequently queried columns.
- Database transactions for critical operations.
- Database migrations.
- Explicit transaction boundaries.
- No floating-point storage for financial amounts.

Financial values must use decimal arithmetic or integer units.

ZEC amounts must be represented internally using integer zatoshi.

`1 ZEC = 100,000,000 zatoshi`.

## 2.7. Infrastructure

- Docker.
- Docker Compose.
- Rocky Linux.
- Reverse proxy.
- HTTPS.
- Persistent Docker volumes.

All application services must be containerized.

---

# 3. System Architecture

## 3.1. High-Level Architecture

```text
                        INTERNET
                            |
                            v
                    Reverse Proxy
                         HTTPS
                            |
              +-------------+-------------+
              |                           |
              v                           v
          Next.js                     Go API
       Merchant UI                 net/http REST
              |                           |
              |                 +---------+---------+
              |                 |         |         |
              |                 v         v         v
              |             Merchant   Invoice   Pricing
              |             Service    Service   Service
              |                           |
              |                           v
              |                     PostgreSQL
              |                           ^
              |                           |
              |                      Go Worker
              |                           |
              |                           v
              |                   Wallet Scanner gRPC
              |                           |
              |                           v
              |                    Rust Scanner
              |                           |
              |                  librustzcash
              |                           |
              |                           v
              |                       lightwalletd
              |                         gRPC
              |                           |
              |                           v
              |                         Zebra
              |                           |
              |                           v
              |                      Zcash Network
              |
              v
        Public Checkout
```

## 3.2. Responsibility Separation

### Next.js

Responsible for:

- Merchant dashboard.
- Authentication interfaces.
- Product management.
- Invoice management.
- Checkout page.
- Displaying payment statuses.

### Go API

Responsible for:

- User authentication using JWT.
- Merchant management.
- Product management.
- Invoice creation.
- Pricing.
- Payment business rules.
- Database access.
- Exposing the REST API.

### Go Worker

Responsible for:

- Consuming wallet scanner events.
- Processing detected payments.
- Updating payment confirmation status.
- Reconciliation.
- Invoice expiration.
- Webhook delivery.

### Rust Wallet Scanner

Responsible for:

- Wallet synchronization.
- Viewing-key-based scanning.
- Receiving-address management.
- Detection of incoming notes.
- Reporting wallet synchronization status.

### lightwalletd

Responsible for:

- Providing compact blocks.
- Serving light-wallet gRPC requests.
- Maintaining its block cache.
- Providing blockchain information to the Wallet Scanner.

### Zebra

Responsible for:

- Maintaining a synchronized Zcash full node.
- Validating blocks and transactions.
- Providing the RPC backend required by lightwalletd.

### PostgreSQL

Stores business application data.

### SQLite

Stores the Rust light client's local synchronization and wallet state.

The application must never directly manipulate internal wallet SQLite tables while the scanner is operating. Use the official wallet client APIs.

---

# 4. Authentication and Authorization

## 4.1. Authentication Mechanism

All dashboard authentication must use JWT-based authentication.

The system must implement:

- Access JWT.
- Refresh token.
- Token renewal.
- Token revocation.
- Logout.
- Protected API endpoints.

## 4.2. Access Token

Access token requirements:

- Token type: JWT.
- Default expiration: 15 minutes.
- Signing algorithm: EdDSA using Ed25519.
- Signing keys loaded through Docker Secrets or protected server configuration.
- No signing secrets hardcoded in source code.

Required JWT claims:

| Claim | Description |
|---|---|
| iss | Token issuer |
| sub | User UUID |
| aud | Intended API audience |
| iat | Issued-at timestamp |
| exp | Expiration timestamp |
| jti | Unique token identifier |

The API must validate the signature, configured algorithm, issuer, audience, expiration, and required claims.

The JWT must not contain passwords, viewing keys, private keys, or other sensitive information.

## 4.3. Refresh Token

Refresh tokens must:

- Be cryptographically random.
- Have a configurable lifetime, initially 30 days.
- Be rotated on every successful refresh.
- Be stored in the database as a cryptographic hash, never in plaintext.
- Be revocable.
- Be associated with a user session.

The refresh token is a separate opaque credential, not a long-lived access JWT. This makes session revocation and token rotation easier to control.

## 4.4. Cookie Storage

Tokens must not be stored in `localStorage` or `sessionStorage`.

Use secure cookies.

Recommended settings:

```text
HttpOnly = true
Secure = true in production
SameSite = Lax
Path = /
Domain = not explicitly set
```

Access and refresh tokens must use separate cookies.

Production frontend and API should preferably share one public origin behind the reverse proxy.

## 4.5. CSRF Protection

Because browser authentication uses cookies, unsafe requests require CSRF protection.

Requirements:

- Validate the `Origin` header.
- Use a CSRF token mechanism for state-changing requests.
- Restrict allowed origins.
- Do not configure wildcard CORS with credentials.

## 4.6. Password Security

- Store passwords using Argon2id.
- Never store plaintext passwords.
- Enforce reasonable password-length requirements.
- Implement login rate limiting.
- Use generic authentication error messages to avoid account enumeration.

## 4.7. User Roles

Initial roles:

| Role | Permissions |
|---|---|
| owner | Full control over merchant workspace |
| admin | Manage products, invoices and settings |
| manager | Manage products and invoices |
| cashier | View and create invoices |
| viewer | Read-only access |

Every private business endpoint must verify that the authenticated user belongs to the requested merchant workspace.

A user must never gain access to another merchant's data by changing a UUID in a request.

The database remains the source of truth for user-to-merchant membership and permissions.

## 4.8. Authentication API

| Method | Endpoint | Description |
|---|---|---|
| POST | /api/v1/auth/register | Register user and merchant |
| POST | /api/v1/auth/login | Authenticate user |
| POST | /api/v1/auth/refresh | Rotate refresh token and issue new access token |
| POST | /api/v1/auth/logout | Revoke current session |
| POST | /api/v1/auth/logout-all | Revoke all active sessions |
| GET | /api/v1/auth/me | Get authenticated user |

---

# 5. Merchant Management

## 5.1. Merchant Workspace

Every registered business must have its own Merchant Workspace.

Merchant fields:

- ID.
- Business name.
- Description.
- Contact email.
- Default currency.
- Created timestamp.
- Updated timestamp.

A user may belong to multiple merchant workspaces.

## 5.2. Merchant Settings

The merchant must be able to:

- View business information.
- Update business information.
- Set default fiat currency.
- View wallet connection status.
- View selected Zcash network.
- Manage authorized team members in a later iteration.

---

# 6. Product Management

## 6.1. Product Model

Fields:

- ID.
- Merchant ID.
- Name.
- Description.
- Price.
- Currency.
- Image URL.
- Active status.
- Created timestamp.
- Updated timestamp.

## 6.2. Required Operations

- Create product.
- List products.
- Get product.
- Update product.
- Deactivate product.
- Search and filter products.

Products must belong to a merchant.

Deleting or changing a product must not change historical invoice records.

Invoice items must preserve the original product name and price at the time of order creation.

## 6.3. API

| Method | Endpoint | Description |
|---|---|---|
| GET | /api/v1/products | List merchant products |
| POST | /api/v1/products | Create product |
| GET | /api/v1/products/{id} | Get product |
| PATCH | /api/v1/products/{id} | Update product |
| DELETE | /api/v1/products/{id} | Deactivate product |

---

# 7. Wallet Connection

## 7.1. Purpose

Each merchant must connect a dedicated Zcash business wallet account.

The Wallet Scanner requires appropriate read-only wallet credentials to scan for incoming payments.

## 7.2. Wallet Connection Information

The system must track:

- Merchant ID.
- Wallet provider.
- Zcash network.
- Scanner account identifier.
- Wallet synchronization status.
- Last synchronization timestamp.
- Last known block height.
- Connection status.

## 7.3. Viewing Key Requirements

The system may accept an appropriate Unified Full Viewing Key or another SDK-supported read-only wallet credential.

The exact credential format must be verified against the selected Zcash SDK and address derivation workflow.

Requirements:

- No spending keys.
- No seed phrase.
- No private transaction-signing capability.
- Viewing credentials must never appear in API responses.
- Viewing credentials must never be written to application logs.
- Credentials must be encrypted at rest.
- Only the Wallet Scanner should receive the credentials required for scanning.

The platform must explain to merchants that viewing keys expose wallet information and require explicit consent before connection.

## 7.4. Receiving Address Strategy

The preferred strategy is a unique receiving address for every Invoice.

Address derivation must be handled by the Wallet Scanner.

The address must be associated with:

- Merchant ID.
- Wallet connection.
- Invoice ID.
- Address derivation index or wallet reference.

The Scanner must persist its derivation state.

**Technical validation requirement:** The initial proof of concept must confirm that the selected SDK can derive the required invoice-specific receiving addresses from the chosen read-only credentials and that the merchant wallet can spend funds received at those addresses.

A shared address with invoice memo identification may only be used as a separately tested fallback. The system must never silently switch from unique-address matching to ambiguous shared-address matching.

---

# 8. Pricing Service

## 8.1. Purpose

Pricing Service converts invoice amounts from fiat currencies into ZEC.

The initial supported business currency is KZT.

## 8.2. Requirements

- Retrieve ZEC/KZT exchange rates.
- Cache exchange rates.
- Store the rate source.
- Record when the rate was obtained.
- Create invoice-specific price quotes.
- Apply quote expiration.
- Reject unavailable or expired quotes.

The exchange rate provider must be abstracted behind an interface so that its implementation can be changed without modifying Invoice Service.

## 8.3. Calculation

For a product with a fiat price:

```text
ZEC amount = Fiat amount / ZEC price in fiat
```

Conversion must use precise decimal arithmetic.

The final amount must be represented as integer zatoshi.

Recommended rounding policy: round the required amount up to the next zatoshi, ensuring the converted invoice amount is not reduced by rounding.

Never use `float32` or `float64` for financial calculations.

## 8.4. Quote Expiration

Default quote validity: 15 minutes.

The quote is stored with the Invoice and remains fixed for that Invoice.

If the rate provider is unavailable:

- New invoices must not use an arbitrarily stale rate.
- An existing unexpired quote remains valid.
- An expired quote must not be treated as current.

---

# 9. Invoice Management

## 9.1. Purpose

Invoice represents a payment request generated for a merchant.

It connects the business order with the expected ZEC payment.

## 9.2. Invoice Creation Sources

An Invoice may be created:

1. Through Merchant Dashboard.
2. Through the public REST API integration for external shops.

## 9.3. Invoice Creation Flow

1. Merchant selects products.
2. Merchant specifies quantities.
3. Backend validates product ownership and availability.
4. Backend calculates fiat total.
5. Pricing Service provides a current exchange rate.
6. Backend creates an immutable rate quote.
7. ZEC amount is calculated.
8. Wallet Scanner provides a receiving address.
9. Backend generates ZIP-321 URI.
10. Invoice is saved in PostgreSQL.
11. Public checkout URL is generated.

All critical Invoice creation operations must be protected against duplicate submission.

Support an `Idempotency-Key` request header for API-based creation.

## 9.4. Invoice Fields

- ID.
- Merchant ID.
- Public token.
- External reference (optional).
- Currency.
- Total fiat amount.
- Exchange rate.
- Exchange rate source.
- Expected ZEC amount in zatoshi.
- Received ZEC amount in zatoshi.
- Receiving address.
- Payment URI.
- Network.
- Status.
- Created timestamp.
- Expiration timestamp.
- Paid timestamp.

## 9.5. Expiration

Default lifetime: 15 minutes.

The value must be configurable.

The public token must be cryptographically random and unguessable.

A customer must be able to open the checkout page without authentication.

## 9.6. Invoice Statuses

| Status | Description |
|---|---|
| pending | Waiting for payment |
| detected | Incoming payment detected |
| confirming | Required confirmations not yet reached |
| paid | Full required amount confirmed |
| underpaid | Received amount is lower than required |
| overpaid | Received amount exceeds expected amount |
| expired | Invoice expired without a completed payment |
| cancelled | Invoice cancelled by merchant |
| review_required | Requires manual investigation |

Partial payments must be recorded. The system must not mark a partially paid invoice as fully paid.

Payments received after Invoice expiration must still be recorded and must be visible for manual review.

A transaction removed by a chain reorganization must not remain falsely marked as confirmed.

---

# 10. ZIP-321 Payment Generation

## 10.1. Standard

All payment requests must follow the Zcash ZIP-321 standard.

ZIP-321 allows compatible wallets to construct payment transactions from payment request links and QR codes.

## 10.2. Required Outputs

For every Invoice, the backend must generate:

- Payment URI.
- Receiving address.
- Requested amount.
- Optional payment memo or message.
- Public checkout URL.

## 10.3. URI Generation

Example of a simplified URI:

```text
zcash:<RECEIVING_ADDRESS>?amount=0.03700000
```

The implementation must follow ZIP-321 parameter encoding rules.

The URI must not be assembled through unsafe manual string concatenation.

Memo serialization must follow the ZIP specification and wallet compatibility requirements.

## 10.4. QR Code

The checkout page must display a QR code representing the generated payment URI.

The QR code must be scannable by a compatible Zcash wallet.

The frontend must not fabricate payment data or modify the requested amount.

---

# 11. Wallet Scanner Service

## 11.1. General Description

Wallet Scanner is an independent Rust application.

Its primary responsibility is scanning the Zcash blockchain for incoming wallet payments.

It must not contain merchant business logic or manipulate Invoice statuses directly.

## 11.2. Technology

- Rust.
- `zcash_client_backend`.
- `zcash_client_sqlite`.
- `lightwalletd-tonic`.
- `tonic`.
- SQLite.
- Official Zcash protocol libraries.

## 11.3. Responsibilities

- Manage registered wallet accounts.
- Manage viewing-key-based scanning.
- Maintain compact block synchronization.
- Detect incoming shielded outputs.
- Extract payment values.
- Identify associated receiving addresses.
- Record transaction references.
- Track confirmation information.
- Handle reorganization and wallet rewind scenarios.
- Persist wallet synchronization state.

## 11.4. Scanner Data

When an incoming payment is detected, Scanner should provide:

- Unique scanner payment identifier.
- Merchant or wallet account reference.
- Receiving address or address reference.
- Transaction ID, where available.
- Pool information.
- Output reference or note identifier, where available.
- Amount in zatoshi.
- Inclusion block height.
- Confirmation count or sufficient chain data to calculate it.
- Detection timestamp.
- Memo, only when needed and available.

The scanner must not fabricate sender identity.

Shielded payments must not depend on public address indexing or public block explorer metadata.

## 11.5. Internal Communication

The Rust Scanner must expose a private gRPC service consumed by the Go Worker.

The gRPC service must not be publicly accessible.

Required operations:

```text
HealthCheck
RegisterWallet
GetWalletStatus
CreateReceivingAddress
ListDetectedPayments
StreamDetectedPayments
GetPaymentDetails
GetSyncStatus
```

The exact protobuf structures must be defined in a shared `proto` directory.

## 11.6. Payment Events

Recommended internal event types:

```text
PAYMENT_DETECTED
PAYMENT_UPDATED
PAYMENT_CONFIRMED
PAYMENT_REMOVED
WALLET_SYNC_UPDATED
```

The event stream must support resuming from a cursor or sequence identifier.

The Go Worker must be able to recover after a temporary disconnect without losing payment events.

All payment processing must be idempotent.

## 11.7. SQLite State

The Scanner must maintain persistent SQLite state.

The current `zcash_client_sqlite` architecture uses a cache database and a wallet data database.

Both must be stored on persistent volumes.

The Scanner must not bypass the official wallet storage APIs to mutate wallet data.

---

# 12. lightwalletd Integration

## 12.1. Purpose

lightwalletd acts as the light-wallet gateway between Wallet Scanner and Zebra.

It is responsible for serving the compact block data and other supported light-wallet requests.

## 12.2. Requirements

- Use the official `zcash/lightwalletd` Go implementation.
- Connect to the Zebra RPC backend.
- Configure the appropriate Zcash network.
- Maintain a persistent block cache.
- Expose the required gRPC interface to Wallet Scanner.
- Use tested, pinned versions.
- Provide health-check functionality.

## 12.3. Security

lightwalletd must run inside the private Docker network.

Its gRPC and HTTP ports must not be publicly exposed unless there is a separately designed public light-wallet service requirement.

Production connections that cross a network boundary must use authenticated, encrypted transport.

Development-only insecure TLS bypass options must never be enabled in production.

## 12.4. Zebra Compatibility

Zebra's JSON-RPC endpoint must be accessible only to trusted infrastructure containers.

The cookie authentication compatibility setting required by lightwalletd must be configured according to the selected Zebra version.

If cookie authentication must be disabled for the integration, the RPC service must remain isolated inside the private Docker network and must never be published to the public internet.

---

# 13. Go Backend Architecture

## 13.1. Modules

The Go backend must be divided into independent modules.

### Auth

- Registration.
- Login.
- JWT creation and validation.
- Refresh token rotation.
- Session revocation.
- Authorization middleware.

### Merchant

- Merchant creation.
- Merchant settings.
- Merchant membership.

### Product

- Product CRUD.
- Product filtering.

### Invoice

- Invoice creation.
- Invoice retrieval.
- Invoice cancellation.
- Invoice expiration management.

### Pricing

- Exchange-rate retrieval.
- Quote creation.
- Fiat-to-ZEC calculation.

### Payment

- Payment records.
- Payment reconciliation.
- Payment status calculation.
- Confirmation processing.

### Zcash

- ZIP-321 URI generation.
- Scanner gRPC client.
- Wallet connection management.

### Dashboard

- Sales statistics.
- Recent orders.
- Payment summary.

### Webhook

- Webhook endpoint management.
- Event delivery.
- Retry handling.

## 13.2. Recommended Go Project Structure

```text
backend/
├── cmd/
│   ├── api/
│   │   └── main.go
│   └── worker/
│       └── main.go
│
├── internal/
│   ├── auth/
│   ├── merchant/
│   ├── product/
│   ├── invoice/
│   ├── payment/
│   ├── pricing/
│   ├── zcash/
│   ├── dashboard/
│   ├── webhook/
│   ├── worker/
│   ├── repository/
│   ├── database/
│   ├── transport/
│   │   └── http/
│   │       ├── handlers/
│   │       ├── middleware/
│   │       └── router.go
│   └── config/
│
├── migrations/
├── tests/
├── Dockerfile
├── go.mod
└── go.sum
```

## 13.3. Architectural Principles

- HTTP handlers must remain thin.
- Domain logic belongs in services.
- Database queries belong in repositories.
- External integrations must be accessed through interfaces.
- Avoid circular dependencies.
- Keep configuration outside business logic.
- Use dependency injection through constructors.
- Use structured error handling.
- Use transactions for operations involving multiple business records.

---

# 14. PostgreSQL Database Design

All primary entity identifiers must use UUID.

All timestamps must use `TIMESTAMPTZ` and be stored in UTC.

## 14.1. users

Stores registered platform users.

Fields:

- id UUID PRIMARY KEY
- email VARCHAR(255) UNIQUE
- password_hash TEXT
- name VARCHAR(255)
- is_active BOOLEAN
- created_at TIMESTAMPTZ
- updated_at TIMESTAMPTZ

## 14.2. merchants

Stores business workspaces.

Fields:

- id UUID PRIMARY KEY
- name VARCHAR(255)
- description TEXT
- email VARCHAR(255)
- default_currency VARCHAR(3)
- created_at TIMESTAMPTZ
- updated_at TIMESTAMPTZ

## 14.3. merchant_members

Connects users and merchants.

Fields:

- merchant_id UUID REFERENCES merchants(id)
- user_id UUID REFERENCES users(id)
- role VARCHAR(32)
- created_at TIMESTAMPTZ

Constraint:

```text
UNIQUE(merchant_id, user_id)
```

## 14.4. refresh_sessions

Stores refresh-token sessions.

Fields:

- id UUID PRIMARY KEY
- user_id UUID REFERENCES users(id)
- token_hash TEXT UNIQUE
- expires_at TIMESTAMPTZ
- revoked_at TIMESTAMPTZ NULL
- last_used_at TIMESTAMPTZ
- created_at TIMESTAMPTZ
- user_agent TEXT NULL
- ip_address INET NULL

Raw refresh tokens must never be stored.

## 14.5. products

Fields:

- id UUID PRIMARY KEY
- merchant_id UUID REFERENCES merchants(id)
- name VARCHAR(255)
- description TEXT
- price NUMERIC(18,2)
- currency VARCHAR(3)
- image_url TEXT NULL
- is_active BOOLEAN
- created_at TIMESTAMPTZ
- updated_at TIMESTAMPTZ

## 14.6. wallet_connections

Fields:

- id UUID PRIMARY KEY
- merchant_id UUID REFERENCES merchants(id)
- provider VARCHAR(50)
- network VARCHAR(32)
- scanner_account_id TEXT UNIQUE
- status VARCHAR(32)
- last_sync_height BIGINT NULL
- last_sync_at TIMESTAMPTZ NULL
- created_at TIMESTAMPTZ
- updated_at TIMESTAMPTZ

Raw viewing keys must not be stored in this table.

The table stores only metadata and references to the scanner's securely managed credentials.

## 14.7. wallet_addresses

Fields:

- id UUID PRIMARY KEY
- wallet_connection_id UUID REFERENCES wallet_connections(id)
- invoice_id UUID NULL
- address TEXT
- derivation_reference TEXT NULL
- network VARCHAR(32)
- created_at TIMESTAMPTZ

Constraints:

- Address must be associated with the correct wallet connection.
- Invoice-specific addresses must not be shared between unrelated invoices.
- The same address must not be assigned ambiguously to multiple active invoices.

## 14.8. invoices

Fields:

- id UUID PRIMARY KEY
- merchant_id UUID REFERENCES merchants(id)
- public_token TEXT UNIQUE
- external_reference TEXT NULL
- currency VARCHAR(3)
- total_fiat NUMERIC(18,2)
- exchange_rate NUMERIC(30,12)
- exchange_rate_source TEXT
- amount_zatoshi BIGINT
- received_zatoshi BIGINT DEFAULT 0
- receiving_address TEXT
- payment_uri TEXT
- network VARCHAR(32)
- status VARCHAR(32)
- expires_at TIMESTAMPTZ
- paid_at TIMESTAMPTZ NULL
- created_at TIMESTAMPTZ
- updated_at TIMESTAMPTZ

Indexes:

- merchant_id
- status
- created_at
- expires_at

## 14.9. invoice_items

Fields:

- id UUID PRIMARY KEY
- invoice_id UUID REFERENCES invoices(id)
- product_id UUID NULL
- product_name VARCHAR(255)
- unit_price NUMERIC(18,2)
- quantity INTEGER
- total_price NUMERIC(18,2)

Invoice items must preserve historical product data.

## 14.10. payments

Fields:

- id UUID PRIMARY KEY
- invoice_id UUID REFERENCES invoices(id)
- wallet_connection_id UUID REFERENCES wallet_connections(id)
- scanner_payment_id TEXT UNIQUE
- transaction_id TEXT NULL
- pool VARCHAR(32) NULL
- output_reference TEXT NULL
- amount_zatoshi BIGINT
- confirmations INTEGER DEFAULT 0
- block_height BIGINT NULL
- status VARCHAR(32)
- detected_at TIMESTAMPTZ
- confirmed_at TIMESTAMPTZ NULL
- created_at TIMESTAMPTZ

The scanner's unique payment identifier must be used to prevent duplicate records.

A transaction may contain multiple relevant outputs, therefore transaction ID alone must not be treated as a globally unique payment record.

## 14.11. exchange_rate_quotes

Fields:

- id UUID PRIMARY KEY
- base_currency VARCHAR(3)
- quote_currency VARCHAR(3)
- rate NUMERIC(30,12)
- source VARCHAR(100)
- fetched_at TIMESTAMPTZ
- expires_at TIMESTAMPTZ

## 14.12. api_keys

Future integration support.

Fields:

- id UUID PRIMARY KEY
- merchant_id UUID REFERENCES merchants(id)
- name VARCHAR(100)
- key_hash TEXT UNIQUE
- scopes JSONB
- last_used_at TIMESTAMPTZ NULL
- expires_at TIMESTAMPTZ NULL
- revoked_at TIMESTAMPTZ NULL
- created_at TIMESTAMPTZ

Raw API keys must be displayed only once when generated.

## 14.13. webhook_endpoints

Fields:

- id UUID PRIMARY KEY
- merchant_id UUID REFERENCES merchants(id)
- url TEXT
- secret_hash TEXT
- subscribed_events JSONB
- is_active BOOLEAN
- created_at TIMESTAMPTZ

Webhook signing secrets must be securely managed.

## 14.14. webhook_deliveries

Fields:

- id UUID PRIMARY KEY
- webhook_endpoint_id UUID REFERENCES webhook_endpoints(id)
- event_id UUID
- event_type VARCHAR(100)
- status VARCHAR(32)
- attempts INTEGER
- response_code INTEGER NULL
- next_retry_at TIMESTAMPTZ NULL
- created_at TIMESTAMPTZ
- delivered_at TIMESTAMPTZ NULL

---

# 15. REST API Specification

All application endpoints must use:

```text
/api/v1
```

## 15.1. Dashboard

| Method | Endpoint | Description |
|---|---|---|
| GET | /dashboard/summary | Sales summary |
| GET | /dashboard/recent-invoices | Recent orders |
| GET | /dashboard/payments | Recent payments |

## 15.2. Merchant

| Method | Endpoint | Description |
|---|---|---|
| GET | /merchant | Get current merchant |
| PATCH | /merchant | Update merchant settings |

## 15.3. Wallet

| Method | Endpoint | Description |
|---|---|---|
| POST | /wallet/connect | Connect merchant wallet |
| GET | /wallet | Get wallet connection |
| GET | /wallet/status | Get synchronization status |
| POST | /wallet/disconnect | Disconnect wallet |

The wallet connection request must never accept a spending key or seed phrase.

## 15.4. Invoice

| Method | Endpoint | Description |
|---|---|---|
| GET | /invoices | List invoices |
| POST | /invoices | Create invoice |
| GET | /invoices/{id} | Get invoice |
| POST | /invoices/{id}/cancel | Cancel invoice |

## 15.5. Public Checkout

These endpoints do not require merchant authentication.

| Method | Endpoint | Description |
|---|---|---|
| GET | /public/checkout/{token} | Get public invoice data |
| GET | /public/checkout/{token}/status | Get payment status |

Public responses must expose only the information needed to complete and monitor payment.

## 15.6. Products

| Method | Endpoint | Description |
|---|---|---|
| GET | /products | List products |
| POST | /products | Create product |
| GET | /products/{id} | Get product |
| PATCH | /products/{id} | Update product |
| DELETE | /products/{id} | Deactivate product |

## 15.7. External Integrations

The following endpoints are part of the integration phase:

| Method | Endpoint | Description |
|---|---|---|
| POST | /integrations/api-keys | Create API key |
| GET | /integrations/api-keys | List API keys |
| DELETE | /integrations/api-keys/{id} | Revoke API key |
| POST | /integrations/webhooks | Create webhook |
| GET | /integrations/webhooks | List webhooks |
| DELETE | /integrations/webhooks/{id} | Delete webhook |

External store integrations must use scoped API keys rather than merchant dashboard JWT credentials.

---

# 16. Example API Contracts

## 16.1. Create Invoice

Request:

```http
POST /api/v1/invoices
Authorization: Cookie-based JWT session
Idempotency-Key: 7b36...
Content-Type: application/json
```

```json
{
  "items": [
    {
      "product_id": "PRODUCT_UUID",
      "quantity": 2
    }
  ],
  "currency": "KZT"
}
```

Response:

```json
{
  "id": "INVOICE_UUID",
  "status": "pending",
  "currency": "KZT",
  "total_fiat": "37000.00",
  "exchange_rate": "1000000.000000000000",
  "amount_zec": "0.03700000",
  "amount_zatoshi": 3700000,
  "receiving_address": "UNIFIED_ADDRESS",
  "payment_uri": "zcash:...",
  "checkout_url": "https://example.com/checkout/...",
  "expires_at": "2026-12-19T15:30:00Z"
}
```

The example uses an illustrative exchange rate, not a real quotation.

## 16.2. Public Checkout Status

Response:

```json
{
  "invoice_id": "INVOICE_UUID",
  "status": "confirming",
  "amount_zec": "0.03700000",
  "received_zec": "0.03700000",
  "confirmations": 1,
  "required_confirmations": 1
}
```

The confirmation requirement must be configured separately for Testnet and Mainnet.

---

# 17. Payment Processing

## 17.1. Payment Lifecycle

The expected business process:

1. Merchant creates an Invoice.
2. Backend calculates the expected fiat total.
3. Pricing Service calculates the ZEC amount.
4. Wallet Scanner provides a receiving address.
5. Backend creates a ZIP-321 payment request.
6. Customer opens Checkout.
7. Customer scans the QR code using a compatible wallet.
8. Customer approves and sends the payment.
9. Wallet Scanner detects the incoming shielded output.
10. Scanner reports the payment to Go Worker.
11. Worker verifies the payment association and amount.
12. Worker updates confirmation state.
13. Invoice status is recalculated.
14. Checkout and Dashboard display the updated status.

## 17.2. Payment Validation

The Go Worker must validate:

- Correct merchant wallet connection.
- Correct receiving address.
- Correct Invoice association.
- Expected amount.
- Actual received amount.
- Network.
- Confirmation count.
- Duplicate detection.
- Invoice expiration state.

The system must not trust a frontend payment confirmation.

## 17.3. Confirmations

Required confirmations must be configurable by network.

For the Testnet demo, one confirmation may be sufficient.

Mainnet confirmation policy must be configured independently and must not automatically inherit the Testnet setting.

The Worker must account for chain reorganizations.

If a previously detected payment is removed from the canonical chain:

- The payment status must be recalculated.
- The affected Invoice must be reopened or moved to review.
- A false Paid status must not persist.

## 17.4. Multiple Payments

The system must support more than one incoming payment associated with an Invoice.

Received amounts must be aggregated using integer zatoshi.

The Invoice must not be marked Paid until its payment requirements are actually satisfied.

---

# 18. Frontend Specification

## 18.1. Routes

```text
/login
/register

/dashboard

/products
/products/create
/products/[id]

/invoices
/invoices/create
/invoices/[id]

/settings
/settings/wallet
/settings/business
/settings/integrations

/checkout/[token]
```

## 18.2. Login

Requirements:

- Email field.
- Password field.
- Submit button.
- Loading state.
- Error handling.
- Redirect to Dashboard after successful login.

## 18.3. Registration

Fields:

- Business name.
- Owner name.
- Email.
- Password.
- Password confirmation.

Successful registration creates a User and Merchant Workspace.

## 18.4. Dashboard

Display:

- Total invoices.
- Paid invoices.
- Pending invoices.
- Total sales in fiat currency.
- Total received in ZEC.
- Recent transactions.
- Latest invoices.
- Wallet connection status.
- Wallet synchronization status.

## 18.5. Products Page

Display:

- Product name.
- Price.
- Currency.
- Active state.
- Creation date.

Provide product creation, editing, filtering, and deactivation.

## 18.6. Invoices Page

Display:

- Invoice ID.
- Creation date.
- Total fiat amount.
- Required ZEC amount.
- Received ZEC amount.
- Payment status.
- Expiration timestamp.

Filters:

- All.
- Pending.
- Detected.
- Confirming.
- Paid.
- Underpaid.
- Overpaid.
- Expired.
- Cancelled.

## 18.7. Checkout Page

The public Checkout Page must display:

- Merchant name.
- Invoice details.
- Product list.
- Fiat total.
- Requested ZEC total.
- QR code.
- Receiving address.
- Copy-address control.
- Payment URI.
- Remaining expiration time.
- Current payment status.

The page must work without authentication.

The payment status should update automatically.

For the MVP, use polling with an interval of approximately 3–5 seconds.

Server-Sent Events may be introduced in a later iteration.

## 18.8. Wallet Settings

Display:

- Connected wallet.
- Network.
- Wallet status.
- Last synchronization time.
- Current scanned block height.
- Connection/disconnection controls.

Viewing credentials must never be displayed again after a successful connection.

---

# 19. Background Worker

## 19.1. Payment Event Consumer

The Go Worker must consume scanner events using the internal gRPC interface.

The Worker must persist event processing results before acknowledging successful processing or advancing its durable cursor.

This prevents event loss if the Worker stops unexpectedly.

## 19.2. Reconciliation

For each payment:

1. Receive scanner event.
2. Validate the network.
3. Resolve wallet connection.
4. Resolve receiving address.
5. Find Invoice.
6. Verify Invoice association.
7. Insert payment idempotently.
8. Recalculate received amount.
9. Recalculate confirmations.
10. Update Invoice status.
11. Publish internal domain event.

## 19.3. Invoice Expiration

The Worker periodically checks expired invoices.

An invoice without payment may transition to Expired.

An invoice with partial or late payment must remain visible for reconciliation and must not be silently discarded.

## 19.4. Pricing Refresh

The Worker refreshes exchange-rate data according to a configurable interval.

## 19.5. Webhook Dispatcher

For the integration phase:

- Dispatch invoice events.
- Sign webhook payloads.
- Retry failed deliveries.
- Apply exponential backoff.
- Prevent repeated delivery from creating incorrect external state.

---

# 20. Docker Compose Specification

## 20.1. Required Services

```text
frontend
api
worker
wallet-scanner
postgres
zebra
lightwalletd
reverse-proxy
```

## 20.2. Container Responsibilities

| Service | Description |
|---|---|
| frontend | Next.js application |
| api | Go REST API |
| worker | Go payment processing |
| wallet-scanner | Rust wallet service |
| postgres | Main application database |
| zebra | Zcash full node |
| lightwalletd | Light-wallet gateway |
| reverse-proxy | HTTPS termination and routing |

## 20.3. Docker Compose Requirements

- Every application component must run in a container.
- PostgreSQL data must persist across restarts.
- Zebra blockchain data must use persistent storage.
- lightwalletd cache must use persistent storage.
- Scanner SQLite files must use persistent storage.
- Containers must have restart policies.
- Health checks must be defined where supported.
- Internal services must not publish unnecessary ports.
- Configuration must be provided through environment variables and secrets.
- Production secrets must not be committed to Git.

## 20.4. Networks

At minimum, define:

**Public network**

Used only by the reverse proxy and public application entry points.

**Private application network**

Used by Go API, Worker, PostgreSQL, and Scanner.

**Private Zcash network**

Used by Scanner, lightwalletd, and Zebra.

PostgreSQL, Scanner gRPC, lightwalletd gRPC, Zebra RPC, and internal service ports must not be exposed publicly.

Only the reverse proxy should publish application HTTP/HTTPS ports.

## 20.5. Persistent Volumes

```text
postgres_data
zebra_data
lightwalletd_data
wallet_scanner_data
```

The Scanner volume must preserve both required SQLite state databases.

Wallet credentials must use secure secret management and encryption at rest.

## 20.6. Environment Configuration

Provide:

```text
.env.example
```

Configuration must include:

- Application environment.
- Public application URL.
- PostgreSQL connection.
- JWT issuer.
- JWT audience.
- JWT signing key reference.
- Refresh-token configuration.
- Zcash network.
- Zebra RPC endpoint.
- lightwalletd gRPC endpoint.
- Scanner gRPC endpoint.
- Exchange-rate provider configuration.
- Logging level.

Private signing keys and wallet credentials must use protected Docker Secrets or equivalent secret management, not ordinary committed configuration files.

---

# 21. Production Deployment — Rocky Linux

## 21.1. Target Environment

The project will be deployed to a dedicated server running Rocky Linux.

Initial deployment target:

- Rocky Linux 9.
- x86_64 architecture.
- Docker Engine.
- Docker Compose plugin.
- SSH administration.
- Public DNS hostname.
- TLS certificate.
- Persistent server storage.

Rocky Linux major version and server architecture must be confirmed before building production images.

## 21.2. Server Requirements

The server must provide sufficient resources for:

- Zebra blockchain synchronization.
- lightwalletd block caching.
- Wallet Scanner synchronization.
- PostgreSQL.
- Go API and Worker.
- Next.js.

CPU, RAM, and storage requirements must be established through Testnet load and synchronization measurements before final server provisioning.

Storage must account for blockchain growth and persistent wallet state.

## 21.3. Docker Installation

Install Docker Engine and the official Docker Compose plugin using the supported Rocky Linux installation procedure.

Docker must be enabled to start automatically after server reboot.

## 21.4. Firewall

Only required public services may be accessible.

Expected public entry points:

- TCP 80 for HTTP/ACME challenges and redirect.
- TCP 443 for HTTPS.
- SSH from trusted administration addresses.

Zebra RPC, lightwalletd, Scanner gRPC, and PostgreSQL must remain internal.

## 21.5. Reverse Proxy

A reverse proxy must:

- Terminate HTTPS.
- Redirect HTTP to HTTPS.
- Route application traffic to Next.js.
- Route `/api/` traffic to Go API.
- Set secure forwarding headers.
- Apply reasonable request-size limits.
- Support certificate renewal.

Caddy or Nginx may be used.

## 21.6. Production Security

- Keep SELinux enabled unless an explicitly justified configuration requires otherwise.
- Configure firewalld.
- Restrict SSH access.
- Avoid publishing internal service ports.
- Use Docker Secrets or protected secret files.
- Restrict file permissions.
- Use TLS for all public connections.
- Protect PostgreSQL with a strong password.
- Use separate database credentials for application components where practical.
- Never expose wallet credentials in logs.

## 21.7. Deployment Procedure

The standard deployment process:

1. Provision Rocky Linux.
2. Apply system updates.
3. Install Docker Engine and Compose.
4. Configure firewall and SSH.
5. Configure DNS.
6. Configure TLS.
7. Clone the application repository.
8. Configure environment variables and secrets.
9. Build Docker images.
10. Run database migrations.
11. Start containers using Docker Compose.
12. Check service health.
13. Verify the Zcash node and lightwalletd synchronization.
14. Verify wallet scanner status.
15. Execute an end-to-end payment test.

Deployment must be reproducible from repository configuration and documented instructions.

## 21.8. Operations

Production deployment must include:

- Container restart policies.
- Application health checks.
- Centralized or consistently structured logs.
- PostgreSQL backups.
- Wallet state backups.
- Blockchain data persistence.
- Disk-space monitoring.
- Container resource monitoring.
- Documented recovery instructions.

Backups must be tested through an actual restoration procedure.

SQLite backups must use a consistent backup method rather than blindly copying an actively changing database file.

---

# 22. Security Requirements

## 22.1. Application Security

- Validate all incoming requests.
- Use parameterized SQL queries.
- Protect against SQL injection.
- Validate user permissions.
- Apply rate limits.
- Restrict request sizes.
- Use proper HTTP security headers.
- Avoid exposing internal errors to clients.
- Log security-relevant events.

## 22.2. JWT Security

- Use a fixed permitted signing algorithm.
- Validate issuer and audience.
- Validate expiration.
- Reject invalid or expired tokens.
- Implement refresh rotation.
- Support session revocation.
- Use secure cookies.
- Protect cookie-authenticated mutations against CSRF.

## 22.3. Wallet Security

- Never request spending keys.
- Never request seed phrases.
- Never store signing credentials.
- Restrict Wallet Scanner access.
- Encrypt viewing credentials.
- Protect persistent scanner data.
- Avoid logging viewing keys and wallet memos.
- Require explicit merchant consent for viewing-key access.
- Use dedicated business wallet accounts.

## 22.4. Blockchain Security

- Use Testnet for development and demonstration.
- Validate the expected network.
- Verify receiving address association.
- Verify incoming payment amount.
- Support duplicate detection.
- Handle chain reorganizations.
- Do not rely on public explorers to discover shielded payments.
- Do not trust frontend payment status.

## 22.5. Internal Service Security

- Internal gRPC endpoints must not be publicly accessible.
- Zebra RPC must be restricted to the private network.
- lightwalletd access must be restricted to trusted clients.
- Use service authentication where services communicate across untrusted network boundaries.
- Keep internal service credentials separate from merchant authentication.

---

# 23. Non-Functional Requirements

## 23.1. Performance

- Normal API requests must not wait for blockchain synchronization.
- Blockchain scanning must happen asynchronously.
- Database queries must use appropriate indexes.
- Dashboard responses should not trigger direct RPC calls to Zebra.
- Checkout status must be served from PostgreSQL or a suitable cache.

## 23.2. Reliability

- Scanner must resume from persisted wallet state.
- Worker must resume event consumption after restart.
- Duplicate scanner events must not create duplicate payments.
- PostgreSQL records must be transactionally consistent.
- Reorganizations must be handled.
- Temporary Zcash node outages must not destroy existing Invoice records.

## 23.3. Maintainability

- Separate domain logic from infrastructure.
- Use interfaces for external dependencies.
- Keep REST API contracts documented.
- Use database migrations.
- Maintain automated tests.
- Pin dependency versions.
- Keep configuration externalized.

## 23.4. Observability

Application components must provide:

- Health endpoints.
- Structured logs.
- Error reporting.
- Scanner synchronization status.
- Wallet connection status.
- Worker status.
- PostgreSQL availability status.

Sensitive wallet information must never appear in observability systems.

---

# 24. Testing Requirements

## 24.1. Go Unit Tests

Test:

- JWT creation.
- JWT validation.
- Refresh token rotation.
- Session revocation.
- Authorization checks.
- Merchant isolation.
- Product calculations.
- Invoice calculations.
- Fiat-to-ZEC conversion.
- Zatoshi conversion.
- ZIP-321 URI generation.
- Invoice lifecycle.
- Partial payments.
- Overpayments.
- Expiration handling.
- Idempotent payment processing.

## 24.2. Rust Unit Tests

Test:

- Scanner initialization.
- Wallet database initialization.
- Scanner synchronization state.
- Address derivation.
- Viewing-key import.
- Incoming payment extraction.
- Scanner cursor persistence.
- Event serialization.
- Reorganization handling.

## 24.3. Integration Tests

Test:

- Go API with PostgreSQL.
- Auth with PostgreSQL.
- Invoice creation.
- Invoice database transactions.
- Go Worker with Scanner gRPC.
- Rust Scanner with lightwalletd.
- lightwalletd with Zebra.
- Scanner restart and recovery.
- Duplicate payment events.
- Payment event resumption.

## 24.4. End-to-End Test

Required scenario:

1. Register a new merchant.
2. Connect a dedicated Testnet wallet.
3. Create a product.
4. Create an Invoice.
5. Generate a ZIP-321 URI.
6. Generate a QR code.
7. Open the public Checkout Page.
8. Scan the QR code with a compatible Zcash wallet.
9. Send a real Testnet shielded payment.
10. Wallet Scanner detects the payment.
11. Go Worker receives the event.
12. Worker records the payment.
13. Invoice status changes automatically.
14. Merchant Dashboard displays the result.

## 24.5. Infrastructure Tests

Verify:

- `docker compose up --build`.
- Container health checks.
- Service restart behavior.
- Database persistence.
- Scanner persistence.
- Zebra synchronization.
- lightwalletd synchronization.
- PostgreSQL backup and restore.
- Deployment on Rocky Linux.

---

# 25. MVP Scope and Priorities

The project must prioritize a working payment lifecycle instead of implementing every possible payment gateway feature.

## 25.1. Must Have

- Merchant registration.
- JWT authentication.
- Refresh token rotation.
- Merchant workspace.
- Product CRUD.
- Zcash wallet connection.
- Testnet support.
- Zebra integration.
- lightwalletd integration.
- Rust Wallet Scanner.
- Receiving address management.
- Fiat-to-ZEC conversion.
- ZIP-321 URI generation.
- QR-code generation.
- Invoice creation.
- Public Checkout Page.
- Incoming payment detection.
- Payment-to-Invoice matching.
- Confirmation tracking.
- Payment history.
- Automatic status updates.
- PostgreSQL.
- Docker Compose.
- Rocky Linux deployment documentation.
- README.

## 25.2. Should Have

- Dashboard sales statistics.
- Invoice filtering.
- Underpaid and Overpaid handling.
- Multiple invoices per merchant.
- Multiple wallet connections.
- Webhook delivery.
- Basic external REST API integration.
- Team member roles.
- Export payment history.

## 25.3. Could Have

- JavaScript SDK.
- WooCommerce plugin.
- Shopify integration.
- Additional fiat currencies.
- Multi-store merchant workspaces.
- Advanced reporting.
- Custom invoice expiration.
- Custom webhook event subscriptions.

## 25.4. Out of Scope

The first version must not implement:

- A cryptocurrency exchange.
- Fiat-to-ZEC exchange or custody.
- A new blockchain.
- A proprietary wallet protocol.
- Spending or signing transactions on behalf of merchants.
- Seed phrase management.
- Private key custody.
- Custom ZK-SNARK circuits.
- Custom cryptographic algorithms.
- Accounting and tax reporting systems.
- Full point-of-sale hardware integration.

---

# 26. Development Roadmap

Development must follow the order below.

## Phase 1 — Zcash Integration Proof of Concept

**Highest priority.**

1. Start Zebra on Testnet.
2. Start the official lightwalletd service.
3. Connect a Rust light-wallet client to lightwalletd.
4. Initialize wallet SQLite databases.
5. Import a dedicated Testnet viewing credential.
6. Verify wallet synchronization.
7. Validate receiving address derivation.
8. Send a shielded Testnet payment from an independent wallet.
9. Detect the incoming payment.
10. Extract amount, transaction reference and block information.
11. Verify confirmation handling.
12. Send a test event to a small Go application.

**Exit criterion:** Successfully detect an incoming shielded Testnet payment using the selected Rust SDK and provide a structured event to Go.

If the chosen viewing-key/address derivation workflow fails, investigate the supported wallet APIs before implementing merchant onboarding.

## Phase 2 — Backend Foundation

1. Initialize Go project.
2. Set up `net/http`.
3. Configure PostgreSQL.
4. Add migrations.
5. Implement repository interfaces.
6. Implement JWT authentication.
7. Implement refresh sessions.
8. Implement authorization middleware.
9. Implement Merchant Workspace.

## Phase 3 — Business Logic

1. Product CRUD.
2. Pricing Service.
3. Invoice Service.
4. ZIP-321 generation.
5. Public checkout endpoints.
6. Payment data models.

## Phase 4 — Wallet Integration

1. Implement Rust Scanner service.
2. Define gRPC protobuf contracts.
3. Implement Go Scanner client.
4. Implement event processing.
5. Implement Worker.
6. Implement payment reconciliation.
7. Implement confirmation tracking.
8. Test scanner restart and recovery.

## Phase 5 — Frontend

1. Login.
2. Registration.
3. Dashboard.
4. Products.
5. Invoices.
6. Checkout page.
7. Wallet settings.
8. Payment status updates.

## Phase 6 — Integration and Deployment

1. Complete Docker Compose.
2. Add persistent volumes.
3. Add health checks.
4. Prepare environment templates.
5. Test the full payment lifecycle.
6. Deploy on Rocky Linux.
7. Configure HTTPS.
8. Validate firewall restrictions.
9. Test backup and recovery.
10. Prepare the demo video.

---

# 27. Acceptance Criteria

The project is considered ready for demonstration when:

1. All application components start using Docker Compose.
2. PostgreSQL is persistent.
3. JWT authentication works.
4. Refresh token rotation works.
5. Merchant authorization is isolated.
6. A merchant can create products.
7. A merchant can create an Invoice in KZT.
8. Backend calculates the expected ZEC amount correctly.
9. Backend generates a valid ZIP-321 payment URI.
10. Checkout displays the QR code.
11. A compatible Zcash wallet can open the payment request.
12. A real Testnet shielded payment can be sent.
13. Wallet Scanner discovers the payment.
14. Go Worker receives the payment event.
15. Payment is matched to the correct Invoice.
16. Confirmation status is tracked.
17. Invoice status is automatically updated.
18. Merchant can see the payment in Dashboard.
19. Scanner and Worker survive restarts without losing recorded payment state.
20. The application can be deployed on Rocky Linux using the documented procedure.

The most important acceptance criterion is the complete flow from creating an invoice to detecting a real incoming shielded Testnet payment.

---

# 28. Hackathon Demonstration Scenario

The demonstration should take approximately three minutes.

### Step 1 — Merchant Dashboard

Show the merchant workspace and wallet connection status.

### Step 2 — Product Creation

Create a product:

```text
Product: Cappuccino
Price: 25,000 KZT
```

### Step 3 — Invoice Creation

Create an invoice for two Cappuccinos.

```text
Total: 50,000 KZT
```

The application calculates the equivalent ZEC amount using the current quote.

### Step 4 — Checkout

Open the public checkout page.

Show:

- Merchant name.
- Order details.
- Fiat total.
- ZEC amount.
- QR code.
- ZIP-321 payment request.

### Step 5 — Payment

Open a compatible Zcash Testnet wallet.

Scan the QR code and authorize the transaction.

### Step 6 — Payment Detection

Show the Rust Wallet Scanner detecting the incoming shielded payment.

Show the Go Worker processing the event.

### Step 7 — Confirmation

Show the payment confirmation and Invoice status changing to Paid.

### Step 8 — Dashboard

Return to Merchant Dashboard and display the newly completed sale.

**The main demonstration objective is to show that a business can issue an invoice in its familiar currency, receive a private Zcash payment, and automatically reconcile that payment without implementing blockchain infrastructure itself.**

---

# 29. Final Product Positioning

ZecCheckout is a non-custodial merchant payment gateway built around Zcash.

It allows merchants to accept ZEC while preserving a familiar business workflow:

**Products → Invoice → Payment Request → Customer Payment → Detection → Confirmation → Completed Order.**

The platform abstracts blockchain synchronization, wallet scanning, payment request generation, and reconciliation behind a clean dashboard and developer API.

The long-term objective is to become reusable payment infrastructure that developers can integrate into existing commerce systems without implementing Zcash-specific wallet and blockchain functionality themselves.

**Project tagline:**

"Accept Zcash. Keep your business flow simple."

---

# 30. Official Technical References

The following sources define the underlying technical interfaces and standards. Implementation must follow their current supported versions.

1. [Zcash ZIP-321 — Payment Request URIs](https://zips.z.cash/zip-0321)
2. [Official lightwalletd repository](https://github.com/zcash/lightwalletd)
3. [Zebra — Running lightwalletd with Zebra](https://github.com/ZcashFoundation/zebra/blob/main/book/src/user/lightwalletd.md)
4. [zcash_client_backend documentation](https://zcash.github.io/librustzcash/rustdoc/latest/zcash_client_backend/)
5. [zcash_client_sqlite documentation](https://zcash.github.io/librustzcash/rustdoc/latest/zcash_client_sqlite/)
6. [Docker Engine on Rocky Linux](https://docs.docker.com/engine/install/rockylinux/)
7. [RFC 8725 — JSON Web Token Best Current Practices](https://www.rfc-editor.org/rfc/rfc8725.html)


