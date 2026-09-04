import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { financialYearForStatement, groupPmsVaultStatements } from "../client/src/lib/pms-statement-vault";

const statement = (attachmentId: number, statementDate: string, entityId: string, entityName: string, portfolioName: string) => ({
  attachmentId,
  snapshotId: `snapshot-${attachmentId}`,
  statementDate,
  uploadedAt: null,
  fileName: `${portfolioName}.pdf`,
  mimeType: "application/pdf",
  fileSize: 1024,
  portfolioId: `portfolio-${portfolioName}`,
  portfolioName,
  entityId,
  entityName,
});

test("PMS statements roll into April-to-March financial-year folders", () => {
  assert.deepEqual(financialYearForStatement("2026-04-01"), { key: "2026", label: "FY 2026-27" });
  assert.deepEqual(financialYearForStatement("2027-03-31"), { key: "2026", label: "FY 2026-27" });
  assert.deepEqual(financialYearForStatement("2027-04-01"), { key: "2027", label: "FY 2027-28" });
});

test("PMS vault groups statements by financial year, entity, then month", () => {
  const grouped = groupPmsVaultStatements([
    statement(1, "2026-04-30", "one", "Ashok", "Fund A"),
    statement(2, "2026-04-15", "one", "Ashok", "Fund B"),
    statement(3, "2027-03-31", "two", "Chitra", "Fund C"),
    statement(4, "2027-04-30", "one", "Ashok", "Fund A"),
  ]);
  assert.deepEqual(grouped.map((year) => year.label), ["FY 2027-28", "FY 2026-27"]);
  const priorYear = grouped[1];
  assert.deepEqual(priorYear.entities.map((entity) => entity.label), ["Ashok", "Chitra"]);
  assert.equal(priorYear.entities[0].months[0].label, "April 2026");
  assert.deepEqual(priorYear.entities[0].months[0].statements.map((row) => row.portfolioName), ["Fund A", "Fund B"]);
});

test("PMS statement vault metadata is tenant-scoped and excludes file bytes", () => {
  const routes = readFileSync("server/routes.ts", "utf8");
  const route = routes.match(/app\.get\("\/api\/pms\/statements\/vault"[\s\S]*?\n  \}\);/)?.[0] || "";
  assert.match(route, /withTenantDbContext\(userId, tenantId/);
  assert.match(route, /eq\(schema\.portfolios\.tenantId, tenantId\)/);
  assert.match(route, /eq\(schema\.portfolios\.type, "PMS"\)/);
  assert.doesNotMatch(route, /fileData:/);
});

test("private statement downloads require an exact non-null tenant match", () => {
  const routes = readFileSync("server/routes.ts", "utf8");
  const route = routes.match(/app\.get\("\/api\/snapshots\/:id\/attachment"[\s\S]*?\n  \}\);/)?.[0] || "";
  assert.match(route, /portfolio\.tenantId !== tenantId/);
  assert.match(route, /res\.status\(404\)\.json\(\{ message: "Statement not found" \}\)/);
  assert.doesNotMatch(route, /assertRecordBelongsToTenant/);
});