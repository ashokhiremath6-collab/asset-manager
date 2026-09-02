import { sql } from "drizzle-orm";
import { db } from "./db";
import { syncSecurityMaster } from "./security-master";
import { getPmsBootstrapRows } from "./pms-seed-data";
import { getPeBootstrapRows } from "./pe-seed-data";
import { peIndustryFunds, pmsIndustrySchemes } from "@shared/schema";

type DbClient = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export type CanonicalBootstrapResult = {
  security: Awaited<ReturnType<typeof syncSecurityMaster>>;
  pmsInserted: number;
  peInserted: number;
};

function normalizedKey(...parts: string[]): string {
  return parts.map((part) => part.trim().toLowerCase()).join("::");
}

export async function bootstrapCanonicalData(client: DbClient = db): Promise<CanonicalBootstrapResult> {
  if (client === db) {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(82401932)`);
      return bootstrapCanonicalData(tx);
    });
  }

  const security = await syncSecurityMaster(client);

  const existingPms = await client.select({
    strategyName: pmsIndustrySchemes.strategyName,
    managerName: pmsIndustrySchemes.managerName,
  }).from(pmsIndustrySchemes);
  const pmsKeys = new Set(existingPms.map((row) => normalizedKey(row.strategyName, row.managerName)));
  const missingPms = getPmsBootstrapRows().filter(
    (row) => !pmsKeys.has(normalizedKey(row.strategyName, row.managerName)),
  );
  if (missingPms.length > 0) {
    await client.insert(pmsIndustrySchemes).values(missingPms as any[]);
  }

  const existingPe = await client.select({
    fundName: peIndustryFunds.fundName,
    fundManager: peIndustryFunds.fundManager,
  }).from(peIndustryFunds);
  const peKeys = new Set(existingPe.map((row) => normalizedKey(row.fundName, row.fundManager)));
  const missingPe = getPeBootstrapRows().filter(
    (row) => !peKeys.has(normalizedKey(row.fundName, row.fundManager)),
  );
  if (missingPe.length > 0) {
    await client.insert(peIndustryFunds).values(missingPe as any[]);
  }

  return {
    security,
    pmsInserted: missingPms.length,
    peInserted: missingPe.length,
  };
}