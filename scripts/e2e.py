#!/usr/bin/env python3
"""End-to-end check of the ТЗ §24.4 scenario against a running stack (testnet, real payment).

  python3 scripts/e2e.py UFVK_FILE_OR_STRING [--base http://localhost]

Registers a merchant, connects the wallet (UFVK), creates a product and an invoice, pays it through the
checkout "Pay now" endpoint (needs DEMO_PAY=1 and the zecd demo wallet running), waits until the
invoice is paid and checks the dashboard. Prints what happened; exits non-zero on any failure.
"""
import http.cookiejar, json, os, re, sys, time, urllib.error, urllib.request, uuid

base = "http://localhost"
args = [a for a in sys.argv[1:]]
local_send = "--local-send" in args   # pay with scripts/demo.sh (the demo wallet running next to you) instead of the server's DEMO_PAY button
if local_send: args.remove("--local-send")
if "--base" in args:
    i = args.index("--base"); base = args[i + 1]; del args[i:i + 2]
src = args[0] if args else os.path.expanduser("~/zecd-testnet/ufvk.out")
text = open(src).read() if os.path.exists(src) else src
m = re.search(r"uview(?:test)?1[0-9a-z]+", text)
if not m:
    sys.exit("no UFVK found in " + src)
ufvk = m.group(0)

jar = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

def csrf():
    return next((c.value for c in jar if c.name == "zc_csrf"), "")

def call(method, path, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + "/api/v1" + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    req.add_header("Origin", base)
    if csrf(): req.add_header("X-CSRF-Token", csrf())
    for k, v in (headers or {}).items(): req.add_header(k, v)
    try:
        with op.open(req, timeout=200) as r:
            raw = r.read(); return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read(); return e.code, (json.loads(raw) if raw else {})

def step(msg): print("•", msg, flush=True)
def check(cond, msg):
    if not cond: sys.exit("FAILED: " + msg)

email = f"e2e-{uuid.uuid4().hex[:8]}@shop.test"
step(f"register {email}")
code, r = call("POST", "/auth/register", {"email": email, "password": "correct horse battery", "name": "E2E Owner", "business_name": "E2E Coffee"})
check(code == 201, f"register: {code} {r}")

step("connect the wallet (viewing key only)")
code, r = call("POST", "/wallet/connect", {"ufvk": ufvk, "consent": True})
check(code == 201, f"wallet connect: {code} {r}")
check(ufvk not in json.dumps(r), "the viewing key must never be echoed")

step("create product: Cappuccino 1 500 KZT")
code, prod = call("POST", "/products", {"name": "Cappuccino", "price": "1500", "currency": "KZT"})
check(code == 201, f"product: {code} {prod}")

step("create invoice: 2 × Cappuccino")
code, inv = call("POST", "/invoices", {"items": [{"product_id": prod["id"], "quantity": 2}]}, {"Idempotency-Key": uuid.uuid4().hex})
check(code == 201, f"invoice: {code} {inv}")
print(f"    total {inv['total_fiat']} {inv['currency']} = {inv['amount_zec']} ZEC (rate {inv['exchange_rate']} {inv['exchange_rate_source']})")
print(f"    address {inv['receiving_address'][:28]}…  uri {inv['payment_uri'][:50]}…")
print(f"    checkout {inv['checkout_url']}")
token = inv["public_token"]

step("public checkout page data + QR")
code, pub = call("GET", f"/public/checkout/{token}")
check(code == 200 and pub["status"] == "pending", f"checkout: {code} {pub}")
with op.open(base + f"/api/v1/public/checkout/{token}/qr.png") as r:
    png = r.read(); check(png[:4] == b"\x89PNG", "QR must be a PNG")

step("pay from the demo wallet (real testnet shielded transaction; ~1–2 min)")
t0 = time.time()
if local_send:
    import subprocess
    out = subprocess.run([os.path.join(os.path.dirname(os.path.abspath(__file__)), "demo.sh"), "send", inv["receiving_address"], inv["amount_zec"]], capture_output=True, text=True)
    check(out.returncode == 0, f"local send: {out.stdout} {out.stderr}")
    print("   ", out.stdout.strip())
else:
    code, r = call("POST", f"/public/checkout/{token}/demo-pay")
    check(code == 200, f"demo pay: {code} {r}")
    print("    txid", r["txid"])

last = None
while time.time() - t0 < 600:
    code, st = call("GET", f"/public/checkout/{token}/status")
    if st["status"] != last:
        print(f"    +{int(time.time() - t0):>3}s status = {st['status']} (received {st['received_zec']} ZEC, confirmations {st['confirmations']})", flush=True)
        last = st["status"]
    if st["status"] in ("paid", "overpaid"): break
    time.sleep(4)
check(last in ("paid", "overpaid"), f"invoice did not become paid (last status {last})")

step("dashboard")
code, d = call("GET", "/dashboard/summary")
s = d["summary"]
check(s["paid_invoices"] == 1 and s["total_invoices"] == 1, f"dashboard: {s}")
code, pays = call("GET", "/dashboard/payments")
check(code == 200 and pays["total"] >= 1 and pays["items"][0]["status"] == "confirmed", f"payments: {pays}")
print(f"    sales {s['total_sales_fiat']} {s['currency']}, received {s['total_received_zec']} ZEC, payment tx {pays['items'][0]['transaction_id'][:16]}…")
step("machine access: API key creates an invoice without a browser session")
code, k = call("POST", "/integrations/api-keys", {"name": "e2e"})
check(code == 201 and k["key"].startswith("zck_"), f"api key: {code} {k}")
req = urllib.request.Request(base + "/api/v1/invoices", method="POST", data=json.dumps({"items": [{"name": "API order", "unit_price": "1000", "quantity": 1}]}).encode(),
                             headers={"Authorization": "Bearer " + k["key"], "Content-Type": "application/json", "Idempotency-Key": uuid.uuid4().hex})
with urllib.request.urlopen(req, timeout=30) as r:  # a fresh opener: no cookies are sent
    ainv = json.loads(r.read()); check(r.status == 201 and ainv["status"] == "pending", f"api invoice: {ainv}")
print(f"    invoice {ainv['id'][:8]} created via API key, {ainv['amount_zec']} ZEC")

step("telegram link code")
code, tg = call("GET", "/integrations/telegram")
if tg.get("enabled"):
    code, lk = call("POST", "/integrations/telegram/link")
    check(code == 201 and lk["deep_link"].startswith("https://t.me/"), f"telegram link: {code} {lk}")
    print("    bot @" + lk["bot_username"] + ", one-time code issued (not printed)")
else:
    print("    bot not configured, skipped")
print("OK: invoice -> real shielded payment -> detected by the scanner -> reconciled by the worker -> paid")
