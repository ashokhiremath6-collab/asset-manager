import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { parseFundHistory, planFundHistoryBalance, reconcileFundHistory } from "./fund-history-import";

test("pasted six-column text reviews SIPs without importing a failed same-day instalment", () => {
  const text = `From Date\t01-Jan-2023
To Date\t28-Sep-2026
Scheme Name\tTransaction Description\tDate\tNAV\tUnits\tAmount
Sample Flexi Cap Fund
Systematic Purchase (Continuous Offer) - Instalment 11/934
25-JAN-2023\t50.000\t400.000\t20,000
Sample Flexi Cap Fund
Systematic Purchase (Continuous Offer)84/ER04: Insufficient Balance - Instalment No 12
25-FEB-2023\t50.000\t-400.000\t-20,000
Sample Flexi Cap Fund
Systematic Purchase (Continuous Offer) - Instalment 12/934
25-FEB-2023\t50.000\t400.000\t20,000`;
  const source = parseFundHistory(Buffer.from(text), "history.txt");
  assert.equal(source.rows.length, 1);
  assert.equal(source.rows[0].date, "2023-01-25");
  assert.equal(source.nonFinancial, 2);
  assert.match(source.coverageNote!, /installment 11/);
  assert.throws(() => parseFundHistory(Buffer.from(text.replace(
    "25-FEB-2023\t50.000\t400.000\t20,000",
    "26-FEB-2023\t50.000\t400.000\t20,000")), "history.txt"), /Unpaired/);
  assert.throws(() => parseFundHistory(Buffer.from(text.replace(
    "25-JAN-2023\t50.000\t400.000\t20,000",
    "25-JAN-2023\t50.000\t400.000")), "history.txt"), /expected a scheme/);
});

const columns = ["Scheme Name", "Transaction Description", "Date", "NAV", "Units", "Amount"];
const scheme = "HDFC Balanced Advantage Fund - Direct Plan - Growth Option";
function workbook(lines: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([columns, ...lines]), "Transactions");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

test("parses switch-ins, split STT-net redemptions and ignores zero-unit registration", () => {
  const source = parseFundHistory(workbook([
    [scheme, "Switch-In - From HDFC Overnight Fund - Instalment 1/2", "20-APR-2026", 564.34, 1594.704, 899955],
    [scheme, "SWPRegistered - 04/06/2026", "05-JUN-2026", 0, 0, 0],
    [scheme, "Redemption (under SWP) - less STT", "15-JUL-2026", 562.815, -444.2, -250000],
    [scheme, "*Redemption (under SWP) - less STT", "15-SEP-2026", 554.931, -190.99, -105985.35],
    [scheme, "*Redemption (under SWP) - less STT", "15-SEP-2026", 549.382, -262.142, -144014.65],
  ]));
  assert.equal(source.nonFinancial, 1);
  assert.deepEqual(source.rows.map(r => r.action), ["SWITCH_IN", "SELL", "SELL", "SELL"]);
  assert.equal(source.rows[1].amount, 250000);
  assert.notEqual(source.rows[2].fingerprint, source.rows[3].fingerprint);
});

test("identical source lines match distinct saved transactions only once", () => {
  const source = parseFundHistory(workbook([
    [scheme, "Switch-In - From Overnight", "20-APR-2026", 100, 10, 1000],
    [scheme, "Switch-In - From Overnight", "20-APR-2026", 100, 10, 1000],
  ]));
  const existing = [{ id: "one", action: "BUY", tradeDate: "2026-04-20",
    quantity: 10, price: 100, amount: 1000, rowFingerprint: null }];
  const rows = reconcileFundHistory(source.rows, existing as any);
  assert.deepEqual(rows.map(r => r.status), ["MATCHED", "NEW"]);
});

test("conflicting saved amount blocks import instead of duplicating a purchase", () => {
  const source = parseFundHistory(workbook([
    [scheme, "Switch-In - From Overnight", "20-APR-2026", 100, 10, 1000],
  ]));
  const rows = reconcileFundHistory(source.rows, [{ id: "one", action: "BUY", tradeDate: "2026-04-20",
    quantity: 10, price: 100, amount: 900, rowFingerprint: null }] as any);
  assert.equal(rows[0].status, "CONFLICT");
});

test("rejects unknown economic rows and materially inconsistent amounts", () => {
  assert.throws(() => parseFundHistory(workbook([
    [scheme, "Dividend", "20-APR-2026", 100, 10, 1000],
  ])), /unsupported transaction type/);
  assert.throws(() => parseFundHistory(workbook([
    [scheme, "Switch-In", "20-APR-2026", 100, 10, 900],
  ])), /does not reconcile/);
});

test("a 47-line file matches 15 prior buys, adds 31 entries, and applies only two later redemptions", () => {
  const lines: unknown[][] = Array.from({ length: 40 }, (_, i) => [
    scheme, `Switch-In - From Overnight - Instalment ${i + 1}/40`,
    `2026-${i < 20 ? "04" : "05"}-${String(i % 20 + 1).padStart(2, "0")}`, 100, 10, 1000,
  ]);
  lines.push([scheme, "SWPRegistered", "2026-06-05", 0, 0, 0]);
  for (const date of ["2026-06-15", "2026-06-15", "2026-07-15", "2026-08-17",
    "2026-09-15", "2026-09-15"]) {
    lines.push([scheme, "*Redemption (under SWP) - less STT", date, 100, -10, -1000]);
  }
  const source = parseFundHistory(workbook(lines));
  const existing = source.rows.slice(0, 15).map((row, i) => ({
    id: `saved-${i}`, action: "BUY", tradeDate: row.date,
    quantity: row.units, price: row.nav, amount: row.amount, rowFingerprint: null,
    entryMode: "HISTORY_ONLY",
  }));
  const reviewed = reconcileFundHistory(source.rows, existing as any);
  const plan = planFundHistoryBalance(reviewed, existing as any, {
    units: 360.002, snapshotDate: "2026-09-05", sourceName: "MF Reconciliation Link",
  });
  assert.equal(source.nonFinancial, 1);
  assert.equal(reviewed.filter(r => r.status === "MATCHED").length, 15);
  assert.equal(reviewed.filter(r => r.status === "NEW").length, 31);
  assert.equal(plan.balanced, true);
  assert.equal(plan.applyRows.length, 2);
  assert.equal(plan.expectedUnits, 340);
  assert.ok(Math.abs(plan.projectedUnits! - 340.002) < 0.00001);
  assert.equal(planFundHistoryBalance(reviewed, existing as any, {
    units: 340.002, snapshotDate: "2026-09-05", sourceName: "MF Reconciliation Link",
  }).applyRows.length, 0);
  assert.equal(planFundHistoryBalance(reviewed, existing as any, {
    units: 370, snapshotDate: "2026-09-05", sourceName: "MF Reconciliation Link",
  }).balanced, false);
});