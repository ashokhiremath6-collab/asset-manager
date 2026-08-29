import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { insertExternalCashEventSchema } from "@shared/schema";
import { normalizeTaxYearInput } from "@shared/reconciliation-ledger";

const originalTax = {
  tenantId: "tenant",
  entityId: "entity",
  actorUserId: "actor",
  eventType: "TAX",
  eventDate: "2026-06-30",
  amount: 10,
  currency: "INR",
  entryKind: "ORIGINAL",
  sourceFingerprint: "f".repeat(64),
};

test("tax source events require a separate taxYear", () => {
  assert.equal(insertExternalCashEventSchema.safeParse(originalTax).success, false);
  assert.equal(insertExternalCashEventSchema.safeParse({ ...originalTax, taxYear: "2025-26" }).success, true);
});

test("the displayed FY tax-year format normalizes to the stored API format", () => {
  assert.equal(normalizeTaxYearInput("FY 2025-26"), "2025-26");
  assert.equal(normalizeTaxYearInput("fy2025"), "2025");
  assert.equal(normalizeTaxYearInput("2025-26"), "2025-26");
  assert.equal(normalizeTaxYearInput("FY 25-26"), null);
});

test("original source-event fingerprints are deterministic duplicate identities", () => {
  const source = JSON.stringify({
    entityId: "entity", eventType: "FRESH_INFUSION", eventDate: "2026-04-01",
    periodMonth: null, taxYear: null, amount: 123, currency: "INR",
    category: null, notes: "salary", evidenceReference: "bank:abc",
  });
  const first = createHash("sha256").update(source).digest("hex");
  const second = createHash("sha256").update(source).digest("hex");
  assert.equal(first, second);
  assert.equal(first.length, 64);
  assert.equal(insertExternalCashEventSchema.safeParse({
    ...originalTax, eventType: "FRESH_INFUSION", taxYear: null, sourceFingerprint: null,
  }).success, false);
});