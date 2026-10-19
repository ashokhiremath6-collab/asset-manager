import assert from "node:assert/strict";
import test from "node:test";
import { groupDashboardActivity, type DashboardActivityItem } from "@shared/dashboard-activity-groups";

const fill = (id: string, patch: Partial<DashboardActivityItem> = {}): DashboardActivityItem => ({
  id, date: "2026-09-17", action: "SELL", name: "IRB INVIT FUND", assetClass: "Direct Equity",
  currency: "INR", entityId: "owner", entityName: "Owner", portfolioId: "book",
  contractNoteImportId: "note", isin: "INTEST000001", amount: 64, amountInr: 64, ...patch,
});
test("89 fills become one summary with every original fill unchanged and the same cash total", () => {
  const items = Array.from({ length: 89 }, (_, i) => fill(`fill-${i}`, { amount: i + 1, amountInr: i + 1 }));
  const original = JSON.stringify(items);
  const [group] = groupDashboardActivity(items);
  assert.equal(group.fills.length, 89); assert.equal(group.item.amountInr, 4005);
  assert.deepEqual(group.fills.map(f => f.id), items.map(f => f.id));
  assert.equal(JSON.stringify(items), original);
  assert.notEqual(group.item, items[0]);
});
test("different notes, owners, books, dates, currencies, securities and actions never merge", () => {
  for (const patch of [
    { contractNoteImportId: "other" }, { contractNoteImportId: null }, { entityId: "other" },
    { entityId: null, entityName: "Different Owner" }, { portfolioId: "other" }, { portfolioId: null },
    { date: "2026-09-18" }, { currency: "USD" }, { isin: "OTHER" }, { ticker: "OTHER" },
    { name: "Other investment" }, { assetClass: "Debt Funds" }, { action: "BUY" },
    { isCorrection: true }, { isReversal: true }, { source: "Manual ledger", contractNoteImportId: null },
  ] satisfies Partial<DashboardActivityItem>[]) {
    assert.equal(groupDashboardActivity([fill("a"), fill("b", patch)]).length, 2, JSON.stringify(patch));
  }
});
test("unknown amounts remain unavailable, native currencies are separate, and zero stays zero", () => {
  const [group] = groupDashboardActivity([fill("a", { amountInr: null }), fill("b")]);
  assert.equal(group.item.amountInr, null); assert.equal(group.item.amount, 128);
  const [unknown] = groupDashboardActivity([fill("a", { amount: null }), fill("b")]);
  assert.equal(unknown.item.amount, null);
  const [zero] = groupDashboardActivity([fill("a", { amount: 0, amountInr: 0 }), fill("b", { amount: 0, amountInr: 0 })]);
  assert.equal(zero.item.amountInr, 0);
  const [fx] = groupDashboardActivity([fill("a", { fxDate: "2026-09-17", fxRateToInr: 90 }),
    fill("b", { fxDate: "2026-09-16", fxRateToInr: 89 })]);
  assert.equal(fx.mixedFx, true); assert.equal(fx.item.fxDate, null);
});

test("monthly daily summaries consolidate effective corrections, legacy lines and separate contract notes without changing totals", () => {
  const items = Array.from({ length: 1527 }, (_, i) => fill(`fill-${i}`, {
    contractNoteImportId: i % 3 ? `note-${i % 5}` : null,
    isCorrection: i % 2 === 0,
    entityName: i % 2 ? "Owner" : "OWNER",
    name: i % 2 ? "IRB INVIT FUND" : "IRB InvIT Fund",
    amount: i + 1, amountInr: i + 1,
  }));
  const original = JSON.stringify(items);
  const groups = groupDashboardActivity(items, { consolidateDailyTrades: true });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].fills.length, 1527);
  assert.equal(groups[0].item.amount, items.reduce((s, r) => s + r.amount!, 0));
  assert.equal(JSON.stringify(items), original);
});

test("monthly consolidation preserves owner, account, book, currency, date, security and action boundaries", () => {
  for (const patch of [
    { entityId: "other" }, { portfolioId: "other" }, { accountName: "other account" },
    { currency: "USD" }, { date: "2026-09-18" }, { isin: "OTHER" },
    { action: "BUY" }, { assetClass: "Debt Funds" }, { isReversal: true },
  ] satisfies Partial<DashboardActivityItem>[]) {
    assert.equal(groupDashboardActivity([fill("a"), fill("b", patch)], { consolidateDailyTrades: true }).length, 2);
  }
  const [unknown] = groupDashboardActivity([fill("a", { amount: null }), fill("b")], { consolidateDailyTrades: true });
  assert.equal(unknown.item.amount, null);
  assert.equal(groupDashboardActivity([fill("a", { portfolioId: null, contractNoteImportId: null }),
    fill("b", { portfolioId: null, contractNoteImportId: null })], { consolidateDailyTrades: true }).length, 2);
});
