#!/usr/bin/env python3
"""End-to-end check of the MCP server (agent pays an invoice in ZEC) on testnet.

  python3 scripts/e2e_mcp.py --base http://localhost --zecd http://ZECD_HOST:18232 [UFVK_FILE]

Needs: a running gateway, the zecd testnet wallet (scripts/demo.sh) with funds, `go` to build the server.
Registers a merchant, makes an API key, then talks to the MCP server over stdio like an agent would:
create_invoice -> get_checkout -> pay_invoice (dry run, refusals, real payment) -> wait_for_payment -> repeat payment is refused.
"""
import http.cookiejar, json, os, re, subprocess, sys, tempfile, urllib.request, urllib.error, uuid

args = sys.argv[1:]
def opt(name, default):
    if name in args:
        i = args.index(name); v = args[i + 1]; del args[i:i + 2]; return v
    return default
base = opt("--base", "http://localhost").rstrip("/")
zecd = opt("--zecd", "")
src = args[0] if args else os.path.expanduser("~/zecd-testnet/ufvk.out")
text = open(src).read() if os.path.exists(src) else src
ufvk = re.search(r"uview(?:test)?1[0-9a-z]+", text).group(0)
if not zecd: sys.exit("--zecd http://host:18232 is required (the demo wallet RPC)")
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rpcpass = os.environ.get("ZECD_RPC_PASSWORD") or next((l.split("=", 1)[1].strip() for l in open(os.path.join(root, ".env")) if l.startswith("ZECD_RPC_PASSWORD=")), "change-me")

def step(m): print("•", m, flush=True)
def check(c, m):
    if not c: sys.exit("FAILED: " + m)

jar = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
def call(method, path, body=None):
    req = urllib.request.Request(base + "/api/v1" + path, data=json.dumps(body).encode() if body is not None else None, method=method)
    req.add_header("Content-Type", "application/json"); req.add_header("Origin", base)
    c = next((c.value for c in jar if c.name == "zc_csrf"), "")
    if c: req.add_header("X-CSRF-Token", c)
    try:
        with op.open(req, timeout=60) as r:
            raw = r.read(); return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read(); return e.code, (json.loads(raw) if raw else {})

step("merchant: register, connect viewing key, API key, product")
code, _ = call("POST", "/auth/register", {"email": f"mcp-{uuid.uuid4().hex[:8]}@shop.test", "password": "correct horse battery", "name": "MCP", "business_name": "Agent Coffee"})
check(code == 201, f"register {code}")
code, r = call("POST", "/wallet/connect", {"ufvk": ufvk, "consent": True}); check(code == 201, f"wallet {code} {r}")
code, k = call("POST", "/integrations/api-keys", {"name": "mcp"}); check(code == 201, f"key {code} {k}")
code, prod = call("POST", "/products", {"name": "Cappuccino", "price": "1500", "currency": "KZT"}); check(code == 201, "product")

step("build the MCP server")
tmp = tempfile.mkdtemp()
binp = os.path.join(tmp, "zeccheckout-mcp")
subprocess.run(["go", "build", "-o", binp, "./backend/cmd/mcp"], cwd=root, check=True)

env = dict(os.environ, ZECCHECKOUT_URL=base, ZECCHECKOUT_API_KEY=k["key"], ZECD_RPC_URL=zecd, ZECD_RPC_PASSWORD=rpcpass,
           MCP_MAX_PER_PAYMENT_ZEC="0.05", MCP_MAX_PER_DAY_ZEC="0.2", MCP_STATE_FILE=os.path.join(tmp, "state.json"))
p = subprocess.Popen([binp], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, text=True, bufsize=1)
_id = [0]
def rpc(method, params=None):
    _id[0] += 1
    p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": _id[0], "method": method, "params": params or {}}) + "\n"); p.stdin.flush()
    while True:
        msg = json.loads(p.stdout.readline())
        if msg.get("id") == _id[0]: return msg
def tool(name, **a):
    r = rpc("tools/call", {"name": name, "arguments": a})["result"]
    t = r["content"][0]["text"]
    try: t = json.loads(t)
    except Exception: pass
    return r["isError"], t

step("agent session: initialize + tools/list")
check("serverInfo" in rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "e2e", "version": "0"}})["result"], "initialize")
p.stdin.write(json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n"); p.stdin.flush()
names = [t["name"] for t in rpc("tools/list")["result"]["tools"]]
print("   ", ", ".join(names))
check({"pay_invoice", "create_invoice", "wait_for_payment", "get_checkout", "wallet_balance"} <= set(names), "tool set")

err, bal = tool("wallet_balance"); check(not err, f"balance {bal}"); print("    wallet spendable", bal["spendable_zec"], "ZEC")
err, inv = tool("create_invoice", items=[{"product_id": prod["id"], "quantity": 1}]); check(not err, f"create_invoice {inv}")
url = inv["checkout_url"]; print("    invoice", inv["amount_zec"], "ZEC", url)

step("safety: refusals before any money moves")
err, t = tool("pay_invoice", url_or_token=url, max_amount_zec="0.0000001", confirm=True); check(err and "max_amount_zec" in t, f"max not enforced: {t}")
err, t = tool("pay_invoice", url_or_token="https://evil.example/checkout/AAAAAAAAAAAAAAAAAAAAAAAA", max_amount_zec="1", confirm=True); check(err and "allowlist" in t, f"host not enforced: {t}")
print("    refused: over max_amount_zec; foreign host")

step("agent pays: dry run, then confirmed payment from its own wallet")
err, plan = tool("pay_invoice", url_or_token=url, max_amount_zec="0.02"); check(not err and plan["dry_run"], f"dry run {plan}")
print("    plan:", plan["amount_zec"], "ZEC to", plan["pay_to"][:24] + "…")
err, bal2 = tool("wallet_balance"); check(bal2["spendable_zec"] == bal["spendable_zec"], "dry run must not spend")
err, paid = tool("pay_invoice", url_or_token=url, max_amount_zec="0.02", confirm=True); check(not err and paid["sent"], f"pay {paid}")
print("    txid", paid["txid"])
err, st = tool("wait_for_payment", url_or_token=url, timeout_s=300); check(not err and st["status"] in ("paid", "overpaid"), f"wait {st}")
print("    status", st["status"], "confirmations", st["confirmations"])
err, again = tool("pay_invoice", url_or_token=url, max_amount_zec="0.02", confirm=True); check(not err and again.get("already_paid"), f"second payment must be refused: {again}")
print("    second attempt: already_paid, no second transaction")
err, mine = tool("list_invoices", status="paid"); check(not err, f"list {mine}")
p.stdin.close(); p.wait(timeout=10)
leak = p.stderr.read()
check(rpcpass not in leak and k["key"] not in leak and ufvk not in leak, "secrets leaked to stderr")
print("OK: agent created an invoice, paid it from its wallet under policy, the gateway saw it as paid; no secret in logs")
