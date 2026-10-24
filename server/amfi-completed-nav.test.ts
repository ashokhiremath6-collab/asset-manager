import test from "node:test";
import assert from "node:assert/strict";
import { completedAmfiSnapshot, parseAmfiDatedReport } from "./amfi-completed-nav";
import { priceDebtFundRows } from "./debt-live-valuation";
import type { AmfiNavEntry } from "./mf-data";

const entry = (date: string, nav = 1000): AmfiNavEntry => ({
  nav, date, schemeName: "Nippon India ETF Nifty 1D Rate Liquid BeES - DAILY IDCW Option",
  isinGrowth: "INF732E01037", isinDiv: null,
});
const map = (value: AmfiNavEntry) => new Map([["140086", value]]);
const report = [
  "Scheme Code;NAV Name;Plan;Option;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Net Asset Value;Date",
  "140086;Liquid BeES;Direct Plan;;INF732E01037;;1000.0000;23-Oct-2026",
  "140086;Liquid BeES;Direct Plan;;INF732E01037;;999.0000;22-Oct-2026",
  "140086;Liquid BeES;Direct Plan;;INF732E01037;;1001.0000;25-Oct-2026",
].join("\n");

test("dated AMFI report uses its own layout and latest completed observation, regardless of row order", () => {
  const parsed = parseAmfiDatedReport(report, "2026-10-24").get("140086")!;
  assert.equal(parsed.date, "23-Oct-2026");
  assert.equal(parsed.nav, 1000);
  assert.equal(parsed.isinGrowth, "INF732E01037");
});

test("advance-dated Liquid BeES recovers actual dated NAV and keeps debt amount/date together", () => {
  const current = map(entry("25-Oct-2026"));
  const completed = completedAmfiSnapshot(current, new Map(),
    parseAmfiDatedReport(report, "2026-10-24"), "2026-10-24").get("140086")!;
  const [priced] = priceDebtFundRows([{
    fundName: "Nippon India ETF Nifty 1D Rate Liquid Bees", sourceIsin: "INF732E01037",
    units: 0.02, nav: 1000, currentValue: 18, currency: "INR", sourceAsOfDate: null,
  }], { active: true, lookup: () => ({ ...completed, schemeCode: "140086" }) },
  new Date("2026-10-24T09:00:00Z"));
  assert.equal(priced.currentValue, 20);
  assert.equal(priced.navAsOfDate, "2026-10-23");
  assert.equal(priced.valuation.asOfDate, "2026-10-23");
  assert.equal(current.get("140086")!.date, "25-Oct-2026", "Do not mutate source observations");
});

test("unavailable history retains previous NAV and actual date; older publications cannot replace it", () => {
  const previous = map(entry("23-Oct-2026", 999));
  for (const date of ["25-Oct-2026", "22-Oct-2026", "invalid"]) {
    const result = completedAmfiSnapshot(map(entry(date)), previous, new Map(), "2026-10-24");
    assert.equal(result.get("140086")!.date, "23-Oct-2026");
    assert.equal(result.get("140086")!.nav, 999);
  }
});

test("without completed evidence do not invent a date, value, or cross-plan match", () => {
  const future = map(entry("25-Oct-2026"));
  const wrongPlan = map({ ...entry("23-Oct-2026"), isinGrowth: "INF000000001" });
  const result = completedAmfiSnapshot(future, new Map(), wrongPlan, "2026-10-24");
  assert.equal(result.get("140086")!.date, "25-Oct-2026");
});
