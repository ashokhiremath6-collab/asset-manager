import { test } from "node:test";
import assert from "node:assert/strict";
import { enrichAmfiNavSchemeMetadata, parseAmfiNavAll } from "./mf-data";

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