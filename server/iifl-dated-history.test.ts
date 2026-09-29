import test from "node:test";
import assert from "node:assert/strict";
import { buildIiflHistory } from "./promoter-dated-history";
import { connectIiflBridge } from "./promoter-bridge";
import { scopeIiflHistory } from "./promoter-dated-history-store";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";

const from = "2023-09-27", to = "2026-09-27", today = to;
const holding = { id: "iifl-1", name: "Managed Investment", entityId: "owner-1",
  entityName: "Owner One", currentValue: 1200, purchaseValue: 500, irrPct: 15, quantity: 5 };
const mark = (id: string, date: string, amount: number, extra = {}) => ({
  id, assetId: holding.id, assetName: holding.name, entityId: holding.entityId,
  currency: "INR", valuationDate: date, amount: String(amount), ...extra,
});
const flow = (id: string, type: string, date: string, amount: number, extra = {}) => ({
  id, assetId: holding.id, entityId: holding.entityId, currency: "INR",
  date, amount: String(amount), type, ...extra,
});
const base = { from, to, today, holdings: [holding], cashFlows: [] as any[],
  valuations: [mark("opening", from, 800), mark("closing", to, 1200)] };

test("IIFL uses exact dated values, cash flows and net income in its own bridge", () => {
  const history = buildIiflHistory({ ...base, cashFlows: [
    flow("contribution", "CONTRIBUTION", "2024-03-01", 200),
    flow("distribution", "DIVIDEND", "2025-06-01", 90, { grossAmount: "100", withholdingTax: "10" }),
    flow("returned", "WITHDRAWAL", "2026-05-01", 50),
  ] });
  const row = history.investments[0];
  assert.equal(row.assetClass, "IIFL");
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 800);
  assert.equal(row.endValue, 1200);
  assert.equal(row.invested, 200);
  assert.equal(row.withdrawn, 140);
  assert.equal(row.gain, 340);
  assert.equal(row.grossIncome, 100);
  assert.equal(row.withholdingTax, 10);
  assert.equal(history.totals[0].complete, true);
});

test("old purchase summary, register total and reported XIRR never fill missing dated boundaries", () => {
  const row = buildIiflHistory({ ...base, valuations: [] }).investments[0];
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  assert.equal(row.endValue, null);
  assert.equal(row.gain, null);
  assert.match(row.reasons.join(" "), /units, prices, purchase value, current value, reported XIRR/);
});

test("IIFL bridge-only as-of carries the latest prior marks without creating opening flows", () => {
  const history = buildIiflHistory({ ...base, bridgeAsOf: true, today: "2026-09-30",
    valuations: [mark("opening", "2023-09-20", 800), mark("latest", "2026-09-25", 1200)] });
  const row = history.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 800);
  assert.equal(row.endValue, 1200);
  assert.equal(row.startValuationDate, "2023-09-20");
  assert.equal(row.endValuationDate, "2026-09-25");
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.deepEqual(row.flows, []);
  assert.equal(buildIiflHistory(base).investments[0].valuationEstimated, undefined);
});

test("IIFL as-of rejects pre-first-mark, intervening flows, and ambiguous owners", () => {
  const beforeFirst = buildIiflHistory({ ...base, bridgeAsOf: true,
    valuations: [mark("future", "2024-01-01", 900), mark("closing", to, 1200)] }).investments[0];
  assert.equal(beforeFirst.status, "unavailable");
  assert.equal(beforeFirst.startValue, null);
  assert.match(beforeFirst.reasons.join(" "), /on or before 2023-09-27/);
  const unresolved = buildIiflHistory({ ...base, bridgeAsOf: true, today: "2026-09-30",
    valuations: [mark("opening", from, 800), mark("stale", "2026-09-25", 1200)],
    cashFlows: [flow("movement", "CONTRIBUTION", "2026-09-26", 20)] }).investments[0];
  assert.equal(unresolved.status, "unavailable");
  assert.equal(unresolved.endValue, null);
  assert.match(unresolved.reasons.join(" "), /cannot be reconciled to the carried mark/);
  const ambiguous = buildIiflHistory({ ...base, bridgeAsOf: true,
    holdings: [{ ...holding, ownerAmbiguous: true }] }).investments[0];
  assert.equal(ambiguous.status, "unavailable");
  const dashboardConflict = buildIiflHistory({ ...base, bridgeAsOf: true, to: today,
    valuations: [mark("opening", from, 800)],
    cashFlows: [flow("wrong-owner", "CONTRIBUTION", "2024-03-01", 20,
      { entityId: "other" })] }).investments[0];
  assert.equal(dashboardConflict.status, "unavailable");
  assert.equal(dashboardConflict.endValue, null);
});

test("IIFL rejects owner conflicts, unknown owner, embedded movements and invalid cash flows", () => {
  for (const changes of [
    { holdings: [{ ...holding, ownerAmbiguous: true }] },
    { valuations: [mark("opening", from, 800, { entityId: "owner-2" }), mark("closing", to, 1200)] },
    { valuations: [mark("opening", from, 800, { externalInflows: "50" }), mark("closing", to, 1200)] },
    { cashFlows: [flow("invalid", "CONTRIBUTION", "2024-02-30", 10)] },
    { cashFlows: [flow("wrong-tax", "DIVIDEND", "2025-06-01", 90,
      { grossAmount: "100", withholdingTax: "20" })] },
  ]) {
    const row = buildIiflHistory({ ...base, ...changes }).investments[0];
    assert.equal(row.status, "unavailable");
    assert.equal(row.gain, null);
  }
});

test("corrections replace valuations and reversed flows do not enter the bridge", () => {
  const row = buildIiflHistory({ ...base, valuations: [...base.valuations,
    mark("corrected", from, 850, { entryKind: "CORRECTION", supersedesId: "opening" })],
    cashFlows: [flow("withdrawn", "WITHDRAWAL", "2025-01-01", 200),
      flow("reverse", "WITHDRAWAL", "2025-01-01", 200,
        { entryKind: "REVERSAL", supersedesId: "withdrawn" })] }).investments[0];
  assert.equal(row.startValue, 850);
  assert.equal(row.withdrawn, 0);
  assert.equal(row.gain, 350);
});

test("IIFL connector scopes rows and leaves Promoter Investments untouched", () => {
  const second = { ...holding, id: "iifl-2", entityId: "owner-2", entityName: "Owner Two" };
  const history = buildIiflHistory({ ...base, holdings: [holding, second],
    valuations: [...base.valuations,
      { ...mark("other-open", from, 300), assetId: second.id, entityId: second.entityId },
      { ...mark("other-close", to, 500), assetId: second.id, entityId: second.entityId }] });
  const promoter = { ...history.investments[0], assetClass: "PROMOTER", key: "promoter" };
  const report: DashboardBridgeInput = { startDate: from, openingDate: from, endDate: to,
    investments: [promoter], assetClasses: [], totals: [], warnings: [],
    excludedAssetClasses: [{ assetClass: "IIFL", reason: "Legacy unsupported" }] };
  connectIiflBridge(report, history, id => id === "owner-1");
  connectIiflBridge(report, history, id => id === "owner-1");
  assert.deepEqual(report.investments.map(row => row.assetClass), ["PROMOTER", "IIFL"]);
  assert.equal(report.investments[1].entityId, "owner-1");
  assert.equal(report.excludedAssetClasses.length, 0);
  assert.equal(report.assetClasses.find(row => row.assetClass === "IIFL")?.startValue, 800);
});

test("history endpoint scope uses IDs, never a duplicate owner name or a foreign entity", () => {
  const history = buildIiflHistory({ ...base, holdings: [
    holding, { ...holding, id: "ambiguous", entityId: null, entityName: "Shared",
      ownerAmbiguous: true }, { ...holding, id: "unassigned", entityId: null, entityName: null }],
    valuations: base.valuations });
  const owners = [{ id: "owner-1", name: "Shared" }, { id: "owner-2", name: "Shared" }];
  const selected = scopeIiflHistory(history, owners, { entityIds: ["owner-1"], includeUnassigned: false });
  assert.deepEqual(selected.investments.map(row => row.key), ["iifl-1"]);
  assert.equal(selected.totals[0].startValue, 800);
  const withUnassigned = scopeIiflHistory(history, owners, {
    entityIds: ["owner-1"], includeUnassigned: true });
  assert.deepEqual(withUnassigned.investments.map(row => row.key), ["iifl-1", "unassigned"]);
  assert.throws(() => scopeIiflHistory(history, owners,
    { entityIds: ["foreign-owner"], includeUnassigned: false }), /not in this workspace/);
});