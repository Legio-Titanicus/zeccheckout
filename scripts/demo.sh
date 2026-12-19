#!/usr/bin/env bash
# Drives the demo payer wallet (zecd, compose profile "demo") on testnet.
#   scripts/demo.sh init              create a new wallet (prints the seed ONCE)
#   scripts/demo.sh restore FILE      restore a wallet from a mnemonic file
#   scripts/demo.sh up                start the zecd daemon
#   scripts/demo.sh address           receiving address (fund it at the faucet)
#   scripts/demo.sh balance           spendable / unconfirmed balance
#   scripts/demo.sh pay INVOICE_ID    pay a ZecPay invoice, memo included
# Testnet only. Requires: docker compose, curl, python3, xxd. The zecd RPC is never published;
# calls go through a throwaway curl container on the compose network.
set -euo pipefail
cd "$(dirname "$0")/.."

PASS="${ZECD_RPC_PASSWORD:-$(grep -s '^ZECD_RPC_PASSWORD=' .env | cut -d= -f2- || true)}"
PASS="${PASS:-change-me}"
NET="$(docker compose --profile demo config --format json | python3 -c 'import sys,json;print(json.load(sys.stdin)["name"])')_public"
BASE=(--datadir=/var/lib/zecd --testnet --server="${LIGHTWALLETD:-https://testnet.zec.rocks:443}")
ZECD=(docker compose --profile demo run --rm --no-deps -T -e ZECD_RPC_PASSWORD="$PASS" zecd)

rpc() { # method [json-params]
  docker run --rm --network "$NET" curlimages/curl:latest -sS -m 180 -u "zecpay:$PASS" \
    -H 'content-type: text/plain' \
    -d "{\"jsonrpc\":\"1.0\",\"id\":1,\"method\":\"$1\",\"params\":${2:-[]}}" http://zecd:18232/
}

# Start zecd if it is not running and wait until its RPC answers.
ensure_up() {
  if ! docker compose --profile demo ps --status running --services 2>/dev/null | grep -qx zecd; then
    echo "starting zecd..." >&2
    docker compose --profile demo up -d zecd >&2
  fi
  for _ in $(seq 1 45); do
    rpc getwalletinfo >/dev/null 2>&1 && return 0
    sleep 2
  done
  echo "zecd did not become ready. Is the wallet created? Run: $0 init   (or: $0 restore FILE)" >&2
  echo "logs: docker compose --profile demo logs zecd" >&2
  exit 1
}

case "${1:-}" in
  init)    "${ZECD[@]}" "${BASE[@]}" init --wallet default ;;
  restore) [ -f "${2:-}" ] || { echo "usage: $0 restore MNEMONIC_FILE" >&2; exit 2; }
           # The phrase goes over stdin: the container user cannot read a 0600 file, and we avoid argv/env.
           "${ZECD[@]}" "${BASE[@]}" init --restore --birthday "${BIRTHDAY:-4759300}" < "$2" ;;
  up)      docker compose --profile demo up -d zecd ;;
  address) ensure_up; rpc getnewaddress '[]' | python3 -c 'import sys,json;print(json.load(sys.stdin)["result"])' ;;
  balance) ensure_up; rpc getwalletinfo | python3 -c 'import sys,json;r=json.load(sys.stdin)["result"];print("spendable",r["balance"],"unconfirmed",r["unconfirmed_balance"],"synced_to",r["enhanced_through"])' ;;
  send)    # send ADDRESS ZEC : an arbitrary amount (used by scripts/e2e_edge.py to test under/overpayment)
    ADDR="${2:?usage: $0 send ADDRESS ZEC}"; AMT="${3:?usage: $0 send ADDRESS ZEC}"
    ensure_up
    rpc sendtoaddress "[\"$ADDR\",\"$AMT\",\"\",\"\",false,false,null,\"\",false,null,true]" | python3 -c '
import sys, json
d = json.load(sys.stdin); e = d.get("error")
if e: print("send failed:", e.get("message")); sys.exit(1)
r = d["result"]; print("sent, txid:", r["txid"] if isinstance(r, dict) else r)' ;;
  pay)
    ID="${2:?usage: $0 pay CHECKOUT_URL_OR_TOKEN}"
    ensure_up
    ID="${ID%%[?#]*}"; ID="${ID%/}"; ID="${ID##*/}"   # accepts the /checkout/<token> link or the bare token
    API="${API:-http://localhost/api/v1}"
    INV="$(curl -fsS "$API/public/checkout/$ID")" || { echo "invoice '$ID' not found: paste the checkout link (http://localhost/checkout/<token>)" >&2; exit 1; }
    read -r ADDR ZEC STATUS < <(python3 -c 'import sys,json;d=json.loads(sys.argv[1]);print(d["receiving_address"],d["amount_zec"],d["status"])' "$INV")
    [ "$STATUS" = pending ] || { echo "invoice is $STATUS, nothing to pay" >&2; exit 1; }
    echo "paying $ZEC TAZ to ${ADDR:0:24}... (the unique address identifies the invoice, no memo needed)"
    RESP="$(rpc sendtoaddress "[\"$ADDR\",\"$ZEC\",\"\",\"\",false,false,null,\"\",false,null,true]")"
    python3 -c '
import sys, json
d = json.loads(sys.argv[1]); e = d.get("error")
if not e:
    r = d["result"]; print("sent, txid:", r["txid"] if isinstance(r, dict) else r); sys.exit(0)
print("payment failed:", e.get("message")); sys.exit(1)' "$RESP" && exit 0
    case "$RESP" in *"Insufficient funds"*)
      echo "wallet now: $("$0" balance 2>/dev/null | tail -1)" >&2
      echo "The invoice (+ fee) must fit into the spendable balance. Notes:" >&2
      echo " - change from a previous payment needs 3 confirmations (~2 min); funds received from others need ~10" >&2
      echo " - the faucet gives 0.125 TAZ per day per IP: create invoices for small amounts (a few thousand KZT)" >&2 ;;
    esac
    exit 1 ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
