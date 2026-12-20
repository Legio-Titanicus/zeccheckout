import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localApi } from "../local/api.mjs";
import { validEmail, validName } from "../lib/identity.ts";
test("email and name validation", () => {
  for (const name of ["", "  ", " Б ", "..", "123"])
    assert.equal(validName(name), false);
  for (const name of ["Арчи", "李明", "Li"]) assert.ok(validName(name));
  for (const email of [
    "x@y",
    "x..z@site.net",
    "x@-bad.com",
    "x@@site.net",
    "foo@company..com",
    "user@test.5",
  ])
    assert.equal(validEmail(email), false);
  assert.ok(validEmail("user+tag@shop.example.org"));
});
test("local API persists profiles, isolates catalogs and expires signed-out sessions", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "zec-local-"));
  const open = () =>
    localApi(join(dir, "test.sqlite"), async (domain) => {
      if (domain === "offline.test") throw Error();
      return domain === "mail.test";
    });
  let api = open();
  const server = createServer((req, res) => api.handle(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    api.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  async function call(
    path,
    body,
    session = {},
    method = body ? "POST" : "GET",
  ) {
    return fetch(origin + "/api/v1/" + path, {
      method,
      headers: { origin, "Content-Type": "application/json", ...session },
      body: JSON.stringify(body),
    });
  }
  function session(r) {
    const cookies = r.headers.getSetCookie();
    assert.match(cookies[0], /HttpOnly/);
    return {
      Cookie: cookies.map((c) => c.split(";")[0]).join("; "),
      "X-CSRF-Token": cookies[1].split(";")[0].split("=")[1],
    };
  }
  const user = {
    name: "Ari",
    email: "ari@mail.test",
    password: "only for testing",
  };
  const signup = (data) => call("auth/register", { ...user, ...data });
  assert.equal((await signup({ email: "a@offline.test" })).status, 503);
  assert.equal((await signup({ email: "a@nomail.test" })).status, 422);
  assert.equal((await signup({ name: "a" })).status, 422);
  assert.equal((await signup({ password: "short" })).status, 422);
  const a = session(await signup({}));
  assert.equal((await signup({ email: "ARI@mail.test" })).status, 409);
  const product = { name: "Tea", price: "2.20", currency: "USD" };
  assert.equal(
    (await call("products", product, { Cookie: a.Cookie })).status,
    403,
  );
  const row = await (await call("products", product, a)).json();
  assert.equal(row.name, product.name);
  api.close();
  api = open();
  assert.equal((await (await call("products", undefined, a)).json()).total, 1);
  const b = session(await signup({ email: "b@mail.test" }));
  assert.equal((await call("products/" + row.id, undefined, b)).status, 404);
  assert.equal((await call("auth/logout", {}, a)).status, 204);
  assert.equal((await call("auth/me", undefined, a)).status, 401);
  assert.equal(
    (await call("auth/login", { ...user, password: "wrong" })).status,
    401,
  );
  const c = session(await call("auth/login", user));
  assert.equal(
    (await (await call("merchant", undefined, c)).json()).merchant.name,
    user.name,
  );
});
