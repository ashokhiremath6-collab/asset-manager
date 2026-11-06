import test from "node:test";
import assert from "node:assert/strict";
import { dbsExchangePeer, dbsExchangeReviewError } from "../shared/dbs-exchange-review";
import { normalizeDbsLrsTransactions, reconcileLrsHoldings, economicLrsCashFlows } from "./dbs-lrs-transactions";

test("exchange review binds both printed legs and rejects unmatched or conflicting evidence", () => {
  const base = { legKind: "SECURITY", settlementStatus: "NEEDS_ACTION", rawText: "Securities exchange",
    reference: "123456", transactionDate: "2026-10-05", valueDate: "2026-10-05", currency: "USD", quantity: 62.68618,
    printedAmount: null, nativeDebit: null, nativeCredit: null };
  const out = { ...base, canonicalRowId: "out", securityCode: "GOLD SW(C)", classification: null };
  const incoming = { ...base, canonicalRowId: "in", securityCode: "GOLD SW(USD)", classification: "Alternatives Fund" };
  const decisions = { out: { movement: "EXCHANGE_OUT" }, in: { movement: "EXCHANGE_IN" } };
  assert.equal(dbsExchangePeer(out, [out, incoming]), incoming);
  assert.equal(dbsExchangeReviewError([out, incoming], decisions), null);
  assert.match(dbsExchangeReviewError([out], decisions)!, /both exchange legs/);
  assert.match(dbsExchangeReviewError([out, { ...incoming, currency: "SGD" }], decisions)!, /both exchange legs/);
  assert.match(dbsExchangeReviewError([out, incoming], { out: { movement: "EXCHANGE_IN" }, in: { movement: "EXCHANGE_IN" } })!, /both exchange legs/);
  assert.match(dbsExchangeReviewError([{ ...out, classification: "Equity" }, incoming], decisions)!, /consistent/);
});

test("non-cash exchange reconciles separate security units without generating cash flows", () => {
  const base = { reference: "123456", transactionDate: "2026-10-05", currency: "USD",
    legKind: "SECURITY", settlementStatus: "NONCASH", quantity: 62.68618, amount: null };
  const inputs = [
    { ...base, action: "EXCHANGE_OUT", securityCode: "GOLD SW(C)", securityName: "Old Fund" },
    { ...base, action: "EXCHANGE_IN", securityCode: "GOLD SW(USD)", securityName: "New Fund" },
  ];
  const result = normalizeDbsLrsTransactions(inputs);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(economicLrsCashFlows(result.rows), []);
  assert.ok(reconcileLrsHoldings(
    [{ securityCode: "GOLD SW(C)", securityName: "Old Fund", quantity: 62.68618 }],
    [{ securityCode: "GOLD SW(USD)", securityName: "New Fund", quantity: 62.68618 }], result.rows).reconciled);
  assert.ok(normalizeDbsLrsTransactions([{ ...inputs[0], amount: 100 }]).errors.length);
});
