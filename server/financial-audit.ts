import type { Express } from "express";
import { and, desc, eq, gte, lte, ilike, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { auditLogs, holdingCorrections, contractNoteImports, users } from "@shared/schema";
import { storage } from "./storage";
import { resolveActiveTenantId, withTenantDbContext } from "./tenantContext";
import { correctionDelta, createAuditRecorder } from "./financial-audit-policy";
import { contractNoteAuditEvent } from "./contract-note-audit";

/**
 * Automatic server receipts supplement (not replace) the transactional
 * before/after evidence already retained by holding corrections.
 * Receipt persistence is asynchronous: it must not add approval steps or
 * replay a financial write. This is not an atomic, database-wide change log.
 */
export const recordFinancialAuditRequest = createAuditRecorder({
  memberships: userId => storage.getTenantsForUser(userId),
  save: (userId, tenantId, resource, receipt) =>
    withTenantDbContext(userId, tenantId, tx => tx.insert(auditLogs).values({
        tenantId,
        actorUserId: userId,
        action: "SERVER_WRITE_RECEIPT",
        entityType: resource,
        entityId: receipt.recordId,
        newValues: receipt,
    }).then(() => undefined)),
  failed: () => {
    console.error("[financial-audit] Request receipt could not be saved; financial write was not replayed.");
  },
});

export function registerFinancialAuditRoutes(app: Express) {
  app.get("/api/financial-audit", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = (req.user as { id: string }).id;
    const actor = typeof req.query.actor === "string" ? req.query.actor.trim().slice(0, 100) : "";
    const from = typeof req.query.from === "string" ? req.query.from : "";
    const to = typeof req.query.to === "string" ? req.query.to : "";
    const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(`${value}T00:00:00+05:30`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) {
      res.status(400).json({ message: "Choose a valid date range." }); return;
    }
    const conditions = (
      table: typeof auditLogs | typeof holdingCorrections | typeof contractNoteImports,
      dateColumn = table.createdAt as typeof auditLogs.createdAt | typeof contractNoteImports.holdingsAppliedAt,
    ): SQL[] => [
      eq(table.tenantId, tenantId),
      ...(actor ? [ilike(users.username, `%${actor.replace(/[\\%_]/g, "\\$&")}%`)] : []),
      ...(from ? [gte(dateColumn, new Date(`${from}T00:00:00+05:30`))] : []),
      ...(to ? [lte(dateColumn, new Date(`${to}T23:59:59.999+05:30`))] : []),
    ];
    try {
      const rows = await withTenantDbContext(userId, tenantId, async tx => {
        const corrections = await tx.select({ change: holdingCorrections, actor: users.username })
          .from(holdingCorrections).leftJoin(users, eq(users.id, holdingCorrections.actorUserId))
          .where(and(...conditions(holdingCorrections)))
          .orderBy(desc(holdingCorrections.createdAt), desc(holdingCorrections.id)).limit(201);
        const receipts = await tx.select({ change: auditLogs, actor: users.username })
          .from(auditLogs).leftJoin(users, eq(users.id, auditLogs.actorUserId))
          .where(and(...conditions(auditLogs), inArray(auditLogs.action, ["SERVER_WRITE_RECEIPT", "IMPORT_RECOGNITION_REVIEW"])))
          .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(201);
        // Do not select source PDFs, raw parser metadata or full undo snapshots.
        const noteFields = {
          id: contractNoteImports.id, noteNumber: contractNoteImports.noteNumber,
          tradeDate: contractNoteImports.tradeDate, createdAt: contractNoteImports.createdAt,
          broker: contractNoteImports.broker, entityName: contractNoteImports.entityName,
          tradesCount: contractNoteImports.tradesCount, entryMode: contractNoteImports.entryMode,
          reversalOfImportId: contractNoteImports.reversalOfImportId,
        };
        const imports = await tx.select({ ...noteFields, actor: users.username })
          .from(contractNoteImports)
          .leftJoin(users, eq(users.id, sql<string>`${contractNoteImports.sourceMetadata}->>'importedByUserId'`))
          .where(and(...conditions(contractNoteImports)))
          .orderBy(desc(contractNoteImports.createdAt), desc(contractNoteImports.id)).limit(201);
        const applications = await tx.select({
          ...noteFields, appliedAt: contractNoteImports.holdingsAppliedAt, actor: users.username,
        }).from(contractNoteImports)
          .leftJoin(users, eq(users.id, contractNoteImports.holdingsAppliedBy))
          .where(and(...conditions(contractNoteImports, contractNoteImports.holdingsAppliedAt),
            isNotNull(contractNoteImports.holdingsAppliedAt)))
          .orderBy(desc(contractNoteImports.holdingsAppliedAt), desc(contractNoteImports.id)).limit(201);
        return [
          ...imports.map(note => contractNoteAuditEvent(note, "import", note.actor)),
          ...applications.map(note => contractNoteAuditEvent(note, "application",
            note.actor || "Application user not recorded", note.appliedAt)),
          ...corrections.map(({ change, actor }) => ({
            id: `correction:${change.id}`, kind: "correction", actor: actor || change.actorUserId,
            createdAt: change.createdAt, resource: change.holdingFamily, recordId: change.holdingId,
            description: change.reason, version: change.version,
            changes: correctionDelta(change.beforeValues, change.afterValues),
          })),
          ...receipts.map(({ change, actor }) => ({
            id: `receipt:${change.id}`, kind: change.action === "IMPORT_RECOGNITION_REVIEW" ? "recognition" : "receipt", actor: actor || change.actorUserId || "Unknown",
            createdAt: change.createdAt, resource: change.entityType, recordId: change.entityId,
            description: change.action === "IMPORT_RECOGNITION_REVIEW"
              ? "Import recognition selections accepted. This records the review, not proof that a financial save completed."
              : (change.newValues as any)?.operation === "Move PMS to Alternatives"
                ? `Moved ${(change.newValues as any)?.name || "investment"} from PMS to Alternatives / Other. Documents and financial history retained; no purchase or sale.`
                : (change.entityType === "Kotak Securities" && typeof (change.newValues as any)?.description === "string")
                  ? (change.newValues as any).description
                  : `${(change.newValues as any)?.method} ${(change.newValues as any)?.route}`,
            changes: change.action === "IMPORT_RECOGNITION_REVIEW" && Array.isArray((change.newValues as any)?.evidence)
              ? (change.newValues as any).evidence.map((item: any) => ({ field: `${item.context} · ${item.field}`, before: item.before, after: item.after }))
              : (change.newValues as any)?.operation === "Move PMS to Alternatives"
                ? [{ field: "Asset class", before: "PMS", after: "Alternatives / Other" }]
                : change.entityType === "Kotak Securities"
                  ? Object.entries((change.newValues || {}) as Record<string, unknown>)
                    .filter(([key]) => !["description", "expectedBankBalanceId", "requestId"].includes(key))
                    .map(([field, after]) => ({ field, before: null, after }))
                : [],
          })),
        ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      });
      res.json({ rows: rows.slice(0, 200), hasMore: rows.length > 200 });
    } catch {
      res.status(503).json({ message: "Audit history is unavailable right now. Your entries have not been changed." });
    }
  });
}
