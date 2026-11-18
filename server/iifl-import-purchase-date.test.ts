import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Exercise the actual parser without loading the entire Express application.
// This parser body is plain JavaScript once its signature/types are removed.
const source = readFileSync("server/routes.ts", "utf8");
const start = source.indexOf("  const name = (filename", source.indexOf("async function parseEquityBucketFile("));
const end = source.indexOf("\ntype PersistedDailyQuotes", start);
const body = source.slice(start, end).trim().replace(/\n}$/, "")
  .replace(/: any\[\]/g, "").replace(/: any/g, "")
  .replace(/: number \| null/g, "")
  .replace(/: Record<string, any>/g, "")
  .replace(/keys: string\[\]/g, "keys");

async function parse(bucket: string, wealthRows: any[] | null, records: any[] = []) {
  const XLSX = await import("xlsx");
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(records), "Holdings");
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  return new AsyncFunction("buffer", "filename", "mimetype", "bucket",
    "parseWealthRegisterEquityBucket", body)(
    XLSX.write(book, { type: "buffer", bookType: "xlsx" }), "holdings.xlsx",
    "application/excel", bucket, () => wealthRows ? { holdings: wealthRows } : null,
  );
}

test("IIFL keeps Wealth Register valuation date separate from purchase date", async () => {
  const [row] = await parse("IIFL", [{ name: "Fund A", valuationDate: "2026-07-31" }]);
  assert.equal(row.purchaseDate, null);
  assert.equal(row.rawRowJson.asOfDate, "2026-07-31");
});

test("IIFL accepts explicit acquisition dates, never generic or valuation dates", async () => {
  const rows = await parse("IIFL", null, [
    { name: "Unknown purchase", Date: "2026-07-31", "Valuation Date": "2026-07-31" },
    { name: "Known purchase", "Purchase Date": "2022-04-05", "Valuation Date": "2026-07-31" },
    { name: "Known acquisition", "Acquisition Date": "2021-03-02" },
  ]);
  assert.equal(rows[0].purchaseDate, null);
  assert.equal(rows[1].purchaseDate, "2022-04-05");
  assert.equal(rows[2].purchaseDate, "2021-03-02");
});

test("IIFL date fix leaves the other import buckets unchanged", async () => {
  const [row] = await parse("PROMOTER", [{ name: "Other holding", valuationDate: "2026-07-31" }]);
  assert.equal(row.purchaseDate, "2026-07-31");
});
