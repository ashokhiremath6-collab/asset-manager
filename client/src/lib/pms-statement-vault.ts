import { snapshotDateToIso } from "@shared/snapshot-date";

export type PmsVaultStatement = {
  attachmentId: number;
  snapshotId: string;
  statementDate: string;
  uploadedAt: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  portfolioId: string;
  portfolioName: string;
  entityId: string | null;
  entityName: string | null;
};

export type PmsVaultMonth = {
  key: string;
  label: string;
  statements: PmsVaultStatement[];
};

export type PmsVaultEntity = {
  key: string;
  label: string;
  months: PmsVaultMonth[];
};

export type PmsVaultFinancialYear = {
  key: string;
  label: string;
  entities: PmsVaultEntity[];
};

function dateParts(value: string) {
  const iso = snapshotDateToIso(value);
  if (!iso) return null;
  const [year, month] = iso.split("-").map(Number);
  return { iso, year, month };
}

export function financialYearForStatement(value: string): { key: string; label: string } {
  const parts = dateParts(value);
  if (!parts) return { key: "unknown", label: "Date to review" };
  const start = parts.month >= 4 ? parts.year : parts.year - 1;
  return { key: String(start), label: `FY ${start}-${String(start + 1).slice(-2)}` };
}

export function groupPmsVaultStatements(statements: PmsVaultStatement[]): PmsVaultFinancialYear[] {
  const years = new Map<string, {
    label: string;
    entities: Map<string, { label: string; months: Map<string, PmsVaultStatement[]> }>;
  }>();

  for (const statement of statements) {
    const fy = financialYearForStatement(statement.statementDate);
    const parts = dateParts(statement.statementDate);
    const monthKey = parts?.iso.slice(0, 7) || "unknown";
    const monthLabel = parts
      ? new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
          .format(new Date(`${parts.iso}T00:00:00Z`))
      : "Date to review";
    const entityKey = statement.entityId || `unassigned:${statement.entityName || "unknown"}`;
    const entityLabel = statement.entityName || "Unassigned";
    const year = years.get(fy.key) || { label: fy.label, entities: new Map() };
    const entity = year.entities.get(entityKey) || { label: entityLabel, months: new Map() };
    const month = entity.months.get(monthKey) || [];
    month.push(statement);
    entity.months.set(monthKey, month);
    year.entities.set(entityKey, entity);
    years.set(fy.key, year);
  }

  return Array.from(years.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, year]) => ({
      key,
      label: year.label,
      entities: Array.from(year.entities.entries())
        .sort(([, a], [, b]) => a.label.localeCompare(b.label))
        .map(([entityKey, entity]) => ({
          key: entityKey,
          label: entity.label,
          months: Array.from(entity.months.entries())
            .sort(([a], [b]) => b.localeCompare(a))
            .map(([monthKey, monthStatements]) => ({
              key: monthKey,
              label: monthKey === "unknown"
                ? "Date to review"
                : new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
                    .format(new Date(`${monthKey}-01T00:00:00Z`)),
              statements: monthStatements.slice().sort((a, b) =>
                b.statementDate.localeCompare(a.statementDate) || b.attachmentId - a.attachmentId),
            })),
        })),
    }));
}