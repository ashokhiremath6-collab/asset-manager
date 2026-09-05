import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyAmfiReconciliationDestination,
  enrichAmfiNavSchemeMetadata,
  parseAmfiNavAll,
  resolveAmfiReconciliationSchemeFromMaster,
  type AmfiScheme,
} from "./mf-data";

test("parses AMFI's current eight-column NAVAll format", () => {
  const feed = [
    "Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date",
    "119550;INF209K01YN0;-;Aditya Birla Sun Life Banking & PSU Debt Fund;Direct Plan;GROWTH;404.7300;19-Aug-2026",
    "117446;INF846K01CB0;-;Axis Banking & PSU Debt Fund;Regular Plan;Growth option;3190.1234;20-Aug-2026",
  ].join("\n");

  const parsed = parseAmfiNavAll(feed);

  assert.equal(parsed.size, 2);
  assert.deepEqual(parsed.get("117446"), {
    nav: 3190.1234,
    date: "20-Aug-2026",
    schemeName: "Axis Banking & PSU Debt Fund - Regular Plan - Growth option",
    isinGrowth: "INF846K01CB0",
    isinDiv: null,
  });
});

test("continues to parse AMFI's legacy six-column NAVAll format", () => {
  const feed = [
    "Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date",
    "103024;INF200K01QX4;-;SBI LARGE & MIDCAP FUND- REGULAR PLAN -Growth;659.3712;19-Aug-2026",
  ].join("\n");

  const parsed = parseAmfiNavAll(feed);

  assert.deepEqual(parsed.get("103024"), {
    nav: 659.3712,
    date: "19-Aug-2026",
    schemeName: "SBI LARGE & MIDCAP FUND- REGULAR PLAN -Growth",
    isinGrowth: "INF200K01QX4",
    isinDiv: null,
  });
});

test("restores missing plan and option identity from AMFI scheme master", () => {
  const parsed = parseAmfiNavAll(
    "103024;INF200K01305;-;SBI LARGE & MIDCAP FUND;;;651.7894;19-Aug-2026",
  );
  const master = new Map([
    ["103024", {
      schemeName: "SBI LARGE & MIDCAP FUND",
      navName: "SBI LARGE & MIDCAP FUND- REGULAR PLAN -Growth",
    }],
  ]);

  enrichAmfiNavSchemeMetadata(parsed, master);

  assert.equal(
    parsed.get("103024")?.schemeName,
    "SBI LARGE & MIDCAP FUND- REGULAR PLAN -Growth",
  );
  assert.equal(parsed.get("103024")?.nav, 651.7894);
  assert.equal(parsed.get("103024")?.date, "19-Aug-2026");
});

function scheme(overrides: Partial<AmfiScheme>): AmfiScheme {
  return {
    amc: "Example AMC",
    code: "100001",
    schemeName: "Example Fund",
    schemeType: "Open Ended Schemes",
    schemeCategory: "Equity Scheme - Large Cap Fund",
    navName: "Example Fund - Direct Plan - Growth",
    launchDate: "01-Jan-2020",
    isinGrowth: "INF000A01001",
    isinPayout: null,
    isinReinvestment: null,
    ...overrides,
  };
}

test("uses an exact public AMFI ISIN as authoritative reconciliation evidence", () => {
  const master = new Map([
    ["100001", scheme({})],
  ]);

  const result = resolveAmfiReconciliationSchemeFromMaster(master, {
    isin: "inf000a01001",
    schemeName: "Unreliable source display name",
  });

  assert.equal(result.status, "EXACT_ISIN");
  assert.equal(result.requiresConfirmation, false);
  assert.equal(result.recommended?.destination, "MUTUAL_FUND");
  assert.equal(result.recommended?.isin, "INF000A01001");
});

test("name-only AMFI matches remain suggestions and preserve every ISIN variant", () => {
  const master = new Map([
    ["100002", scheme({
      code: "100002",
      schemeName: "Example Income Fund",
      navName: "Example Income Fund - Direct Plan - IDCW",
      schemeCategory: "Debt Scheme - Short Duration Fund",
      isinGrowth: null,
      isinPayout: "INF000A01002",
      isinReinvestment: "INF000A01003",
    })],
  ]);

  const result = resolveAmfiReconciliationSchemeFromMaster(master, {
    schemeName: "Example Income Fund - Direct Plan - Dividend",
  });

  assert.equal(result.status, "AMBIGUOUS");
  assert.equal(result.requiresConfirmation, true);
  assert.deepEqual(result.candidates.map(candidate => candidate.isin), [
    "INF000A01002",
    "INF000A01003",
  ]);
  assert.ok(result.candidates.every(candidate => candidate.destination === "SHORT_TERM_FUND"));
});

test("hybrid AMFI categories fail closed to reviewer destination choice", () => {
  assert.equal(
    classifyAmfiReconciliationDestination("Hybrid Scheme - Aggressive Hybrid Fund"),
    "REVIEW",
  );
  assert.equal(
    classifyAmfiReconciliationDestination("Debt Scheme - Banking and PSU Fund"),
    "SHORT_TERM_FUND",
  );
});