// Unit tests for PMS-to-catalog fuzzy matching (bestSeedMatch + helpers).
// Run with: npx tsx --test server/pmsMatch.test.ts
//
// These guard against silent mismatches — the danger being that a wrong pick
// attaches a different scheme's returns to a PMS, showing misleading numbers.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normName,
  tokens,
  tokenScore,
  bestSeedMatch,
  buildSeedNorms,
  MATCH_THRESHOLD,
} from "./pmsMatch";

// A small catalog mirroring the real shape (strategyName + managerName), with a
// deliberately ambiguous multi-strategy firm (two Marcellus schemes).
const seedRaw = [
  { id: "mar-ccp", strategyName: "Consistent Compounders", managerName: "Marcellus Investment Managers" },
  { id: "mar-lcc", strategyName: "Little Champs", managerName: "Marcellus Investment Managers" },
  { id: "smallcase-af", strategyName: "Aggressive Focused", managerName: "SmallCase Capital" },
  { id: "asknet", strategyName: "India Select", managerName: "ASK Investment Managers" },
];
const seeds = buildSeedNorms(seedRaw);

test("normName strips boilerplate and punctuation", () => {
  assert.equal(normName("Marcellus Investment Managers PMS Pvt Ltd"), "marcellus");
  assert.equal(normName("Consistent Compounders - Strategy"), "consistent compounders");
  assert.equal(normName(""), "");
});

test("tokens dedupe and drop <2 char fragments", () => {
  assert.deepEqual(tokens("Little Champs Champs"), ["little", "champs"]);
  // single-letter tokens are dropped
  assert.deepEqual(tokens("A B Consistent"), ["consistent"]);
});

test("tokenScore is relative to the smaller token set", () => {
  // full subset overlap => 1
  assert.equal(tokenScore(["little", "champs"], ["little", "champs", "extra"]), 1);
  // half overlap of the smaller (2-token) set
  assert.equal(tokenScore(["little", "other"], ["little", "champs"]), 0.5);
  assert.equal(tokenScore([], ["x"]), 0);
});

test("exact / substring strategy name => full-confidence match", () => {
  const hit = bestSeedMatch("Consistent Compounders", seeds);
  assert.ok(hit);
  assert.equal(hit.raw.id, "mar-ccp");
  assert.equal(hit.score, 1);
});

test("subset portfolio name matches the correct longer scheme", () => {
  // "Marcellus Little Champs Portfolio" should pick Little Champs, not CCP.
  const hit = bestSeedMatch("Marcellus Little Champs Portfolio", seeds);
  assert.ok(hit);
  assert.equal(hit.raw.id, "mar-lcc");
  assert.ok(hit.score >= MATCH_THRESHOLD);
});

test("strategy-name signal wins over manager-only for a multi-strategy firm", () => {
  // Both Marcellus schemes share the manager; the strategy token must decide.
  const ccp = bestSeedMatch("Marcellus Consistent Compounders", seeds);
  assert.ok(ccp);
  assert.equal(ccp.raw.id, "mar-ccp");

  const lcc = bestSeedMatch("Marcellus Little Champs", seeds);
  assert.ok(lcc);
  assert.equal(lcc.raw.id, "mar-lcc");
});

test("manager-only match is accepted but never confused across strategies", () => {
  // Just the firm name, no strategy token. Manager score (0.85) clears the
  // threshold, so it matches — but it must pick a Marcellus scheme, not another
  // firm's. Both Marcellus schemes tie on manager score; either is acceptable
  // as long as the manager is right (this is the ambiguity the task warns of).
  const hit = bestSeedMatch("Marcellus", seeds);
  assert.ok(hit, "manager-name match should clear the 0.5 threshold");
  assert.equal(hit.raw.managerName, "Marcellus Investment Managers");
});

test("ambiguous manager match does NOT attach a wrong firm's scheme", () => {
  // "ASK" only overlaps the ASK Investment Managers row — must never resolve to
  // Marcellus or SmallCase.
  const hit = bestSeedMatch("ASK India Select", seeds);
  assert.ok(hit);
  assert.equal(hit.raw.id, "asknet");
});

test("clearly-unknown name resolves to null (not force-matched)", () => {
  assert.equal(bestSeedMatch("Zerodha Nifty Bees Long Term", seeds), null);
  assert.equal(bestSeedMatch("Quant Momentum Alpha", seeds), null);
});

test("empty / whitespace portfolio name resolves to null", () => {
  assert.equal(bestSeedMatch("", seeds), null);
  assert.equal(bestSeedMatch("   ", seeds), null);
  // a name made entirely of stripped boilerplate normalises to empty => null
  assert.equal(bestSeedMatch("PMS Portfolio Management Services Ltd", seeds), null);
});

test("no shared tokens stays unmatched", () => {
  // Shares nothing with any catalog strategy/manager => below threshold.
  assert.equal(bestSeedMatch("Global Emerging Opportunities", seeds), null);
});
