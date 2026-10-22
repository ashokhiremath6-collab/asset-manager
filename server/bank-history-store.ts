import { and, eq, sql } from "drizzle-orm";
import { bankCashAccounts, bankCashBalances, bankCashStatementImports, entities } from "@shared/schema";
import { mergeBankHistory, type BankStatementHistory } from "@shared/bank-statement-history";
import type { TenantDbTx } from "./tenantContext";
import { hasRetainedBankReplacement, optimizeBankPdfs } from "./bank-pdf-retention";
import { reviewReportDiscrepancies } from "./report-discrepancy-review";

export type BankHistoryUpload = {
  hash: string; fileName: string; fileData: Buffer; history: BankStatementHistory;
  accountId?: string; entityId?: string; legacyHoldingId?: string;
};
export const normalizedBankNumber = (value: string | null) => (value || "").replace(/[\s-]/g, "");

/** All files, balances, and account changes commit together, or none do. */
export async function storeBankHistoryBatch(tx: TenantDbTx, tenantId: string, userId: string, uploads: BankHistoryUpload[],
  review?: { token?: unknown; acknowledged?: unknown }) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bank-history:${tenantId}`}))`);
  for (const hash of [...new Set(uploads.map(item => item.hash))].sort()) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bank-statement:${tenantId}:${hash}`}))`);
  }
  const issues = uploads.flatMap(u => (u.history.reportWarnings || []).map(w => `${u.fileName} · ${u.history.accountNumber}: ${w}`));
  if (issues.length) {
    const accounts = await tx.select().from(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenantId));
    const sources = await tx.select({ id: bankCashStatementImports.id, history: bankCashStatementImports.history,
      accountId: bankCashStatementImports.accountId, hash: bankCashStatementImports.statementHash })
      .from(bankCashStatementImports).where(eq(bankCashStatementImports.tenantId, tenantId));
    const audit = reviewReportDiscrepancies({
      tenantId, actorId: userId, kind: "bank-history",
      evidence: uploads.map(u => ({ hash: u.hash, history: u.history, accountId: u.accountId,
        entityId: u.entityId, legacyHoldingId: u.legacyHoldingId })),
      state: { accounts: accounts.sort((a, b) => a.id.localeCompare(b.id)),
        sources: sources.sort((a, b) => a.id.localeCompare(b.id)) },
      issues, token: review?.token, acknowledged: review?.acknowledged,
    });
    for (const upload of uploads) if (upload.history.reportWarnings?.length) upload.history.discrepancyReview = audit;
  }
  const batchCreated = new Map<string, string>();
  const saved: Array<{ accountId: string; statementId: string; duplicate: boolean }> = [];
  for (const upload of uploads) {
    const h = upload.history;
    if (upload.accountId && upload.legacyHoldingId) throw new Error("Choose either a reviewed account or one legacy row, not both.");
    if (upload.legacyHoldingId && !upload.entityId) throw new Error("The legacy cash row must have a verified owner before it can be linked.");
    const existingAccounts = await tx.select().from(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenantId));
    if (existingAccounts.some(a => a.reclassifiedAt && normalizedBankNumber(a.accountNumber) === h.accountNumber)) {
      throw new Error("This account was moved to Fixed Income. Reconcile the deposit history before importing another bank statement.");
    }
    const matches = existingAccounts.filter(a => normalizedBankNumber(a.accountNumber) === h.accountNumber);
    const [prior] = await tx.select({
      id: bankCashStatementImports.id, accountId: bankCashStatementImports.accountId,
      history: bankCashStatementImports.history,
      hasFile: sql<boolean>`${bankCashStatementImports.fileData} IS NOT NULL`,
    }).from(bankCashStatementImports).where(and(
      eq(bankCashStatementImports.tenantId, tenantId), eq(bankCashStatementImports.statementHash, upload.hash),
    ));
    const selectedId = upload.accountId || batchCreated.get(h.accountNumber) || (upload.legacyHoldingId ? prior?.accountId : undefined);
    let account = selectedId ? existingAccounts.find(a => a.id === selectedId) : undefined;
    if (selectedId && !account) throw new Error("Selected account is not available in this workspace.");
    if (account && !upload.accountId && upload.entityId && account.entityId !== upload.entityId) {
      throw new Error("Statements for the same new account must have the same owner. Review all owner selections.");
    }
    if (!account && matches.length) throw new Error("This account already exists. Review and select the existing account instead of creating a duplicate.");
    if (account && (normalizedBankNumber(account.accountNumber) !== h.accountNumber
      || account.currency !== h.currency)) {
      throw new Error("Statement account number or currency does not match the selected account.");
    }
    if (account && upload.legacyHoldingId) {
      if (account.entityId !== upload.entityId) throw new Error("The statement owner does not match the selected legacy cash row.");
      if (account.legacyHoldingId && account.legacyHoldingId !== upload.legacyHoldingId) {
        throw new Error("This statement account is already linked to a different legacy row.");
      }
      [account] = await tx.update(bankCashAccounts).set({
        legacyHoldingId: upload.legacyHoldingId,
        updatedAt: new Date(),
      }).where(and(eq(bankCashAccounts.id, account.id), eq(bankCashAccounts.tenantId, tenantId))).returning();
    }
    if (!account) {
      if (!upload.entityId) throw new Error("Choose the owner for the new account.");
      const [owner] = await tx.select({ id: entities.id }).from(entities)
        .where(and(eq(entities.id, upload.entityId), eq(entities.tenantId, tenantId)));
      if (!owner) throw new Error("Owner is not in this workspace.");
      [account] = await tx.insert(bankCashAccounts).values({
        tenantId, createdBy: userId, entityId: owner.id, bankName: h.bankName || "Kotak Mahindra Bank Ltd.",
        accountNumber: h.accountNumber, accountType: h.accountType || "UNKNOWN",
        crn: h.crn || null, currency: h.currency, source: "statement_import",
        legacyHoldingId: upload.legacyHoldingId || null,
      }).returning();
      batchCreated.set(h.accountNumber, account.id);
    }
    if (prior && prior.accountId !== account.id) throw new Error("This statement is already linked to another account.");
    if (prior?.history && (prior.hasFile || (prior.history.pdfRetention
      && await hasRetainedBankReplacement(tx, tenantId, account.id, prior.id)))) {
      saved.push({ accountId: account.id, statementId: prior.id, duplicate: true }); continue;
    }
    const existing = await tx.select({ history: bankCashStatementImports.history }).from(bankCashStatementImports)
      .where(and(eq(bankCashStatementImports.tenantId, tenantId), eq(bankCashStatementImports.accountId, account.id)));
    mergeBankHistory([...existing.flatMap(s => s.history ? [s.history] : []), h]);
    await tx.update(bankCashAccounts).set({
      ...(h.accountType ? { accountType: h.accountType } : {}),
      ...(!account.crn && h.crn ? { crn: h.crn } : {}),
      updatedAt: new Date(),
    })
      .where(and(eq(bankCashAccounts.id, account.id), eq(bankCashAccounts.tenantId, tenantId)));
    const [balance] = await tx.insert(bankCashBalances).values({
      tenantId, accountId: account.id, balanceDate: h.endDate,
      latestBalance: h.closingBalance, source: "statement_import", statementHash: prior ? null : upload.hash,
    }).returning();
    const evidence = { fileName: upload.fileName, fileData: upload.fileData, history: h, balanceId: balance.id };
    const [statement] = prior
      ? await tx.update(bankCashStatementImports).set(evidence)
        .where(and(eq(bankCashStatementImports.id, prior.id), eq(bankCashStatementImports.tenantId, tenantId))).returning({ id: bankCashStatementImports.id })
      : await tx.insert(bankCashStatementImports).values({
        ...evidence, tenantId, accountId: account.id, statementHash: upload.hash,
      }).returning({ id: bankCashStatementImports.id });
    saved.push({ accountId: account.id, statementId: statement.id, duplicate: false });
  }
  for (const accountId of new Set(saved.map(row => row.accountId))) {
    await optimizeBankPdfs(tx, tenantId, userId, accountId);
  }
  return saved;
}