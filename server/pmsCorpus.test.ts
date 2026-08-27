import test from "node:test";
import assert from "node:assert/strict";
import { computePmsCorpusXirrPct } from "./pms-corpus";

test("PMS top-up produces an XIRR from inception, prior corpus, top-up and current value", () => {
  const result = computePmsCorpusXirrPct({
    priorInvested: 90_000_000,
    purchaseDate: "28-01-26",
    topUpAmount: 30_000_000,
    topUpDate: "2026-08-25",
    currentValue: 150_200_000,
  });
  assert.ok(result != null && Number.isFinite(result));
});

test("PMS top-up preserves the previous stated XIRR when inception data is unavailable", () => {
  assert.equal(computePmsCorpusXirrPct({
    priorInvested: 90_000_000,
    purchaseDate: null,
    topUpAmount: 30_000_000,
    topUpDate: "2026-08-25",
    currentValue: 150_200_000,
    fallbackIrrPct: 7.59,
  }), 7.59);
});