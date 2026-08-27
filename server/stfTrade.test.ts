import assert from "node:assert/strict";
import test from "node:test";
import { stfTradeIdentityLockKey } from "./stf-trade";

test("ID-based and name-based trades for the same STF position share one lock", () => {
  const byHolding = stfTradeIdentityLockKey({
    tenantId: "tenant-1",
    holding: { name: "Liquid Fund A", entityName: "Family Member" },
  });
  const byIdentity = stfTradeIdentityLockKey({
    tenantId: "tenant-1",
    requestedName: " liquid fund a ",
    requestedEntityName: "FAMILY MEMBER",
  });

  assert.equal(byHolding, byIdentity);
});

test("different owners do not serialize unrelated STF positions", () => {
  const first = stfTradeIdentityLockKey({
    tenantId: "tenant-1",
    requestedName: "Liquid Fund A",
    requestedEntityName: "Owner One",
  });
  const second = stfTradeIdentityLockKey({
    tenantId: "tenant-1",
    requestedName: "Liquid Fund A",
    requestedEntityName: "Owner Two",
  });

  assert.notEqual(first, second);
});