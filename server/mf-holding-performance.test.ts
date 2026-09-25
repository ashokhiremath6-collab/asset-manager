import test from "node:test";
import assert from "node:assert/strict";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { assetDateToIso } from "@shared/asset-date";

const options = {
  holding: { id: "fund", companyName: "Example Fund", entityId: "owner", currency: "INR",
    quantity: 100, purchaseValue: 1000, purchaseDate: "30-Sept-2024", irr: 9 },
  portfolioId: "portfolio", allowIdentityMatch: true, transactions: [],
  currentValue: 900, valuationDate: "10-Sep-2026", statementDate: "02-Aug-2026",
};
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
  for (const row of [{ ...buy, quantity: 50 }, { ...buy, currency: "USD" }, { ...buy, tradeDate: "invalid" }]) {
    assert.equal(calculateMfHoldingPerformance({ ...options, transactions: [row] }).calculatedXirr, null);
  }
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
    ...input, transactions: [{ ...purchases[0], quantity: purchases[0].quantity - 1 }, ...purchases.slice(1), ...redemptions],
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