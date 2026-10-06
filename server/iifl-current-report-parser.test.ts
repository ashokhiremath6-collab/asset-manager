import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { parseKnownIiflCurrentReport } from "./iifl-current-report-parser";
import type { IiflHistoricalReport } from "./iifl-historical-report-parser";

const text = "PORTFOLIO ANALYSIS REPORT - CLIENT\nReport As On Date";
function report(): IiflHistoricalReport {
  return {
    reportDate: "2026-09-30", periodFrom: "2026-09-01", periodTo: "2026-09-30",
    portfolioTotal: 310, transactions: [], cashFlows: [], cashFlowCoverage: "not_provided", warnings: [],
    holdings: [
      { name: "Managed fund", identifier: "TEST", category: "MANAGED ACCOUNTS EQUITY",
        quantity: 10, holdingCost: 100, marketValue: 300, priceDate: "2026-09-29" },
      { name: "Bank balance", identifier: "00000000000000", category: "BANK",
        quantity: null, holdingCost: null, marketValue: 10, priceDate: null },
    ],
  };
}

test("current import maps reconciled positions, dates and bank cash without guessing ownership or XIRR", async () => {
  const source = Buffer.from("synthetic report");
  const result = await parseKnownIiflCurrentReport(source, text, async (buffer) => {
    assert.equal(buffer, source);
    return report();
  });
  assert.equal(result?.asOfDate, "2026-09-30");
  assert.deepEqual(result?.errors, []);
  assert.equal(result?.holdings.length, 2);
  assert.deepEqual(result?.holdings[0], {
    name: "Managed fund", entityName: null, sourceOwnerName: null, quantity: 10, avgCost: 10, marketPrice: 30,
    purchaseValue: 100, currentValue: 300, irrPct: null, asOfDate: "2026-09-29",
  });
  assert.equal(result?.holdings[1].quantity, null);
  assert.equal(result?.holdings[1].marketPrice, null);
  assert.equal(result?.holdings[1].currentValue, 10);
  assert.match(result!.holdings[1].name, /00000000000000/);
});

test("a client-level cover owner is evidence for review, never an automatic assignment", async () => {
  const result = await parseKnownIiflCurrentReport(Buffer.alloc(0),
    `PORTFOLIO\nMr. EXAMPLE CLIENT,\nExample address\nANALYSIS\nREPORT\nCLIENT LEVEL\nCode : CRN123\n${text}`,
    async () => report());
  assert.ok(result?.holdings.every((holding) => holding.sourceOwnerName === "Mr. EXAMPLE CLIENT"));
  assert.ok(result?.holdings.every((holding) => holding.entityName === null));
  const family = await parseKnownIiflCurrentReport(Buffer.alloc(0),
    `PORTFOLIO\nMr. EXAMPLE FAMILY,\nExample address\nANALYSIS\nREPORT\nFAMILY LEVEL\n${text}`,
    async () => report());
  assert.ok(family?.holdings.every((holding) => holding.sourceOwnerName === null));
});

test("recognised reports fail closed on a mismatch or unreadable table rather than fall back to AI", async () => {
  const inconsistent = report();
  inconsistent.portfolioTotal = 999;
  const mismatch = await parseKnownIiflCurrentReport(Buffer.alloc(0), text, async () => inconsistent);
  assert.deepEqual(mismatch?.holdings, []);
  assert.match(mismatch!.errors[0], /complete printed portfolio total/);
  const failure = await parseKnownIiflCurrentReport(Buffer.alloc(0), text, async () => {
    throw new Error("Unsupported or malformed IIFL historical report: missing cash subtotal");
  });
  assert.deepEqual(failure?.holdings, []);
  assert.match(failure!.errors[0], /missing cash subtotal/);
  const upstream = await parseKnownIiflCurrentReport(Buffer.alloc(0), text, async () => {
    throw new Error("private upstream data");
  });
  assert.doesNotMatch(upstream!.errors[0], /private upstream data/);
});

test("other statement formats continue to the existing extraction path", async () => {
  const result = await parseKnownIiflCurrentReport(Buffer.alloc(0), "ordinary statement", async () => {
    assert.fail("should not parse an unrelated format");
  });
  assert.equal(result, null);
});

test("Add IIFL Statement invokes deterministic parsing before the PDF AI request", async () => {
  const source = await readFile("server/screenshot-parser.ts", "utf8");
  const fn = source.slice(source.indexOf("export async function parseIiflStatement"));
  const pdf = fn.slice(fn.indexOf("} else if (isPdf)"), fn.indexOf("} else {"));
  assert.ok(pdf.indexOf("parseKnownIiflCurrentReport(buffer, text)") >= 0);
  assert.ok(pdf.indexOf("if (knownReport) return knownReport") < pdf.indexOf("openai.chat.completions.create"));
});
