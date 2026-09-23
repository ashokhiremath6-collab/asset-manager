import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDatedDebtHistory } from "./debt-dated-history";
import { connectDebtBridge } from "./debt-bridge-contribution";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { RetryableMfNavError } from "./historical-gains-valuation";

const fund = { id: "debt-a", fundName: "Bond Fund", entityId: "owner", units: 80.125,
  investedAmount: 800, currentValue: 1602.5, schemeCode: "123456", sourceFolio: "folio",
  purchaseDate: "2026-08-01", sourceAsOfDate: "2026-09-18" };
const baseInput = { from: "2026-09-01", to: "2026-09-18", today: "2026-09-22",
  funds: [fund], transactions: [] as any[], cashFlows: [] as any[], valuations: [] as any[],
  ownerNames: new Map([["owner", "Owner"]]),
  value: async (_h: any, units: number, date: string) =>
    ({ marketValue: units * (date === "2026-09-01" ? 10 : 20), priceDate: date, source: "historical_mf_nav" as const }) };
const trade = (id: string, action: string, quantity: number, amount: number, tradeDate: string) =>
  ({ id, action, quantity, amount, tradeDate, appliedHoldingId: fund.id, entityId: "owner", currency: "INR" });
test("debt saved entries preserve fractional units, owner, identity and current register mark", async () => {
  const before = JSON.stringify(fund), result = await buildDatedDebtHistory(baseInput), row = result.investments[0];
  assert.equal(row.assetClass, "DEBT_FUND");
  assert.equal(row.status, "ok"); assert.equal(row.historyBasis, "saved_entries");
  assert.equal(row.startValue, 801.25); assert.equal(row.endValue, 1602.5);
  assert.equal(row.folio, "folio"); assert.equal(row.entityName, "Owner");
  assert.equal(row.openingUnits, 80.125); assert.equal(JSON.stringify(fund), before);
  const today = await buildDatedDebtHistory({ ...baseInput, from: baseInput.today, to: baseInput.today });
  assert.equal(today.investments[0].endValue, fund.currentValue);
  assert.equal(today.investments[0].endValuationDate, fund.sourceAsOfDate);
});
test("verified purchase and partial redemption reconstruct units; sale-only and manual cash history block assumptions", async () => {
  const transactions = [trade("buy", "BUY", 100.125, 1000, "2026-08-01"), trade("sell", "SELL", 20, 300, "2026-09-05")];
  const r = (await buildDatedDebtHistory({ ...baseInput, transactions })).investments[0];
  assert.equal(r.status, "ok"); assert.equal(r.historyBasis, "ledger");
  assert.equal(r.openingUnits, 100.125); assert.equal(r.closingUnits, 80.125);
  assert.equal(r.redemptions, 300); assert.equal(r.gain, 901.25);
  for (const extra of [{ transactions: [transactions[1]] }, { cashFlows: [{ assetId: fund.id, type: "INVESTMENT", amount: 800 }] }]) {
    const incomplete = (await buildDatedDebtHistory({ ...baseInput, ...extra })).investments[0];
    assert.equal(incomplete.status, "unavailable"); assert.notEqual(incomplete.historyBasis, "saved_entries");
    assert.equal(incomplete.startValue, null);
  }
});
test("unlinked name-only history cannot attach by name or disappear after an exit", async () => {
  const sale = { ...trade("sale", "SELL", 20, 300, "2026-09-05"), appliedHoldingId: null, name: fund.fundName };
  const r = await buildDatedDebtHistory({ ...baseInput, transactions: [sale] });
  assert.equal(r.investments.length, 1); assert.equal(r.investments[0].status, "unavailable");
  assert.match(r.investments[0].reasons.join(" "), /no verified position link/);
  const exited = await buildDatedDebtHistory({ ...baseInput, funds: [], transactions: [sale] });
  assert.equal(exited.investments.length, 1); assert.equal(exited.investments[0].endValue, null);
  assert.equal(exited.investments[0].currentHoldingId, null);
  const manualOnly = await buildDatedDebtHistory({ ...baseInput, funds: [], cashFlows: [{ assetId: "gone", entityId: "owner", currency: "INR" }] });
  assert.equal(manualOnly.investments[0].status, "unavailable");
});
test("closed reconciled holdings are zero only after all units are redeemed", async () => {
  const result = await buildDatedDebtHistory({ ...baseInput,
    funds: [{ ...fund, units: 0, investedAmount: 0, currentValue: 0 }],
    transactions: [trade("buy", "BUY", 100, 1000, "2026-08-01"), trade("sell", "SELL", 100, 1500, "2026-09-05")] });
  assert.equal(result.investments[0].startValue, 1000);
  assert.equal(result.investments[0].endValue, 0);
  assert.equal(result.investments[0].gain, 500);
  assert.equal(result.investments[0].currentHoldingId, null);
});
test("closed debt funds recover retained pre-redemption register evidence", async () => {
  const closed = { ...fund, units: 0, investedAmount: 0, currentValue: 0, purchaseDate: null };
  const result = await buildDatedDebtHistory({ ...baseInput, funds: [closed],
    transactions: [trade("sell", "SELL", 100.125, 1500, "2026-09-16")],
    corrections: [{ holdingId: fund.id, holdingFamily: "debt_fund", version: 1,
      beforeValues: { ...fund, units: 100.125, investedAmount: 1000,
        purchaseDate: "2020-08-01", sourceAsOfDate: null, updatedAt: "2026-08-28T00:00:00.000Z" } }] });
  const row = result.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.historyBasis, "saved_entries");
  assert.equal(row.openingUnits, 100.125);
  assert.equal(row.closingUnits, 0);
  assert.equal(row.redemptions, 1500);
  assert.match(row.basisNote, /retained pre-redemption debt register/);
});
test("NAV timeout is retryable, stale NAV is rejected, manual conflicts and missing dates remain explicit", async () => {
  const timeout = await buildDatedDebtHistory({ ...baseInput, value: async () => { throw new RetryableMfNavError(); } });
  assert.equal(timeout.investments[0].retryable, true);
  const stale = await buildDatedDebtHistory({ ...baseInput, value: async () =>
    ({ marketValue: 20, priceDate: "2026-08-01", source: "historical_mf_nav" }) });
  assert.equal(stale.investments[0].status, "unavailable");
  const conflict = await buildDatedDebtHistory({ ...baseInput,
    valuations: [{ id: "v", assetId: fund.id, entityId: "owner", currency: "INR", amount: 999, valuationDate: "2026-09-18" }] });
  assert.match(conflict.investments[0].reasons.join(" "), /differs from the current debt register/);
  const missing = await buildDatedDebtHistory({ ...baseInput, funds: [{ ...fund, purchaseDate: null }] });
  assert.equal(missing.investments[0].status, "unavailable");
});
test("debt bridge replaces rather than duplicates, scopes before totals and uses the section's values", async () => {
  const history = await buildDatedDebtHistory({ ...baseInput,
    funds: [fund, { ...fund, id: "other", entityId: "other" }, { ...fund, id: "gap", purchaseDate: null }] });
  const report: DashboardBridgeInput = { startDate: history.from, openingDate: history.from, endDate: history.to,
    investments: [], assetClasses: [], totals: [], warnings: [], excludedAssetClasses: [{ assetClass: "DEBT_FUND", reason: "Legacy" }] };
  connectDebtBridge(report, history, id => id === "owner");
  assert.equal(report.investments.length, 2); assert.equal(report.totals[0].endValue, 1602.5);
  assert.equal(report.totals[0].excludedCount, 1); assert.equal(report.excludedAssetClasses.length, 0);
  connectDebtBridge(report, history, id => id === "owner");
  assert.equal(report.totals[0].endValue, 1602.5);
  assert.throws(() => connectDebtBridge(report, { ...history, from: "2026-08-01" }, () => true), /boundaries/);
  const routes = readFileSync("server/routes.ts", "utf8");
  assert.equal((routes.match(/await loadDatedDebtHistory\(/g) || []).length, 2);
  assert.ok(routes.indexOf('app.get("/api/debt-funds/history"') < routes.indexOf('app.get("/api/debt-funds/:id"'));
});