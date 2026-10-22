import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { users, tenants, tenantMembers, portfolios, contractNoteImports, tradeTransactions } from "@shared/schema";
import { confirmManualEvidenceLink, findManualEvidenceCandidates, projectManualEvidenceLinks } from "./contract-note-evidence-links";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { storage } from "./storage";
const tag = `evidence-link-test-${Date.now()}`;
let tenantId: string, userId: string, portfolioId: string, noteId: string;
before(async () => {
  const [u] = await db.insert(users).values({ username: tag, password: "test-only" }).returning(); userId = u.id;
  const [t] = await db.insert(tenants).values({ name: tag, slug: tag }).returning(); tenantId = t.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  const [p] = await db.insert(portfolios).values({ tenantId, userId, name: tag, type: "DIRECT_EQUITY" }).returning(); portfolioId = p.id;
  const [n] = await db.insert(contractNoteImports).values({ tenantId, portfolioId, bucket: "PORTFOLIO", noteNumber: tag, tradeDate: "2026-09-15", entryMode: "HISTORY_ONLY", tradesCount: 2 }).returning(); noteId = n.id;
});
after(async () => {
  await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  await db.delete(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  await db.delete(portfolios).where(eq(portfolios.id, portfolioId));
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});
test("explicit link groups a closed holding with its fills without modifying original trades or counting a second sale", async () => {
  const base = { tenantId, portfolioId, portfolioName: tag, assetType: "equity", portfolioType: "DIRECT_EQUITY", currency: "INR" };
  const [buy, sale, ...fills] = await db.insert(tradeTransactions).values([
    { ...base, name: "Legacy company", action: "BUY", tradeDate: "2025-04-21", quantity: 100, amount: 2400, appliedHoldingId: "legacy-closed" },
    { ...base, name: "Legacy company", action: "SELL", tradeDate: "2026-09-15", quantity: 100, amount: 2252.8, appliedHoldingId: "legacy-closed" },
    { ...base, name: "Broker abbreviated company", action: "SELL", tradeDate: "2026-09-15", quantity: 40, amount: 901.2, isin: "INE549A01026", contractNoteImportId: noteId, entryMode: "HISTORY_ONLY", reconciliationStatus: "RECORDED_NEW" },
    { ...base, name: "Broker abbreviated company", action: "SELL", tradeDate: "2026-09-15", quantity: 60, amount: 1351.8, isin: "INE549A01026", contractNoteImportId: noteId, entryMode: "HISTORY_ONLY", reconciliationStatus: "RECORDED_NEW" },
  ]).returning();
  const notes = await db.select().from(contractNoteImports).where(eq(contractNoteImports.id, noteId));
  const before = [buy, sale, ...fills];
  const [candidate] = findManualEvidenceCandidates(before, notes);
  assert.equal(candidate.manualId, sale.id);
  assert.equal(candidate.fillIds.length, 2);
  const differentAmount = before.map(row => row.id === sale.id
    ? { ...row, isin: "INE549A01026", amount: 2300 } : row);
  const [reviewableDifference] = findManualEvidenceCandidates(differentAmount, notes);
  assert.equal(reviewableDifference.manualAmount, 2300);
  assert.equal(reviewableDifference.importedAmount, fills.reduce((sum, row) => sum + Number(row.amount), 0));
  assert.equal(reviewableDifference.identityVerified, true);
  assert.equal(findManualEvidenceCandidates(before.map(row => row.id === sale.id
    ? { ...row, amount: 2300 } : row), notes).length, 0,
    "Missing identity plus differing amounts must not become an arbitrary match");
  assert.equal(findManualEvidenceCandidates(differentAmount.map(row => row.id === sale.id
    ? { ...row, action: "DEMERGER" } : row), notes).length, 0,
    "A non-cash allotment cannot be linked as a contract-note sale");
  assert.equal(findManualEvidenceCandidates(differentAmount.map(row => row.id === sale.id
    ? { ...row, entityId: "another-owner" } : row), notes).length, 0);
  assert.equal(findManualEvidenceCandidates(differentAmount.map(row => row.contractNoteImportId
    ? { ...row, reconciliationStatus: "CONFLICT" } : row), notes).length, 1,
    "An amount discrepancy is reviewable, not hidden from the user");
  const run = (version = candidate.reviewVersion) => withTenantDbContext(userId, tenantId, tx =>
    confirmManualEvidenceLink(tx, { tenantId, userId, noteId, manualId: sale.id, reviewVersion: version }));
  await assert.rejects(() => run("wrong-version"), /changed/);
  assert.equal(findManualEvidenceCandidates(before.map(row => row.id === sale.id ? { ...row, currency: "USD" } : row), notes).length, 0);
  assert.equal(findManualEvidenceCandidates(before.map(row => row.id === sale.id ? { ...row, isin: "OTHER" } : row), notes).length, 0);
  const attempts = await Promise.allSettled([run(), run()]);
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
  const raw = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
  assert.deepEqual(raw.sort((a, b) => a.id.localeCompare(b.id)), before.sort((a, b) => a.id.localeCompare(b.id)), "raw economics and evidence unchanged");
  const projected = await withTenantDbContext(userId, tenantId, tx => storage.getTradeTransactions(tenantId, tx));
  assert.equal(projected.filter(row => row.reconciliationStatus === "MATCHED_EXISTING").length, 2);
  const report = buildDirectEquityCompleteHistory({ ledgerRows: projected, holdings: [], terminalDate: "2026-09-16" });
  assert.equal(report.currencies[0].securities.length, 1, "closed legacy record and ISIN fills share one report row");
  const security = report.currencies[0].securities[0];
  assert.equal(security.quantityReconciliation.ledgerQuantity, 0);
  assert.equal(security.quantityReconciliation.currentQuantity, 0);
  assert.ok(Math.abs(security.realizedGain! - (Number(sale.amount) - Number(buy.amount))) < 1e-6);
  const linkedNotes = await db.select().from(contractNoteImports).where(eq(contractNoteImports.id, noteId));
  assert.equal(linkedNotes[0].manualEvidenceLinks?.length, 1);
  assert.equal((linkedNotes[0].manualEvidenceLinks![0] as any).review.decision, "same_transaction_keep_manual_economics");
  assert.equal((linkedNotes[0].manualEvidenceLinks![0] as any).review.manualName, sale.name);
  const changed = projectManualEvidenceLinks(raw.map(row => row.id === sale.id ? { ...row, amount: 100 } : row), linkedNotes);
  assert.equal(changed.filter(row => row.reconciliationStatus === "CONFLICT").length, 2);
  assert.equal(findManualEvidenceCandidates(raw, linkedNotes).length, 0);
});