import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { bootstrapCanonicalData } from "./canonical-bootstrap";
import { getPeBootstrapRows } from "./pe-seed-data";
import { getPmsBootstrapRows } from "./pms-seed-data";
import { peIndustryFunds, pmsIndustrySchemes } from "@shared/schema";

test("canonical bootstrap inserts missing rows once and never overwrites on repeat", async () => {
  const rollback = new Error("ROLLBACK_CANONICAL_BOOTSTRAP_TEST");
  await assert.rejects(db.transaction(async (tx) => {
    const pms = getPmsBootstrapRows()[0];
    const pe = getPeBootstrapRows()[0];
    await tx.delete(pmsIndustrySchemes).where(and(
      eq(pmsIndustrySchemes.strategyName, pms.strategyName),
      eq(pmsIndustrySchemes.managerName, pms.managerName),
    ));
    await tx.delete(peIndustryFunds).where(and(
      eq(peIndustryFunds.fundName, pe.fundName),
      eq(peIndustryFunds.fundManager, pe.fundManager),
    ));

    const first = await bootstrapCanonicalData(tx);
    assert.equal(first.pmsInserted, 1);
    assert.equal(first.peInserted, 1);

    const second = await bootstrapCanonicalData(tx);
    assert.equal(second.pmsInserted, 0);
    assert.equal(second.peInserted, 0);
    assert.equal(second.security.securitiesCreated, 0);
    assert.equal(second.security.securitiesUpdated, 0);
    assert.equal(second.security.aliasesCreated, 0);
    throw rollback;
  }), rollback);
});

test("normal route startup does not own canonical reference data", () => {
  const source = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const start = source.indexOf("export async function registerRoutes");
  const end = source.indexOf("function requireAuth", start);
  assert.ok(start >= 0 && end > start);
  const startup = source.slice(start, end);
  for (const forbidden of [
    "seedCompaniesFromHoldings(",
    "fixGarbledEquityHoldingNames(",
    "syncSecurityMaster(",
    "seedPmsIndustrySchemes(",
    "seedPeIndustryFunds(",
  ]) {
    assert.equal(startup.includes(forbidden), false, `${forbidden} must not run during startup`);
  }
});