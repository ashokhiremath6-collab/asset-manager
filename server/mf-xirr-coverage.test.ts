import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateMfPortfolioXirr, type MfPortfolioPosition } from "../shared/mf-portfolio-xirr";
import { buildMfPortfolioPositions } from "./mf-portfolio-positions";

const now = new Date("2026-10-08T12:00:00Z");
const good = (id = "good"): MfPortfolioPosition => ({
  id, companyName: `Fund ${id}`, entityName: "Owner A", portfolioId: "p", currency: "INR",
  valuationDate: "2026-10-07", ledgerIds: [`buy-${id}`], reason: null,
  flows: [{ date: "2025-10-07", amount: -1000 }, { date: "2026-10-07", amount: 1200 }],
});

test("unlinked historical transactions do not hide eligible returns or mutate financial evidence", () => {
  const holding = good();
  const trades = [{ id: "orphan", portfolioId: "p", appliedHoldingId: "deleted", entityId: "b",
    name: "Unlinked fund", action: "SELL", quantity: 10, amount: 1100, currency: "INR",
    tradeDate: "2026-09-01", positionLinkBlocked: true, positionLinkSourceMissing: true,
    positionLinkReason: "Original holding no longer exists." }];
  const holdings = [{ ...holding, quantity: 10, currentValue: 1200, purchaseValue: 1000,
    performance: { asOfDate: holding.valuationDate, aggregateFlows: holding.flows,
      ledgerIds: holding.ledgerIds, unavailableReason: null } }];
  const before = JSON.stringify({ holdings, trades });
  const positions = buildMfPortfolioPositions(holdings, trades, [{ id: "p", currency: "INR" }], [{ id: "b", name: "Owner B" }]);
  const result = calculateMfPortfolioXirr(positions, now);
  assert.equal(result.status, "calculated");
  assert.equal(result.value, calculateMfPortfolioXirr([holding], now).value);
  assert.equal(result.positionCount, 1);
  assert.equal(result.totalPositionCount, 2);
  assert.equal(result.excludedCount, 1);
  assert.equal(result.excludedPositions[0].entityName, "Owner B");
  assert.match(result.excludedPositions[0].reason, /Original holding no longer exists/);
  assert.equal(result.positionResults[1].included, false);
  assert.equal(result.positionResults[1].value, null);
  assert.equal(JSON.stringify({ holdings, trades }), before);
});

test("all claimants of an ambiguous transaction are excluded irrespective of input order", () => {
  const valid = good();
  const a = { ...good("a"), ledgerIds: ["shared"] };
  const b = { ...good("b"), ledgerIds: ["shared"], flows: null };
  for (const rows of [[a, b, valid], [valid, b, a]]) {
    const result = calculateMfPortfolioXirr(rows, now);
    assert.equal(result.value, calculateMfPortfolioXirr([valid], now).value);
    assert.equal(result.excludedCount, 2);
    assert.deepEqual(result.positionResults.filter(p => p.included).map(p => p.id), ["good"]);
    assert.ok(result.excludedPositions.every(p => /more than one position/.test(p.reason)));
  }
});

test("invalid dates, malformed flows and missing marks exclude only their own positions", () => {
  const valid = good();
  const invalid: MfPortfolioPosition[] = [
    { ...good("missing"), flows: null, reason: "History unavailable." },
    { ...good("bad-date"), flows: [{ date: "2026-02-30", amount: -1000 }] },
    { ...good("future"), valuationDate: "2026-10-09" },
    { ...good("missing-mark"), valuationDate: null },
    { ...good("bad-amount"), flows: [{ date: "2025-10-07", amount: NaN }] },
    { ...good("late-flow"), flows: [...valid.flows!, { date: "2026-10-08", amount: 2 }] },
  ];
  const result = calculateMfPortfolioXirr([valid, ...invalid], now);
  assert.equal(result.value, calculateMfPortfolioXirr([valid], now).value);
  assert.equal(result.excludedCount, invalid.length);
  assert.match(result.description, /Eligible positions only: 1 of 7 included/);
  const empty = calculateMfPortfolioXirr(invalid, now);
  assert.equal(empty.status, "unavailable");
  assert.equal(empty.positionCount, 0);
  assert.equal(empty.value, null);
  assert.match(empty.reason!, /No eligible positions/);
});

test("closed positions and zero-net internal cash flows contribute without averaging individual rates", () => {
  const closed = { ...good("closed"), closed: true, valuationDate: null };
  const cash = { ...good("cash"), closed: true, flows: [
    { date: "2026-01-01", amount: -100 }, { date: "2026-01-01", amount: 100 },
  ] };
  const result = calculateMfPortfolioXirr([good(), closed, cash], now);
  assert.equal(result.positionCount, 3);
  assert.equal(result.partial, false);
  assert.equal(result.positionResults[2].included, true, "A valid zero-net cycle is not missing evidence");
  assert.equal(result.positionResults[2].value, null);
  assert.equal(result.value, calculateMfPortfolioXirr([good(), closed], now).value);
});
