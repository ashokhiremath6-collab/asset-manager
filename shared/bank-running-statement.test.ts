import assert from "node:assert/strict";
import { test } from "node:test";
import { bankBalanceAsOf, bankRunningStatementCsv, buildBankRunningStatement, totalBankCashReports } from "./bank-running-statement";
import { compareBankHistory, type BankStatementHistory } from "./bank-statement-history";

const first: BankStatementHistory = {
  version: 1, accountNumber: "123", accountHolder: "TEST", accountType: "Savings", currency: "INR",
  startDate: "2026-09-01", endDate: "2026-09-15", completeThrough: "2026-09-15",
  openingBalance: "100.00", closingBalance: "200.00",
  transactions: [{ sequence: 1, date: "2026-09-10", description: "Credit", reference: "R1", debit: "0.00", credit: "100.00", balance: "200.00" }],
};
const delta: BankStatementHistory = {
  ...first, startDate: "2026-09-16", endDate: "2026-09-20", completeThrough: "2026-09-20",
  openingBalance: "200.00", closingBalance: "175.00",
  transactions: [{ sequence: 1, date: "2026-09-18", description: "Debit", reference: "R2", debit: "25.00", credit: "0.00", balance: "175.00" }],
};
const full: BankStatementHistory = { ...first, endDate: delta.endDate, completeThrough: delta.completeThrough,
  closingBalance: delta.closingBalance, transactions: [...first.transactions, { ...delta.transactions[0], sequence: 2 }] };
const sources = [{ id: "first", history: first }, { id: "delta", history: delta }, { id: "full", history: full }];

test("frequent delta and overlapping full uploads create one running statement, not duplicate transactions", () => {
  const before = JSON.stringify(sources);
  const report = buildBankRunningStatement(sources);
  assert.equal(report.transactions.length, 2);
  assert.deepEqual(report.transactions.map(row => row.sequence), [1, 2]);
  assert.deepEqual(report.coverage, [{ startDate: "2026-09-01", endDate: "2026-09-20" }]);
  assert.deepEqual(report.gaps, []);
  assert.equal(report.completeThrough, "2026-09-20");
  assert.equal(JSON.stringify(sources), before);
  assert.deepEqual(compareBankHistory([first, delta, full], "2026-09-15", "2026-09-20"), {
    available: true, opening: "200.00", closing: "175.00", credits: "0.00", debits: "25.00", change: "-25.00", transactionCount: 1,
  });
});
test("historical closes include quiet covered days and exact boundaries but never extrapolate", () => {
  for (const [date, balance] of Object.entries({
    "2026-09-01": "100.00", "2026-09-09": "100.00", "2026-09-10": "200.00",
    "2026-09-15": "200.00", "2026-09-17": "200.00", "2026-09-18": "175.00", "2026-09-20": "175.00",
  })) {
    const result = bankBalanceAsOf(sources, date);
    assert.equal(result.available, true);
    if (result.available) assert.equal(result.balance, balance);
  }
  for (const date of ["2026-08-31", "2026-09-21"]) assert.equal(bankBalanceAsOf(sources, date).available, false);
  assert.equal(bankBalanceAsOf([], "2026-09-17").available, false);
  assert.throws(() => bankBalanceAsOf(sources, "2026-02-30"), /valid/);
});
test("gaps remain visible and unavailable, while later independently covered dates remain readable", () => {
  const withGap = [{ id: "first", history: first }, { id: "gap", history: { ...delta, startDate: "2026-09-17" } }];
  assert.deepEqual(buildBankRunningStatement(withGap).gaps, [{ startDate: "2026-09-16", endDate: "2026-09-16" }]);
  assert.equal(bankBalanceAsOf(withGap, "2026-09-16").available, false);
  assert.equal(bankBalanceAsOf(withGap, "2026-09-18").available, true);
  assert.equal(compareBankHistory(withGap.map(s => s.history), "2026-09-15", "2026-09-20").available, false);
});
test("incomplete final days are visible but cannot establish an end-of-day snapshot", () => {
  const partial = [{ id: "partial", history: { ...delta, endDate: "2026-09-18", completeThrough: "2026-09-17" } }];
  assert.equal(buildBankRunningStatement(partial).transactions[0].status, "PROVISIONAL_DAY");
  assert.equal(bankBalanceAsOf(partial, "2026-09-17").available, true);
  assert.equal(bankBalanceAsOf(partial, "2026-09-18").available, false);
});
test("a later same-day partial update extends the running statement without claiming a day close", () => {
  const partial = { ...delta, endDate: "2026-09-18", completeThrough: "2026-09-17" };
  const later = { ...partial, closingBalance: "170.00", transactions: [...partial.transactions, {
    ...partial.transactions[0], sequence: 2, reference: "R3", debit: "5.00", balance: "170.00",
  }] };
  const updated = buildBankRunningStatement([{ id: "a", history: partial }, { id: "b", history: later }]);
  assert.equal(updated.transactions.length, 2);
  assert.equal(updated.transactions.at(-1)!.balance, "170.00");
  assert.equal(updated.transactions.at(-1)!.status, "PROVISIONAL_DAY");
  const conflict = { ...later, completeThrough: later.endDate, transactions: later.transactions.map(row => ({ ...row, reference: "wrong" })) };
  assert.throws(() => buildBankRunningStatement([{ id: "a", history: partial }, { id: "bad", history: conflict }]), /disagree/);
});
test("adjacent opening conflicts and corrupt running balances never become a valid consolidated history", () => {
  const broken = { ...delta, openingBalance: "190.00", closingBalance: "165.00",
    transactions: [{ ...delta.transactions[0], balance: "165.00" }] };
  assert.throws(() => buildBankRunningStatement([{ id: "old", history: first }, { id: "new", history: broken }]), /Consecutive/);
  assert.equal(bankBalanceAsOf([{ id: "bad", history: { ...delta, closingBalance: "999.00" } }], "2026-09-17").available, false);
});
test("snapshot and bridge totals keep currencies apart and missing accounts prevent a false complete total", () => {
  const row = { accountId: "a", currency: "INR", asOf: bankBalanceAsOf(sources, "2026-09-20"),
    bridge: compareBankHistory([first, delta], "2026-09-15", "2026-09-20") };
  const totals = totalBankCashReports([row, { ...row, accountId: "b", asOf: { available: false, date: "2026-09-20", reason: "Missing" },
    bridge: { available: false, reason: "Missing" } }, { ...row, accountId: "usd", currency: "USD" }]);
  assert.equal(totals[0].snapshot.balance, null);
  assert.equal(totals[0].snapshot.knownSubtotal, "175.00");
  assert.equal(totals[0].bridge.totals, null);
  assert.equal(totals[1].snapshot.balance, "175.00");
});
test("CSV is a single labelled app statement, preserves negative balances and escapes formula-like narration", () => {
  const negative = { ...first, openingBalance: "0.00", closingBalance: "-25.00", transactions: [
    { ...delta.transactions[0], date: "2026-09-10", description: "=HYPERLINK(\"bad\")", balance: "-25.00" },
  ] };
  const running = buildBankRunningStatement([{ id: "negative", history: negative }]);
  const csv = bankRunningStatementCsv({ accountNumber: "123", currency: "INR" }, running);
  assert.match(csv, /not an original bank PDF/);
  assert.match(csv, /"'=HYPERLINK/);
  assert.match(csv, /"-25.00"/);
  const balance = bankBalanceAsOf([{ id: "negative", history: negative }], "2026-09-15");
  assert.equal(balance.available && balance.balance, "-25.00");
});