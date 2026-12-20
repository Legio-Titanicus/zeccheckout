const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const base = process.env.BASE || "http://127.0.0.1:3000";
const now = new Date().toISOString();
const item = {
  product_name: "Flat white",
  unit_price: "1250",
  quantity: 10,
  total_price: "12500",
};
const bill = {
  id: "ac28a4cc-1223",
  public_token: "example",
  merchant_name: "Alma Coffee",
  amount_zec: "0.08500001",
  currency: "KZT",
  total_fiat: "12500.00",
  status: "pending",
  received_zec: "0",
  confirmations: 0,
  required_confirmations: 3,
  receiving_address: "uviewtest1" + "r".repeat(148),
  payment_uri: "zcash:test",
  network: "testnet",
  expires_at: new Date(Date.now() + 990000).toISOString(),
  created_at: now,
  checkout_url: base + "/checkout/example",
  exchange_rate: "147058.8235",
  exchange_rate_source: "test",
  items: [item],
};
const product = {
  id: "product",
  name: "Flat white",
  price: "1250",
  currency: "KZT",
  is_active: true,
};
const wallet = {
  status: "synced",
  last_sync_height: 3894300,
  chain_tip: 3894300,
  last_sync_at: now,
};
const data = {
  "/public/config": { network: "testnet", demo_pay: false },
  "/auth/me": { user: { name: "Alex Kim", email: "alex@example.test" } },
  "/merchant": {
    merchant: { name: "Alma Coffee", default_currency: "KZT" },
    role: "owner",
    network: "testnet",
  },
  "/wallet": { wallet, network: "testnet" },
  "/dashboard/summary": {
    wallet,
    summary: {
      currency: "KZT",
      total_sales_fiat: "428500.25",
      total_received_zec: "3.45678095",
      total_invoices: 42,
      paid_invoices: 36,
      pending_invoices: 4,
      review_required: 2,
    },
  },
  "/invoices": {
    total: 5,
    items: [
      "pending",
      "paid",
      "confirming",
      "review_required",
      "underpaid",
    ].map((status, i) => ({
      ...bill,
      id: bill.id + i,
      external_reference: "#AC-" + (2048 - i),
      status,
    })),
  },
  "/products": {
    items: [product, { ...product, id: "eu", currency: "EUR", name: "Tea" }],
    total: 2,
  },
  "/products/product": product,
  "/dashboard/payments": {
    items: [
      {
        id: "1",
        invoice_id: bill.id,
        transaction_id: "d7adadeb68822a",
        pool: "Orchard",
        amount_zec: "0.085",
        status: "confirmed",
        confirmations: 4,
        detected_at: now,
      },
    ],
  },
  "/integrations/api-keys": { items: [] },
  "/integrations/webhooks": { items: [] },
  "/integrations/telegram": { enabled: false },
};
data["/dashboard/recent-invoices"] = data["/invoices"];
let posts = [],
  errors = [],
  paths = [];
async function handle(r) {
  const req = r.request(),
    p = new URL(req.url()).pathname.slice(7);
  paths.push(p);
  if (p.endsWith("qr.png"))
    return r.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220"><rect x="2" y="2" width="216" height="216" fill="#eee"/><text x="110" y="110" text-anchor="middle">QR layout test</text></svg>',
    });
  if (req.method() === "POST") {
    posts.push({
      path: p,
      body: req.postDataJSON(),
      key: req.headers()["idempotency-key"],
    });
    if (p === "/invoices")
      return r.fulfill(
        posts.filter((x) => x.path === p).length === 1
          ? { status: 503, json: { error: "unavailable" } }
          : { json: bill },
      );
    if (p === "/integrations/api-keys")
      return r.fulfill({ json: { key: "test-only-secret" } });
  }
  return r.fulfill({
    json:
      p.startsWith("/public/checkout") || p.startsWith("/invoices/")
        ? bill
        : data[p] || {},
  });
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({
      reducedMotion: "reduce",
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(7000);
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on("console", (e) => {
      if (e.type() === "error" && !e.text().includes("Failed to load resource"))
        console.log(e.text().slice(0, 230));
    });
    await page.route("**/api/v1/**", handle);
    async function go(path) {
      await page.goto(base + path, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("h1");
      await page.waitForFunction(() => !document.querySelector(".skeleton"));
      await page.evaluate(() => document.fonts.ready);
    }
    async function scan(path, widths) {
      await go(path);
      assert.equal(
        await page
          .locator(
            '[class*="lucide-arrow"], [class*="lucide-chevron"], .ai-slide-icon',
          )
          .count(),
        0,
        path,
      );
      if (path === "/") {
        assert.equal(
          await page.locator('a[href="/register"],a[href="/login"]').count(),
          0,
        );
        assert.equal(await page.locator(".download-cta").count(), 2);
        for (const button of await page.locator(".download-cta").all()) {
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            button.click(),
          ]);
          assert.equal(
            download.suggestedFilename(),
            "Tally_0.1.0_x64-setup.exe",
          );
          const file = require("node:fs").readFileSync(await download.path());
          assert.equal(
            require("node:crypto")
              .createHash("sha256")
              .update(file)
              .digest("hex"),
            "910bb2b03555b01bed5e4e2805ab271b296cfb25a046ef31b11c83364bef8c12",
          );
        }
        assert(await page.locator(".tally-intro").isHidden());
        await page.locator(".app-tabs button").last().click();
        await page.locator(".app-sample").getByText("Espresso").waitFor();
        await page.evaluate(() => window.scrollTo(0, 0));
      }
      for (const width of widths) {
        await page.setViewportSize({
          width,
          height:
            { 1280: 800, 1024: 768, 768: 1024, 360: 800 }[width] ||
            (width < 700 ? 844 : 900),
        });
        await page.waitForTimeout(90);
        let d = await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        if (d > 0) errors.push([path, width, d]);
        if (process.env.CAPTURE && [1440, 390].includes(width))
          await page.screenshot({
            path: "zec" + path.replaceAll("/", "-") + width + ".png",
          });
      }
      console.log(path, "checked");
    }
    const sizes = [1440, 1280, 1024, 768, 390, 375, 360, 320];
    if (!process.argv[2]) await scan("/", sizes);
    else if (process.argv[2] === "all") {
      for (const p of [
        "/",
        "/login",
        "/register",
        "/dashboard",
        "/checkout/example",
        "/invoices",
        "/invoices/create",
        "/invoices/id",
        "/products",
        "/products/create",
        "/products/product",
        "/settings/business",
        "/settings/integrations",
        "/settings/wallet",
      ])
        await scan(p, sizes);
    } else if (process.argv[2] === "mobile") {
      data["/merchant"].network = "local";
      data["/merchant"].merchant.id = "test";
      data["/wallet"] = { network: "local", wallet: null };
      await page.setViewportSize({ width: 390, height: 844 });
      await go("/");
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page.locator("#sections a[href='#how']").click();
      await page.waitForURL("**/#how");
      await page.locator("#sections").waitFor({ state: "hidden" });
      await go("/dashboard");
      await page.getByLabel("Item name").fill("Espresso");
      await page.getByPlaceholder("0.00").fill("900,50");
      await page.getByLabel("Quantity").fill("2");
      await page.getByRole("link", { name: "Products", exact: true }).click();
      await page.waitForURL("**/products");
      await page.getByRole("link", { name: "Draft", exact: true }).click();
      await page
        .locator(".amount")
        .filter({ hasText: "1,801.00 KZT" })
        .waitFor();
      await page.locator(".jump-total").click();
      await page.waitForURL("**/dashboard#preview");
      await page.locator("#preview").waitFor({ state: "visible" });
      await page.getByRole("button", { name: "Add item" }).click();
      await page.locator(".order-line select").last().selectOption("product");
      assert.equal(await page.locator(".amount").textContent(), "3,051.00 KZT");
      assert(
        await page.getByRole("button", { name: "Print draft" }).isEnabled(),
      );
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: "instant" }),
      );
      for (const width of sizes) {
        await page.setViewportSize({ width, height: width > 700 ? 900 : 844 });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
          0,
        );
        if (process.env.CAPTURE && [390, 1440].includes(width))
          await page.screenshot({ path: "draft-" + width + ".png" });
      }
      await page.emulateMedia({ media: "print" });
      assert(await page.locator(".edit-order").isHidden());
      assert(await page.locator(".slip").isVisible());
      await page.emulateMedia({ media: "screen" });
      await page.getByText("Clear draft").click();
      await page
        .locator("dialog")
        .getByText("Clear draft", { exact: true })
        .click();
      await page.locator(".amount").filter({ hasText: "0.00 KZT" }).waitFor();
      await page.locator(".account summary").click();
      await page.keyboard.press("Escape");
      assert(await page.locator(".profile").isHidden());
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.addInitScript(() =>
        Object.defineProperty(navigator, "hardwareConcurrency", { value: 2 }),
      );
      await go("/");
      await page.locator(".scene.still").waitFor();
      assert(await page.locator(".token i").first().isHidden());
      await page.locator(".track button").last().click();
      await page
        .locator(".current button")
        .filter({ hasText: "Watch it clear" })
        .waitFor();
      console.log("Mobile menu, draft, print and low-power mode OK");
    } else if (process.argv[2] === "flow") {
      await go("/invoices/create");
      assert.equal(
        await page.locator("select").nth(1).locator("option").count(),
        2,
      );
      await page.locator("select").nth(1).selectOption("product");
      await page.getByText("Add item").click();
      await page.getByLabel("Item name").fill("coffee");
      await page.getByPlaceholder("0.00").last().fill("0.10");
      await page.getByLabel("Quantity").last().fill("3");
      await page.locator(".slip").getByText("1,250.30 KZT").waitFor();
      await page.getByRole("button", { name: "Create invoice" }).click();
      await page.locator(".alert[role=alert]").waitFor();
      await page.getByRole("button", { name: "Create invoice" }).click();
      await page.waitForURL("**/invoices/" + bill.id);
      assert(posts[0].key);
      assert.deepEqual(posts[0], posts[1]);
      console.log("Currency, line math and retry OK");
      await go("/checkout/example");
      await page.locator(".qr").waitFor();
      assert(!(await page.locator(".demo").count()));
      for (const [status, label] of Object.entries({
        underpaid: "0.06500001",
        detected: "Waiting for confirmation",
        confirming: "Waiting for confirmation",
        paid: "Payment received",
        review_required: "Merchant review needed",
        cancelled: "This invoice was cancelled",
        expired: "This invoice has expired",
        overpaid: "You sent",
      })) {
        bill.status = status;
        bill.received_zec = status === "overpaid" ? "0.09" : "0.02";
        await page.getByLabel("Refresh status").click();
        await page.locator(".pay-method").getByText(label).first().waitFor();
        assert.equal(await page.locator(".wallet-link,.qr,.demo").count(), 0);
      }
      console.log("Checkout states and reorg OK");
      await go("/settings/integrations");
      await page.getByText("Create API key").click();
      await page.getByLabel("Key name").fill("test");
      await page.locator("dialog button[type=submit]").click();
      await page.getByText("test-only-secret").waitFor();
      await page.keyboard.press("Escape");
      assert.equal(await page.getByText("test-only-secret").count(), 0);
      data["/merchant"].role = "viewer";
      paths = [];
      await go("/settings/integrations");
      await page.getByText("Access restricted").waitFor();
      assert(!paths.some((k) => k.startsWith("/integrations/")));
      await go("/dashboard");
      assert.equal(await page.getByText("New invoice").count(), 0);
      console.log("Secret dismissal and viewer access OK");
    } else for (const p of process.argv.slice(2)) await scan(p, [1440, 390]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
