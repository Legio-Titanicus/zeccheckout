import test from "node:test";
import assert from "node:assert/strict";
import {
  decimal,
  minor,
  subZec,
  validPrice,
  fmtFiat,
  localReturn,
} from "../lib/format.ts";
test("money uses exact minor units", () => {
  assert.equal(decimal(minor("0.10") * 3n + minor("0.01")), "0.31");
  assert.equal(
    fmtFiat("9007199254740993.01", "KZT"),
    "9,007,199,254,740,993.01 KZT",
  );
  assert.equal(subZec("0.12345678", "0.12345677"), "0.00000001");
  assert.equal(subZec("0.1", "0.5"), "0");
  for (const input of ["0", "-5", "0.001", "1e2", "NaN"])
    assert.equal(validPrice(input), false);
});
test("return URL stays inside the workspace", () => {
  assert.equal(localReturn("/invoices/create"), "/invoices/create");
  for (const target of [
    "//evil.test",
    "/dashboard/../..",
    "https://example.com",
    "/products/%2f",
    "/login",
  ])
    assert.equal(localReturn(target), "/dashboard");
});
