import assert from "node:assert/strict";
import { test } from "node:test";
import { planPmsAlternativesMove, PmsMoveError } from "./pms-alternatives-move";
import { alternativePortfolioGroups } from "@shared/alternative-portfolio-groups";

const portfolio = (id: string, extra = {}) => ({
  id, tenantId: "tenant", name: "Example AIF", type: "PMS", entityId: "owner",
  currency: "INR", category: "Growth", purchaseDate: "2024-01-01", ...extra,
});
const marks = [
  { id: "s1", portfolioId: "old", asOfDate: "2026-09-30", totalValue: 110, createdAt: "2026-10-01" },
  { id: "s2", portfolioId: "new", asOfDate: "2026-10-31", totalValue: 125, createdAt: "2026-11-01" },
];
test("move review includes the whole owner/currency group and all original histories unchanged", () => {
  const all = [portfolio("old"), portfolio("new"), portfolio("other-owner", { entityId: "other" }),
    portfolio("usd", { currency: "USD" })];
  const flows = [
    { id: "original", portfolioId: "old", amount: 100, entryKind: "ORIGINAL" },
    { id: "corrected", portfolioId: "new", amount: 105, entryKind: "CORRECTION", supersedesId: "original" },
    { id: "reversed", portfolioId: "new", amount: 105, entryKind: "REVERSAL", supersedesId: "corrected" },
  ];
  const files = [{ id: "pdf", snapshotId: "s1", storageKey: "private-original" }];
  const before = JSON.stringify({ all, marks, flows, files });
  const plan = planPmsAlternativesMove(all[1], all, marks, flows, files);
  assert.deepEqual(plan.ids.sort(), ["new", "old"]);
  assert.equal(plan.snapshotCount, 2); assert.equal(plan.cashFlowCount, 3);
  assert.equal(plan.documentCount, 1); assert.equal(plan.latestValue, 125);
  assert.equal(plan.latestDate, "2026-10-31");
  assert.equal(JSON.stringify({ all, marks, flows, files }), before);
  assert.equal(plan.reviewVersion, planPmsAlternativesMove(all[1], [...all].reverse(), [...marks].reverse(), [...flows].reverse(), files).reviewVersion);
  assert.notEqual(plan.reviewVersion, planPmsAlternativesMove(all[1], all,
    marks.map(m => m.id === "s2" ? { ...m, totalValue: 126 } : m), flows, files).reviewVersion);
  assert.notEqual(plan.reviewVersion, planPmsAlternativesMove(all[1], all, marks, [...flows,
    { id: "late", portfolioId: "new", amount: 5 } as any], files).reviewVersion);
});
test("duplicate destination, replay and missing PMS identity do not permit a move", () => {
  const source = portfolio("source");
  assert.throws(() => planPmsAlternativesMove(source, [source, portfolio("duplicate", {
    type: "ALTERNATIVES", name: " example  aif ",
  })], [], [], []), /duplicate/);
  assert.throws(() => planPmsAlternativesMove({ ...source, type: "ALTERNATIVES" }, [source], [], [], []), PmsMoveError);
});
test("Alternatives groups preserve separate owners and currencies and include renamed whitespace variants", () => {
  const all = [portfolio("old"), portfolio("new", { name: "Example  AIF" }),
    portfolio("other", { entityId: "other" }), portfolio("usd", { currency: "USD" })];
  const groups = alternativePortfolioGroups(all);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups[0].map(p => p.id), ["old", "new"]);
});
