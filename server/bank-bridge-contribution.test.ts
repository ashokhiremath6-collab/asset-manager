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
function account(id: string, owner: string, histories = [history], currency = "INR") {
  const sources = histories.map((history, i) => ({ id: `${id}-${i}`, history }));
  return { accountId: id, entityId: owner, name: "Test bank", currency,
    asOf: bankBalanceAsOf(sources, to), bridge: compareBankHistory(histories, from, to),
    ...buildBankRunningStatement(sources), transactionCount: buildBankRunningStatement(sources).transactions.length };
}
function base(): DashboardBridgeInput {
  return { startDate: from, openingDate: from, endDate: to, investments: [], assetClasses: [],
    totals: [], warnings: [], excludedAssetClasses: [{ assetClass: "BANK_CASH", reason: "Legacy unavailable" }] };
}
function snapshot(accounts = [account("a", "owner")]) {
  return { scope: "canonical bank accounts only", from, to, asOf: to, accounts, totals: totalBankCashReports(accounts) };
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