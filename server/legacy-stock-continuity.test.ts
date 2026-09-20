import { test } from "node:test";
import assert from "node:assert/strict";
import { isExactLegacyStockCopy, savedPurchaseLinkCandidates } from "./legacy-stock-continuity";
import { projectInvestmentPositionLinks } from "./investment-position-links";

const source = { id: "old", portfolioId: "p", entityId: "owner", currency: "INR", companyName: "Example Ltd",
  quantity: 100, purchaseValue: 2000, purchaseDate: "03-Sept-2024" };
const current = { ...source, id: "current", snapshotId: "snapshot", purchaseDate: "2024-09-03" };
const trade = { id: "buy", appliedHoldingId: source.id, portfolioId: "p", entityId: "owner", currency: "INR",
  action: "BUY", tradeDate: "2024-09-03", quantity: 100, price: 20, amount: 2000, name: "Example Limited" };

test("legacy continuity uses a unique exact economic copy, not just the name", () => {
  assert.ok(isExactLegacyStockCopy(source, current));
  assert.equal(projectInvestmentPositionLinks([current], [source], [trade], true, true)[0].appliedHoldingId, current.id);
  assert.ok(projectInvestmentPositionLinks([current], [source], [trade])[0].positionLinkBlocked, "generic/MF resolver does not opt in");
  for (const changes of [{ quantity: 101 }, { purchaseValue: 1999 }, { purchaseDate: null }, { entityId: "other" },
    { portfolioId: "other" }, { currency: "USD" }, { positionId: "new-entry" }, { isin: "OTHER" },
    { ticker: "NEW" }, { securityId: "new" }, { accountId: "another-folio" }, { companyName: "Different Ltd" },
    { rawRowJson: { __removedDirectStock: true } }]) {
    assert.equal(isExactLegacyStockCopy(source, { ...current, ...changes }), false, JSON.stringify(changes));
  }
});

test("ambiguous copies, competing historical ledgers, rejected links and broker fills stay blocked", () => {
  assert.ok(projectInvestmentPositionLinks([current, { ...current, id: "duplicate" }], [source], [trade], true, true)[0].positionLinkBlocked);
  const peer = { ...source, id: "other-source" };
  const rows = [trade, { ...trade, id: "other-trade", appliedHoldingId: peer.id }];
  assert.ok(projectInvestmentPositionLinks([current], [source, peer], rows, true, true).every(r => r.positionLinkBlocked));
  for (const changes of [{ contractNoteImportId: "note" }, { isin: "identifier" }, { ticker: "ticker" },
    { positionLinkBlocked: true }, { entityId: "another-owner" }]) {
    assert.ok(projectInvestmentPositionLinks([current], [source], [{ ...trade, ...changes }], true, true)[0].positionLinkBlocked);
  }
  assert.ok(projectInvestmentPositionLinks([current], [], [trade], true, true)[0].positionLinkSourceMissing);
});

test("unlinked exact purchases are suggestions only; no duplicates, imports, contradictory IDs or linked histories", () => {
  const unlinked = { ...trade, appliedHoldingId: null };
  assert.equal(savedPurchaseLinkCandidates([current], [unlinked]).length, 1, "different names require explicit human confirmation");
  for (const changes of [{ quantity: 101 }, { price: 0 }, { amount: 1999 }, { tradeDate: "2024-09-04" },
    { entityId: "other" }, { currency: "USD" }, { appliedHoldingId: "missing-original" },
    { contractNoteImportId: "note" }, { switchPairId: "pair" }, { positionLinkBlocked: true }]) {
    assert.equal(savedPurchaseLinkCandidates([current], [{ ...unlinked, ...changes }]).length, 0);
  }
  assert.equal(savedPurchaseLinkCandidates([current], [unlinked, { ...unlinked, id: "another-buy" }]).length, 0);
  assert.equal(savedPurchaseLinkCandidates([current], [unlinked, { ...trade, id: "linked", appliedHoldingId: current.id }]).length, 0);
  assert.equal(savedPurchaseLinkCandidates([{ ...current, isin: "A" }], [{ ...unlinked, isin: "B" }]).length, 0);
  assert.equal(savedPurchaseLinkCandidates([current, { ...current, id: "duplicate" }], [unlinked]).length, 0);
});