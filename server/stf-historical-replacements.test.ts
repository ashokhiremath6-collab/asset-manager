import test from "node:test";
import assert from "node:assert/strict";
import { buildDatedStfHistory, reviewedStfReplacementSources } from "./stf-dated-history";
import { verifiedStfSchemeIdentity } from "./stf-scheme-identity";

const window = {
  from: "2026-03-31", to: "2026-09-30", today: "2026-10-25",
  owners: [{ id: "owner", name: "Owner" }, { id: "other", name: "Other" }],
  cashFlows: [], valuations: [], transactions: [],
};

test("legacy Liquid BeES identifies the verified ETF, not another liquid fund or plan", () => {
  assert.deepEqual(verifiedStfSchemeIdentity({ name: "Nippon India ETF Liquid BeES" }),
    { isin: "INF732E01037", code: "140086" });
  assert.equal(verifiedStfSchemeIdentity({ name: "Nippon India Liquid Fund" }), null);
  assert.equal(verifiedStfSchemeIdentity({ name: "Nippon India ETF Liquid BeES", isin: "INF000000001" }), null);
  assert.equal(verifiedStfSchemeIdentity({ isin: "INF732E01037", schemeCode: "123456" }), null);
  assert.deepEqual(verifiedStfSchemeIdentity({ isin: "INF179KB1HT1" }),
    { isin: "INF179KB1HT1", code: "119110" });
  assert.equal(verifiedStfSchemeIdentity({ name: "HDFC Overnight Fund - Regular Plan - Growth" }), null);
});

test("two owners' fractional ETF positions retain their own units and dated NAV requests without a live cache", async () => {
  const holdings = [
    { id: "one", entityName: "Owner", quantity: 0.91 },
    { id: "two", entityName: "Other", quantity: 8.44 },
  ].map(row => ({ ...row, name: "Nippon India ETF Liquid BeES", purchaseDate: "2025-01-01",
    purchaseValue: row.quantity * 1000, currentValue: row.quantity * 1000,
    rawRowJson: { asOfDate: "2026-10-07" } }));
  const seen: string[] = [];
  const result = await buildDatedStfHistory({ ...window, holdings,
    value: async (h, units, date) => {
      assert.equal(h.schemeCode, "140086");
      assert.equal(h.isin, "INF732E01037");
      seen.push(date);
      return { marketValue: units * 1000, priceDate: date, source: "historical_mf_nav" };
    } });
  assert.equal(result.investments.length, 2);
  for (const row of result.investments) {
    const expected = row.key === "one" ? 910 : 8440;
    assert.equal(row.startValue, expected);
    assert.equal(row.endValue, expected);
  }
  // A shared scheme/date NAV is fetched once, then multiplied by each owner's
  // units. The two holdings must not trigger duplicate price requests.
  assert.deepEqual(seen.sort(), ["2026-03-31", "2026-09-30"]);
  assert.equal(holdings[0].rawRowJson.asOfDate, "2026-10-07");
});

function restoration() {
  const receipt = { originalHoldingId: "old", sourceHistoryHash: "history", workbookHash: "workbook",
    entityId: "owner", folio: "folio", replacementIds: ["buy", "out"], reversalIds: ["reverse-buy", "reverse-out"] };
  const holding = { id: "new", entityName: "Owner", entityId: "owner",
    name: "HDFC Overnight Fund - Direct Plan - Growth", isin: "INF179KB1HT1",
    quantity: 1, purchaseValue: 100, currentValue: 100, purchaseDate: "2026-06-01",
    rawRowJson: { entityId: "owner", accountId: "folio", asOfDate: "2026-09-30",
      approvedOvernightRepair: receipt } };
  const common = { entityId: "owner", currency: "INR", isin: holding.isin, entryMode: "HISTORY_ONLY" };
  const originalBuy = { ...common, id: "original-buy", appliedHoldingId: "old", action: "BUY",
    name: "HDFC Overnight Fund(G)- Direct", quantity: 100, amount: 10000, tradeDate: "2026-06-01" };
  const originalOut = { ...common, id: "original-out", appliedHoldingId: "old", action: "SELL",
    name: originalBuy.name, quantity: 99, amount: 9900, tradeDate: "2026-09-01" };
  return { ...window, holdings: [holding],
    removed: [{ ...holding, id: "old", name: originalBuy.name, removedFromCurrentHoldings: true }],
    corrections: [{ holdingId: "new", holdingFamily: "equity_line", correctionMode: "DIRECT",
      beforeValues: { originalHoldingId: "old" }, afterValues: { approvedOvernightRepair: receipt } }],
    transactions: [
      originalBuy, originalOut,
      { ...originalBuy, id: "reverse-buy", action: "SELL", amount: -10000, reversalOfTransactionId: originalBuy.id },
      { ...originalOut, id: "reverse-out", action: "BUY", amount: -9900, reversalOfTransactionId: originalOut.id },
      { ...originalBuy, id: "buy", appliedHoldingId: "new", name: holding.name, correctionOfTransactionId: originalBuy.id },
      { ...originalOut, id: "out", appliedHoldingId: "new", name: holding.name, action: "SWITCH_OUT",
        correctionOfTransactionId: originalOut.id },
    ],
  };
}

test("audited restoration contributes once; reversed predecessors cannot become orphan investments", async () => {
  const input = restoration();
  const before = structuredClone(input);
  assert.deepEqual([...reviewedStfReplacementSources(input)], ["old"]);
  const result = await buildDatedStfHistory({ ...input,
    value: async (h, units, date) => {
      assert.equal(h.schemeCode, "119110");
      return { marketValue: units * 100, priceDate: date, source: "historical_mf_nav" };
    } });
  assert.deepEqual(result.investments.map(row => row.key), ["new"]);
  assert.equal(result.investments[0].startValue, 0);
  assert.equal(result.investments[0].endValue, 100);
  assert.equal(result.investments[0].boundaryValuesIndependent, true,
    "portfolio estimates may use dated marks without claiming verified switch cash flows");
  assert.deepEqual(input, before);
});

test("missing approval, another owner or missing replacement evidence cannot retire a source", () => {
  const missingApproval = restoration();
  missingApproval.corrections = [];
  assert.equal(reviewedStfReplacementSources(missingApproval).size, 0);
  const anotherOwner = restoration();
  anotherOwner.transactions[4].entityId = "other";
  assert.equal(reviewedStfReplacementSources(anotherOwner).size, 0);
  const missingTrade = restoration();
  missingTrade.transactions.pop();
  assert.equal(reviewedStfReplacementSources(missingTrade).size, 0);
});
