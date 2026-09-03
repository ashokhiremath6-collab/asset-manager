import test from "node:test";
import assert from "node:assert/strict";
import { reconcileDbsPreviewGroup } from "./dbs-lrs-preview-reconciliation";

const group: any = {
  groupKey: "equity::Equity", classification: "Equity", section: "Equity",
  holdings: [{ companyName: "Example", accountId: "ACC-1", currency: "USD", quantity: 12, securityCode: "SEC-1", currentValue: 120 }],
};
const transaction: any = {
  canonicalRowId: "row-1", reference: "r", transactionDate: "2025-02-01", valueDate: null,
  action: "BUY", securityCode: "SEC-1", securityName: "Example", quantity: 2, price: 10,
  currency: "USD", signedCashAmount: -20, nativeDebit: 20, nativeCredit: null,
  cashAccount: "ACC-1", rowOrdinal: 1, legKind: "SECURITY", tableSource: "Equity",
  classification: "Equity", linkedEventId: "event", confidence: 1, warnings: [], rawText: null,
};

test("uses the immediate prior parsed statement date within exact classification/account boundary", () => {
  const result = reconcileDbsPreviewGroup({
    group, entityId: "entity-1", reportDate: "2025-02-28", transactions: [transaction],
    snapshots: [
      { id: "old", asOfDate: "2024-12-31", sourceName: "DBS Investment Statement:x" },
      { id: "prior", asOfDate: "2025-01-31", sourceName: "DBS Investment Statement:y" },
      { id: "future", asOfDate: "2025-03-31", sourceName: "DBS Investment Statement:z" },
    ],
    holdings: [
      { snapshotId: "old", accountId: "ACC-1", companyName: "Example", quantity: 7, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } },
      { snapshotId: "prior", accountId: "ACC-1", companyName: "Example", quantity: 10, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } },
      { snapshotId: "future", accountId: "ACC-1", companyName: "Example", quantity: 99, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } },
      { snapshotId: "prior", accountId: "OTHER", companyName: "Example", quantity: 0, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } },
      { snapshotId: "prior", accountId: "ACC-1", companyName: "Example", quantity: 0, rawRowJson: { statementClassification: "Fund", securityCode: "SEC-1" } },
    ],
  });
  assert.equal(result.priorSnapshotId, "prior");
  assert.equal(result.status, "RECONCILED");
});

test("mismatch blocks and no matching predecessor is unavailable rather than zero", () => {
  const mismatch = reconcileDbsPreviewGroup({
    group, entityId: "entity-1", reportDate: "2025-02-28", transactions: [transaction],
    snapshots: [{ id: "prior", asOfDate: "2025-01-31", sourceName: "DBS Investment Statement:x" }],
    holdings: [{ snapshotId: "prior", accountId: "ACC-1", companyName: "Example", quantity: 9, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } }],
  });
  assert.equal(mismatch.status, "MISMATCH");
  const unavailable = reconcileDbsPreviewGroup({
    group, entityId: "entity-1", reportDate: "2025-02-28", transactions: [transaction],
    snapshots: [{ id: "wrong-account", asOfDate: "2025-01-31", sourceName: "DBS Investment Statement:x" }],
    holdings: [{ snapshotId: "wrong-account", accountId: "ACC-2", companyName: "Example", quantity: 10, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } }],
  });
  assert.equal(unavailable.status, "UNAVAILABLE");
  assert.equal(unavailable.requiresAcknowledgment, true);
});

test("cash reconciliation keeps native currencies separate", () => {
  const cashGroup: any = { ...group, groupKey: "cash::Cash", classification: "Cash", section: "Cash", holdings: [{ companyName: "USD Cash", accountId: "ACC-1", currency: "USD", quantity: 1, currentValue: 15 }] };
  const result = reconcileDbsPreviewGroup({
    group: cashGroup, entityId: "entity-1", reportDate: "2025-02-28",
    transactions: [{ ...transaction, action: "DIVIDEND", quantity: 0, signedCashAmount: 5, currency: "USD", classification: "Cash", legKind: "CASH" }],
    snapshots: [{ id: "prior", asOfDate: "2025-01-31", sourceName: "DBS Investment Statement:x" }],
    holdings: [{ snapshotId: "prior", accountId: "ACC-1", companyName: "USD Cash", quantity: 1, currentValue: 10, rawRowJson: { statementClassification: "Cash", nativeCurrentValue: 10, nativeCurrency: "USD" } }],
  });
  assert.equal(result.status, "RECONCILED");
});