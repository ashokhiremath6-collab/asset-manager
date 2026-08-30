import test from "node:test";
import assert from "node:assert/strict";
import {
  compareDirectEquityCheckpoint,
  DIRECT_EQUITY_BASELINE,
  DIRECT_EQUITY_CHECKPOINT,
  selectProspectiveDirectEquityEvidence,
} from "./direct-equity-reconciliation";

const holding = (quantity: number, extras: Record<string, unknown> = {}) => ({
  companyName: "Alpha Ltd", isin: "INE000A01001", entityId: "owner-1", quantity, ...extras,
});

test("compares a checkpoint to baseline plus only dated accepted trades", () => {
  const result = compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "2024-03-31",
    checkpointDate: "2024-06-30",
    baselineHoldings: [holding(10)],
    checkpointHoldings: [holding(13, { marketPrice: 100, currentValue: 1300 })],
    trades: [
      { action: "BUY", name: "Alpha", isin: "INE000A01001", entityId: "owner-1", quantity: 3, tradeDate: "2024-04-10" },
      { action: "BUY", name: "Alpha", isin: "INE000A01001", entityId: "owner-1", quantity: 8, tradeDate: "2024-07-01" },
      { action: "SELL", name: "Alpha", isin: "INE000A01001", entityId: "owner-1", quantity: 2, tradeDate: "2024-05-01", needsReview: true },
    ],
  });
  assert.equal(result.status, "RECONCILED");
  assert.equal(result.acceptedTradeCount, 1);
  assert.deepEqual(result.discrepancies, []);
});

test("recovers a protected baseline when legacy trades mutated its holdings", () => {
  const result = compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "2024-03-31",
    checkpointDate: "2024-04-30",
    baselineHoldings: [holding(12)],
    checkpointHoldings: [holding(12)],
    trades: [{
      id: "trade-1", action: "BUY", name: "Alpha", isin: "INE000A01001",
      entityId: "owner-1", quantity: 2, tradeDate: "2024-04-10", appliedSnapshotId: "base",
    }],
  });
  assert.equal(result.status, "RECONCILED");
  assert.deepEqual(result.discrepancies, []);
});

test("uses a uniquely evidenced ticker-to-ISIN bridge without name guessing", () => {
  const result = compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "2024-03-31",
    checkpointDate: "2024-04-30",
    baselineHoldings: [holding(10, { ticker: "ALPHA" })],
    checkpointHoldings: [holding(11, { ticker: "ALPHA" })],
    trades: [{
      action: "BUY", name: "Different broker spelling", ticker: "ALPHA",
      entityId: "owner-1", quantity: 1, tradeDate: "2024-04-10",
    }],
  });
  assert.equal(result.status, "RECONCILED");
});

test("reports quantity and safely priced valuation differences separately", () => {
  const result = compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "31-Mar-2024",
    checkpointDate: "30-Apr-2024",
    baselineHoldings: [holding(10)],
    checkpointHoldings: [holding(9, { marketPrice: 50, currentValue: 450 })],
    trades: [],
  });
  assert.equal(result.status, "DISCREPANCIES");
  assert.equal(result.discrepancies[0].quantityDifference, -1);
  assert.equal(result.valuationDifferences[0].valueDifference, -50);
});

test("retains hydrated owner names and reports missing ownership separately from security identity", () => {
  const hydrated = compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "2024-03-31",
    checkpointDate: "2024-04-30",
    baselineHoldings: [holding(10, { entityName: "Ashok Hiremath" })],
    checkpointHoldings: [holding(9, { entityName: "Ashok Hiremath" })],
    trades: [],
  });
  assert.equal(hydrated.discrepancies[0].entityId, "owner-1");
  assert.equal(hydrated.discrepancies[0].entityName, "Ashok Hiremath");
  assert.deepEqual(hydrated.unresolvedOwnership, []);

  const missingOwner = compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "2024-03-31",
    checkpointDate: "2024-04-30",
    baselineHoldings: [{ id: "baseline-holding", companyName: "Alpha", isin: "INE000A01001", quantity: 10 }],
    checkpointHoldings: [{ id: "checkpoint-holding", companyName: "Alpha", isin: "INE000A01001", quantity: 10 }],
    trades: [],
  });
  assert.equal(missingOwner.unresolvedEvidence.length, 0);
  assert.equal(missingOwner.unresolvedOwnership.length, 2);
});

test("ownership warnings include only trades consumed by the comparison", () => {
  const baselineHoldings = [holding(11, { id: "baseline-holding" })];
  const checkpointHoldings = [holding(11, { id: "checkpoint-holding" })];
  const trades = [
    {
      id: "historical-trade", action: "BUY", name: "Alpha", isin: "INE000A01001",
      entityId: null, quantity: 5, tradeDate: "2024-03-01",
    },
    {
      id: "historical-trade", action: "BUY", name: "Alpha duplicate", isin: "INE000A01001",
      entityId: null, quantity: 5, tradeDate: "2024-03-01",
    },
    {
      id: "accepted-trade", action: "BUY", name: "Alpha", isin: "INE000A01001",
      entityId: null, quantity: 1, tradeDate: "2024-04-10", appliedSnapshotId: "base",
    },
  ];
  const sourceRowsBefore = structuredClone({ baselineHoldings, checkpointHoldings, trades });

  const result = compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "2024-03-31",
    checkpointDate: "2024-04-30",
    baselineHoldings,
    checkpointHoldings,
    trades,
    fallbackEntityId: "owner-1",
  });

  assert.equal(result.status, "RECONCILED");
  assert.deepEqual(result.unresolvedOwnership, [{
    id: "accepted-trade",
    name: "Alpha",
    kind: "TRADE",
  }]);
  assert.deepEqual({ baselineHoldings, checkpointHoldings, trades }, sourceRowsBefore);
});

test("a valuation difference is a discrepancy even when quantities reconcile", () => {
  const result = compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "2024-03-31",
    checkpointDate: "2024-04-30",
    baselineHoldings: [holding(10)],
    checkpointHoldings: [holding(10, { marketPrice: 50, currentValue: 450 })],
    trades: [],
  });
  assert.equal(result.status, "DISCREPANCIES");
  assert.deepEqual(result.discrepancies, []);
  assert.equal(result.valuationDifferences[0].valueDifference, -50);
});

test("does not reconcile Direct Equity rows by normalized company name", () => {
  const result = compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "2024-03-31",
    checkpointDate: "2024-04-30",
    baselineHoldings: [{ companyName: "Alpha Limited", entityId: "owner-1", quantity: 10 }],
    checkpointHoldings: [{ companyName: "ALPHA LTD", entityId: "owner-1", quantity: 10 }],
    trades: [],
  });
  assert.equal(result.status, "EVIDENCE_NEEDED");
  assert.equal(result.unresolvedEvidence.length, 2);
});

test("rejects comparisons without an explicit earlier baseline date", () => {
  assert.throws(() => compareDirectEquityCheckpoint({
    baselineSnapshotId: "base",
    baselineDate: "not-a-date",
    checkpointDate: "2024-04-30",
    baselineHoldings: [],
    checkpointHoldings: [],
    trades: [],
  }), /explicit checkpoint/);
});

test("legacy snapshots never become prospective checkpoints", () => {
  const legacy = [
    { id: "old", asOfDate: "2024-03-31", sourceName: "Legacy statement", evidenceKind: null },
    { id: "new", asOfDate: "2024-04-30", sourceName: "Legacy statement", evidenceKind: null },
  ];
  assert.equal(selectProspectiveDirectEquityEvidence(legacy), null);
});

test("keeps the pre-cutover statement as baseline across explicit checkpoints", () => {
  const snapshots = [
    { id: "baseline", asOfDate: "2024-03-31", sourceName: "Legacy statement", evidenceKind: DIRECT_EQUITY_BASELINE },
    { id: "checkpoint-1", asOfDate: "2024-04-30", sourceName: "Checkpoint", evidenceKind: DIRECT_EQUITY_CHECKPOINT },
    { id: "checkpoint-2", asOfDate: "2024-05-31", sourceName: "Checkpoint", evidenceKind: DIRECT_EQUITY_CHECKPOINT },
  ];
  const selected = selectProspectiveDirectEquityEvidence(snapshots);
  assert.equal(selected?.baseline.id, "baseline");
  assert.equal(selected?.checkpoint.id, "checkpoint-2");
  assert.equal(
    selectProspectiveDirectEquityEvidence(snapshots, "baseline"),
    null,
  );
});

test("later untagged and backdated checkpoint snapshots cannot move the marked baseline", () => {
  const snapshots = [
    { id: "baseline", asOfDate: "2024-03-31", evidenceKind: DIRECT_EQUITY_BASELINE },
    { id: "untagged", asOfDate: "2024-04-15", evidenceKind: null },
    { id: "backdated-checkpoint", asOfDate: "2024-04-01", evidenceKind: DIRECT_EQUITY_CHECKPOINT },
    { id: "latest-checkpoint", asOfDate: "2024-05-31", evidenceKind: DIRECT_EQUITY_CHECKPOINT },
  ];
  const selected = selectProspectiveDirectEquityEvidence(snapshots);
  assert.equal(selected?.baseline.id, "baseline");
  assert.equal(selected?.baselineDate, "2024-03-31");
  assert.equal(selected?.checkpoint.id, "latest-checkpoint");
});