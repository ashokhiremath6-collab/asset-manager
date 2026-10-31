import test from "node:test";
import assert from "node:assert/strict";
import {
  compareDashboardReadings, compareDailyDashboardReadings, dashboardDailyWindow, dashboardReadingRegressions, validateDashboardReading,
  type DashboardValuationReading, type DashboardReadingPosition,
} from "@shared/dashboard-valuation-reading";
import { dashboardReadingPosition } from "./dashboard-valuation-reading";
import { valueLiveHolding } from "./live-holding-valuation";

const position = (patch: Partial<DashboardReadingPosition> = {}): DashboardReadingPosition => ({
  key: "account:stock", name: "Stock", owner: "Owner", assetClass: "Direct Equity",
  valueInr: 1000, quantity: 10, price: 100, priceDate: "2026-10-20", fxRate: 1,
  fxDate: "2026-10-20", source: "market-close", sourceRecord: "statement", ...patch,
});
const reading = (positions = [position()], patch: Partial<DashboardValuationReading> = {}): DashboardValuationReading => {
  const classes: Record<string, number> = {};
  for (const p of positions) classes[p.assetClass] = (classes[p.assetClass] || 0) + p.valueInr;
  return {
    version: 1, scope: "tenant::owner::u0", calculatedAt: "2026-10-20T12:00:00Z",
    workspaceRevision: "1", totalValue: positions.reduce((sum, p) => sum + p.valueInr, 0),
    classes, positions, ...patch,
  };
};

test("daily bridge uses IST yesterday and includes changed and unchanged asset classes with an exact total", () => {
  const names = ["Direct Equity", "PMS", "Mutual Funds", "Equity ETFs", "Debt Funds",
    "Short Term Funds", "Fixed Income", "Private Equity", "Real Estate", "Insurance Investments",
    "Private Investments", "Alternatives — Debentures", "Alternatives — Jewellery",
    "Alternatives — Invits", "Alternatives — Commodity", "Alternatives — Other",
    "Promoter Investments", "IIFL", "LRS", "Bank Cash"];
  const before = names.map((assetClass, i) => position({ key: `class:${i}`, assetClass, valueInr: 1000 + i }));
  const after = before.map((p, i) => ({ ...p, valueInr: p.valueInr + i - 5 }));
  const previous = reading(before, { calculatedAt: "2026-10-30T18:29:59Z" });
  const current = reading(after, { calculatedAt: "2026-10-30T18:30:01Z" });
  const daily = compareDailyDashboardReadings(current, previous);
  assert.equal(daily.openingDate, "2026-10-30");
  assert.equal(daily.closingDate, "2026-10-31");
  assert.equal(daily.comparison!.classes.length, names.length);
  assert.equal(daily.comparison!.classes.find(c => c.assetClass === names[5])!.delta, 0);
  assert.equal(daily.comparison!.classes.reduce((sum, c) => sum + c.delta, 0), daily.comparison!.delta);
  assert.equal(daily.comparison!.currentTotal, current.totalValue);
  assert.equal(daily.comparison!.previousTotal, previous.totalValue);
});

test("daily bridge does not substitute same-day, older, other-scope or incompatible readings for yesterday", () => {
  const current = reading(undefined, { calculatedAt: "2026-11-01T12:00:00Z" });
  for (const previous of [null,
    reading(undefined, { calculatedAt: "2026-11-01T08:00:00Z" }),
    reading(undefined, { calculatedAt: "2026-10-30T12:00:00Z" }),
    reading(undefined, { calculatedAt: "2026-10-31T12:00:00Z", scope: "another-owner" }),
    reading(undefined, { calculatedAt: "2026-10-31T12:00:00Z", version: 2 as 1 }),
  ]) assert.equal(compareDailyDashboardReadings(current, previous).comparison, null);
  assert.deepEqual(dashboardDailyWindow("2024-02-29T20:00:00Z"), {
    openingDate: "2024-02-29", closingDate: "2024-03-01",
    from: "2024-02-28T18:30:00.000Z", to: "2024-02-29T18:30:00.000Z",
  });
});

test("approved closing-basis migration allows a prior verified close but not statement fallbacks", () => {
  const old = reading([position({ priceDate: "2026-10-22", fxDate: "2026-10-22" })]);
  const next = reading([position({ valueInr: 900, price: 90, priceDate: "2026-10-21", fxDate: "2026-10-21" })],
    { valuationBasis: "completed-close" });
  assert.deepEqual(dashboardReadingRegressions(next, old), []);
  assert.deepEqual(dashboardReadingRegressions(next, { ...old, valuationBasis: "completed-close" }), ["Stock"]);
  const fallback = reading([position({ valueInr: 800, source: "statement", priceDate: "2026-09-30" })],
    { valuationBasis: "completed-close" });
  assert.deepEqual(dashboardReadingRegressions(fallback, old), ["Stock"]);
  const cashBefore = reading([position({ assetClass: "Bank Cash", source: "statement" })]);
  const cashAfter = reading([position({
    assetClass: "Bank Cash", source: "statement", valueInr: 990, fxRate: 0.99, fxDate: "2026-10-19",
  })], { valuationBasis: "completed-close" });
  assert.deepEqual(dashboardReadingRegressions(cashAfter, cashBefore), []);
  const changedStatement = reading([position({
    source: "statement", valueInr: 990, priceDate: "2026-09-01", fxDate: "2026-10-19",
  })], { valuationBasis: "completed-close" });
  assert.deepEqual(dashboardReadingRegressions(changedStatement,
    reading([position({ source: "statement" })])), ["Stock"]);
  assert.match(compareDashboardReadings(next, old).classes[0].changes[0].reason, /Valuation basis changed/);
});

test("each asset-class difference and headline use exact saved closing minus opening", () => {
  const old = reading([position(), position({ key: "cash", assetClass: "Bank Cash", valueInr: 500, price: null })]);
  const current = reading([
    position({ valueInr: 1100, price: 110, priceDate: "2026-10-21" }),
    position({ key: "cash", assetClass: "Bank Cash", valueInr: 450, price: null }),
  ]);
  const result = compareDashboardReadings(current, old);
  assert.equal(result.delta, 50);
  assert.equal(result.classes.reduce((sum, row) => sum + row.delta, 0), result.delta);
  assert.equal(result.classes.find(c => c.assetClass === "Direct Equity")!.changes[0].reason, "Price / NAV changed");
  assert.equal(result.classes.find(c => c.assetClass === "Bank Cash")!.changes[0].explained, false);
  assert.equal(result.unexplainedChange, true);
});

test("FX-only and combined movements require matching quantity × price × FX evidence", () => {
  const old = reading([position({ valueInr: 94000, fxRate: 94 })]);
  for (const [price, fxRate, reason] of [[100, 95, "FX changed"], [101, 95, "Price / NAV and FX changed"]] as const) {
    const current = reading([position({ valueInr: 10 * price * fxRate, price, fxRate })]);
    const change = compareDashboardReadings(current, old).classes[0].changes[0];
    assert.equal(change.reason, reason);
    assert.equal(change.explained, true);
  }
  const inconsistent = reading([position({ valueInr: 96000, price: 101, fxRate: 95 })]);
  assert.equal(compareDashboardReadings(inconsistent, old).unexplainedChange, true);
});

test("a disappearing or incoming row is not automatically called a sale or purchase", () => {
  const result = compareDashboardReadings(reading([]), reading());
  assert.equal(result.classes[0].delta, -1000);
  assert.match(result.classes[0].changes[0].reason, /not necessarily a sale/);
  assert.equal(result.unexplainedChange, true);
  assert.match(compareDashboardReadings(reading(), reading([])).classes[0].changes[0].reason, /not necessarily a new purchase/);
});

test("different scopes establish a new baseline; unchanged scope and zero values remain valid", () => {
  assert.equal(compareDashboardReadings(reading(), reading([], { scope: "other-tenant" })).status, "baseline");
  assert.equal(compareDashboardReadings(reading([position({ valueInr: 0 })]), null).status, "baseline");
  const unchanged = compareDashboardReadings(reading(), reading());
  assert.equal(unchanged.delta, 0);
  assert.equal(unchanged.unexplainedChange, false);
});

test("uncovered account differences are explicitly unexplained, never balancing holdings", () => {
  const current = reading([position()], { totalValue: 1200, classes: { "Direct Equity": 1200 } });
  const result = compareDashboardReadings(current, reading());
  assert.equal(result.classes[0].changes[0].delta, 200);
  assert.equal(result.classes[0].changes[0].explained, false);
  assert.equal(current.positions.length, 1);
});

test("invalid totals, NaN and duplicate evidence IDs fail validation", () => {
  assert.throws(() => validateDashboardReading(reading([], { totalValue: 100 })), /add up/);
  assert.throws(() => validateDashboardReading(reading([], { totalValue: NaN })), /invalid/);
  assert.throws(() => validateDashboardReading(reading([position(), position()])), /duplicate/);
});

test("a price or FX date regression is blocked only for unchanged source and quantity", () => {
  const old = reading();
  const regressed = reading([position({ valueInr: 900, priceDate: "2026-10-19" })]);
  assert.deepEqual(dashboardReadingRegressions(regressed, old), ["Stock"]);
  assert.deepEqual(dashboardReadingRegressions(reading([position({ valueInr: 900, fxDate: null })]), old), ["Stock"]);
  assert.deepEqual(dashboardReadingRegressions(reading([position({ valueInr: 900, priceDate: "2026-10-21" })]), old), []);
  assert.deepEqual(dashboardReadingRegressions(reading([position({ valueInr: 900, priceDate: "2026-10-19", sourceRecord: "new-statement" })]), old), []);
});

test("verified issuer-price correction is accepted once without disabling later regression checks", () => {
  const source = {
    id: "new-buy", snapshotId: "reviewed-book", companyName: "TRIVENI POWER TRANSM",
    isin: "INE2WKE01011", ticker: "TRIVENI", quantity: 11000, currency: "INR",
    purchaseValue: 5888970.53, asOfDate: "2026-10-21",
  };
  const fx = { status: "available" as const, currency: "INR", rateToInr: 1,
    requestedDate: "2026-10-22", date: "2026-10-22", source: "identity" };
  const now = new Date("2026-10-22T14:00:00Z");
  const valued = valueLiveHolding(source, { currency: "INR" }, {
    price: 505.35, currency: "INR", observedAt: "2026-10-21T03:45:00Z", priceBasis: "completed-close",
  }, fx, { quoteSymbol: "TRIVENIPT.NS", now });
  assert.equal(valued.currentValueInr, 5558850);
  assert.equal(valued.purchaseValue, source.purchaseValue);
  const corrected = dashboardReadingPosition(valued, "Direct Equity", "book", "owner", 1);
  const old = { ...corrected, sourceRecord: "reviewed-book", price: 234.54,
    priceDate: "2026-10-22", fxDate: "2026-10-22", valueInr: 2580000 };
  assert.match(corrected.sourceRecord, /quote-identity:INE2WKE01011:TRIVENI.NS->TRIVENIPT.NS/);
  assert.deepEqual(dashboardReadingRegressions(reading([corrected]), reading([old])), []);
  assert.deepEqual(dashboardReadingRegressions(reading([{
    ...corrected, priceDate: "2026-10-20", valueInr: 5500000,
  }]), reading([corrected])), ["TRIVENI POWER TRANSM"]);
  const fallback = dashboardReadingPosition({ ...source, currentValue: 5000000,
    pricingIdentityCorrection: valued.pricingIdentityCorrection,
    valuation: { source: "statement", asOfDate: "2026-10-20", currency: "INR" },
  }, "Direct Equity", "book", "owner", 1);
  assert.equal(fallback.sourceRecord, "reviewed-book", "a statement fallback cannot claim a verified price repair");
});

test("classification transfers preserve the whole-portfolio total and show both class differences", () => {
  const result = compareDashboardReadings(reading([position({ assetClass: "Mutual Funds" })]), reading());
  assert.equal(result.delta, 0);
  assert.equal(result.classes.length, 2);
  assert.equal(result.classes.reduce((sum, row) => sum + row.delta, 0), 0);
  assert.equal(result.unexplainedChange, false);
});

test("foreign wrapped-INR holdings retain their actual native mark and effective dated FX", () => {
  const row = { id: "foreign", currency: "INR", currentValue: 94000, currentValueInr: 94000,
    nativeCurrentValue: 1000, nativeMarketPrice: 100, marketPrice: 9400, quantity: 10,
    valuation: { currency: "USD", asOfDate: "2026-10-20", source: "market-close", fx: { asOfDate: "2026-10-21" } } };
  const result = dashboardReadingPosition(row, "LRS", "dbs", "Owner", null);
  assert.equal(result.fxRate, 94);
  assert.equal(result.price, 100);
  assert.equal(result.valueInr, 94000);
  assert.equal(result.fxDate, "2026-10-21");
});
