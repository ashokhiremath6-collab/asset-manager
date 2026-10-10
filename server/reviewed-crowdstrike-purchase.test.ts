import test from "node:test";
import assert from "node:assert/strict";
import { reviewedCrowdstrikePurchase } from "./reviewed-crowdstrike-purchase";
import { computeLiveHoldingMetrics } from "./live-holding-metrics";

test("CrowdStrike's confirmed date and dollar unit price are confined to the reviewed position", () => {
  const tenant = "e873be72-912d-4be9-adb8-79667d3b0c55";
  const holding = {
    id: "6d93156a-4d98-49b4-baf3-2311cfd1e338",
    entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
    accountId: "S-392549-0", rawRowJson: { ISIN: "US22788C1053", investmentCurrency: "USD" },
    quantity: 10, currentValue: 2750, purchaseDate: null,
  };
  const before = structuredClone(holding);
  const basis = reviewedCrowdstrikePurchase(tenant, holding)!;
  assert.deepEqual(basis, { purchaseDate: "2023-02-22", nativeAvgCost: 243 });
  const metrics = computeLiveHoldingMetrics({
    quantity: holding.quantity, livePrice: 275, purchaseValue: basis.nativeAvgCost * holding.quantity,
    purchaseDate: basis.purchaseDate, terminalDate: "2026-10-09",
  });
  assert.equal(metrics.currentValue, 2750);
  assert.equal(metrics.gainValue, 320);
  assert(metrics.irr! > 3 && metrics.irr! < 4);
  assert.deepEqual(holding, before);
  assert.equal(reviewedCrowdstrikePurchase("other", holding), null);
  assert.equal(reviewedCrowdstrikePurchase(tenant, { ...holding, entityId: "other" }), null);
  assert.equal(reviewedCrowdstrikePurchase(tenant, { ...holding, accountId: "other" }), null);
  assert.equal(reviewedCrowdstrikePurchase(tenant, { ...holding, id: "other" }), null);
});
