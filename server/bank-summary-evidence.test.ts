import test from "node:test";
import assert from "node:assert/strict";
import { bankStatementTextWindow, readClassicBankSummary } from "./bank-summary-evidence";

const header = `Example Holder\nPeriod\nCust.Reln.No\nAccount No\nCurrency\nINR\n:\n01-04-2026 To 01-12-2026\n12345678\n87654321\n`;
const summary = `Opening Balance
Total Withdrawal Amount
Total Deposit Amount
Closing Balance
Withdrawal Count
Deposit Count
100.00(Cr)
90.00(Dr)
200.00(Cr)
210.00(Cr)
2
3
Statement Summary`;
const text = `${header}12-05-2026 running balance 900,000.00(Cr)\n-- 1 of 90 --\n${"transaction ".repeat(5000)}\n-- 89 of 90 --\n${header}${summary}\n-- 90 of 90 --`;

test("long statement retains final summary and extracts closing amount/date rather than an intermediate balance", () => {
  const window = bankStatementTextWindow(text);
  assert.ok(window.length <= 24000);
  assert.ok(window.includes("Closing Balance") && window.includes("210.00(Cr)"));
  const evidence = readClassicBankSummary(text);
  assert.equal(evidence?.latestBalance, 210);
  assert.equal(evidence?.balanceDate, "2026-12-01");
  assert.equal(evidence?.statementStartDate, "2026-04-01");
  assert.equal(evidence?.accountNumber, "87654321");
});

test("summary requires exact arithmetic, one account and one valid period", () => {
  assert.equal(readClassicBankSummary(text.replace("210.00(Cr)", "211.00(Cr)")), null);
  assert.equal(readClassicBankSummary(text.replace("87654321", "87654322")), null);
  assert.equal(readClassicBankSummary(text.replace("01-12-2026", "02-12-2026")), null);
  assert.equal(readClassicBankSummary(text.replaceAll("01-12-2026", "32-12-2026")), null);
  assert.equal(readClassicBankSummary(header), null);
});
