import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDbsConsolidatedPositionedPages } from "./dbs-consolidated-statement-parser";
import { dbsPages, dbsPdf } from "./test-fixtures/dbs-investment";
import { extractDbsPositionedPages } from "./dbs-consolidated-statement-parser";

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