import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  parseMfCentralSummaryHoldings,
  resolveMfCentralSummaryIsin,
  resolveMfCentralSummaryIsinAtDate,
} from "./cas-parser";
import { parseAmfiSchemeMasterCsv } from "./mf-data";

const schemes = new Map([
  ["regular-without-label", {
    schemeName: "Kotak Flexi Cap Fund",
    navName: "Kotak Flexi Cap Fund - Growth",
    isinGrowth: "INF174K01336",
    isinPayout: null,
    isinReinvestment: null,
  }],
  ["cumulative-growth", {
    schemeName: "ICICI Prudential India Opportunities Fund",
    navName: "ICICI Prudential India Opportunities Fund - Cumulative Option",
    isinGrowth: "INF109KC1RE6",
    isinPayout: null,
    isinReinvestment: null,
  }],
  ["direct-plan", {
    schemeName: "Kotak Flexi Cap Fund",
    navName: "Kotak Flexi Cap Fund - Direct Plan - Growth",
    isinGrowth: "INF174KA1DN2",
    isinPayout: null,
    isinReinvestment: null,
  }],
]);

test("MF Central summary resolves an implicit regular plan through exact scheme-master identity", () => {
  assert.equal(
    resolveMfCentralSummaryIsin("Kotak Flexi Cap Fund Regular Growth", schemes),
    "INF174K01336",
  );
});

test("MF Central summary treats cumulative as a growth option", () => {
  assert.equal(
    resolveMfCentralSummaryIsin("ICICI Prudential India Opportunities Fund Growth", schemes),
    "INF109KC1RE6",
  );
});

test("MF Central summary never crosses regular and direct plans", () => {
  const directOnly = new Map([["direct-plan", schemes.get("direct-plan")!]]);
  assert.equal(
    resolveMfCentralSummaryIsin("Kotak Flexi Cap Fund Regular Growth", directOnly),
    null,
  );
});

test("MF Central summary uses the statement-date NAV only to disambiguate exact scheme candidates", async () => {
  const ambiguous = new Map([
    ["growth-code", {
      schemeName: "Mirae Asset Large & Midcap Fund",
      navName: "Mirae Asset Large & Midcap Fund - Regular Plan - Growth",
      isinGrowth: "INF769K01101",
      isinPayout: null,
      isinReinvestment: null,
    }],
    ["idcw-code", {
      schemeName: "Mirae Asset Large & Midcap Fund",
      navName: "Mirae Asset Large & Midcap Fund - Regular Plan - IDCW",
      isinGrowth: null,
      isinPayout: "INF769K01127",
      isinReinvestment: "INF769K01119",
    }],
  ]);
  const loadHistory = async (code: string) => ({
    data: [{ date: "03-09-2026", nav: code === "growth-code" ? "157.844" : "31.102" }],
  });
  assert.equal(
    await resolveMfCentralSummaryIsinAtDate(
      "Mirae Asset Large and Midcap Fund - Regular Plan",
      "03-Sep-2026",
      "157.844",
      ambiguous,
      loadHistory,
    ),
    "INF769K01101",
  );
});

test("MF Central summary does not substitute an IDCW identity for Growth", () => {
  const idcwOnly = new Map([
    ["idcw", {
      schemeName: "Example Equity Fund",
      navName: "Example Equity Fund - Regular Plan - IDCW",
      isinGrowth: null,
      isinPayout: "INF000A00001",
      isinReinvestment: "INF000A00002",
    }],
  ]);
  assert.equal(resolveMfCentralSummaryIsin("Example Equity Fund - Growth", idcwOnly), null);
});

test("MF Central summary leaves a generic IDCW row unresolved when payout and reinvestment have distinct ISINs", () => {
  const idcwVariants = new Map([
    ["idcw", {
      schemeName: "Example Income Fund",
      navName: "Example Income Fund - Regular Plan - IDCW",
      isinGrowth: null,
      isinPayout: "INF000A00001",
      isinReinvestment: "INF000A00002",
    }],
  ]);
  assert.equal(resolveMfCentralSummaryIsin("Example Income Fund - Regular Plan - IDCW", idcwVariants), null);
  assert.equal(
    resolveMfCentralSummaryIsin("Example Income Fund - Regular Plan - IDCW Reinvestment", idcwVariants),
    "INF000A00002",
  );
});

test("AMFI scheme master keeps Growth, IDCW payout, and IDCW reinvestment ISINs distinct", () => {
  const csv = [
    "AMC,Code,Scheme Name,Scheme Type,Scheme Category,Scheme NAV Name,Minimum,Launch,Closure,ISIN",
    "Example AMC,100001,Example Fund,Open Ended,Equity,Example Fund - Growth,5000,01-Jan-2020,,INF000A00001",
    "Example AMC,100002,Example Fund,Open Ended,Equity,Example Fund - IDCW,5000,01-Jan-2020,,INF000A00002INF000A00003",
  ].join("\n");
  const parsed = parseAmfiSchemeMasterCsv(csv);
  assert.deepEqual(
    {
      growth: parsed.get("100001")?.isinGrowth,
      growthPayout: parsed.get("100001")?.isinPayout,
      payout: parsed.get("100002")?.isinPayout,
      reinvestment: parsed.get("100002")?.isinReinvestment,
      idcwGrowth: parsed.get("100002")?.isinGrowth,
    },
    {
      growth: "INF000A00001",
      growthPayout: null,
      payout: "INF000A00002",
      reinvestment: "INF000A00003",
      idcwGrowth: null,
    },
  );
});

test("MF Central summary rejects unrecognized text after an exact scheme base", () => {
  assert.equal(resolveMfCentralSummaryIsin("Kotak Flexi Cap Fund Series 99 Growth", schemes), null);
});

test("MF Central coordinate parser accepts slash folios and rejects missing numeric columns", () => {
  const header = {
    y: 452,
    pageIdx: 2,
    line: "Folio No. Scheme Details NAV Date NAV",
    items: [{ x: 43, text: "Folio No." }, { x: 171, text: "Scheme Details" }, { x: 508, text: "NAV Date" }],
  };
  const valid = {
    y: 416,
    pageIdx: 2,
    line: "1234567/56 Example Equity Fund 1,000.00 100.000 03-Sep-2026 12.5000 1,250.00",
    items: [
      { x: 34, text: "1234567/56" },
      { x: 102, text: "Example Equity Fund - Regular Plan - Growth" },
      { x: 368, text: "1,000.00" },
      { x: 450, text: "100.000" },
      { x: 508, text: "03-Sep-2026" },
      { x: 610, text: "12.5000" },
      { x: 683, text: "1,250.00" },
    ],
  };
  const parsed = parseMfCentralSummaryHoldings([header, valid]);
  assert.equal(parsed.malformedRows, 0);
  assert.equal(parsed.holdings[0].folioNo, "1234567/56");

  const missingValue = {
    ...valid,
    items: valid.items.filter(item => item.x !== 683),
  };
  const malformed = parseMfCentralSummaryHoldings([header, missingValue]);
  assert.equal(malformed.holdings.length, 0);
  assert.equal(malformed.malformedRows, 1);
  assert.deepEqual(malformed.malformedHoldings[0].missingFields, ["current value"]);
  assert.equal(malformed.malformedHoldings[0].schemeName, "Example Equity Fund - Regular Plan - Growth");
  assert.equal(malformed.malformedHoldings[0].folioNo, "1234567/56");
  assert.equal(malformed.malformedHoldings[0].pageNumber, 3);

  const dashValues = {
    ...valid,
    items: valid.items.map(item => item.x === 368 ? { ...item, text: "-" } : item),
  };
  const parsedDashValues = parseMfCentralSummaryHoldings([header, dashValues]);
  assert.equal(parsedDashValues.malformedRows, 0);
  assert.equal(parsedDashValues.holdings[0].totalCost, 0);

  const missingNavDate = {
    ...valid,
    items: valid.items.filter(item => item.x !== 508),
  };
  const parsedMissingNavDate = parseMfCentralSummaryHoldings([header, missingNavDate]);
  assert.equal(parsedMissingNavDate.malformedRows, 1);
  assert.deepEqual(parsedMissingNavDate.malformedHoldings[0].missingFields, ["NAV date"]);

  const missingFolio = {
    ...valid,
    items: valid.items.filter(item => item.x !== 34),
  };
  const parsedMissingFolio = parseMfCentralSummaryHoldings([header, missingFolio]);
  assert.equal(parsedMissingFolio.malformedRows, 1);
  assert.deepEqual(parsedMissingFolio.malformedHoldings[0].missingFields, ["folio"]);
});

test("MF Central coordinate parser preserves demat client IDs separately from folios", () => {
  const header = {
    y: 452,
    pageIdx: 4,
    line: "Client Id Scheme Details NAV Date NAV",
    items: [{ x: 43, text: "Client Id" }, { x: 171, text: "Scheme Details" }, { x: 508, text: "NAV Date" }],
  };
  const row = {
    y: 416,
    pageIdx: 4,
    line: "00123456 Example Equity Fund 1,000.00 100.000 03-Sep-2026 12.5000 1,250.00",
    items: [
      { x: 34, text: "00123456" },
      { x: 102, text: "Example Equity Fund - Regular Plan - Growth" },
      { x: 368, text: "1,000.00" },
      { x: 450, text: "100.000" },
      { x: 508, text: "03-Sep-2026" },
      { x: 610, text: "12.5000" },
      { x: 683, text: "1,250.00" },
    ],
  };
  const parsed = parseMfCentralSummaryHoldings([header, row]);
  assert.equal(parsed.malformedRows, 0);
  assert.equal(parsed.holdings.length, 1);
  assert.equal(parsed.holdings[0].isDemat, true);
  assert.equal(parsed.holdings[0].folioNo, "00123456");
});

test("production build copies the pdfjs worker to the parser's configured path", () => {
  const buildSource = fs.readFileSync("script/build.ts", "utf8");
  const parserSource = fs.readFileSync("server/cas-parser.ts", "utf8");
  assert.match(
    buildSource,
    /await copyFile\(\s*"node_modules\/pdfjs-dist\/legacy\/build\/pdf\.worker\.mjs",\s*"dist\/pdf\.worker\.mjs",\s*\)/s,
  );
  assert.match(parserSource, /dist\/pdf\.worker\.mjs/);
});