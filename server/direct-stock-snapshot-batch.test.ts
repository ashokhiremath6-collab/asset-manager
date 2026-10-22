import assert from "node:assert/strict";
import test from "node:test";
import { loadDirectStockSnapshotBatch } from "./direct-stock-snapshot-batch";
import { TRIVENI_CONTINUITY_SNAPSHOT, TRIVENI_ALLOTMENT_IDS, TRIVENI_RETAINED_IDS } from "./reviewed-triveni-continuity";

function mock(rows: any[]) {
  const q: any = { select: () => q, from: () => q, innerJoin: () => q,
    leftJoin: () => q, where: () => q, orderBy: async () => rows };
  return q;
}
const snapshot = (id: string, portfolioId = "book") => ({ id, portfolioId, asOfDate: "2026-10-21" });
const newSnapshot = snapshot(TRIVENI_CONTINUITY_SNAPSHOT);
const oldSnapshot = snapshot("approved-prior-snapshot");
const buy = { id: "d71247ce-6a53-4a38-b51a-f318b3ef1a16", snapshotId: newSnapshot.id,
  isin: "INE2WKE01011", quantity: 11000, currentValue: 100, entityId: "owner", currency: "INR" };
const retained = { id: "296d7d5d-fae3-4989-a3e3-dfb994dc6ece", snapshotId: newSnapshot.id,
  quantity: 60300, purchaseValue: 1000, currentValue: 900, entityId: "owner", currency: "INR" };
const evidence = [
  { ...retained, id: TRIVENI_RETAINED_IDS[0], snapshotId: oldSnapshot.id, purchaseValue: 500,
    rawRowJson: { mergerEventId: "reviewed-event" } },
  ...TRIVENI_ALLOTMENT_IDS.map((id, i) => ({ ...buy, id, snapshotId: oldSnapshot.id,
    quantity: [20100, 8300, 7533][i], rawRowJson: { mergerEventId: `event-${i}` } })),
];

test("bulk history reader recovers the same lots and retained cost as the holdings reader", async () => {
  const records = [
    ...[buy, retained].map(holding => ({ snapshot: newSnapshot, holding })),
    ...evidence.map(holding => ({ snapshot: oldSnapshot, holding })),
  ];
  const originals = structuredClone(records);
  const batch = await loadDirectStockSnapshotBatch(mock(records), "tenant", ["book"]);
  const current = batch.get("book")![0].holdings;
  assert.equal(current.length, 5);
  assert.equal(current.find(h => h.id === retained.id)?.purchaseValue, 500);
  assert.equal(current.find(h => h.id === retained.id)?.currentValue, 900);
  assert.deepEqual(current.find(h => h.id === buy.id), buy);
  assert.deepEqual(current.filter(h => TRIVENI_ALLOTMENT_IDS.includes(h.id)).map(h => h.quantity), [20100, 8300, 7533]);
  assert.deepEqual(records, originals);
});

test("recovery never takes missing allotments from a different portfolio's evidence", async () => {
  const records = [
    { snapshot: newSnapshot, holding: buy },
    ...evidence.map(holding => ({ snapshot: snapshot(oldSnapshot.id, "other-book"), holding })),
  ];
  const batch = await loadDirectStockSnapshotBatch(mock(records), "tenant", ["book", "other-book"]);
  assert.equal(batch.get("book")![0].holdings.length, 1);
});
