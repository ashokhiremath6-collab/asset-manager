import assert from "node:assert/strict";
import test from "node:test";
import { datedValuationRow, effectiveValuationObservations } from "./asset-valuation-observations";
import type { AssetValuationObservation } from "@shared/schema";
import { hasFixedMoneyScale } from "@shared/fixed-money";

const observation = (overrides: Partial<AssetValuationObservation>): AssetValuationObservation => ({
  id: "v", tenantId: "t", entityId: "e", assetClass: "DEBT_FUND", assetId: "a",
  assetName: "Liquid Fund", valuationDate: "2026-01-01", amount: "100.00", currency: "INR",
  externalInflows: "0.00", externalOutflows: "0.00",
  sourceType: "MANUAL", evidenceReference: null, evidenceMetadata: null, sourceFingerprint: null,
  entryKind: "ORIGINAL", supersedesId: null, actorUserId: "u", createdAt: new Date("2026-01-02"),
  ...overrides,
});

test("dated observations provide exact opening, closing, and movement", () => {
  const row = datedValuationRow({
    id: "a", name: "Liquid Fund", assetClass: "DEBT_FUND", currency: "INR",
    entityId: "e", entityName: "Owner", currentValue: 125,
  }, [
    observation({ id: "open", valuationDate: "2026-03-31", amount: "100.00" }),
    observation({ id: "close", valuationDate: "2026-04-30", amount: "130.00", externalInflows: "20.00", externalOutflows: "5.00" }),
  ], "2026-03-31", "2026-04-30");
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 100);
  assert.equal(row.endValue, 130);
  assert.equal(row.invested, 20);
  assert.equal(row.withdrawn, 5);
  assert.equal(row.gain, 15);
  assert.equal(row.startValuationDate, "2026-03-31");
});

test("current values and timestamps never become historical boundaries", () => {
  const row = datedValuationRow({
    id: "a", name: "Liquid Fund", assetClass: "DEBT_FUND", currency: "INR",
    entityId: "e", entityName: "Owner", currentValue: 125,
  }, [], "2026-03-31", "2026-04-30");
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  assert.equal(row.endValue, null);
  assert.equal(row.knownCurrentValue, 125);
  assert.match(row.reasons[0], /2026-03-31/);
});

test("an explicitly authorized cutover uses displayed value without changing purchase history", () => {
  const row = datedValuationRow({
    id: "a", name: "Liquid Fund", assetClass: "DEBT_FUND", currency: "INR",
    entityId: "e", entityName: "Owner", currentValue: 125,
  }, [], "2026-08-25", "2026-08-31", {
    date: "2026-08-25",
    carryUnchangedThroughDate: "2026-08-31",
  });
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 125);
  assert.equal(row.endValue, 125);
  assert.equal(row.startValuationDate, "2026-08-25");
  assert.equal(row.invested, 0);
  assert.equal(row.withdrawn, 0);
  assert.equal(row.gain, 0);
});

test("authorized cutover overrides older and closing-only observations without crashing", () => {
  const row = datedValuationRow({
    id: "a", name: "Liquid Fund", assetClass: "DEBT_FUND", currency: "INR",
    entityId: "e", entityName: "Owner", currentValue: 125,
  }, [
    observation({ id: "old", valuationDate: "2026-08-20", amount: "90.00" }),
    observation({ id: "close", valuationDate: "2026-08-31", amount: "140.00", externalInflows: "15.00" }),
  ], "2026-08-25", "2026-08-31", {
    date: "2026-08-25",
    carryUnchangedThroughDate: "2026-08-31",
  });
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 125);
  assert.equal(row.endValue, 125);
  assert.equal(row.invested, 0);
  assert.equal(row.gain, 0);
});

test("an append-only correction replaces its parent without deleting evidence", () => {
  const original = observation({ id: "old", amount: "100.00" });
  const corrected = observation({ id: "new", amount: "110.00", entryKind: "CORRECTION", supersedesId: "old" });
  assert.deepEqual(effectiveValuationObservations([original, corrected]).map((row) => row.id), ["new"]);
});

test("gain arithmetic preserves cents exactly", () => {
  const row = datedValuationRow({
    id: "a", name: "Liquid Fund", assetClass: "DEBT_FUND", currency: "INR",
    entityId: "e", entityName: "Owner", currentValue: 0,
  }, [
    observation({ id: "open-cent", valuationDate: "2026-03-31", amount: "100.10" }),
    observation({ id: "close-cent", valuationDate: "2026-04-30", amount: "100.30", externalInflows: "0.10", externalOutflows: "0.00" }),
  ], "2026-03-31", "2026-04-30");
  assert.equal(row.gain, 0.1);
});

test("immutable valuation inputs reject silent sub-cent rounding", () => {
  assert.equal(hasFixedMoneyScale(100), true);
  assert.equal(hasFixedMoneyScale(100.1), true);
  assert.equal(hasFixedMoneyScale(100.01), true);
  assert.equal(hasFixedMoneyScale(100.005), false);
  assert.equal(hasFixedMoneyScale(-1), false);
});