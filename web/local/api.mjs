// Development only. Nothing in the Next application imports this module.
import { DatabaseSync } from "node:sqlite";
import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { Resolver } from "node:dns/promises";
import { validName, validEmail } from "../lib/identity.ts";
import { validPrice, currencies } from "../lib/format.ts";

const derive = promisify(scrypt);
const hashPassword = (password, salt) =>
  derive(password, salt, 64, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 192 * 1024 * 1024,
  });
const digest = (s) => createHash("sha256").update(s).digest("hex");
const token = () => randomBytes(32).toString("hex");
const text = (v) => (typeof v === "string" ? v.trim() : "");
const ttl = 7 * 24 * 60 * 60;
const dns = new Resolver({ timeout: 2500, tries: 2 });
export async function hasMailServer(domain) {
  if (
    /(^|\.)(invalid|test|localhost|local|example|example\.(com|org|net))$/i.test(
      domain,
    )
  )
    return false;
  try {
    const entries = await dns.resolveMx(domain);
    return entries.some(
      ({ exchange }) => Boolean(exchange) && exchange !== ".",
    );
  } catch (e) {
    if (["ENOTFOUND", "ENODATA"].includes(e.code)) return false;
    throw e;
  }
}
function cookies(req) {
  return Object.fromEntries(
    (req.headers.cookie || "").split(/;\s*/).map((c) => c.split("=")),
  );
}
function sessionCookies(res, id = "", csrf = "") {
  const attrs = "; Path=/; SameSite=Strict; Max-Age=" + (id ? ttl : 0);
  res.setHeader("Set-Cookie", [
    "zc_local=" + id + "; HttpOnly" + attrs,
    "zc_csrf=" + csrf + attrs,
  ]);
}
async function parse(req) {
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 32768) throw Error();
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error();
  return value;
}
export function localApi(file, lookup = hasMailServer) {
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;" +
      "CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,salt TEXT NOT NULL,password_hash BLOB NOT NULL,profile TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,account TEXT NOT NULL REFERENCES accounts(id),csrf TEXT NOT NULL,expires INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY,account TEXT NOT NULL REFERENCES accounts(id),data TEXT NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS by_account ON products(account)",
  );
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  let attempts = [],
    pending = 0;
  async function handle(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const send = (status, body) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(body));
    };
    const fail = (status, error) => send(status, { error });
    const { pathname, searchParams: q } = new URL(req.url, "http://localhost");
    const path = pathname.slice("/api/v1".length);
    const method = req.method,
      read = method === "GET";
    if (read && path === "/public/config")
      return send(200, { network: "local", demo_pay: false });
    if (path.startsWith("/public/"))
      return fail(404, "Checkout unavailable locally");
    const jar = cookies(req);
    if (!read && req.headers.origin !== "http://" + req.headers.host)
      return fail(403, "Invalid origin");
    let input = {};
    if (!read) {
      try {
        input = await parse(req);
      } catch {
        return fail(400, "Invalid request");
      }
    }
    const sessionView = (a) => ({
      user: { id: a.id, email: a.email, name: a.name },
      workspaces: [
        {
          merchant_id: a.id,
          merchant_name: JSON.parse(a.profile).name,
          role: "owner",
        },
      ],
    });
    if (
      method === "POST" &&
      (path === "/auth/register" || path === "/auth/login")
    ) {
      const signup = path === "/auth/register",
        email = text(input.email).toLowerCase(),
        name = text(input.name);
      const password = typeof input.password === "string" ? input.password : "";
      if (!validEmail(email)) return fail(422, "invalid email address");
      if (signup && !validName(name)) return fail(422, "invalid name");
      if (
        !password ||
        [...password].length > 128 ||
        (signup && [...password].length < 10)
      )
        return fail(422, "invalid password");
      attempts = attempts.filter((t) => Date.now() - t < 60000);
      if (attempts.length >= 20 || pending >= 2) {
        res.setHeader("Retry-After", "15");
        return fail(429, "Try again shortly");
      }
      attempts.push(Date.now());
      pending++;
      try {
        let account = get("SELECT * FROM accounts WHERE email=?", email);
        if (signup) {
          if (account) return fail(409, "Email already registered");
          let valid;
          try {
            valid = await lookup(email.split("@")[1]);
          } catch {
            return fail(503, "mail lookup unavailable");
          }
          if (!valid) return fail(422, "no mail server");
          const salt = token(),
            id = randomUUID();
          const hash = await hashPassword(password, salt);
          const profile = JSON.stringify({
            id,
            name,
            description: "",
            default_currency: "KZT",
            email: "",
          });
          const result = run(
            "INSERT OR IGNORE INTO accounts VALUES(?,?,?,?,?,?)",
            id,
            email,
            name,
            salt,
            hash,
            profile,
          );
          if (!result.changes) return fail(409, "Email already registered");
          account = get("SELECT * FROM accounts WHERE id=?", id);
        } else {
          const candidate = await hashPassword(
            password,
            account?.salt || token(),
          );
          if (!account || !timingSafeEqual(candidate, account.password_hash))
            return fail(401, "Invalid login");
        }
        const sid = token(),
          csrf = token();
        run(
          "DELETE FROM sessions WHERE expires<=? OR id=?",
          Date.now(),
          digest(jar.zc_local || ""),
        );
        run(
          "INSERT INTO sessions VALUES(?,?,?,?)",
          digest(sid),
          account.id,
          digest(csrf),
          Date.now() + ttl * 1000,
        );
        sessionCookies(res, sid, csrf);
        return send(signup ? 201 : 200, sessionView(account));
      } finally {
        pending--;
      }
    }
    const sid = digest(jar.zc_local || "");
    const account = get(
      "SELECT a.id,a.name,a.email,a.profile,s.csrf FROM accounts a JOIN sessions s ON a.id=s.account WHERE s.id=? AND s.expires>?",
      sid,
      Date.now(),
    );
    if (!account) {
      sessionCookies(res);
      return fail(401, "Sign in required");
    }
    if (!read && digest(req.headers["x-csrf-token"] || "") !== account.csrf)
      return fail(403, "Invalid request");
    const { id } = account,
      merchant = JSON.parse(account.profile);
    if (read && path === "/auth/me") return send(200, sessionView(account));
    if (method === "POST" && path === "/auth/logout") {
      run("DELETE FROM sessions WHERE id=?", sid);
      sessionCookies(res);
      return send(204);
    }
    if (read && path === "/merchant")
      return send(200, { merchant, role: "owner", network: "local" });
    if (method === "PATCH" && path === "/merchant") {
      const name = text(input.name),
        description = text(input.description),
        email = text(input.email),
        default_currency = input.default_currency;
      if (
        !name ||
        name.length > 255 ||
        description.length > 2000 ||
        !currencies.includes(default_currency) ||
        (email && !validEmail(email))
      )
        return fail(422, "Invalid profile");
      const profile = { id, name, description, email, default_currency };
      run(
        "UPDATE accounts SET profile=? WHERE id=?",
        JSON.stringify(profile),
        id,
      );
      return send(200, { merchant: profile });
    }
    if (read && path === "/wallet")
      return send(200, { wallet: null, network: "local" });
    if (
      read &&
      [
        "/dashboard/payments",
        "/dashboard/recent-invoices",
        "/invoices",
      ].includes(path)
    )
      return send(200, { items: [], total: 0 });
    if (read && path === "/dashboard/summary")
      return send(200, {
        summary: {
          currency: merchant.default_currency,
          total_invoices: 0,
          paid_invoices: 0,
          pending_invoices: 0,
          total_sales_fiat: "0.00",
          total_received_zec: "0",
          review_required: 0,
        },
      });
    if (read && path === "/products") {
      const query = (q.get("q") || "").toLowerCase(),
        active = q.get("active");
      const items = db
        .prepare(
          "SELECT data FROM products WHERE account=? ORDER BY rowid DESC",
        )
        .all(id)
        .map((row) => JSON.parse(row.data))
        .filter(
          (p) =>
            (!active || String(p.is_active) === active) &&
            p.name.toLowerCase().includes(query),
        );
      const start = Math.max(0, Number(q.get("offset")) || 0),
        limit = Math.min(200, Math.max(1, Number(q.get("limit")) || 50));
      return send(200, {
        total: items.length,
        items: items.slice(start, start + limit),
      });
    }
    const match = path.match(/^\/products\/([a-f0-9-]+)$/);
    if (match || (path === "/products" && method === "POST")) {
      const row =
        match &&
        get("SELECT data FROM products WHERE id=? AND account=?", match[1], id);
      if (match && !row) return fail(404, "Unknown product");
      const now = new Date().toISOString();
      const p = row
        ? JSON.parse(row.data)
        : { id: randomUUID(), created_at: now, is_active: true };
      if (read) return send(200, p);
      if (method === "DELETE") p.is_active = false;
      else if (method === "PATCH" || (!match && method === "POST")) {
        const data = { ...p, ...input };
        const name = text(data.name),
          description = text(data.description),
          currency = data.currency,
          price = text(data.price),
          image_url = text(data.image_url);
        if (
          !name ||
          name.length > 255 ||
          description.length > 4000 ||
          !currencies.includes(currency) ||
          price.length > 32 ||
          !validPrice(price) ||
          typeof data.is_active !== "boolean" ||
          (image_url && !image_url.startsWith("https://"))
        )
          return fail(422, "Invalid product");
        Object.assign(p, {
          name,
          description,
          currency,
          price,
          is_active: data.is_active,
          image_url: image_url || null,
        });
      } else return fail(405, "Method not allowed");
      p.updated_at = now;
      if (row)
        run(
          "UPDATE products SET data=? WHERE account=? AND id=?",
          JSON.stringify(p),
          id,
          p.id,
        );
      else
        run("INSERT INTO products VALUES(?,?,?)", p.id, id, JSON.stringify(p));
      return send(method === "DELETE" ? 204 : row ? 200 : 201, p);
    }
    return fail(404, "Unavailable locally");
  }
  return { handle, close: () => db.close() };
}
