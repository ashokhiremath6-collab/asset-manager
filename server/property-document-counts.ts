import { count, eq } from "drizzle-orm";
import { realEstateDocuments } from "@shared/schema";
import type { DbClient } from "./storage";

/** Metadata-only, single grouped read: never fetch legal-document bytes to count. */
export async function propertyDocumentCounts(tx: DbClient, tenantId: string) {
  const rows = await tx.select({ propertyId: realEstateDocuments.propertyId, count: count() })
    .from(realEstateDocuments)
    .where(eq(realEstateDocuments.tenantId, tenantId))
    .groupBy(realEstateDocuments.propertyId);
  return Object.fromEntries(rows.map(row => [row.propertyId, row.count]));
}
