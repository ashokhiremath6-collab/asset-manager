import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDatedStfHistory } from "./stf-dated-history";
import { connectDebtBridge } from "./debt-bridge-contribution";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { RetryableMfNavError } from "./historical-gains-valuation";

const holding = { id: "stf", bucket: "STF", name: "Example Liquid Fund", entityName: "Owner",
  isin: "INF000000001", quantity: 80.125, purchaseValue: 800, purchaseDate: "2026-08-01",
  currentValue: 1602.5, rawRowJson: { asOfDate: "2026-09-18", accountId: "folio", schemeCode: "123456" } };
const base = { from: "2026-09-01", to: "2026-09-18", today: "2026-09-22",
  holdings: [holding], owners: [{ id: "owner", name: "Owner" }], transactions: [] as any[], cashFlows: [] as any[], valuations: [] as any[],
  value: async (_h: any, units: number, date: string) => ({
    marketValue: units * (date === "2026-09-01" ? 10 : 20), priceDate: date, source: "historical_mf_nav" as const,
  }) };
const trade = (id: string, action: string, quantity: number, amount: number, tradeDate: string) => ({
  id, action, quantity, amount, tradeDate, entityId: "owner", currency: "INR",
  appliedHoldingId: "stf", name: holding.name, isin: holding.isin,
});
test("short-term saved entries preserve exact identity, fractional units, owner and statement mark", async () => {
  const before = JSON.stringify(holding);
  const report = await buildDatedStfHistory(base), row = report.investments[0];
  assert.equal(row.assetClass, "SHORT_TERM_FUNDS"); assert.equal(row.historyBasis, "saved_entries");
  assert.equal(row.startValue, 801.25); assert.equal(row.endValue, 1602.5);
  assert.equal(row.entityId, "owner"); assert.equal(row.folio, "folio");
  assert.equal(JSON.stringify(holding), before);
  const current = await buildDatedStfHistory({ ...base, from: base.today, to: base.today });
  assert.equal(current.investments[0].endValue, holding.currentValue);
  assert.equal(current.investments[0].endValuationDate, "2026-09-18");
});
test("edited timestamps do not masquerade as current statement dates; ambiguous owners fail closed", async () => {
  const report = await buildDatedStfHistory({ ...base, from: base.today, to: base.today,
    holdings: [{ ...holding, rawRowJson: {} as any, updatedAt: new Date() }] });
  assert.equal(report.investments[0].endValue, null);
  const ambiguous = await buildDatedStfHistory({ ...base, owners: [...base.owners, { id: "duplicate", name: "Owner" }] });
  assert.equal(ambiguous.investments[0].status, "unavailable");
  assert.match(ambiguous.investments[0].reasons.join(" "), /ambiguous/);
});
test("linked partial sales reconstruct units, and complete linked exits survive removal of the current row", async () => {
  const txns = [trade("b", "BUY", 100.125, 1000, "2026-08-01"), trade("s", "SELL", 20, 300, "2026-09-05")];
  const partial = await buildDatedStfHistory({ ...base, transactions: txns });
  assert.equal(partial.investments[0].openingUnits, 100.125);
  assert.equal(partial.investments[0].closingUnits, 80.125);
  assert.equal(partial.investments[0].redemptions, 300);
  const closed = await buildDatedStfHistory({ ...base, holdings: [], transactions: [
    txns[0], trade("s", "SELL", 100.125, 1500, "2026-09-05"),
  ] });
  assert.equal(closed.investments[0].status, "ok");
  assert.equal(closed.investments[0].endValue, 0);
  assert.equal(closed.investments[0].startValue, 1001.25);
  assert.equal(closed.investments[0].currentHoldingId, null);
});
test("record-only removals, sale-only histories and unlinked legacy history do not invent exits or purchases", async () => {
  const removed = await buildDatedStfHistory({ ...base, holdings: [],
    removed: [{ ...holding, removedFromCurrentHoldings: true }],
    transactions: [trade("b", "BUY", 80.125, 800, "2026-08-01")] });
  assert.equal(removed.investments[0].status, "unavailable"); assert.equal(removed.investments[0].endValue, null);
  assert.equal(removed.investments[0].currentHoldingId, null);
  assert.match(removed.investments[0].reasons.join(" "), /removed, not sold/);
  for (const appliedHoldingId of ["stf", null]) {
    const r = await buildDatedStfHistory({ ...base, transactions: [
      { ...trade("s", "SELL", 20, 300, "2026-09-05"), appliedHoldingId },
    ] });
    assert.equal(r.investments[0].status, "unavailable");
    assert.equal(r.investments[0].historyBasis, "ledger");
  }
});
test("legacy owner names and missing owners cannot hide related history behind a saved-purchase assumption", async () => {
  for (const entityName of ["Owner", null]) {
    const r = await buildDatedStfHistory({ ...base, transactions: [
      { ...trade("old-sale", "SELL", 20, 300, "2026-09-05"), appliedHoldingId: null, entityId: null, entityName },
    ] });
    const current = r.investments.find(row => row.key === holding.id)!;
    assert.equal(current.status, "unavailable");
    assert.equal(current.historyBasis, "ledger");
  }
});
test("switch pairs conserve value, distributions are separate, and reversed purchases cannot revive saved assumptions", async () => {
  const a = { ...holding, quantity: 80, currentValue: 1600 };
  const b = { ...holding, id: "stf-b", name: "Other Liquid Fund", quantity: 20, currentValue: 400 };
  const trades = [trade("buy", "BUY", 100, 1000, "2026-08-01"),
    { ...trade("out", "SWITCH_OUT", 20, 300, "2026-09-05"), switchPairId: "pair", switchLinkState: "LINKED" },
    { ...trade("in", "SWITCH_IN", 20, 300, "2026-09-05"), appliedHoldingId: b.id, switchPairId: "pair", switchLinkState: "LINKED" },
    trade("income", "DIVIDEND", 0, 10, "2026-09-10")];
  const r = await buildDatedStfHistory({ ...base, holdings: [a, b], transactions: trades });
  assert.equal(r.totals[0].complete, true);
  assert.equal(r.investments.reduce((sum, row) => sum + row.switchIn - row.switchOut, 0), 0);
  assert.equal(r.investments.find(row => row.key === "stf")?.distributions, 10);
  const reversed = await buildDatedStfHistory({ ...base, transactions: [
    trades[0], { ...trades[0], id: "reverse", reversalOfTransactionId: "buy" },
  ] });
  assert.equal(reversed.investments[0].status, "unavailable");
});
test("NAV timeouts stay retryable and the total bridge uses identical scoped results without duplication", async () => {
  const failure = await buildDatedStfHistory({ ...base, value: async () => { throw new RetryableMfNavError(); } });
  assert.equal(failure.investments[0].retryable, true);
  const history = await buildDatedStfHistory({ ...base, holdings: [
    holding, { ...holding, id: "other", entityName: "Other" }, { ...holding, id: "missing", purchaseDate: null as any },
  ], owners: [...base.owners, { id: "other", name: "Other" }] });
  const report: DashboardBridgeInput = { startDate: history.from, openingDate: history.from, endDate: history.to,
    investments: [], assetClasses: [], totals: [], warnings: [], excludedAssetClasses: [{ assetClass: "SHORT_TERM_FUNDS", reason: "Legacy" }] };
  for (let i = 0; i < 2; i++) connectDebtBridge(report, history, id => id === "owner", "SHORT_TERM_FUNDS");
  assert.equal(report.investments.length, 2); assert.equal(report.totals[0].endValue, 1602.5);
  assert.equal(report.totals[0].excludedCount, 1); assert.equal(report.excludedAssetClasses.length, 0);
  const routes = readFileSync("server/routes.ts", "utf8");
  assert.equal((routes.match(/await loadDatedStfHistory\(/g) || []).length, 2);
  assert.match(routes, /connectDebtBridge\(report, stfHistory, matchesEntity, "SHORT_TERM_FUNDS"\)/);
});