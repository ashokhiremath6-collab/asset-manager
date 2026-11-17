import test from "node:test";
import assert from "node:assert/strict";
import { researchIdentity } from "./research-identity";

test("Lemon Tree uses the existing verified Indian reference without a supplied ticker", () => {
  const company = { name: "Lemon Tree Hotels" };
  assert.equal(researchIdentity(company, "India").ticker, "LEMONTREE.NS");
  assert.deepEqual(company, { name: "Lemon Tree Hotels" });
});

test("research sections do not substitute a symbol from another market", () => {
  assert.equal(researchIdentity({ name: "Lemon Tree Hotels" }, "LRS").ticker, null);
  assert.equal(researchIdentity({ name: "Apple", ticker: "AAPL" }, "India").ticker, null);
  assert.equal(researchIdentity({ name: "Apple", ticker: "AAPL" }, "LRS").ticker, "AAPL");
});

test("unknown companies remain unresolved instead of guessing an issuer", () => {
  assert.equal(researchIdentity({ name: "Unknown issuer" }, "India").ticker, null);
  assert.equal(researchIdentity({ name: "Approved issuer" }, "India", {
    "Approved issuer": "APPROVED.NS",
  }).ticker, "APPROVED.NS");
});
