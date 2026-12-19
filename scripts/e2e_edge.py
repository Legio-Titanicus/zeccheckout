#!/usr/bin/env python3
"""Edge cases on the real testnet (TZ §24): underpayment + top-up, overpayment, and worker downtime.

  python3 scripts/e2e_edge.py EMAIL [--password PW]      # a merchant that already has the demo wallet connected

Each step sends real testnet transactions from the zecd demo wallet (a few thousandths of a TAZ in total) and
waits for blocks, so the whole run takes 10-20 minutes.
"""
import http.cookiejar, json, subprocess, sys, time, urllib.error, urllib.request, uuid
from decimal import Decimal

base = "http://localhost"
email = sys.argv[1]
pw = sys.argv[sys.argv.index("--password") + 1] if "--password" in sys.argv else "correct horse battery"
jar = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

def call(method, path, body=None):
    req = urllib.request.Request(base + "/api/v1" + path, data=json.dumps(body).encode() if body is not None else None, method=method)
    req.add_header("Content-Type", "application/json"); req.add_header("Origin", base)
    req.add_header("X-CSRF-Token", next((c.value for c in jar if c.name == "zc_csrf"), ""))
    try:
        with op.open(req, timeout=120) as r:
            raw = r.read(); return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read(); return e.code, (json.loads(raw) if raw else {})

def sh(*a):
    r = subprocess.run(a, capture_output=True, text=True, cwd=__file__.rsplit("/scripts/", 1)[0])
    return r.returncode, (r.stdout + r.stderr).strip()

def send(addr, zec):
    for attempt in range(40):  # change from the previous payment is locked until it has confirmations
        rc, out = sh("scripts/demo.sh", "send", addr, str(zec))
        if rc == 0:
            print("    ", out.splitlines()[-1][:80], flush=True); return
        if "Insufficient funds" not in out and "insufficient" not in out.lower():
            sys.exit("send failed: " + out)
        time.sleep(15)
    sys.exit("wallet never had spendable funds")

def new_invoice(price):
    code, inv = call("POST", "/invoices", {"items": [{"name": "edge", "unit_price": price, "quantity": 1}]})
    assert code == 201, (code, inv); return inv

def wait(inv, want, timeout=600):
    t0, last = time.time(), None
    while time.time() - t0 < timeout:
        _, cur = call("GET", f"/invoices/{inv['id']}")
        if cur["status"] != last:
            print(f"     +{int(time.time()-t0):>3}s {cur['status']} (received {cur['received_zec']} of {cur['amount_zec']})", flush=True); last = cur["status"]
        if cur["status"] in want: return cur
        time.sleep(4)
    sys.exit(f"FAILED: expected {want}, last status {last}")

def zec(z): return format(z.quantize(Decimal("0.00000001")), "f")

code, _ = call("POST", "/auth/login", {"email": email, "password": pw})
assert code == 200, "login failed"

print("• A. underpayment, then top-up")
inv = new_invoice("1000"); due = Decimal(inv["amount_zec"]); half = due / 2
send(inv["receiving_address"], zec(half))
cur = wait(inv, {"underpaid"}); assert cur["received_zatoshi"] < cur["amount_zatoshi"]
send(inv["receiving_address"], zec(due - Decimal(cur["received_zec"])))
cur = wait(inv, {"paid", "overpaid"}); assert cur["status"] == "paid", cur["status"]; print("    OK: underpaid -> paid after top-up")

print("• B. overpayment")
inv = new_invoice("1000"); due = Decimal(inv["amount_zec"])
send(inv["receiving_address"], zec(due + Decimal("0.0005")))
cur = wait(inv, {"paid", "overpaid"}); assert cur["status"] == "overpaid", cur["status"]; print("    OK: overpaid")

print("• C. worker down while the payment arrives (durable cursor)")
inv = new_invoice("1000")
print("    stopping worker:", sh("docker", "compose", "stop", "worker")[1].splitlines()[-1])
send(inv["receiving_address"], inv["amount_zec"])
time.sleep(150)  # the payment gets mined and confirmed while nothing consumes the event stream
_, cur = call("GET", f"/invoices/{inv['id']}"); assert cur["status"] == "pending", f"must still be pending while the worker is down, got {cur['status']}"
print("    still pending with the worker down; starting it")
sh("docker", "compose", "start", "worker")
cur = wait(inv, {"paid"}, 180); print("    OK: paid right after the worker came back")
print("ALL EDGE CASES OK")
