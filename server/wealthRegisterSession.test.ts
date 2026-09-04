import assert from "node:assert/strict";
import test from "node:test";
import {
  matchesWealthReconciliationReceipt,
  storeWealthReconciliationReceipt,
  validateWealthRegisterParseSession,
} from "./wealth-register-session";

const result = {
  isWealthRegister: true as const,
  reportTitle: "Wealth Register Report",
  reportDate: "2026-08-26",
  errors: [],
  groups: [{
    groupKey: "lrs::DBS",
    subcategory: "DBS",
    section: "lrs",
    assetType: "FOREIGN_STOCKS" as const,
    asOfDate: "2026-08-26",
    currency: "USD",
    holdings: [],
  }],
};

test("accepts only a live owner-bound Wealth Register session and canonical keys", () => {
  const session = { tenantId: "tenant-a", userId: "user-a", expiresAt: 200, result };
  const valid = validateWealthRegisterParseSession(session, "tenant-a", "user-a", ["lrs::DBS"], 100);
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.ok && valid.selectedGroupKeys, ["lrs::DBS"]);
  assert.equal(validateWealthRegisterParseSession(session, "tenant-b", "user-a", ["lrs::DBS"], 100).ok, false);
  assert.equal(validateWealthRegisterParseSession(session, "tenant-a", "user-a", ["forged"], 100).ok, false);
  assert.equal(validateWealthRegisterParseSession(session, "tenant-a", "user-a", ["lrs::DBS"], 200).ok, false);
});

test("rejects transaction row ids that were not issued by the bound preview", () => {
  const session: any = {
    tenantId: "tenant-a", userId: "user-a", expiresAt: 2_000,
    result: {
      groups: [{ groupKey: "equity::equity" }],
      transactionEvents: [{ canonicalRowId: "canonical-row-1" }],
    },
  };
  const accepted = validateWealthRegisterParseSession(
    session, "tenant-a", "user-a", ["equity::equity"], 1_000, ["canonical-row-1"],
  );
  assert.equal(accepted.ok, true);
  const tampered = validateWealthRegisterParseSession(
    session, "tenant-a", "user-a", ["equity::equity"], 1_000, ["invented-row"],
  );
  assert.equal(tampered.ok, false);
});

test("requires a server-issued receipt bound to the rechecked selection fingerprint", () => {
  const session: any = { tenantId: "tenant-a", userId: "user-a", expiresAt: 2_000, result };
  storeWealthReconciliationReceipt(session, "groups:a|transactions:one|entity:entity-a", "opaque-server-random-receipt");
  assert.equal(matchesWealthReconciliationReceipt(
    session, "opaque-server-random-receipt", "groups:a|transactions:one|entity:entity-a",
  ), true);
  // A deterministic/computed fingerprint is not itself a receipt.
  assert.equal(matchesWealthReconciliationReceipt(
    session, "groups:a|transactions:one|entity:entity-a", "groups:a|transactions:one|entity:entity-a",
  ), false);
  assert.equal(matchesWealthReconciliationReceipt(
    session, "opaque-server-random-receipt", "groups:a|transactions:two|entity:entity-a",
  ), false);
  assert.equal(matchesWealthReconciliationReceipt(
    session, "opaque-server-random-receipt", "groups:a|transactions:one|entity:entity-b",
  ), false);
});