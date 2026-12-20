import test from "node:test";
import assert from "node:assert/strict";
import { amount, fmtFiat, mmss, subZec, validPrice } from "../src/lib/format.ts";

test("validPrice enforces positive 2-decimal amounts", () => {
  assert.equal(validPrice("1500"), true);
  assert.equal(validPrice("1500.5"), true);
  assert.equal(validPrice("1500.50"), true);
  assert.equal(validPrice("0"), false);
  assert.equal(validPrice("1.234"), false);
  assert.equal(validPrice("-10"), false);
});

test("amount and fmtFiat format cleanly", () => {
  assert.equal(amount("2500"), "2,500.00");
  assert.equal(fmtFiat("12345.6", "KZT"), "12,345.60 KZT");
});

test("subZec computes exact zatoshi difference", () => {
  assert.equal(subZec("0.5", "0.125"), "0.375");
  assert.equal(subZec("0.1", "0.1"), "0");
  assert.equal(subZec("0.1", "0.2"), "0");
});

test("mmss formats countdown", () => {
  assert.equal(mmss(90), "1:30");
  assert.equal(mmss(5), "0:05");
});
