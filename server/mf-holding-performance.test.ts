import test from "node:test";
import assert from "node:assert/strict";
import { calculateMfHoldingPerformance, qualifyMfPositionRoundoff, qualifyMfClosedPosition } from "./mf-holding-performance";
import { assetDateToIso } from "@shared/asset-date";
import { buildMfPortfolioPositions } from "./mf-portfolio-positions";
import { calculateMfPortfolioXirr } from "@shared/mf-portfolio-xirr";

const options = {
  holding: { id: "fund", companyName: "Example Fund", entityId: "owner", currency: "INR",
    quantity: 100, purchaseValue: 1000, purchaseDate: "30-Sept-2024", irr: 9 },
  portfolioId: "portfolio", allowIdentityMatch: true, transactions: [],
  currentValue: 900, valuationDate: "10-Sep-2026", statementDate: "02-Aug-2026",
};
const closedInput = {
  ...options,
  holding: { ...options.holding, quantity: 0, purchaseValue: 0, currentValue: 0 },
  currentValue: 0, valuationDate: "2026-09-05", statementDate: "2026-09-05",
  transactions: [
    { id: "closed-buy", action: "BUY", quantity: 139438.9, amount: 2899855, tradeDate: "2024-02-19" },
    { id: "closed-sale", action: "SELL", quantity: 139438.9, amount: 2877056.8, tradeDate: "2026-09-15" },
  ].map(row => ({ ...row, appliedHoldingId: "fund", portfolioId: "portfolio", entityId: "owner", currency: "INR" })),
};

test("a complete exit after the statement dates zero valuation to the redemption and calculates portfolio XIRR", () => {
  const closure = qualifyMfClosedPosition(closedInput);
  assert.equal(closure?.terminalDate, "2026-09-15");
  assert.equal(closure?.ledgerUnits, 0);
  assert.equal(qualifyMfPositionRoundoff(closedInput), null, "an exact zero is not a residual roundoff");
  for (const valuationDate of ["2026-09-05", "2026-09-30", null]) {
    const result = calculateMfHoldingPerformance({ ...closedInput, valuationDate });
    assert.equal(result.calculationStatus, "ok");
    assert.equal(result.asOfDate, "2026-09-15");
    assert.ok(result.calculatedXirr! < 0 && result.calculatedXirr! > -1);
    assert.deepEqual(result.ledgerIds, ["closed-buy", "closed-sale"]);
    assert.deepEqual(result.aggregateFlows?.filter(flow => flow.amount !== 0), [
      { date: "2024-02-19", amount: -2899855 }, { date: "2026-09-15", amount: 2877056.8 },
    ]);
    const positions = buildMfPortfolioPositions([{ ...closedInput.holding, portfolioId: "portfolio", performance: result }],
      closedInput.transactions, [{ id: "portfolio", currency: "INR" }], []);
    const portfolio = calculateMfPortfolioXirr(positions);
    assert.equal(portfolio.status, "calculated");
    assert.equal(portfolio.value, result.calculatedXirr);
  }
});

test("zero balances do not authorize closing dates for incomplete, conflicting or invalid exit histories", () => {
  const rejected = [
    { ...closedInput, transactions: closedInput.transactions.slice(0, 1) },
    { ...closedInput, transactions: closedInput.transactions.slice(1) },
    { ...closedInput, holding: { ...closedInput.holding, quantity: 1 } },
    { ...closedInput, currentValue: 1 },
    { ...closedInput, holding: { ...closedInput.holding, currentValue: null } },
    { ...closedInput, holding: { ...closedInput.holding, purchaseValue: 1 } },
    { ...closedInput, transactions: closedInput.transactions.map(row => ({ ...row, entityId: "other-owner" })) },
    { ...closedInput, transactions: closedInput.transactions.map(row => ({ ...row, appliedHoldingId: "other-holding" })) },
    { ...closedInput, transactions: closedInput.transactions.map(row => ({ ...row, positionLinkBlocked: true })) },
    { ...closedInput, transactions: closedInput.transactions.map(row => ({ ...row, currency: "USD" })) },
    { ...closedInput, transactions: [closedInput.transactions[0], { ...closedInput.transactions[1], tradeDate: "2099-09-15" }] },
    { ...closedInput, transactions: [closedInput.transactions[0], { ...closedInput.transactions[1], quantity: 140000 }] },
    { ...closedInput, transactions: [closedInput.transactions[0], { ...closedInput.transactions[1], amount: NaN }] },
    { ...closedInput, transactions: [...closedInput.transactions, { ...closedInput.transactions[0], id: "reopened", tradeDate: "2026-09-20" }] },
  ];
  for (const input of rejected) assert.equal(qualifyMfClosedPosition(input), null);
  assert.equal(calculateMfHoldingPerformance(rejected[0]).calculationStatus, "incomplete");
});
test("September dates and negative calculated returns are supported; statement XIRR stays separate", () => {
  assert.equal(assetDateToIso("30-Sept-2024"), "2024-09-30");
  assert.equal(assetDateToIso("31-Sept-2024"), null);
  assert.equal(assetDateToIso("30-Jann-2024"), null);
  const result = calculateMfHoldingPerformance(options);
  assert.equal(result.presentation, "calculated-only");
  const years = (Date.parse("2026-09-10") - Date.parse("2024-09-30")) / 86400000 / 365;
  assert.ok(Math.abs(result.calculatedXirr! - ((.9 ** (1 / years)) - 1) * 100) < 1e-7);
  assert.equal(result.reportedXirr, 9);
  assert.equal(result.reportedAsOfDate, null);
  assert.match(result.reportedSourceDetail!, /Import snapshot: 02-08-26/);
  assert.equal(result.asOfDate, "2026-09-10");
  assert.match(result.calculationBasis, /saved purchase date and purchase value/);
  assert.match(result.calculationBasis, /Updates when you add or change transactions/);
});
test("Excel return provenance uses source row valuation, not the import snapshot date", () => {
  const result = calculateMfHoldingPerformance({ ...options, sourceName: "MF Excel Import",
    holding: { ...options.holding, irr: null, rawRowJson: { "IRR %": "11.16", "Valuation Date": "31-Jul-2026" } } });
  assert.equal(result.reportedXirr, 11.16);
  assert.equal(result.reportedAsOfDate, "2026-07-31");
  assert.equal(result.reportedReturnLabel, "Imported return (unverified)");
  assert.equal(result.reportedReturnComparable, false);
  assert.equal(result.variancePercentagePoints, null);
  assert.match(result.reportedSourceDetail!, /Source: MF Excel Import · Original column: IRR %/);
  assert.match(result.reportedSourceDetail!, /Source row valuation: 31-07-26/);
  assert.match(result.reportedSourceDetail!, /not a document date/);
  assert.doesNotMatch(result.reportedSourceDetail!, /Statement 02/);
});
test("the reported Nippon holding inputs produce a calculated negative XIRR", () => {
  const result = calculateMfHoldingPerformance({
    ...options, holding: { ...options.holding, quantity: 214878, purchaseValue: 21798836, irr: null },
    currentValue: 214878 * 98.6,
  });
  assert.equal(result.calculationStatus, "ok");
  assert.ok(result.calculatedXirr! < -1.4 && result.calculatedXirr! > -1.5);
});
test("invalid, missing and same-day purchase dates stay unavailable", () => {
  for (const purchaseDate of [null, "", "31-02-2024", "10-Sep-2026", "11-Sep-2026"]) {
    assert.equal(calculateMfHoldingPerformance({ ...options, holding: { ...options.holding, purchaseDate } }).calculatedXirr, null);
  }
});
const buy = { id: "buy", portfolioId: "portfolio", entityId: "owner", appliedHoldingId: "fund",
  currency: "INR", action: "BUY", quantity: 100, amount: 800, tradeDate: "2024-09-30" };
test("reconciled ledger takes precedence; partial or wrong-currency history cannot use the purchase fallback", () => {
  const result = calculateMfHoldingPerformance({ ...options, transactions: [buy] });
  assert.ok(result.calculatedXirr! > 0);
  assert.match(result.calculationBasis, /currently saved transactions/);
  const partial = calculateMfHoldingPerformance({ ...options, currentValue: 6000, transactions: [{ ...buy, quantity: 50 }] });
  assert.match(partial.unavailableReason!, /net to 50 units, but the current holding has 100 units/);
  for (const row of [{ ...buy, quantity: 50 }, { ...buy, currency: "USD" }, { ...buy, tradeDate: "invalid" }]) {
    assert.equal(calculateMfHoldingPerformance({ ...options, currentValue: 6000, transactions: [row] }).calculatedXirr, null);
  }
  assert.match(calculateMfHoldingPerformance({ ...options, transactions: [{ ...buy, currency: "USD" }] }).unavailableReason!, /currency/);
  assert.match(calculateMfHoldingPerformance({ ...options, transactions: [{ ...buy, tradeDate: "invalid" }] }).unavailableReason!, /invalid date/);
});
test("fund switch legs contribute their dated cash and units to XIRR", () => {
  const switched = calculateMfHoldingPerformance({ ...options,
    holding: { ...options.holding, quantity: 75 },
    transactions: [
      { ...buy, id: "switch-in", action: "SWITCH_IN", quantity: 100 },
      { ...buy, id: "redemption", action: "SELL", quantity: 25, amount: 300, tradeDate: "2025-09-30" },
    ],
  });
  assert.equal(switched.calculationStatus, "ok");
  assert.deepEqual(switched.aggregateFlows?.map(f => f.amount), [-800, 300, 900]);
  const switchedOut = calculateMfHoldingPerformance({ ...options,
    holding: { ...options.holding, quantity: 75 },
    transactions: [
      buy,
      { ...buy, id: "switch-out", action: "SWITCH_OUT", quantity: 25, amount: 300, tradeDate: "2025-09-30" },
    ],
  });
  assert.equal(switchedOut.calculationStatus, "ok");
  assert.deepEqual(switchedOut.aggregateFlows?.map(f => f.amount), [-800, 300, 900]);
});
test("an aggregate opening summary cannot replace missing purchase lots after linked redemptions", () => {
  const opening = { ...options.holding, quantity: 0.068, purchaseValue: 1.186,
    purchaseDate: "28-06-2022", correction: {
      sourceValues: { quantity: 2021938.9, purchaseValue: 35279000 },
    } };
  const redemptions = [
    { id: "sale-1", action: "SELL", quantity: 881829, amount: 18194866 },
    { id: "sale-2", action: "SELL", quantity: 702002.75, amount: 14484493 },
    { id: "sale-3", action: "SELL", quantity: 438107.1, amount: 9039507 },
  ].map(row => ({ ...row, appliedHoldingId: "fund", portfolioId: "portfolio",
    entityId: "owner", currency: "INR", tradeDate: "2026-09-15" }));
  const input = { ...options, holding: opening, transactions: redemptions,
    currentValue: 1.42732, statementDate: "04-Sep-2026", valuationDate: "24-Sep-2026" };
  const result = calculateMfHoldingPerformance(input);
  assert.equal(result.calculatedXirr, null);
  assert.match(result.unavailableReason!, /No purchase is linked/);
  assert.deepEqual(result.ledgerIds, ["sale-1", "sale-2", "sale-3"]);
  const purchases = [
    { id: "lot-1", quantity: 881829.01, amount: 10000000, tradeDate: "2022-06-28" },
    { id: "lot-2", quantity: 702002.73, amount: 14600000, tradeDate: "2024-02-19" },
    { id: "lot-3", quantity: 438107.09, amount: 10679000, tradeDate: "2024-07-02" },
  ].map(lot => ({ ...lot, action: "BUY", appliedHoldingId: "fund",
    portfolioId: "portfolio", entityId: "owner", currency: "INR" }));
  const withLots = calculateMfHoldingPerformance({ ...input, transactions: [...purchases, ...redemptions] });
  assert.equal(withLots.calculationStatus, "ok");
  assert.equal(withLots.includedFlowCount, 7);
  assert.deepEqual(withLots.ledgerIds, ["lot-1", "lot-2", "lot-3", "sale-1", "sale-2", "sale-3"]);
  assert.equal(calculateMfHoldingPerformance({
    ...input, transactions: [{ ...purchases[0], quantity: purchases[0].quantity - 200 }, ...purchases.slice(1), ...redemptions],
  }).calculatedXirr, null);
  for (const changed of [
    { ...input, holding: { ...opening, correction: null } },
    { ...input, holding: { ...opening, quantity: 2 } },
    { ...input, transactions: [{ ...redemptions[0], tradeDate: "2026-08-30" }, ...redemptions.slice(1)] },
    { ...input, transactions: [{ ...redemptions[0], action: "BUY" }, ...redemptions.slice(1)] },
  ]) {
    assert.equal(calculateMfHoldingPerformance(changed).calculatedXirr, null);
  }
});

test("a fully redeemed INR fund's tiny, evidenced residual is rounded only in read-time XIRR", () => {
  const holding = { ...options.holding, quantity: 0.06799999991199002,
    currentValue: 1.4504875949536282, purchaseValue: 1.1864710634406885 };
  const transactions = [
    { id: "lot-1", action: "BUY", quantity: 881992.8, amount: 10001799, tradeDate: "2022-06-02" },
    { id: "lot-2", action: "BUY", quantity: 701923.06, amount: 14600000, tradeDate: "2024-02-19" },
    { id: "lot-3", action: "BUY", quantity: 438022.97, amount: 10679000, tradeDate: "2024-07-02" },
    { id: "sale-1", action: "SELL", quantity: 881829, amount: 18194866, tradeDate: "2026-09-15" },
    { id: "sale-2", action: "SELL", quantity: 438107.1, amount: 9039507, tradeDate: "2026-09-15" },
    { id: "sale-3", action: "SELL", quantity: 702002.75, amount: 14484493, tradeDate: "2026-09-15" },
  ].map(row => ({ ...row, appliedHoldingId: "fund", portfolioId: "portfolio",
    entityId: "owner", currency: "INR" }));
  const before = JSON.stringify({ holding, transactions });
  const input = { ...options, holding, transactions, currentValue: 1.4504875949536282,
    valuationDate: "2026-09-24" };
  const roundoff = qualifyMfPositionRoundoff(input);
  assert.equal(roundoff?.savedUnits, holding.quantity);
  assert.equal(roundoff?.savedValue, input.currentValue);
  assert.equal(roundoff?.savedPurchaseValue, holding.purchaseValue);
  assert.ok(Math.abs(roundoff!.ledgerUnits + 0.02) < 1e-9);
  assert.equal(roundoff?.terminalDate, "2026-09-15");
  const performance = calculateMfHoldingPerformance({
    ...input,
    holding: { ...holding, quantity: 0, purchaseValue: 0 },
    currentValue: 0, valuationDate: roundoff!.terminalDate, roundoff,
  });
  assert.equal(performance.calculationStatus, "ok");
  assert.equal(performance.asOfDate, "2026-09-15");
  assert.equal(performance.aggregateFlows?.at(-1)?.amount, 0);
  assert.equal(performance.includedFlowCount, 7);
  assert.equal(JSON.stringify({ holding, transactions }), before);
});

test("tiny-position roundoff rejects incomplete, oversold, ambiguous, future and non-INR evidence", () => {
  const holding = { ...options.holding, quantity: 0.068, currentValue: 1.45, purchaseValue: 1.186 };
  const transactions = [
    { id: "lot-1", action: "BUY", quantity: 881992.8, amount: 10001799, tradeDate: "2022-06-02" },
    { id: "lot-2", action: "BUY", quantity: 701923.06, amount: 14600000, tradeDate: "2024-02-19" },
    { id: "lot-3", action: "BUY", quantity: 438022.97, amount: 10679000, tradeDate: "2024-07-02" },
    { id: "sale-1", action: "SELL", quantity: 881829, amount: 18194866, tradeDate: "2026-09-15" },
    { id: "sale-2", action: "SELL", quantity: 438107.1, amount: 9039507, tradeDate: "2026-09-15" },
    { id: "sale-3", action: "SELL", quantity: 702002.75, amount: 14484493, tradeDate: "2026-09-15" },
  ].map(row => ({ ...row, appliedHoldingId: "fund", portfolioId: "portfolio",
    entityId: "owner", currency: "INR" }));
  const input = { ...options, holding, transactions, currentValue: 1.45 };
  const rejected = [
    { ...input, transactions: transactions.slice(0, -1) },
    { ...input, holding: { ...holding, quantity: 0.101 } },
    { ...input, currentValue: 2.01 },
    { ...input, holding: { ...holding, purchaseValue: 2.01 } },
    { ...input, holding: { ...holding, currency: "USD" } },
    { ...input, portfolioCurrency: "USD" },
    { ...input, holding: { ...holding, companyName: "Nifty Equity ETF" } },
    { ...input, transactions: transactions.map((row, index) =>
      index === 3 ? { ...row, tradeDate: "2020-01-01" } : row) },
    { ...input, transactions: transactions.map((row, index) =>
      index === 5 ? { ...row, appliedHoldingId: "another-folio" } : row) },
    { ...input, transactions: transactions.map((row, index) =>
      index === 5 ? { ...row, entityId: "another-owner" } : row) },
    { ...input, transactions: transactions.map((row, index) =>
      index === 5 ? { ...row, portfolioId: "another-portfolio" } : row) },
    { ...input, transactions: transactions.map(row => ({ ...row, currency: "USD" })) },
    { ...input, transactions: transactions.map((row, index) =>
      index === 5 ? { ...row, tradeDate: "2999-01-01" } : row) },
    { ...input, transactions: [...transactions, { ...transactions[0], id: "split", action: "SPLIT" }] },
    { ...input, transactions: transactions.map((row, index) =>
      index === 5 ? { ...row, positionLinkBlocked: true } : row) },
    { ...input, transactions: transactions.map((row, index) =>
      index === 5 ? { ...row, amount: 0, price: null } : row) },
  ];
  for (const candidate of rejected) assert.equal(qualifyMfPositionRoundoff(candidate), null);
});
test("XIRR follows added, corrected and removed current transactions without history certification", () => {
  const baseline = calculateMfHoldingPerformance(options);
  const added = calculateMfHoldingPerformance({ ...options, transactions: [buy] });
  assert.notEqual(added.calculatedXirr, baseline.calculatedXirr);
  const replacement = { ...buy, id: "corrected", correctionOfTransactionId: buy.id, amount: 850 };
  const corrected = calculateMfHoldingPerformance({ ...options, transactions: [buy, replacement] });
  const replacementOnly = calculateMfHoldingPerformance({ ...options, transactions: [replacement] });
  assert.equal(corrected.calculatedXirr, replacementOnly.calculatedXirr);
  assert.notEqual(corrected.calculatedXirr, added.calculatedXirr);
  const removed = calculateMfHoldingPerformance({ ...options,
    transactions: [buy, { ...buy, id: "reversed", reversalOfTransactionId: buy.id }] });
  assert.equal(removed.calculatedXirr, baseline.calculatedXirr);
  const changedPurchase = calculateMfHoldingPerformance({ ...options,
    holding: { ...options.holding, purchaseValue: 950, purchaseDate: "2025-01-01" } });
  assert.notEqual(changedPurchase.calculatedXirr, baseline.calculatedXirr);
});

test("equity ETFs use the same calculated-only saved-history policy as mutual funds", () => {
  const result = calculateMfHoldingPerformance({ ...options,
    holding: { ...options.holding, companyName: "Nippon India ETF Nifty BEES",
      purchaseDate: "22-01-2026", purchaseValue: 5022513.5, quantity: 17500, irr: -6.25 },
    currentValue: 4670429.75, valuationDate: "11-09-2026" });
  assert.equal(result.presentation, "calculated-only");
  assert.equal(result.calculationStatus, "ok");
  assert.ok(result.calculatedXirr! < 0);
  assert.notEqual(result.calculatedXirr, -6.25);
  assert.equal(result.variancePercentagePoints, null);
  assert.match(result.calculationBasis, /saved purchase date and purchase value/);
  assert.doesNotMatch(result.calculationBasis, /assumes|complete history/);
});
test("foreign portfolio records cannot affect the holding; terminal date cuts off later payouts", () => {
  const conflicting = calculateMfHoldingPerformance({ ...options, transactions: [{ ...buy, portfolioId: "other" }] });
  assert.equal(conflicting.calculatedXirr, null);
  assert.match(conflicting.unavailableReason!, /portfolio or owner/);
  assert.equal(conflicting.includedFlowCount, 0);
  const unrelated = calculateMfHoldingPerformance({ ...options,
    transactions: [{ ...buy, portfolioId: "other", appliedHoldingId: "other-fund" }] });
  assert.equal(unrelated.calculatedXirr, calculateMfHoldingPerformance(options).calculatedXirr);
  const result = calculateMfHoldingPerformance({ ...options, transactions: [buy,
    { ...buy, id: "income", action: "DIVIDEND", quantity: 0, amount: 500, tradeDate: "2026-09-11" },
  ] });
  assert.equal(result.afterValuationFlowCount, 1);
  assert.equal(result.includedFlowCount, 2);
});