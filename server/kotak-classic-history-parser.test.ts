import { test } from "node:test";
import assert from "node:assert/strict";
import { parseKotakClassicPages } from "./kotak-classic-history-parser";
import { parseKotakBankHistories } from "./kotak-bank-history-parser";
import { classicPages, classicPdf } from "./test-fixtures/kotak-classic";
import { mergeBankHistory } from "@shared/bank-statement-history";
import { nextBankDate } from "@shared/bank-statement-history";

test("both classic layouts split accounts, preserve negative/zero amounts and do not invent account types", () => {
  for (const combined of [false, true]) {
    const histories = parseKotakClassicPages(classicPages(combined));
    assert.equal(histories.length, 2);
    assert.equal(histories[0].closingBalance, "-25.00");
    assert.equal(histories[0].accountType, null);
    assert.equal(histories[0].crn, "900001");
    assert.equal(histories[1].transactions.length, 0);
    assert.equal(histories[1].closingBalance, "0.00");
  }
});
test("actual PDF extraction detects all accounts", async () => {
  const histories = await parseKotakBankHistories(classicPdf());
  assert.equal(histories.length, 2);
  assert.equal(histories[0].transactions.length, 2);
});
test("a current-day export is not evidence of that day's final closing balance", () => {
  const pages = classicPages().slice(1);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const printed = today.split("-").reverse().join("-");
  const period = pages[0].lines[0];
  period.items.at(-1)!.text = `${printed} To ${printed}`;
  period.line = period.items.map(item => item.text).join(" ");
  const [history] = parseKotakClassicPages(pages);
  assert.equal(history.endDate, today);
  assert.equal(history.completeThrough, nextBankDate(today, -1));
});
test("date and reference continuation across pages is attached to the original transaction", () => {
  const pages = classicPages().slice(0, 1);
  const first = pages[0];
  const splitAt = first.lines.findIndex(line => line.y === 346);
  const continued = structuredClone(first.lines[splitAt]);
  continued.items[0].text = "18-08-"; continued.line = continued.items.map(i => i.text).join(" ");
  const header = first.lines.slice(0, 6);
  const summary = first.lines.slice(splitAt + 1);
  first.lines = [...first.lines.slice(0, splitAt), continued];
  pages.push({ page: 2, lines: [...structuredClone(header), { page: 2, y: 390,
    items: [{ x: 15, text: "2026" }, { x: 245, text: "TAIL" }], line: "2026 TAIL" }, ...summary] });
  const parsed = parseKotakClassicPages(pages)[0];
  assert.equal(parsed.transactions[1].date, "2026-08-18");
  assert.equal(parsed.transactions[1].reference, "REF-2TAIL");
});
test("missing transactions, wrong count, missing summaries and broken signs are rejected", () => {
  const missing = classicPages(); missing[0].lines = missing[0].lines.filter(l => l.y !== 370);
  assert.throws(() => parseKotakClassicPages(missing), /Transaction counts disagree/);
  const count = classicPages();
  count[0].lines.find(l => l.line === "Withdrawal Count : 1")!.line = "Withdrawal Count : 2";
  assert.throws(() => parseKotakClassicPages(count), /disagree/);
  const summary = classicPages(); summary[0].lines = summary[0].lines.filter(l => l.y > 320);
  assert.throws(() => parseKotakClassicPages(summary), /Incomplete account/);
  const sign = classicPages(); sign[0].lines.find(l => l.y === 370)!.items.at(-1)!.text = "50.00";
  assert.throws(() => parseKotakClassicPages(sign), /balance sign/);
});
test("same-day source order can differ only when exact economic rows and daily closes agree", () => {
  const h = parseKotakClassicPages(classicPages())[0];
  h.transactions = [
    { sequence: 1, date: "2026-08-10", description: "First debit", reference: "A", debit: "10.00", credit: "0.00", balance: "90.00" },
    { sequence: 2, date: "2026-08-10", description: "Second debit", reference: "B", debit: "20.00", credit: "0.00", balance: "70.00" },
  ];
  h.closingBalance = "70.00";
  const reordered = { ...h, startDate: "2026-08-05", transactions: [
    { ...h.transactions[1], sequence: 1, balance: "80.00" }, { ...h.transactions[0], sequence: 2, balance: "70.00" },
  ] };
  assert.deepEqual(mergeBankHistory([h, reordered]), reordered.transactions);
  const conflict = structuredClone(reordered); conflict.transactions[0].reference = "DIFFERENT";
  assert.throws(() => mergeBankHistory([h, conflict]), /disagree/);
  const close = structuredClone(reordered); close.transactions[1].balance = "69.00";
  assert.throws(() => mergeBankHistory([h, close]), /disagree/);
});