import { test } from "node:test";
import assert from "node:assert/strict";
import { restoreReviewedTriveniAllotments, restoreReviewedTriveniSnapshotEntries, reviewedTriveniSnapshot, TRIVENI_ALLOTMENT_IDS, TRIVENI_RETAINED_IDS, TRIVENI_CONTINUITY_SNAPSHOT } from "./reviewed-triveni-continuity";
import { selectApplicationPortfolioRows } from "./contract-note-application-sources";

test("restoring allotments also retains the saved predecessor cost split, not the pre-action cost", () => {
  const buy = { id: "d71247ce-6a53-4a38-b51a-f318b3ef1a16",
    snapshotId: TRIVENI_CONTINUITY_SNAPSHOT, isin: "INE2WKE01011", quantity: 11000,
    purchaseValue: 5888970.53, currentValue: 5346000 };
  const copy = { id: "296d7d5d-fae3-4989-a3e3-dfb994dc6ece",
    snapshotId: TRIVENI_CONTINUITY_SNAPSHOT, entityId: "owner", currency: "INR",
    isin: "INE256C01024", quantity: 60300, purchaseValue: 25414752, avgCost: 421.47,
    currentValue: 60300 * 234.54 };
  const evidence = { ...copy, id: TRIVENI_RETAINED_IDS[0], snapshotId: "approved-source",
    purchaseValue: 15203933.256333873, avgCost: 15203933.256333873 / 60300,
    rawRowJson: { mergerEventId: "approved-event", mergerValuationDate: "2026-10-12" } };
  const originals = JSON.stringify({ buy, copy, evidence });
  const corrected = restoreReviewedTriveniAllotments([buy, copy], [evidence]);
  assert.equal(corrected[1].purchaseValue, evidence.purchaseValue);
  assert.equal(corrected[1].avgCost, evidence.avgCost);
  assert.equal(corrected[1].currentValue, copy.currentValue);
  assert.deepEqual(corrected[0], buy);
  assert.deepEqual(restoreReviewedTriveniAllotments(corrected, [evidence]), corrected);
  assert.equal(JSON.stringify({ buy, copy, evidence }), originals, "source records stay immutable");
  for (const changed of [
    { ...evidence, entityId: "different-owner" }, { ...evidence, quantity: 60301 },
    { ...evidence, isin: "INE2WKE01011" }, { ...evidence, rawRowJson: {} },
  ]) assert.deepEqual(restoreReviewedTriveniAllotments([buy, copy], [changed]), [buy, copy]);
  assert.deepEqual(restoreReviewedTriveniAllotments(
    [buy, { ...copy, snapshotId: "later-statement" }], [evidence]), [buy, { ...copy, snapshotId: "later-statement" }]);
});

test("all three exact retained-row copies recover their costs, including legacy rows without an ISIN", () => {
  const buy = { id: "d71247ce-6a53-4a38-b51a-f318b3ef1a16",
    snapshotId: TRIVENI_CONTINUITY_SNAPSHOT, isin: "INE2WKE01011", quantity: 11000 };
  const copies = [
    "296d7d5d-fae3-4989-a3e3-dfb994dc6ece",
    "5cd7a040-3b25-421a-ab69-08484a37da42",
    "24fa5a26-b2df-4faa-adc1-65595ad00c0e",
  ].map((id, index) => ({
    id, snapshotId: TRIVENI_CONTINUITY_SNAPSHOT, entityId: `owner-${index}`,
    isin: index === 2 ? "INE256C01024" : "", quantity: [60300, 24900, 2600][index],
    purchaseValue: 1000 + index, avgCost: 10, currentValue: 5000 + index,
  }));
  const originals = copies.map((copy, index) => ({
    ...copy, id: TRIVENI_RETAINED_IDS[index], snapshotId: "saved-demerger-snapshot",
    purchaseValue: 700 + index, avgCost: 7, rawRowJson: { mergerEventId: `event-${index}` },
  }));
  const result = restoreReviewedTriveniAllotments([buy, ...copies], originals);
  assert.deepEqual(result.slice(1).map(row => row.purchaseValue), [700, 701, 702]);
  assert.deepEqual(result.slice(1).map(row => row.currentValue), [5000, 5001, 5002]);
  assert.deepEqual(result[0], buy);
});

test("new 11,000 share purchase retains all three separate, evidenced allotments once", () => {
  const buy = { id: "d71247ce-6a53-4a38-b51a-f318b3ef1a16",
    snapshotId: TRIVENI_CONTINUITY_SNAPSHOT, isin: "INE2WKE01011", quantity: 11000 };
  const originals = TRIVENI_ALLOTMENT_IDS.map((id, i) => ({
    id, snapshotId: "original", isin: "INE2WKE01011",
    quantity: [20100, 8300, 7533][i], rawRowJson: { mergerEventId: `event-${i}` },
  }));
  const restored = restoreReviewedTriveniAllotments([buy], originals);
  assert.equal(restored.length, 4);
  assert.equal(restored.reduce((sum, row) => sum + row.quantity, 0), 46933);
  assert.deepEqual(restored[0], buy);
  assert.deepEqual(restoreReviewedTriveniAllotments(restored, originals), restored);
  assert.equal(restoreReviewedTriveniAllotments([{ ...buy, snapshotId: "later-sale" }], originals).length, 1);
  assert.equal(restoreReviewedTriveniAllotments([buy], originals.map(row => ({ ...row, rawRowJson: {} }))).length, 1);
});

test("headline includes exactly the restored row values and cannot double-add", () => {
  const source = { id: TRIVENI_CONTINUITY_SNAPSHOT, totalValue: 927203052.45696 };
  const result = reviewedTriveniSnapshot(source);
  assert.equal(result.totalValue - source.totalValue, 23349263.399999976);
  assert.deepEqual(reviewedTriveniSnapshot(result), result);
});

test("bulk continuity stays inside the supplied book and preserves originals and later statements", () => {
  const buy = { id: "d71247ce-6a53-4a38-b51a-f318b3ef1a16",
    snapshotId: TRIVENI_CONTINUITY_SNAPSHOT, isin: "INE2WKE01011", quantity: 11000 };
  const evidence = TRIVENI_ALLOTMENT_IDS.map((id, i) => ({
    id, snapshotId: "source", isin: "INE2WKE01011", quantity: [20100, 8300, 7533][i],
    rawRowJson: { mergerEventId: `event-${i}` },
  }));
  const entries = [
    { latest: { id: "source", totalValue: 23349263.4 }, holdings: evidence },
    { latest: { id: TRIVENI_CONTINUITY_SNAPSHOT, totalValue: 927203052.45696 }, holdings: [buy] },
    { latest: { id: "later", totalValue: 0 }, holdings: [] },
  ];
  const original = JSON.stringify(entries);
  const restored = restoreReviewedTriveniSnapshotEntries(entries);
  assert.equal(restored[1].holdings.reduce((sum, row) => sum + row.quantity, 0), 46933);
  assert.equal(restored[1].holdings.filter(row => row.id === buy.id).length, 1);
  assert.deepEqual(restored[2], entries[2], "later statement stays empty");
  assert.deepEqual(restoreReviewedTriveniSnapshotEntries(restored), restored, "repeat reads cannot add shares twice");
  assert.deepEqual(restoreReviewedTriveniSnapshotEntries([entries[1]])[0].holdings, [buy],
    "no cross-book evidence lookup");
  assert.equal(JSON.stringify(entries), original);
});

test("historical upload cannot replace a newer dated book or erase its allotments", () => {
  const current = { id: "current", asOfDate: "2026-09-15", createdAt: new Date("2026-09-17") };
  const backfill = { id: "backfill", asOfDate: "2026-07-29", createdAt: new Date("2026-09-30") };
  const rows = [
    { snapshot: backfill, holding: { id: "old-parent", entityId: "owner" } },
    { snapshot: current, holding: { id: "parent", entityId: "owner" } },
    { snapshot: current, holding: { id: "allotted", entityId: "owner" } },
    { snapshot: backfill, holding: { id: "other-owner", entityId: "other" } },
  ];
  assert.deepEqual(selectApplicationPortfolioRows(rows).map(row => row.id), ["parent", "allotted", "other-owner"]);
});
