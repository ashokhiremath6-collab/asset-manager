import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHoldingLedgerCashFlows } from "./holding-xirr-cashflows";

test("1:1 bonus (SPLIT +125 at ₹0) followed by partial sale reconciles share count and preserves XIRR cashflows", () => {
  const holding = {
    id: "h-techm",
    companyName: "Tech Mahindra Ltd",
    isin: "INE669C01036",
    ticker: "TECHM",
    entityId: "e-ashok",
    quantity: 124,
  };
  const flows = buildHoldingLedgerCashFlows({
    holding,
    portfolioId: "p-direct",
    allowIdentityMatch: true,
    transactions: [
      {
        id: "t-buy",
        portfolioId: "p-direct",
        entityId: "e-ashok",
        appliedHoldingId: "h-techm",
        name: "Tech Mahindra Ltd",
        isin: "INE669C01036",
        ticker: "TECHM",
        action: "BUY",
        quantity: 125,
        price: 1609.2805,
        amount: 201160.06,
        currency: "INR",
        tradeDate: "2026-08-17",
      },
      {
        id: "t-bonus",
        portfolioId: "p-direct",
        entityId: "e-ashok",
        appliedHoldingId: "h-techm",
        name: "Tech Mahindra Ltd",
        isin: "INE669C01036",
        ticker: "TECHM",
        action: "SPLIT",
        quantity: 125,
        price: null,
        amount: 0,
        currency: "INR",
        tradeDate: "2026-11-30",
      },
      {
        id: "t-sell",
        portfolioId: "p-direct",
        entityId: "e-ashok",
        appliedHoldingId: "h-techm",
        name: "Tech Mahindra Ltd",
        isin: "INE669C01036",
        ticker: "TECHM",
        action: "SELL",
        quantity: 126,
        price: 951.15,
        amount: 119725.06,
        currency: "INR",
        tradeDate: "2026-12-11",
      },
    ],
  });
  assert.ok(flows, "XIRR cashflows should build cleanly with a ₹0 SPLIT bonus row");
  assert.deepEqual(
    flows.map((f) => f.amount),
    [-201160.06, 119725.06],
    "only BUY outflow and SELL inflow should appear as cashflows; SPLIT adds shares at ₹0",
  );
});
