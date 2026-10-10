import test from "node:test";
import assert from "node:assert/strict";
import { buildLrsPurchaseDateLookup, applyLrsDisplayPurchaseDates } from "./lrs-purchase-date-continuity";

const old = { id: "old", entityId: "owner", accountId: "account", rawRowJson: { ISIN: "US0079031078" } };
const current = { ...old, id: "september", purchaseDate: null };

test("new statement IDs retain a date from the existing positive-unit buy history", () => {
  const lookup = buildLrsPurchaseDateLookup([old], new Map([["old", [
    { action: "BUY", tradeDate: "2024-09-16", quantity: 317 },
    { action: "BUY", tradeDate: "2024-09-17", quantity: 0 },
    { action: "SELL", tradeDate: "2024-09-15", quantity: 10 },
  ]]]));
  assert.equal(lookup(current, "2026-09-30"), "2024-09-16");
  assert.equal(lookup({ ...current, entityId: "other" }), null);
  assert.equal(lookup({ ...current, accountId: "other" }), null);
  assert.equal(lookup({ ...current, rawRowJson: { ISIN: "US02079K3059" } }), null);
  assert.equal(lookup({ ...current, accountId: null }), null);
});

test("retain saved corrected date without inventing transactions or changing inputs", () => {
  const positions = [{ ...old, purchaseDate: "2020-09-10" }];
  const before = JSON.stringify(positions);
  assert.equal(buildLrsPurchaseDateLookup(positions, new Map())(current), "2020-09-10");
  assert.equal(JSON.stringify(positions), before);
});

test("conflicting dates and future evidence are not guessed", () => {
  const lookup = buildLrsPurchaseDateLookup([
    { ...old, purchaseDate: "2020-09-10" },
    { ...old, id: "other", purchaseDate: "2021-09-10" },
  ], new Map());
  assert.equal(lookup(current), null);
  assert.equal(lookup(current, "2019-12-31"), null);
});

test("rendered dates carry to newer exact-identity statement rows without changing financial fields", () => {
  const rows = [
    { ...old, id: "august", purchaseDate: "2025-10-06", asOfDate: "2026-08-31", irr: 57.53 },
    { ...current, asOfDate: "2026-09-30", irr: 32.02 },
    { ...current, id: "other-account", accountId: "other", asOfDate: "2026-09-30", irr: 83.04 },
  ];
  const before = structuredClone(rows);
  const result = applyLrsDisplayPurchaseDates(rows);
  assert.equal(result[1].purchaseDate, "2025-10-06");
  assert.equal(result[1].irr, 32.02);
  assert.equal(result[2].purchaseDate, null);
  assert.deepEqual(rows, before);
});
