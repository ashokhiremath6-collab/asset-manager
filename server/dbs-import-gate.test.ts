import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDbsConsolidatedPositionedPages } from "./dbs-consolidated-statement-parser";
import { dbsPages, dbsPdf, dbsSettlementPages } from "./test-fixtures/dbs-investment";
import { extractDbsPositionedPages } from "./dbs-consolidated-statement-parser";
import { normalizeDbsLrsTransactions } from "./dbs-lrs-transactions";

test("DBS retains an unfamiliar fund exchange with an exited code for interactive review", () => {
  const pages = dbsSettlementPages("unclear");
  for (const line of pages[0].lines) {
    for (const item of line.items) {
      if (item.text === "Equity Transaction") item.text = "Fund Transactions:";
      if (item.text === "US0000000001" && line.items.some(cell => cell.text === "20-AUG-2026")) item.text = "GOLD SW(C)";
      if (item.text === "Note Event") item.text = "Securities exchange";
    }
    line.line = line.items.map(item => item.text).join(" ");
  }
  const parsed = parseDbsConsolidatedPositionedPages(pages);
  assert.equal(parsed.recognized, true);
  if (!parsed.recognized) return;
  const normalized = normalizeDbsLrsTransactions(parsed.extraction.transactions as any[]);
  assert.deepEqual(normalized.errors, []);
  assert.equal(normalized.rows.length, 1);
  assert.equal(normalized.rows[0].securityCode, "GOLD SW(C)");
  assert.equal(normalized.rows[0].classification, null);
  assert.equal(normalized.rows[0].action, "REVIEW");
  assert.equal(normalized.rows[0].settlementStatus, "NEEDS_ACTION");
  assert.equal(normalized.rows[0].signedCashAmount, null);

  const malformed = structuredClone(pages);
  const row = malformed[0].lines.find(line => line.items.some(item => item.text === "GOLD SW(C)"))!;
  row.items = row.items.filter(item => item.text !== "1");
  row.line = row.items.map(item => item.text).join(" ");
  assert.throws(() => parseDbsConsolidatedPositionedPages(malformed), /quantity/);
});

test("synthetic DBS PDF extracts a complete identified holding with printed total", async () => {
  const pages = await extractDbsPositionedPages(new Uint8Array(dbsPdf()));
  const parsed = parseDbsConsolidatedPositionedPages(pages);
  assert.equal(parsed.recognized, true);
  if (!parsed.recognized) return;
  assert.equal(parsed.extraction.groups.length, 1);
  assert.equal(parsed.extraction.groups[0].holdings.length, 1);
  assert.equal((parsed.extraction.groups[0].holdings[0] as any).currentValue, 120);
  assert.equal(parsed.extraction.transactions.length, 0);
});

test("DBS skips neither a printed holding nor a mandatory section", () => {
  const missing = dbsPages();
  missing[0].lines = missing[0].lines.filter(line => !line.line.includes("Synthetic Security"));
  assert.throws(() => parseDbsConsolidatedPositionedPages(missing), /no parsed holdings|Required DBS/);
  const noTransactions = dbsPages();
  noTransactions[0].lines = noTransactions[0].lines.filter(line => !line.line.includes("Transactional Details"));
  assert.throws(() => parseDbsConsolidatedPositionedPages(noTransactions), /no Transactional Details/);
  const mixed = dbsPages();
  mixed[0].lines.push({ page: 1, y: 700, line: "Portfolio Number: OTHER-2",
    items: [{ x: 40, text: "Portfolio Number: OTHER-2" }] });
  assert.throws(() => parseDbsConsolidatedPositionedPages(mixed), /different portfolio numbers/);
});