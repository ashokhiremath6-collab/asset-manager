import test from "node:test";
import assert from "node:assert/strict";
import { buildRealEstateHistory } from "./real-estate-dated-history";
import { estimatedDashboardBridgeInput } from "./estimated-dashboard-bridge";
import { buildDatedInrBridge } from "./dated-inr-bridge";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";

const from = "2026-04-01", to = "2026-09-30", today = "2026-10-15";
const base = () => buildRealEstateHistory({
  from, to, today, bridgeAsOf: true, properties: [{
    id: "property", propertyName: "Synthetic property", entityId: "owner",
    currentValue: 1_000_000, purchaseDate: "2020-01-01", status: "Owned",
  }], cashFlows: [], valuations: [], improvements: [],
  ownerNames: new Map([["owner", "Synthetic owner"]]),
}).investments[0];
const report = (investments: DashboardBridgeInput["investments"]): DashboardBridgeInput => ({
  startDate: from, openingDate: from, endDate: to, investments,
  assetClasses: [], totals: [], excludedAssetClasses: [], warnings: [],
});
const noFx = async () => { throw new Error("INR fixture must not use FX"); };

test("bridge applies approved unchanged-value policy across register classes without mutating history", async () => {
  const classes = ["REAL_ESTATE", "PRIVATE_INVESTMENT", "PRIVATE_EQUITY", "FIXED_INCOME",
    "INSURANCE_INVESTMENT", "PROMOTER", "IIFL", "ALTERNATIVES"];
  const input = report(classes.map((assetClass, i) => ({
    ...base(), key: `position-${i}`, accountId: `account-${i}`, assetClass,
  })));
  const original = JSON.stringify(input);
  const projected = estimatedDashboardBridgeInput(input, new Map([["account-7", "Jewellery"]]));
  const sheet = await buildDatedInrBridge(projected, noFx);
  assert.equal(sheet.classes.length, classes.length);
  assert.equal(sheet.total.startValue, 8_000_000);
  assert.equal(sheet.total.endValue, 8_000_000);
  assert.equal(sheet.total.change, 0); assert.equal(sheet.total.complete, true);
  assert.ok(projected.investments.every(row => row.valuationEstimated && row.irrPct === null));
  assert.ok(projected.investments.every(row => row.reasons.some(reason => reason.includes("unchanged-value assumption"))));
  assert.ok(sheet.classes.some(row => row.assetClass === "IIFL"));
  assert.ok(sheet.classes.some(row => row.assetClass === "PROMOTER"));
  assert.ok(sheet.classes.some(row => row.assetClass === "Alternatives — Jewellery"));
  assert.ok(!sheet.classes.some(row => row.assetClass === "ALTERNATIVES"));
  assert.equal(JSON.stringify(input), original);
});

test("dated boundaries and independent statement/bank marks take precedence over fallback values", async () => {
  const dated = { ...base(), startValue: 700_000, endValue: 900_000,
    startValuationDate: "2026-03-31", endValuationDate: "2026-09-30",
    boundaryValuesIndependent: true };
  const bank = { ...dated, key: "bank", assetClass: "BANK_CASH", registerEstimate: undefined,
    startValue: 200_000, endValue: 300_000 };
  const pms = { ...dated, key: "pms", assetClass: "PMS", registerEstimate: undefined,
    startValuationDate: "2026-04-06", endValuationDate: "2026-09-30" };
  const sheet = await buildDatedInrBridge(estimatedDashboardBridgeInput(report([dated, bank, pms]), new Map()), noFx);
  assert.equal(sheet.total.startValue, 1_600_000);
  assert.equal(sheet.total.endValue, 2_100_000);
  assert.equal(sheet.total.change, 500_000);
});

test("unsupported valuations, excluded classes and missing FX remain unavailable, not manufactured zeroes", async () => {
  const unknown = { ...base(), registerEstimate: undefined,
    startValue: null, endValue: null, startValuationDate: null, endValuationDate: null };
  const input = report([unknown]);
  input.excludedAssetClasses = [{ assetClass: "IIFL", reason: "Unresolved ownership" }];
  const sheet = await buildDatedInrBridge(estimatedDashboardBridgeInput(input, new Map()), noFx);
  assert.equal(sheet.total.complete, false); assert.equal(sheet.total.change, null);
  assert.equal(sheet.total.startValue, null); assert.equal(sheet.total.endValue, null);
  const foreign = estimatedDashboardBridgeInput(report([{ ...base(), currency: "USD" }]), new Map());
  const fxMissing = await buildDatedInrBridge(foreign, async () => ({
    status: "unavailable", date: null, rateToInr: null,
  }) as any);
  assert.equal(fxMissing.total.endValue, null); assert.equal(fxMissing.total.change, null);
});
