import test from "node:test";
import assert from "node:assert/strict";
import { insertPmsCashFlowSchema, insertTradeTransactionSchema } from "./schema";

const trade = {
  tenantId: "test-tenant", name: "Test security", action: "BUY",
  quantity: 10, tradeDate: "2026-01-01",
};

test("trade evidence validates its declared shape without losing extra reconciliation provenance", () => {
  const evidence = {
    matchedTransactionIds: ["prior-row"],
    manualQuantity: 10,
    reason: "Reviewed",
    sourceEvidence: { page: 2, parser: "test" },
  };
  const parsed = insertTradeTransactionSchema.parse({
    ...trade,
    rawIdentifiers: { isin: "TEST00000001", order: 12, missing: null },
    reviewReasons: ["Review identifier"],
    reconciliationJson: evidence,
    id: "client-supplied-id",
    createdAt: new Date(),
  });
  assert.deepEqual(parsed.reconciliationJson, evidence);
  assert.deepEqual(parsed.rawIdentifiers, { isin: "TEST00000001", order: 12, missing: null });
  assert.deepEqual(parsed.reviewReasons, ["Review identifier"]);
  assert.equal("id" in parsed, false);
  assert.equal("createdAt" in parsed, false);
});

test("trade evidence rejects scalar JSON where records or lists are required", () => {
  for (const invalid of [
    { rawIdentifiers: "not a record" },
    { rawIdentifiers: { isin: true } },
    { reviewReasons: "not a list" },
    { reviewReasons: [123] },
    { reconciliationJson: [] },
    { reconciliationJson: { matchedTransactionIds: "not a list" } },
  ]) {
    assert.equal(insertTradeTransactionSchema.safeParse({ ...trade, ...invalid }).success, false);
  }
  assert.equal(insertTradeTransactionSchema.safeParse({
    ...trade, rawIdentifiers: null, reviewReasons: null, reconciliationJson: null,
  }).success, true);
});

test("PMS evidence retains nested metadata and rejects non-record metadata", () => {
  const flow = { portfolioId: "test-portfolio", date: "2026-01-01", type: "INFLOW", amount: 100 };
  const metadata = { statement: { page: 2 }, reviewed: true, amount: 100 };
  assert.deepEqual(insertPmsCashFlowSchema.parse({ ...flow, evidenceMetadata: metadata }).evidenceMetadata, metadata);
  assert.equal(insertPmsCashFlowSchema.safeParse({ ...flow, evidenceMetadata: "not a record" }).success, false);
  assert.equal(insertPmsCashFlowSchema.safeParse({ ...flow, evidenceMetadata: null }).success, true);
});