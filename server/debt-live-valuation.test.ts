import test from "node:test";
import assert from "node:assert/strict";
import { priceDebtFundRows } from "./debt-live-valuation";
import type { MfLiveNavOverlay } from "./mfLiveNav";
import { buildDatedDebtHistory } from "./debt-dated-history";
import { debtFundPerformance } from "./debt-fund-performance";

const now = new Date("2026-10-21T11:00:00Z");
const fund = {
  id: "fund", entityId: "owner", fundName: "SBI Gilt Direct Growth",
  sourceIsin: "INF200K01SH3", schemeCode: "101001",
  units: 100, nav: 70, currentValue: 7000, investedAmount: 5000,
  sourceAsOfDate: "04-Sep-2026", purchaseDate: "2025-01-01",
};
const overlay: MfLiveNavOverlay = {
  active: true, lookup(holding) {
    assert.equal(holding.isin, fund.sourceIsin);
    return { nav: 72.5362, date: "19-Oct-2026", schemeCode: "119707" };
  },
};

test("debt projection uses the statement ISIN, not a wrong-plan research code; preserves source records", () => {
  const original = JSON.stringify(fund);
  const [priced] = priceDebtFundRows([fund], overlay, now);
  assert.ok(Math.abs(priced.currentValue! - 7253.62) < 1e-8);
  assert.equal(priced.nav, 72.5362);
  assert.equal(priced.verifiedSchemeCode, "119707");
  assert.equal(priced.schemeCode, "101001");
  assert.equal(priced.sourceAsOfDate, "04-Sep-2026");
  assert.equal(priced.valuation.asOfDate, "2026-10-19");
  assert.equal(priced.valuation.source, "nav");
  assert.equal(priced.valuation.status, "stale");
  assert.equal(JSON.stringify(fund), original);
});

test("unmatched, future and older-than-statement NAVs cannot overwrite saved values; zero stays zero", () => {
  const missing = { ...overlay, lookup: () => null };
  assert.equal(priceDebtFundRows([fund], missing, now)[0].currentValue, 7000);
  const future = { ...overlay, lookup: () => ({ nav: 80, date: "22-Oct-2026" }) };
  assert.equal(priceDebtFundRows([fund], future, now)[0].currentValue, 7000);
  const [newer] = priceDebtFundRows([{ ...fund, sourceAsOfDate: "20-Oct-2026" }], overlay, now);
  assert.equal(newer.currentValue, 7000);
  assert.equal(newer.valuation.asOfDate, "2026-10-20");
  const [closed] = priceDebtFundRows([{ ...fund, units: 0, currentValue: 0 }], overlay, now);
  assert.equal(closed.currentValue, 0);
  assert.equal(closed.navAsOfDate, null);
});

test("dated debt history and current register resolve the same verified plan and mark", async () => {
  const before = JSON.stringify(fund);
  const result = await buildDatedDebtHistory({
    from: "2026-10-20", to: "2026-10-21", today: "2026-10-21",
    funds: [fund], transactions: [], cashFlows: [], valuations: [],
    ownerNames: new Map([["owner", "Owner"]]), navOverlay: overlay,
    value: async (holding, units) => {
      assert.equal(holding.schemeCode, "119707");
      return { marketValue: units * 72.5362,
        priceDate: "2026-10-19", source: "historical_mf_nav" };
    },
  });
  const row = result.investments[0];
  assert.ok(Math.abs(row.startValue! - 7253.62) < 1e-8);
  assert.ok(Math.abs(row.endValue! - 7253.62) < 1e-8);
  assert.equal(JSON.stringify(fund), before);
});

test("debt XIRR ends at the same NAV amount and actual date as the visible holding", () => {
  const [priced] = priceDebtFundRows([fund], overlay, now);
  const performance = debtFundPerformance(priced);
  assert.equal(performance.asOfDate, "2026-10-19");
  assert.equal(performance.terminalValue, priced.currentValue);
  const priorManual = [{ id: "manual", entityId: "owner", currency: "INR",
    valuationDate: "2026-09-04", amount: "7000", entryKind: "ORIGINAL" }];
  assert.equal(debtFundPerformance(priced, [], priorManual).asOfDate, "2026-10-19");
});
