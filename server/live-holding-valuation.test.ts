import assert from "node:assert/strict";
import test from "node:test";
import { aggregateHoldingInrProjection, valueLiveHolding } from "./live-holding-valuation";

const fx = (currency: string, rate: number) => ({
  status: "available" as const, currency, rateToInr: rate,
  requestedDate: "2025-06-10", date: "2025-06-10", source: "public daily close",
});

test("a genuinely missing statement value cannot become a negative residual after repricing", () => {
  const result = aggregateHoldingInrProjection({
    holdings: [
      { currency: "INR", statementCurrentValue: 1000, currentValue: 1100, currentValueInr: 1100 },
      { currency: "INR", statementCurrentValue: null, currentValue: 500, currentValueInr: 500 },
    ],
    snapshotValue: 1000, snapshotCurrency: "INR", snapshotFxRate: 1,
  });
  assert.equal(result.totalValueInr, 1600);
  assert.equal(result.residualValueInr, 0);
  assert.equal(result.valuationComplete, true);
});

test("DBS INR wrapper prices native USD once and preserves INR basis", () => {
  const result = valueLiveHolding({
    currency: "INR", quantity: 100, purchaseValue: 70000, currentValue: 80000,
    rawRowJson: { nativeCurrency: "USD", sourceKind: "dbs-investment-statement" },
  }, { currency: "INR" }, { price: 10, currency: "USD" }, fx("USD", 85));
  assert.equal(result.nativeCurrentValue, 1000);
  assert.equal(result.currentValue, 85000);
  assert.equal(result.currentValueInr, 85000);
  assert.equal(result.marketPrice, 850);
  assert.equal(result.purchaseValue, 70000);
});

test("ordinary USD and SGD holdings stay native and expose INR values", () => {
  for (const [currency, rate] of [["USD", 85], ["SGD", 65]] as const) {
    const result = valueLiveHolding(
      { currency, quantity: 100, purchaseValue: 700, currentValue: 900 },
      { currency }, { price: 10, currency }, fx(currency, rate),
    );
    assert.equal(result.currentValue, 1000);
    assert.equal(result.currentValueInr, 1000 * rate);
    assert.equal(result.marketPrice, 10);
  }
});

test("INR quote is not double converted", () => {
  const result = valueLiveHolding(
    { currency: "INR", quantity: 100, currentValue: 900 },
    { currency: "INR" }, { price: 10, currency: "INR" }, fx("INR", 1),
  );
  assert.equal(result.currentValue, 1000);
  assert.equal(result.currentValueInr, 1000);
});

test("INR previous-session close stays current across midnight IST and UTC", () => {
  for (const instant of ["2026-10-01T18:29:00Z", "2026-10-01T18:46:00Z", "2026-10-02T00:01:00Z"]) {
    const result = valueLiveHolding(
      { currency: "INR", quantity: 66, purchaseValue: 199669.68, currentValue: 180000, asOfDate: "2026-09-15" },
      { currency: "INR" },
      { price: 2816.8, currency: "INR", observedAt: "2026-10-01T10:30:00Z" },
      { ...fx("INR", 1), requestedDate: "2026-10-02", date: "2026-10-02" },
      { quoteSymbol: "ADANIENT.NS", now: new Date(instant) },
    );
    assert.equal(result.valuation.status, "current", instant);
    assert.equal(result.valuation.asOfDate, "2026-10-01");
    assert.equal(result.valuation.expectedDate, "2026-10-01");
    assert.equal(result.valuation.fx?.asOfDate, "2026-10-01");
    assert.equal(result.valuation.fx?.status, "current");
    assert.equal(result.valuation.reason, null);
    assert.equal(result.currentValue, 66 * 2816.8);
    assert.equal(result.currentValueInr, 185908.8);
    assert.equal(result.purchaseValue, 199669.68);
    assert.equal(result.livePricingUnavailableReason, undefined);
  }
});

test("INR midnight fix preserves stale close and future quote safeguards", () => {
  const holding = { currency: "INR", quantity: 10, currentValue: 90, asOfDate: "2026-09-15" };
  const identityFx = { ...fx("INR", 1), requestedDate: "2026-10-02", date: "2026-10-02" };
  const options = { quoteSymbol: "ADANIENT.NS", now: new Date("2026-10-01T18:46:00Z") };
  const stale = valueLiveHolding(holding, { currency: "INR" },
    { price: 10, currency: "INR", observedAt: "2026-09-30" }, identityFx, options);
  assert.equal(stale.valuation.status, "stale");
  assert.equal(stale.valuation.asOfDate, "2026-09-30");
  assert.equal(stale.valuation.fx?.status, "current");
  const future = valueLiveHolding(holding, { currency: "INR" },
    { price: 10, currency: "INR", observedAt: "2026-10-02" }, identityFx, options);
  assert.equal(future.currentValue, 90);
  assert.equal(future.valuation.source, "statement");
  assert.match(String(future.livePricingUnavailableReason), /dated in the future/);
});

test("future foreign FX remains unavailable during the IST date crossover", () => {
  const result = valueLiveHolding(
    { currency: "USD", quantity: 10, currentValue: 90 },
    { currency: "USD" },
    { price: 10, currency: "USD", observedAt: "2026-10-01T17:00:00Z" },
    { ...fx("USD", 85), requestedDate: "2026-10-02", date: "2026-10-02" },
    { quoteSymbol: "AAPL", now: new Date("2026-10-01T18:46:00Z") },
  );
  assert.equal(result.currentValueInr, null);
  assert.equal(result.valuation.status, "unavailable");
  assert.match(String(result.livePricingUnavailableReason), /rate is unavailable/);
});

test("native value times dated FX is independent of portfolio currency, with no intermediate rounding", () => {
  for (const currency of ["USD", "SGD"] as const) {
    for (const portfolioCurrency of ["INR", "USD", "SGD"]) {
      const rate = currency === "USD" ? 85 : 65;
      const nativeValue = 3 * 0.123456;
      const result = valueLiveHolding(
        { currency, quantity: 3, currentValue: 1 },
        { currency: portfolioCurrency },
        { price: 0.123456, currency },
        fx(currency, rate),
      );
      assert.equal(result.nativeCurrentValue, nativeValue);
      assert.equal(result.currentValue, nativeValue);
      assert.equal(result.currentValueInr, Math.round(nativeValue * rate * 100) / 100);
      assert.equal(result.quantity, 3);
      assert.equal(result.fxRateDate, "2025-06-10");
    }
  }
});

test("currency mismatch rejects live pricing and retains stored value", () => {
  const result = valueLiveHolding(
    { currency: "USD", quantity: 100, currentValue: 900 },
    { currency: "USD" }, { price: 10, currency: "SGD" }, fx("USD", 85),
  );
  assert.equal(result.currentValue, 900);
  assert.match(String(result.livePricingUnavailableReason), /does not match/);
});

test("missing FX retains wrapped INR fallback but marks it not live-priced", () => {
  const result = valueLiveHolding({
    currency: "INR", quantity: 100, currentValue: 80000,
    rawRowJson: { nativeCurrency: "USD" },
  }, { currency: "INR" }, { price: 10, currency: "USD" }, {
    status: "unavailable", currency: "USD", rateToInr: null,
    requestedDate: "2025-06-10", date: null, source: "public daily close",
  });
  assert.equal(result.currentValue, 80000);
  assert.equal(result.currentValueInr, 80000);
  assert.match(String(result.livePricingUnavailableReason), /rate is unavailable/);
});

test("live valuation is pure and never invokes a provider", () => {
  let providerCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    providerCalls++;
    throw new Error("provider must not be called");
  }) as typeof fetch;
  try {
    const result = valueLiveHolding(
      { currency: "USD", quantity: 2, currentValue: 15 },
      { currency: "USD" },
      { price: 10, currency: "USD", source: "yahoo", observedAt: "2025-06-10" },
      fx("USD", 85),
    );
    assert.equal(result.currentValueInr, 1700);
    assert.equal(providerCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("unknown foreign reporting wrapper is not converted as native currency", () => {
  const result = valueLiveHolding({
    currency: "SGD", quantity: 100, marketPrice: 12, currentValue: 1200,
    rawRowJson: { nativeCurrency: "USD" },
  }, { currency: "SGD" }, { price: 10, currency: "USD" }, fx("USD", 85));
  assert.equal(result.currency, "SGD");
  assert.equal(result.currentValue, 1200);
  assert.equal(result.currentValueInr, null);
  assert.match(String(result.livePricingUnavailableReason), /not a supported INR wrapper/);
});

test("INR aggregation includes eligible and manual statement rows", () => {
  assert.deepEqual(aggregateHoldingInrProjection({
    holdings: [{ currency: "INR", currentValue: 100, currentValueInr: 100 }, {
      currency: "INR", currentValue: 50, currentValueInr: 50,
    }],
    snapshotValue: 150, snapshotCurrency: "INR",
  }), {
    valuationComplete: true, knownValueInr: 150, totalValueInr: 150, residualValueInr: 0,
  });
});

test("all-manual USD and snapshot-only portfolios convert with verified header FX", () => {
  assert.equal(aggregateHoldingInrProjection({
    holdings: [{ currency: "USD", currentValue: 10, currentValueInr: 850 }],
    snapshotValue: 10, snapshotCurrency: "USD", snapshotFxRate: 85,
  }).totalValueInr, 850);
  assert.equal(aggregateHoldingInrProjection({
    holdings: [], snapshotValue: 10, snapshotCurrency: "USD", snapshotFxRate: 85,
  }).totalValueInr, 850);
});

test("row INR projections prevent header double conversion", () => {
  assert.equal(aggregateHoldingInrProjection({
    holdings: [{ currency: "USD", currentValue: 10, currentValueInr: 850 }],
    snapshotValue: 10, snapshotCurrency: "INR", snapshotFxRate: 1,
  }).totalValueInr, 850);
  assert.equal(aggregateHoldingInrProjection({
    holdings: [{ currency: "INR", currentValue: 850, currentValueInr: 850 }],
    snapshotValue: 10, snapshotCurrency: "USD", snapshotFxRate: 85,
  }).totalValueInr, 850);
});

test("snapshot residual uses statement values and does not cancel live repricing", () => {
  const live = valueLiveHolding({
    currency: "INR", quantity: 100, currentValue: 80000,
    rawRowJson: { nativeCurrency: "USD" },
  }, { currency: "INR" }, { price: 10, currency: "USD" }, fx("USD", 85));
  const result = aggregateHoldingInrProjection({
    holdings: [live], snapshotValue: 80000, snapshotCurrency: "INR",
  });
  assert.equal(result.totalValueInr, 85000);
  assert.equal(result.residualValueInr, 0);
});

test("null row values remain incomplete while reporting known subtotal", () => {
  const result = aggregateHoldingInrProjection({
    holdings: [
      { currency: "USD", currentValue: 10, currentValueInr: 850 },
      { currency: "SGD", currentValue: null, currentValueInr: null },
    ],
    snapshotCurrency: "USD", snapshotFxRate: 85,
  });
  assert.equal(result.valuationComplete, false);
  assert.equal(result.knownValueInr, 850);
  assert.equal(result.totalValueInr, null);
});

test("quoteSymbol adds expected quote date and FX freshness without double conversion", () => {
  const result = valueLiveHolding(
    { currency: "USD", quantity: 10, currentValue: 90 },
    { currency: "USD" },
    { price: 10, currency: "USD", observedAt: "2026-09-15T10:00:00Z" },
    {
      ...fx("USD", 85),
      date: "2026-09-14",
    },
    { quoteSymbol: "AAPL", now: new Date("2026-09-15T22:00:00Z") },
  );
  assert.equal(result.currentValue, 100);
  assert.equal(result.currentValueInr, 8500);
  assert.equal(result.valuation.asOfDate, "2026-09-15");
  assert.equal(result.valuation.expectedDate, "2026-09-15");
  assert.equal(result.valuation.status, "stale");
  assert.equal(result.valuation.fx?.status, "stale");
});

test("undated or older quotes never displace dated statement evidence", () => {
  const result = valueLiveHolding(
    { currency: "USD", quantity: 10, currentValue: 950, asOfDate: "2026-09-15" },
    { currency: "USD" },
    { price: 10, currency: "USD", observedAt: "2026-09-14T10:00:00Z" },
    fx("USD", 85),
    { quoteSymbol: "AAPL", now: new Date("2026-09-15T22:00:00Z") },
  );
  assert.equal(result.currentValue, 950);
  assert.equal(result.nativeCurrentValue, null);
  assert.equal(result.valuation.source, "statement");
  assert.equal(result.valuation.asOfDate, "2026-09-15");
  assert.match(String(result.livePricingUnavailableReason), /older than/);
});