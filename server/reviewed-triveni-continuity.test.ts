import { test } from "node:test";
import assert from "node:assert/strict";
import { restoreReviewedTriveniAllotments, reviewedTriveniSnapshot, TRIVENI_ALLOTMENT_IDS, TRIVENI_CONTINUITY_SNAPSHOT } from "./reviewed-triveni-continuity";
import { selectApplicationPortfolioRows } from "./contract-note-application-sources";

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
