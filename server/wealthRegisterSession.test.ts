import assert from "node:assert/strict";
import test from "node:test";
import { validateWealthRegisterParseSession } from "./wealth-register-session";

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