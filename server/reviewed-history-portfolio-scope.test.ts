import test from "node:test";
import assert from "node:assert/strict";
import { attachReviewedHistoryPortfolioScope as attach } from "./reviewed-history-portfolio-scope";
import { projectReviewedAstecBhartiHistory as bharti, astecBhartiReview } from "./reviewed-astec-bharti-history";
import { astecIsinReceipts } from "./reviewed-astec-isin-swap";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

test("The real report's asset filter retains approved missing sales and closes the position at zero", () => {
  const s = astecBhartiReview;
  const buys = astecIsinReceipts.filter(r => r[3] === s.isin).map(r => ({
    id: r[0], name: r[1], isin: r[3], quantity: r[4], amount: Math.fround(r[5]),
    tenantId: s.tenantId, entityId: s.entityId, portfolioId: s.portfolioId,
    currency: "INR", action: "BUY", tradeDate: s.buyDate, contractNoteImportId: s.noteId,
    assetType: "equity", portfolioType: "DIRECT_EQUITY", entryMode: "HISTORY_ONLY",
  }));
  const projected = bharti(buys, s.tenantId);
  assert.equal(projected.filter((r: any) => r.portfolioType === "DIRECT_EQUITY").length, 5);
  const scoped = attach(projected, [{
    id: s.portfolioId, tenantId: s.tenantId, type: "DIRECT_EQUITY", name: "Direct Stocks",
  }], s.tenantId);
  const selected = scoped.filter((r: any) => r.portfolioType === "DIRECT_EQUITY" && r.assetType === "equity");
  assert.equal(selected.length, 6);
  const position = buildDirectEquityCompleteHistory({
    holdings: [], ledgerRows: selected, terminalDate: "2026-10-10",
  }).currencies[0].securities[0];
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert.equal(position.quantityReconciliation.ledgerQuantity, 0);
  assert.deepEqual(selected.filter(r => r.action === "BUY").map(r => r.amount), buys.map(r => r.amount));
  assert.deepEqual(attach(scoped, [{ id: s.portfolioId, tenantId: s.tenantId, type: "DIRECT_EQUITY" }], s.tenantId), scoped);
});

test("Parent scope cannot widen tenants, revive blocked evidence or misclassify alternative funds as stocks", () => {
  const row: Record<string, any> = { id: "reviewed", tenantId: "t", portfolioId: "p", entryMode: "HISTORY_ONLY",
    positionLinkHistorical: true, positionLinkBlocked: false, sourceReference: "USER_CONFIRMED_HISTORY",
    amount: 20, quantity: 10 };
  const parents = [{ id: "p", tenantId: "t", type: "ALTERNATIVES", name: "InvIT" }];
  assert.equal(attach([row], parents, "t")[0].portfolioType, "ALTERNATIVES");
  for (const altered of [
    { ...row, tenantId: "other" }, { ...row, positionLinkBlocked: true },
    { ...row, positionLinkHistorical: false }, { ...row, sourceReference: "UNREVIEWED" },
    { ...row, contractNoteImportId: "original" }, { ...row, portfolioType: "DIRECT_EQUITY" },
  ]) assert.deepEqual(attach([altered], parents, "t"), [altered]);
  assert.deepEqual(attach([row], [{ ...parents[0], tenantId: "other" }], "t"), [row]);
  assert.deepEqual(attach([row], [], "t"), [row]);
});
