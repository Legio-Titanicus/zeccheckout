# MCP server: let an AI agent pay (and issue) ZecCheckout invoices in ZEC

`/app/mcp` (source: `backend/cmd/mcp`, `backend/internal/mcpserver`) is a [Model Context Protocol](https://modelcontextprotocol.io) server over **stdio**. An agent (Claude Code, Claude Desktop, any MCP client) can read a checkout, pay it in ZEC from its **own local testnet wallet**, wait for the gateway to see the payment, and, with a merchant API key, create and manage invoices.

## Why it runs on your machine
ZecCheckout is non-custodial: the server never holds a spending key. The MCP server therefore runs next to the agent's wallet (`zecd`, see `scripts/demo.sh`), talks to the gateway over its public HTTPS API and to the wallet over local JSON-RPC. The spending key never reaches the gateway, the model or its context.

## Tools
| Tool | Needs | Effect |
|---|---|---|
| `get_checkout` | – | read an invoice (items, fiat and ZEC amount, status, expiry) |
| `wait_for_payment` | – | poll until paid / expired / timeout |
| `wallet_balance` | wallet | spendable and unconfirmed balance of the agent wallet |
| `pay_invoice` | wallet | **two steps**: dry-run plan, then `confirm=true` sends a shielded payment |
| `list_products`, `list_invoices`, `get_invoice`, `create_invoice`, `cancel_invoice` | merchant API key (`zck_…`) | merchant side |

Tools that are not configured are simply not offered.

## Spending policy (enforced in code, the model cannot override it)
* **Testnet only.** The gateway must report `testnet` and the address must be a testnet unified address; there is deliberately no switch for mainnet.
* **Limits:** `MCP_MAX_PER_PAYMENT_ZEC` (default 0.05) and `MCP_MAX_PER_DAY_ZEC` (default 0.2, UTC day, persisted).
* **`max_amount_zec` is mandatory** on every payment: an invoice above it is refused.
* **Trusted gateway only:** amount and address are read by the server from the configured gateway, never taken from the agent's text. A checkout URL on another host is refused (`MCP_ALLOWED_HOSTS`).
* **Dry-run first:** without `confirm=true` nothing is sent; tool annotations (`destructiveHint`) make clients ask the human for permission.
* **Pay once:** a journal (`MCP_STATE_FILE`, default `~/.zeccheckout-mcp/state.json`, mode 600) remembers paid invoices. If the wallet call fails with an unknown outcome (e.g. timeout) the invoice is locked, not retried: check the wallet, then clear the entry by hand.
* Only `pending`, unexpired invoices are paid. Secrets (wallet password, API key) never appear in output or logs; logs go to stderr, stdout carries the protocol.

## Configuration (environment)
| Variable | Meaning |
|---|---|
| `ZECCHECKOUT_URL` | gateway base URL (default: the demo deployment) |
| `ZECCHECKOUT_API_KEY` | merchant API key, enables merchant tools |
| `ZECD_RPC_URL`, `ZECD_RPC_USER` (zecpay), `ZECD_RPC_PASSWORD` | the agent's own `zecd` wallet, enables payment tools |
| `MCP_MAX_PER_PAYMENT_ZEC`, `MCP_MAX_PER_DAY_ZEC`, `MCP_ALLOWED_HOSTS`, `MCP_STATE_FILE` | policy |

## Use it
Start the demo wallet (`scripts/demo.sh init` once, fund it from a faucet such as https://faucet.testnet.valargroup.dev), then:
```bash
go build -o zeccheckout-mcp ./backend/cmd/mcp          # or: docker run -i --rm … legiotitanicus/zeccheckout-backend:v2 /app/mcp
claude mcp add zeccheckout \
  -e ZECCHECKOUT_URL=https://89-169-152-151.sslip.io \
  -e ZECCHECKOUT_API_KEY=zck_... \
  -e ZECD_RPC_URL=http://<zecd-host>:18232 -e ZECD_RPC_PASSWORD=... \
  -- ./zeccheckout-mcp
```
(`zecd` publishes no port by default; point `ZECD_RPC_URL` at its address on the Docker network, or run the MCP container with `--network zecpay_public` and `ZECD_RPC_URL=http://zecd:18232`.)

Claude Desktop: the same command and environment in `claude_desktop_config.json` under `mcpServers`.

Then ask: *"Create an invoice for 1 Cappuccino and pay it."* or *"Pay https://…/checkout/<token>, at most 0.02 ZEC."*

## Verified
`go test -race ./backend/internal/mcpserver` (policy, limits, allowlist, idempotence, uncertain outcomes, protocol) and `scripts/e2e_mcp.py` (real testnet shielded payment through the MCP server, detected by the scanner and reconciled to `paid`; second payment refused; no secrets in stderr).

## Limits
Testnet only; the wallet password is passed through the process environment; the journal is a local file (a second MCP instance with another journal would not know about earlier payments); the protocol layer is a small hand-written JSON-RPC implementation covering `initialize`, `ping`, `tools/list` and `tools/call` over stdio.
