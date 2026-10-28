import { and, eq, isNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { contractNoteImports, entities, entityAliases } from "@shared/schema";
import { normalizeImportOwnerName, type ImportAlias, type ImportOwner } from "@shared/import-name-matching";
import { db } from "./db";

export type ReviewedOwnerAlias = ImportAlias & {
  id: string; source: "directory" | "reviewed_contract_note"; readOnly: boolean;
};

/** Derive aliases only from existing server-owned confirmation receipts.
 * Reading them never inserts an alias, edits a profile, or replays a trade. */
export function reviewedOwnerAliases(
  notes: Array<{ id: string; tenantId: string; entityName: string | null; holdingApplicationStatus: string | null;
    holdingApplicationJson: any; sourceMetadata: any }>,
  owners: ImportOwner[], tenantId: string,
): ReviewedOwnerAlias[] {
  const allowed = new Map(owners.map(owner => [owner.id, owner]));
  const result = new Map<string, ReviewedOwnerAlias>();
  for (const note of notes) {
    if (note.tenantId !== tenantId) continue;
    const applied = note.holdingApplicationStatus === "APPLIED" ? note.holdingApplicationJson?.ownerReview : null;
    const selected = note.sourceMetadata?.ownerAssociation;
    const selections = [
      ...(applied?.actorUserId && applied?.reviewedAt && Array.isArray(applied.originalNames)
        ? [{ entityId: applied.entityId, names: applied.originalNames }] : []),
      ...(selected?.verification === "explicit_owner_selection" && selected?.actorId &&
          selected.actorId === note.sourceMetadata?.reportReview?.actorId &&
          selected?.confirmedAt && selected.confirmedAt === note.sourceMetadata?.reportReview?.confirmedAt
        ? [{ entityId: selected.entityId, names: [selected.sourceName] }] : []),
    ];
    for (const selection of selections) {
      const owner = allowed.get(selection.entityId);
      // The confirmed stable ID owns the association, not today's display
      // spelling. Deleted or foreign-workspace IDs never become aliases.
      if (!owner) continue;
      for (const name of selection.names) {
        if (typeof name !== "string" || !name.trim() || name.length > 200) continue;
        const normalized = normalizeImportOwnerName(name);
        if (!normalized || normalized === normalizeImportOwnerName(owner.name)) continue;
        const key = `${owner.id}:${normalized}`;
        result.set(key, { id: `reviewed:${note.id}:${normalized}`, entityId: owner.id, alias: name.trim(),
          source: "reviewed_contract_note", readOnly: true });
      }
    }
  }
  return [...result.values()];
}

export async function loadTenantImportOwnerAliases(tenantId: string, tx: any = db): Promise<ReviewedOwnerAlias[]> {
  // Do not call the legacy getEntities self-healing path from a read-only check.
  const owners = await tx.select({ id: entities.id, name: entities.name }).from(entities)
    .where(eq(entities.tenantId, tenantId));
  const directory = await tx.select({ id: entityAliases.id, entityId: entityAliases.entityId, alias: entityAliases.alias })
    .from(entityAliases).innerJoin(entities, eq(entities.id, entityAliases.entityId))
    .where(eq(entities.tenantId, tenantId));
  // Project only identity receipts, never the full per-fill figures JSON.
  const reversal = alias(contractNoteImports, "reversed_owner_note");
  const notes = await tx.select({
    id: contractNoteImports.id, tenantId: contractNoteImports.tenantId, entityName: contractNoteImports.entityName,
    holdingApplicationStatus: contractNoteImports.holdingApplicationStatus,
    holdingApplicationJson: sql`jsonb_build_object('ownerReview', ${contractNoteImports.holdingApplicationJson}->'ownerReview')`,
    sourceMetadata: sql`jsonb_build_object('ownerAssociation', ${contractNoteImports.sourceMetadata}->'ownerAssociation',
      'reportReview', jsonb_build_object('actorId', ${contractNoteImports.sourceMetadata}->'reportReview'->'actorId',
        'confirmedAt', ${contractNoteImports.sourceMetadata}->'reportReview'->'confirmedAt'))`,
  }).from(contractNoteImports).where(and(eq(contractNoteImports.tenantId, tenantId),
    isNull(contractNoteImports.reversalOfImportId),
    notExists(tx.select({ one: sql`1` }).from(reversal).where(and(
      eq(reversal.tenantId, tenantId), eq(reversal.reversalOfImportId, contractNoteImports.id),
    )))));
  return [
    ...directory.map((alias: any) => ({ ...alias, source: "directory" as const, readOnly: false })),
    ...reviewedOwnerAliases(notes, owners, tenantId),
  ];
}
