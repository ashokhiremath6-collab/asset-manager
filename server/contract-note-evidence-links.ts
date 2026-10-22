import crypto from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import { contractNoteImports, tradeTransactions } from "@shared/schema";
import { selectEffectiveDirectEquityLedgerRows } from "./direct-equity-complete-history";
import { activeStockTransactionPredicate } from "./direct-stock-removal";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";

const signature = (value: unknown) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const manualEvidenceSignature = (row: any) => signature([
  row.id, row.tenantId, row.portfolioId, row.entityId, row.entityName, row.currency,
  row.action, row.tradeDate, row.quantity, row.amount, row.isin, row.appliedHoldingId,
]);
const scope = (row: any) => JSON.stringify([
  row.tenantId, row.portfolioId, row.portfolioId ? null : row.portfolioName, row.entityId, row.entityName, row.currency || "INR", row.action, row.tradeDate,
]);
function activeRows(rows: any[], notes: any[]) {
  const superseded = new Set(rows.flatMap(row => [row.reversalOfTransactionId, row.correctionOfTransactionId]).filter(Boolean));
  return selectEffectiveDirectEquityLedgerRows({ ledgerRows: rows, contractNoteImports: notes })
    .filter(row => !superseded.has(row.id) && !row.reversalOfTransactionId) as any[];
}

/** Read-time interpretation only: preserve every original source fill. */
export function projectManualEvidenceLinks<T extends Record<string, any>>(rows: T[], notes: any[]): T[] {
  const active = new Map(activeRows(rows, notes).map(row => [row.id, row]));
  const links = new Map<string, { link: any; manual: any }>();
  for (const note of notes) for (const link of note.manualEvidenceLinks || []) {
    const manual = active.get(link.manualId);
    for (const fillId of link.fillIds) links.set(fillId, { link, manual });
  }
  return rows.map(row => {
    const evidence = links.get(row.id);
    if (!evidence || !row.contractNoteImportId) return row;
    const valid = evidence.manual && manualEvidenceSignature(evidence.manual) === evidence.link.manualSignature;
    return { ...row, reconciliationStatus: valid ? "MATCHED_EXISTING" : "CONFLICT",
      reconciliationJson: { ...row.reconciliationJson, matchedTransactionIds: [evidence.link.manualId],
        reason: valid ? "Explicitly reviewed source evidence for the existing manual transaction." : "Linked manual transaction changed or was reversed; review the retained evidence link." } };
  });
}

export function findManualEvidenceCandidates(rows: any[], notes: any[]) {
  const linkedFills = new Set(notes.flatMap(note => (note.manualEvidenceLinks || []).flatMap((link: any) => link.fillIds)));
  const linkedManual = new Set(notes.flatMap(note => (note.manualEvidenceLinks || []).map((link: any) => link.manualId)));
  const active = activeRows(rows, notes);
  const notesById = new Map(notes.map(note => [note.id, note]));
  const groups = new Map<string, any[]>();
  for (const row of active) {
    if (!row.contractNoteImportId || !row.isin || !row.portfolioId || linkedFills.has(row.id) ||
      row.entryMode !== "HISTORY_ONLY" || !["BUY", "SELL"].includes(row.action)) continue;
    const note = notesById.get(row.contractNoteImportId);
    if (!note || note.entryMode !== "HISTORY_ONLY" || note.holdingApplicationStatus === "APPLIED" || note.holdingsAppliedAt) continue;
    const key = `${row.contractNoteImportId}|${scope(row)}|${row.isin}`;
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  const result: any[] = [];
  for (const fills of groups.values()) {
    if (fills.some(row => !["RECORDED_NEW", "CONFLICT"].includes(row.reconciliationStatus))) continue;
    const first = fills[0];
    const quantity = fills.reduce((sum, row) => sum + Number(row.quantity), 0);
    const amount = fills.reduce((sum, row) => sum + Number(row.amount), 0);
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(amount)) continue;
    for (const manual of active) {
      if (manual.contractNoteImportId || linkedManual.has(manual.id) || !manual.appliedHoldingId ||
        scope(manual) !== scope(first) || (manual.isin && manual.isin !== first.isin) ||
        !Number.isFinite(Number(manual.quantity)) || Math.abs(Number(manual.quantity) - quantity) > 0.000001 ||
        !Number.isFinite(Number(manual.amount)) ||
        (!manual.isin && Math.abs(Number(manual.amount) - amount) > 1)) continue;
      const fillIds = fills.map(row => row.id).sort();
      result.push({
        noteId: first.contractNoteImportId, manualId: manual.id, fillIds,
        reviewVersion: signature([fills.slice().sort((a, b) => a.id.localeCompare(b.id)), manual]),
        name: first.name, manualName: manual.name, isin: first.isin, entityId: first.entityId,
        entityName: first.entityName, portfolioId: first.portfolioId,
        date: first.tradeDate, action: first.action, currency: first.currency || "INR",
        quantity, importedAmount: amount, manualAmount: Number(manual.amount),
        identityVerified: !!manual.isin && manual.isin === first.isin,
      });
    }
  }
  return result;
}

export async function loadManualEvidenceCandidates(tx: any, tenantId: string) {
  const rows = await tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId), activeStockTransactionPredicate()));
  const notes = await tx.select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
  return { rows, notes, candidates: findManualEvidenceCandidates(rows, notes) };
}

export async function confirmManualEvidenceLink(tx: any, args: {
  tenantId: string; userId: string; noteId: string; manualId: string; reviewVersion: string;
}) {
  await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
  const [destination] = await tx.select().from(contractNoteImports).where(and(eq(contractNoteImports.tenantId, args.tenantId), eq(contractNoteImports.id, args.noteId)));
  if (!destination?.portfolioId) throw Object.assign(new Error("Contract note not found in a direct-stock book."), { statusCode: 404 });
  await acquirePortfolioWriteLock(tx, args.tenantId, destination.portfolioId);
  // Lock the source note and manual row; all candidates are recomputed under
  // lock so a repeated click, changed sale or competing link fails closed.
  const [note] = await tx.select().from(contractNoteImports).where(and(eq(contractNoteImports.tenantId, args.tenantId), eq(contractNoteImports.id, args.noteId))).for("update");
  if (!note) throw Object.assign(new Error("Contract note not found."), { statusCode: 404 });
  await tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, args.tenantId),
    or(eq(tradeTransactions.id, args.manualId), eq(tradeTransactions.contractNoteImportId, args.noteId)))).for("update");
  const state = await loadManualEvidenceCandidates(tx, args.tenantId);
  const candidate = state.candidates.find(row => row.noteId === args.noteId && row.manualId === args.manualId && row.reviewVersion === args.reviewVersion);
  if (!candidate) throw Object.assign(new Error("This review changed, was already linked, or is no longer eligible. Refresh before linking."), { statusCode: 409 });
  const manual = state.rows.find((row: any) => row.id === args.manualId);
  const link = { id: crypto.randomUUID(), manualId: args.manualId, fillIds: candidate.fillIds,
    review: { manualName: candidate.manualName, importedName: candidate.name, isin: candidate.isin,
      quantity: candidate.quantity, tradeDate: candidate.date, action: candidate.action, currency: candidate.currency,
      manualAmount: candidate.manualAmount, importedAmount: candidate.importedAmount,
      decision: "same_transaction_keep_manual_economics", identityVerified: candidate.identityVerified },
    manualSignature: manualEvidenceSignature(manual), actorUserId: args.userId, linkedAt: new Date().toISOString() };
  await tx.update(contractNoteImports).set({ manualEvidenceLinks: [...(note.manualEvidenceLinks || []), link] })
    .where(and(eq(contractNoteImports.id, note.id), eq(contractNoteImports.tenantId, args.tenantId)));
  return { status: "linked", fillCount: candidate.fillIds.length };
}