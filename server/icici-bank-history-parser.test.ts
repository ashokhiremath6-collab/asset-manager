import assert from "node:assert/strict";
import { test } from "node:test";
import type { DbsPositionedPage } from "./dbs-consolidated-statement-parser";
import { parseIciciHistoryPages } from "./icici-bank-history-parser";
import { bankPdfFullyCovered } from "@shared/bank-pdf-retention";
import { iciciPages } from "./test-fixtures/icici-transaction-list";

function page(): DbsPositionedPage[] {
  const rows: Array<[number, Array<[number, string]>]> = [
    [1200, [[370, "DETAILED STATEMENT"]]],
    [1093, [[220, "Transactions List - -TEST OWNER (INR) - 123456789012"]]],
    [1072, [[8, "No."], [106, "Value Date"], [695, "Cr/Dr"], [745, "Transaction"], [842, "Available"]]],
    [1009, [[40, "S12345678 29-04-2026"], [417, "TRANSFER"]]],
    [1002, [[15, "1"], [704, "CR"], [766, "2,50,000.00"], [836, "3,77,614.45"]]],
    [995, [[417, "SOURCE"]]],
    [810, [[40, "S87654321 15-06-2026"], [417, "TRANSFER"]]],
    [803, [[15, "2"], [704, "CR"], [752, "1,43,11,917.59"], [826, "1,46,89,532.0"]]],
    [789, [[417, "SECOND"], [892, "4"]]],
  ];
  return [{ page: 1, lines: rows.map(([y, entries]) => ({
    page: 1, y, items: entries.map(([x, text]) => ({ x, text })),
    line: entries.map(([, text]) => text).join(" "),
  })) }];
}

test("ICICI transaction list reconciles each row and limits coverage to observed dates", () => {
  const parsed = parseIciciHistoryPages(page());
  assert.equal(parsed.bankName, "ICICI Bank Ltd.");
  assert.equal(parsed.accountNumber, "123456789012");
  assert.equal(parsed.openingBalance, "127614.45");
  assert.equal(parsed.closingBalance, "14689532.04");
  assert.equal(parsed.transactions[1].reference, "S87654321");
  assert.equal(parsed.startDate, "2026-04-29");
  assert.equal(parsed.completeThrough, "2026-06-15");
  assert.equal(bankPdfFullyCovered(parsed, parsed), false);
});

test("ICICI C-prefixed references are separate transactions and still reconcile", () => {
  const pages = page();
  pages[0].lines[6].items[0].text = "C87654321 15-06-2026";
  const parsed = parseIciciHistoryPages(pages);
  assert.equal(parsed.transactions.length, 2);
  assert.equal(parsed.transactions[1].reference, "C87654321");
  const missing = structuredClone(pages);
  missing[0].lines[7].items.find(item => item.x < 30)!.text = "3";
  assert.throws(() => parseIciciHistoryPages(missing), /incomplete or out of order/);
});

test("ICICI missing rows and inconsistent balances fail closed", () => {
  const missing = page();
  missing[0].lines.splice(3, 3);
  assert.throws(() => parseIciciHistoryPages(missing), /incomplete or out of order/);
  const bad = page();
  bad[0].lines[7].items.at(-1)!.text = "1,46,89,533.0";
  const review = parseIciciHistoryPages(bad);
  assert.ok(review.reportWarnings?.some(issue => issue.includes("difference")));
});

test("ICICI pages reconcile together when a transaction ID and date print on separate lines", () => {
  const pages = page();
  const continuation = pages[0].lines.splice(6);
  continuation[0].items[0] = { x: 108, text: "15-06-2026" };
  continuation[1].items.push({ x: 43, text: "C87654321" });
  pages.push({ page: 2, lines: continuation.map(line => ({ ...line, page: 2 })) });
  const parsed = parseIciciHistoryPages(pages);
  assert.equal(parsed.transactions.length, 2);
  assert.equal(parsed.transactions[1].reference, "C87654321");
  assert.equal(parsed.closingBalance, "14689532.04");
  const gap = structuredClone(pages);
  gap[1].lines[1].items.find(item => item.x < 30)!.text = "3";
  assert.throws(() => parseIciciHistoryPages(gap), /incomplete or out of order/);
});
test("ICICI pages cannot silently skip a page or combine different account headings", () => {
  const pages = iciciPages();
  assert.equal(parseIciciHistoryPages(pages).transactions.length, 3);
  assert.throws(() => parseIciciHistoryPages([pages[0], pages[2]]), /incomplete or out of order/);
  const blank = structuredClone(pages);
  blank[1].lines = [];
  assert.throws(() => parseIciciHistoryPages(blank), /no recognizable transaction rows/);
  const mixed = structuredClone(pages);
  mixed[1].lines.unshift({
    page: 2, y: 1200,
    items: [{ x: 220, text: "Transactions List - -OTHER OWNER (INR) - 999999999999" }],
    line: "Transactions List - -OTHER OWNER (INR) - 999999999999",
  });
  assert.throws(() => parseIciciHistoryPages(mixed), /different accounts or owners/);
});