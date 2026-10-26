import { test } from "node:test";
import assert from "node:assert/strict";
import { currentPrivateInvestmentValue, currentPrivateEquityValue, currentRealEstateValue,
  resolveRealEstateOwners } from "@shared/current-asset-policy";

test("section and aggregate policy retains remaining positions, explicit zero and negative values", () => {
  assert.equal(currentPrivateInvestmentValue({ status: "Partially Exited", currentValuation: 31 }), 31);
  assert.equal(currentPrivateInvestmentValue({ status: "Exited", currentValuation: 99999 }), 0);
  assert.equal(currentPrivateEquityValue({ status: "Partially Realized", nav: 37 }), 37);
  assert.equal(currentPrivateEquityValue({ status: "Fully Realized", nav: 99999 }), 0);
  assert.equal(currentRealEstateValue({ status: "Sold", currentValue: 99999 }), 0);
  assert.equal(currentRealEstateValue({ status: "Owned", currentValue: 0 }), 0);
  assert.equal(currentPrivateInvestmentValue({ status: "Active", currentValuation: -10 }), -10);
});

test("legacy property owners resolve uniquely, respect explicit ownership and never mutate evidence", () => {
  const entities = [{ id: "a", name: "Owner A" }, { id: "b", name: "Owner B" }];
  const rows = [
    { entityId: null, ownership: " owner b " },
    { entityId: "a", ownership: "Owner B" },
    { entityId: null, ownership: "Owner" },
  ];
  const original = JSON.stringify(rows);
  assert.deepEqual(resolveRealEstateOwners(rows, entities).map(row => row.entityId), ["b", "a", null]);
  assert.equal(JSON.stringify(rows), original);
  assert.equal(resolveRealEstateOwners([rows[0]], [...entities, { id: "c", name: "OWNER B" }])[0].entityId, null);
});
