import test from "node:test";
import assert from "node:assert/strict";
import { buildPromoterHistory } from "./promoter-dated-history";
import { connectPromoterBridge } from "./promoter-bridge";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
const from = "2026-08-31", to = "2026-09-21", today = "2026-09-22";
const holding = { id: "promoter", name: "Example Ltd", entityId: "owner", entityName: "Owner",
  quantity: 100, avgCost: 8, marketPrice: 11, purchaseValue: 800, currentValue: 1100, irrPct: 12 };
const mark = (id: string, date: string, amount: number) => ({ id, assetId: "promoter",
  assetName: "Example Ltd", entityId: "owner", currency: "INR", valuationDate: date, amount: String(amount) });
const flow = (id: string, type: string, amount: number) => ({ id, assetId: "promoter",
  entityId: "owner", currency: "INR", date: "2026-09-10", amount: String(amount), type });
const base = { from, to, today, holdings: [holding],
  valuations: [mark("open", from, 1000), mark("close", to, 1100)], cashFlows: [] as any[] };
test("uses exact promoter marks and explicit movements", () => {
  const row = buildPromoterHistory({ ...base, cashFlows: [
    flow("in", "CONTRIBUTION", 100), flow("out", "WITHDRAWAL", 50),
    { ...flow("dividend", "DIVIDEND", 90), grossAmount: "100", withholdingTax: "10" },
    flow("tax", "TAX_PAYMENT", 5),
  ] }).investments[0];
  assert.equal(row.status, "ok"); assert.equal(row.invested, 105);
  assert.equal(row.withdrawn, 140); assert.equal(row.gain, 135);
});
test("never substitutes units, prices, register totals or reported XIRR", () => {
  const row = buildPromoterHistory({ ...base, valuations: [] }).investments[0];
  assert.equal(row.status, "unavailable"); assert.equal(row.startValue, null);
  assert.match(row.reasons.join(" "), /units, prices, purchase value, current value, reported XIRR/);
});
test("bridge-only as-of carries dated marks, shows their actual dates, and flags estimates", () => {
  const history = buildPromoterHistory({ ...base, bridgeAsOf: true, today: "2026-09-30",
    valuations: [mark("opening", "2026-08-20", 1000), mark("closing", "2026-09-18", 1100)] });
  const row = history.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 1000);
  assert.equal(row.endValue, 1100);
  assert.equal(row.startValuationDate, "2026-08-20");
  assert.equal(row.endValuationDate, "2026-09-18");
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.equal(history.totals[0].estimatedCount, 1);
  assert.equal(buildPromoterHistory({ ...base }).investments[0].valuationEstimated, undefined);
});
test("as-of does not backfill before the first mark and carries through intermediate flows", () => {
  const noOpening = buildPromoterHistory({ ...base, bridgeAsOf: true,
    valuations: [mark("later", "2026-09-10", 1100)] }).investments[0];
  assert.equal(noOpening.status, "unavailable");
  assert.equal(noOpening.startValue, null);
  assert.match(noOpening.reasons.join(" "), /on or before 2026-08-31/);
  const unresolved = buildPromoterHistory({ ...base, bridgeAsOf: true,
    valuations: [mark("opening", from, 1000), mark("closing", "2026-09-18", 1100)],
    cashFlows: [{ ...flow("movement", "CONTRIBUTION", 50), date: "2026-09-20" }] }).investments[0];
  assert.equal(unresolved.status, "ok");
  assert.equal(unresolved.endValue, 1100);
  assert.equal(unresolved.irrPct, null);
});
test("bridge promoter closing uses the canonical market value and retains its actual quote date", () => {
  const row = buildPromoterHistory({ ...base, bridgeAsOf: true, to: today,
    valuations: [mark("opening", from, 1000)],
    holdings: [{ ...holding, currentValue: 1300, currentValuationDate: "2026-09-21" }],
  }).investments[0];
  assert.equal(row.startValue, 1000); assert.equal(row.endValue, 1300);
  assert.equal(row.endValuationDate, "2026-09-21");
  assert.equal(row.valuationEstimated, true);
  const strict = buildPromoterHistory({ ...base, to: today,
    valuations: [mark("opening", from, 1000)],
    holdings: [{ ...holding, currentValue: 1300, currentValuationDate: "2026-09-21" }],
  }).investments[0];
  assert.equal(strict.endValue, null);
});
test("as-of today uses only a safe intact holding dashboard mark and rejects owner ambiguity", () => {
  const current = buildPromoterHistory({ ...base, bridgeAsOf: true, to: today,
    valuations: [mark("opening", from, 1000)] }).investments[0];
  assert.equal(current.status, "ok");
  assert.equal(current.endValue, holding.currentValue);
  assert.equal(current.endValuationDate, today);
  assert.equal(current.valuationEstimated, false);
  const orphan = buildPromoterHistory({ ...base, bridgeAsOf: true, to: today,
    holdings: [], valuations: [mark("future", "2026-09-23", 1200)] }).investments[0];
  assert.equal(orphan.status, "unavailable");
  assert.equal(orphan.endValue, null);
  const ambiguous = buildPromoterHistory({ ...base, bridgeAsOf: true,
    holdings: [{ ...holding, ownerAmbiguous: true }] }).investments[0];
  assert.equal(ambiguous.status, "unavailable");
  for (const conflict of [
    { entityId: "other" },
    { currency: "USD" },
    {},
  ]) {
    const conflicted = buildPromoterHistory({ ...base, bridgeAsOf: true, to: today,
      valuations: [mark("opening", from, 1000)],
      cashFlows: [{ ...flow("movement", "CONTRIBUTION", 50), ...conflict }] }).investments[0];
    assert.equal(conflicted.status, "unavailable");
    assert.equal(conflicted.endValue, null);
  }
});
test("today reconciles to current value, preserves zero and rejects owner conflicts", () => {
  assert.equal(buildPromoterHistory({ ...base, to: today,
    valuations: [...base.valuations, mark("today", today, 1100)] }).investments[0].status, "ok");
  assert.equal(buildPromoterHistory({ ...base, to: today, holdings: [{ ...holding, currentValue: 0 }],
    valuations: [...base.valuations, mark("today", today, 0)] }).investments[0].status, "ok");
  assert.equal(buildPromoterHistory({ ...base,
    cashFlows: [{ ...flow("wrong", "DIVIDEND", 10), entityId: "other" }] }).investments[0].status, "unavailable");
});
test("corrections resolve and dashboard scope replaces only promoter contribution", () => {
  const history = buildPromoterHistory({ ...base, valuations: [...base.valuations,
    { ...mark("corrected", to, 1150), entryKind: "CORRECTION", supersedesId: "close" }] });
  assert.equal(history.investments[0].endValue, 1150);
  const report: DashboardBridgeInput = { startDate: from, openingDate: from, endDate: to,
    investments: [{ ...history.investments[0], key: "iifl", assetClass: "IIFL" }],
    totals: [], assetClasses: [], warnings: [],
    excludedAssetClasses: [{ assetClass: "PROMOTER", reason: "Legacy" }] };
  connectPromoterBridge(report, history, (_id, name) => name === "Owner");
  connectPromoterBridge(report, history, (_id, name) => name === "Owner");
  assert.equal(report.investments.filter(row => row.assetClass === "PROMOTER").length, 1);
  assert.equal(report.investments.filter(row => row.assetClass === "IIFL").length, 1);
  assert.equal(report.excludedAssetClasses.length, 0);
});