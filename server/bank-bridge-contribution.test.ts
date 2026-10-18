import test from "node:test";
import assert from "node:assert/strict";
import { connectBankBridge } from "./bank-bridge-contribution";
import { bankBalanceAsOf, buildBankRunningStatement, totalBankCashReports } from "@shared/bank-running-statement";
import { compareBankHistory, type BankStatementHistory } from "@shared/bank-statement-history";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { buildDashboardBridge } from "@shared/dashboard-bridge";

const from = "2026-09-01", to = "2026-09-17";
const history: BankStatementHistory = {
  version: 1, accountNumber: "TEST", accountHolder: "Fixture", accountType: "Savings", currency: "INR",
  startDate: from, endDate: to, completeThrough: to, openingBalance: "100.00", closingBalance: "175.00",
  transactions: [
    { sequence: 1, date: "2026-09-05", description: "Credit", reference: "a", credit: "100.00", debit: "0.00", balance: "200.00" },
    { sequence: 2, date: "2026-09-10", description: "Debit", reference: "b", credit: "0.00", debit: "25.00", balance: "175.00" },
  ],
};
function account(id: string, owner: string, histories = [history], currency = "INR", periodFrom = from, periodTo = to) {
  const sources = histories.map((history, i) => ({ id: `${id}-${i}`, history }));
  const running = buildBankRunningStatement(sources);
  return { ...running,
    accountId: id, entityId: owner, name: "Test bank", currency,
    asOf: bankBalanceAsOf(sources, periodTo),
    openingBalance: bankBalanceAsOf(sources, periodFrom), closingBalance: bankBalanceAsOf(sources, periodTo),
    bridge: compareBankHistory(histories, periodFrom, periodTo),
    transactionCount: running.transactions.length };
}
function base(openingDate = from, endDate = to): DashboardBridgeInput {
  return { startDate: openingDate, openingDate, endDate, investments: [], assetClasses: [],
    totals: [], warnings: [], excludedAssetClasses: [{ assetClass: "BANK_CASH", reason: "Legacy unavailable" }] };
}
function snapshot(accounts = [account("a", "owner")], periodFrom = from, periodTo = to) {
  return { scope: "canonical bank accounts only", from: periodFrom, to: periodTo, asOf: periodTo,
    accounts, totals: totalBankCashReports(accounts) };
}
test("bank report and total bridge share balances and movements, not investment profits", () => {
  const s = snapshot([account("a", "owner", [history, history]), account("missing", "owner", []), account("other", "other")]);
  const report = base();
  connectBankBridge(report, s, id => id === "owner", new Map([["owner", "Owner"]]));
  const bank = report.assetClasses[0], expected = totalBankCashReports(s.accounts.filter(a => a.entityId === "owner"))[0];
  assert.equal(bank.startValue, 100); assert.equal(bank.endValue, 175);
  assert.equal(bank.invested, 100); assert.equal(bank.withdrawn, 25);
  assert.equal(bank.gain, 0); assert.equal(bank.irrPct, null);
  assert.equal(bank.excludedCount, expected.bridge.missingAccounts); assert.equal(bank.complete, false);
  assert.equal(bank.endValue, Number(expected.snapshot.knownSubtotal));
  assert.equal(report.totals[0].irrPct, null);
  assert.equal(report.excludedAssetClasses.length, 0);
  assert.equal(buildDashboardBridge(report).assetClasses[0].assetClass, "Bank Cash");
  const before = report.totals;
  connectBankBridge(report, s, id => id === "owner", new Map());
  assert.deepEqual(report.totals, before);
});

test("balance-only canonical snapshots cover estimated bridge dates without new statement reconciliation", () => {
  const s = snapshot([account("a", "owner", []), account("b", "other", [])]);
  const balances = [
    { accountId: "a", balanceDate: "2026-08-31", latestBalance: "1000", createdAt: "2026-09-01" },
    { accountId: "a", balanceDate: "2026-08-31", latestBalance: "1200", createdAt: "2026-09-02" },
    { accountId: "a", balanceDate: "2026-09-10", latestBalance: "1300" },
    { accountId: "b", balanceDate: "2026-09-10", latestBalance: "999999" },
  ];
  const strict = base();
  connectBankBridge(strict, s, id => id === "owner", new Map(), false, balances);
  assert.equal(strict.investments[0].endValue, null);
  const original = JSON.stringify(s);
  const estimated = base();
  connectBankBridge(estimated, s, id => id === "owner", new Map(), true, balances);
  assert.equal(estimated.investments.length, 1);
  assert.equal(estimated.investments[0].startValue, 1200);
  assert.equal(estimated.investments[0].endValue, 1300);
  assert.equal(estimated.investments[0].startValuationDate, "2026-08-31");
  assert.equal(estimated.investments[0].endValuationDate, "2026-09-10");
  assert.equal(estimated.investments[0].valuationEstimated, true);
  assert.equal(estimated.investments[0].invested, 0);
  assert.equal(estimated.investments[0].irrPct, null);
  assert.match(estimated.investments[0].reasons.join(" "), /Unchanged recorded bank-balance estimate/);
  assert.equal(JSON.stringify(s), original);
});
test("bank estimates retain zeros, overdrafts and source currency without overriding conflicting evidence", () => {
  const s = snapshot([account("zero", "owner", [], "USD"), account("negative", "owner", []),
    account("conflict", "owner", []), account("missing", "owner", [])]);
  s.accounts[2].openingBalance = { available: false, date: from, reason: "Conflicting statement evidence" };
  const report = base();
  connectBankBridge(report, s as any, () => true, new Map(), true, [
    { accountId: "zero", balanceDate: "2026-09-10", latestBalance: "0" },
    { accountId: "negative", balanceDate: "2026-08-31", latestBalance: "-50" },
    { accountId: "conflict", balanceDate: "2026-08-31", latestBalance: "100" },
    { accountId: "missing", balanceDate: "2099-01-01", latestBalance: "100" },
    { accountId: "missing", balanceDate: "2026-08-31", latestBalance: "" },
  ]);
  const get = (key: string) => report.investments.find(row => row.accountId === key)!;
  assert.equal(get("zero").startValue, 0); assert.equal(get("zero").currency, "USD");
  assert.equal(get("negative").endValue, -50);
  assert.equal(get("conflict").startValue, null);
  assert.equal(get("missing").endValue, null);
});
test("black-box estimate uses independently verified balances without assuming bank movement completeness", () => {
  const s = snapshot();
  s.accounts[0].bridge = { ...s.accounts[0].bridge, available: false, reason: "Incomplete movements" } as any;
  const normal = base();
  connectBankBridge(normal, s, () => true, new Map());
  assert.equal(normal.investments[0].endValue, null);
  const estimate = base();
  connectBankBridge(estimate, s, () => true, new Map(), true);
  assert.equal(estimate.investments[0].startValue, 100);
  assert.equal(estimate.investments[0].endValue, 175);
  assert.equal(estimate.investments[0].boundaryValuesIndependent, true);
  assert.equal(estimate.investments[0].invested, 0);
  assert.equal(estimate.investments[0].withdrawn, 0);
});
test("negative/zero closes, native currencies, and unavailable accounts are preserved", () => {
  const report = base();
  connectBankBridge(report, snapshot([
    account("negative", "owner", [{ ...history, transactions: [], openingBalance: "-50.00", closingBalance: "-50.00" }]),
    account("zero", "owner", [{ ...history, transactions: [], openingBalance: "0.00", closingBalance: "0.00" }], "USD"),
  ]), () => true, new Map());
  assert.equal(report.totals.find(t => t.currency === "INR")?.endValue, -50);
  assert.equal(report.totals.find(t => t.currency === "USD")?.endValue, 0);
  assert.equal(report.investments.every(r => r.status === "ok"), true);
});
test("uncovered final day remains unavailable and boundary mismatch fails", () => {
  const report = base(), s = snapshot([account("partial", "owner", [{ ...history, completeThrough: "2026-09-16" }])]);
  connectBankBridge(report, s, () => true, new Map());
  assert.equal(report.investments[0].status, "unavailable");
  assert.equal(report.investments[0].endValue, null);
  assert.equal(report.totals[0].excludedCount, 1);
  assert.throws(() => connectBankBridge(report, { ...s, from: "2026-09-02" }, () => true, new Map()), /boundaries/);
});
test("bridge uses dated running balances at arbitrary covered boundaries", () => {
  const datedFrom = "2026-09-05", datedTo = "2026-09-10";
  const report = base(datedFrom, datedTo);
  const s = snapshot([account("dated", "owner", [history], "INR", datedFrom, datedTo)], datedFrom, datedTo);
  connectBankBridge(report, s, () => true, new Map());
  const row = report.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 200);
  assert.equal(row.endValue, 175);
  assert.equal(row.startValuationDate, datedFrom);
  assert.equal(row.endValuationDate, datedTo);
  assert.equal(row.invested, 0);
  assert.equal(row.withdrawn, 25);
});
test("bridge does not invent an opening zero before verified coverage", () => {
  const datedFrom = "2026-08-31";
  const report = base(datedFrom, to);
  const s = snapshot([account("no-opening", "owner", [history], "INR", datedFrom, to)], datedFrom, to);
  connectBankBridge(report, s, () => true, new Map());
  const row = report.investments[0];
  assert.equal(s.accounts[0].openingBalance.available, false);
  assert.equal(s.accounts[0].closingBalance.available, true);
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  assert.equal(row.endValue, null);
  assert.match(row.reasons.join(" "), /statement coverage is missing/i);
});
test("historical statement gaps remain explicit in an unavailable bridge", () => {
  const first: BankStatementHistory = { ...history, endDate: "2026-09-10", completeThrough: "2026-09-10" };
  const later: BankStatementHistory = {
    ...history, startDate: "2026-09-12", endDate: "2026-09-12", completeThrough: "2026-09-12",
    openingBalance: "175.00", closingBalance: "175.00", transactions: [],
  };
  const datedFrom = "2026-09-05", datedTo = "2026-09-12";
  const report = base(datedFrom, datedTo);
  const s = snapshot([account("gap", "owner", [first, later], "INR", datedFrom, datedTo)], datedFrom, datedTo);
  connectBankBridge(report, s, () => true, new Map());
  assert.deepEqual(s.accounts[0].gaps, [{ startDate: "2026-09-11", endDate: "2026-09-11" }]);
  assert.equal(report.investments[0].status, "unavailable");
  assert.match(report.investments[0].reasons.join(" "), /2026-09-11 through 2026-09-11/);
});