import assert from "node:assert/strict";
import test from "node:test";
import { convertDbsHoldingToInr, dbsStatementImportLockIdentity } from "./dbs-statement-import";

test("converts DBS native values once and retains auditable native fields", () => {
  const converted = convertDbsHoldingToInr({
    companyName: "Example Bond",
    entityName: "Example Investor",
    accountId: "EXAMPLE-PORTFOLIO",
    currency: "USD",
    quantity: 2,
    lotSize: null,
    avgCost: 100,
    allocationPct: null,
    purchaseValue: 200,
    marketPrice: 110,
    currentValue: 220,
    gainValue: 20,
    gainPct: 10,
    valuationDate: "2026-03-31",
    irrPct: null,
    needsReview: false,
    rawHoldingText: "Example Bond",
    rawRowJson: { source: "wealth-register-pdf" },
    isin: "US0000000001",
  }, "Fixed Income", 84);

  assert.equal(converted.currentValue, 18480);
  assert.equal(converted.marketPrice, 9240);
  assert.equal(converted.quantity, 2);
  assert.equal(converted.rawRowJson.nativeCurrentValue, 220);
  assert.equal(converted.rawRowJson.nativeCurrency, "USD");
  assert.equal(converted.rawRowJson.fxRateToInr, 84);
  assert.equal(converted.rawRowJson.ISIN, "US0000000001");
});

test("rejects an invalid FX rate instead of silently storing native value as INR", () => {
  assert.throws(() => convertDbsHoldingToInr({
    companyName: "Example Cash",
    entityName: "",
    accountId: "",
    currency: "USD",
    quantity: 1,
    lotSize: null,
    avgCost: null,
    allocationPct: null,
    purchaseValue: null,
    marketPrice: null,
    currentValue: 100,
    gainValue: null,
    gainPct: null,
    valuationDate: null,
    irrPct: null,
    needsReview: true,
    rawHoldingText: "Example Cash",
    rawRowJson: {},
  }, "Cash", 0), /Invalid INR exchange rate/);
});

test("uses a stable tenant/entity/group/file identity for DBS confirmation locks", () => {
  const key = dbsStatementImportLockIdentity("tenant-a", "entity-a", "cash-group", "hash-a");
  assert.equal(key, dbsStatementImportLockIdentity("tenant-a", "entity-a", "cash-group", "hash-a"));
  assert.notEqual(key, dbsStatementImportLockIdentity("tenant-a", "entity-b", "cash-group", "hash-a"));
  assert.notEqual(key, dbsStatementImportLockIdentity("tenant-a", "entity-a", "cash-group", "hash-b"));
});