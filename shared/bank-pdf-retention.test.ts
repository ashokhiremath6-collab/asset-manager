import { test } from "node:test";
import assert from "node:assert/strict";
import { bankPdfFullyCovered, retainedBankPdfReplacement } from "./bank-pdf-retention";
import type { BankStatementHistory } from "./bank-statement-history";

const old: BankStatementHistory = {
  version: 1, accountNumber: "100200300", accountHolder: "TEST OWNER", accountType: "Savings", currency: "INR",
  startDate: "2026-09-01", endDate: "2026-09-15", completeThrough: "2026-09-15",
  openingBalance: "100.00", closingBalance: "200.00",
  transactions: [{ sequence: 1, date: "2026-09-10", description: "Credit", reference: "R1", debit: "0.00", credit: "100.00", balance: "200.00" }],
};
const replacement: BankStatementHistory = {
  ...old, endDate: "2026-09-20", completeThrough: "2026-09-20", closingBalance: "175.00",
  transactions: [...old.transactions, { sequence: 2, date: "2026-09-20", description: "Debit", reference: "R2", debit: "25.00", credit: "0.00", balance: "175.00" }],
};
test("a complete 1–20 statement replaces 1–15, not vice versa, and preserves inputs", () => {
  const before = JSON.stringify([old, replacement]);
  assert.equal(bankPdfFullyCovered(old, replacement), true);
  assert.equal(bankPdfFullyCovered(replacement, old), false);
  assert.equal(JSON.stringify([old, replacement]), before);
});
test("partial, disjoint, incomplete and corrupt statements never qualify", () => {
  const partial = { ...replacement, startDate: "2026-09-16", openingBalance: "200.00", transactions: [replacement.transactions[1]] };
  assert.equal(bankPdfFullyCovered(old, partial), false);
  for (const patch of [
    { completeThrough: "2026-09-19" }, { startDate: "2026-09-05" },
    { accountNumber: "DIFFERENT" }, { currency: "USD" }, { accountHolder: "OTHER OWNER" },
    { accountType: "Current" }, { openingBalance: "99.00" }, { closingBalance: "176.00" },
    { transactions: [] }, { endDate: "not-a-date" },
    { transactions: replacement.transactions.map(row => ({ ...row, reference: "DIFFERENT" })) },
  ]) assert.equal(bankPdfFullyCovered(old, { ...replacement, ...patch }), false, JSON.stringify(patch));
  assert.equal(bankPdfFullyCovered({ ...old, completeThrough: "2026-09-14" }, replacement), false);
});
test("reordered intraday entries are safe only if every economic row and day close still agree", () => {
  const a: BankStatementHistory = { ...old, closingBalance: "175.00", transactions: [
    old.transactions[0], { ...replacement.transactions[1], date: "2026-09-10" },
  ] };
  const b: BankStatementHistory = { ...a, transactions: [
    { ...a.transactions[1], sequence: 1, balance: "75.00" },
    { ...a.transactions[0], sequence: 2, balance: "175.00" },
  ] };
  assert.equal(bankPdfFullyCovered(a, b), true);
  assert.equal(bankPdfFullyCovered(a, { ...b, transactions: b.transactions.slice(1) }), false);
});
test("replacement chains resolve only to a retained file; missing links and cycles fail closed", () => {
  const receipt = (id: string) => ({ ...old, pdfRetention: { policyVersion: 1 as const,
    replacementStatementId: id, removedAt: "2026-09-21T00:00:00Z", removedBy: "test", reason: "verified-full-coverage" as const } });
  const a = { id: "a", hasFile: false, history: receipt("b") };
  const b = { id: "b", hasFile: false, history: receipt("c") };
  const c = { id: "c", hasFile: true, history: replacement };
  assert.equal(retainedBankPdfReplacement(a, [a, b, c]), "c");
  assert.equal(retainedBankPdfReplacement(a, [a, b]), null);
  assert.equal(retainedBankPdfReplacement(a, [a, { ...b, history: receipt("a") }]), null);
});