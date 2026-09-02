import assert from "node:assert/strict";
import test from "node:test";
import { NIFTY_100_REFERENCES } from "./nifty100-reference";

test("official Nifty 100 reference contains 100 unique NSE equities with ISINs", () => {
  assert.equal(NIFTY_100_REFERENCES.length, 100);
  assert.equal(new Set(NIFTY_100_REFERENCES.map((row) => row.ticker)).size, 100);
  assert.equal(new Set(NIFTY_100_REFERENCES.map((row) => row.isin)).size, 100);
  for (const row of NIFTY_100_REFERENCES) {
    assert.match(row.ticker, /^[A-Z0-9&-]+\.NS$/);
    assert.match(row.isin, /^INE[A-Z0-9]{9}$/);
    assert.equal(row.exchange, "NSE");
    assert.equal(row.market, "India");
    assert.equal(row.currency, "INR");
    assert.ok(row.names[0]);
  }
});