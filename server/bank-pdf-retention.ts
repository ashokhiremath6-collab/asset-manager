import { and, eq, sql } from "drizzle-orm";
import { bankCashStatementImports } from "@shared/schema";
import { bankPdfFullyCovered, retainedBankPdfReplacement } from "@shared/bank-pdf-retention";
import type { TenantDbTx } from "./tenantContext";

export async function bankPdfSources(tx: TenantDbTx, tenantId: string, accountId: string) {
  return tx.select({
    id: bankCashStatementImports.id, history: bankCashStatementImports.history,
    createdAt: bankCashStatementImports.createdAt,
    hasFile: sql<boolean>`${bankCashStatementImports.fileData} IS NOT NULL`,
    fileBytes: sql<number>`coalesce(octet_length(${bankCashStatementImports.fileData}), 0)`,
  }).from(bankCashStatementImports).where(and(
    eq(bankCashStatementImports.tenantId, tenantId), eq(bankCashStatementImports.accountId, accountId),
  )).for("update");
}

/** Called only in an authorized tenant transaction; all removals roll back on failure. */
export async function optimizeBankPdfs(tx: TenantDbTx, tenantId: string, userId: string, accountId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bank-history:${tenantId}`}))`);
  const sources = await bankPdfSources(tx, tenantId, accountId);
  const candidates = sources.filter(row => row.hasFile && row.history)
    .sort((a, b) => b.history!.endDate.localeCompare(a.history!.endDate)
      || a.history!.startDate.localeCompare(b.history!.startDate)
      || b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
  const retained: typeof candidates = [];
  let removed = 0, bytesFreed = 0;
  for (const source of candidates) {
    const replacement = retained.find(row => bankPdfFullyCovered(source.history!, row.history!));
    if (!replacement) { retained.push(source); continue; }
    const history = { ...source.history!, pdfRetention: {
      policyVersion: 1 as const, replacementStatementId: replacement.id,
      removedAt: new Date().toISOString(), removedBy: userId, reason: "verified-full-coverage" as const,
    } };
    await tx.update(bankCashStatementImports).set({ fileData: null, history }).where(and(
      eq(bankCashStatementImports.tenantId, tenantId), eq(bankCashStatementImports.accountId, accountId),
      eq(bankCashStatementImports.id, source.id),
    ));
    source.history = history; source.hasFile = false;
    removed++; bytesFreed += source.fileBytes;
  }
  return { removed, bytesFreed, retained: sources.filter(row => row.hasFile).length };
}

export async function hasRetainedBankReplacement(tx: TenantDbTx, tenantId: string, accountId: string, sourceId: string) {
  const sources = await bankPdfSources(tx, tenantId, accountId);
  const source = sources.find(row => row.id === sourceId);
  return !!source && !!retainedBankPdfReplacement(source, sources);
}