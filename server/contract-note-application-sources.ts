import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { equityHoldings, equityLineHoldings, portfolios, snapshots } from "@shared/schema";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { restoreReviewedTriveniAllotments } from "./reviewed-triveni-continuity";
import { sortSnapshotsByStatementDate } from "@shared/snapshot-date";

/**
 * A shared portfolio can contain statements for different owners. The most
 * recently inserted snapshot is not necessarily the current one for everyone.
 * Keep the latest dated snapshot for EACH owner, including zero markers.
 * A recently uploaded historical contract note must not become today's base.
 * This must happen before removal filtering or an exited owner reappears.
 */
export async function applicationPortfolioRows(tx: any, portfolioId: string): Promise<any[]> {
  const rows = await tx.select({ holding: equityHoldings, snapshot: snapshots })
    .from(snapshots).innerJoin(equityHoldings, eq(equityHoldings.snapshotId, snapshots.id))
    .where(and(eq(snapshots.portfolioId, portfolioId), sql`${snapshots.evidenceKind} is distinct from 'HISTORY_ONLY'`))
    .orderBy(desc(snapshots.createdAt), desc(snapshots.id));
  const current = selectApplicationPortfolioRows(rows);
  // Use the same approved continuity recovery as display reads so the next
  // purchase copies the restored allotments rather than dropping them again.
  return restoreReviewedTriveniAllotments(current, rows.map(({ holding }: any) => holding));
}

export function selectApplicationPortfolioRows(rows: Array<{ holding: any; snapshot: any }>): any[] {
  const snapshotsById = new Map(rows.map(row => [row.snapshot.id, row.snapshot]));
  const ordered = sortSnapshotsByStatementDate([...snapshotsById.values()]);
  const rank = new Map(ordered.map((snapshot, index) => [snapshot.id, index]));
  const selected = new Map<string, string>();
  return [...rows].sort((a, b) => rank.get(a.snapshot.id)! - rank.get(b.snapshot.id)!)
    .filter(({ holding, snapshot }: any) => {
    const owner = holding.entityId || "";
    if (!selected.has(owner)) selected.set(owner, snapshot.id);
    return selected.get(owner) === snapshot.id;
  }).map(({ holding }: any) => holding);
}

export type ApplicationSource = {
  family: "equity_holding" | "equity_line";
  holding: any;
  portfolioId?: string;
  location: string;
  valueOnly: boolean;
  equityEtf?: boolean;
};

export async function additionalApplicationSources(tx: any, args: {
  tenantId: string; ownerId: string | null; ownerName: string | null; lock?: boolean;
}): Promise<ApplicationSource[]> {
  // Unassigned evidence must never suggest another owner's records.
  if (!args.ownerId || !args.ownerName) return [];
  const alternatives = await tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, args.tenantId), inArray(portfolios.type, ["ALTERNATIVES", "MUTUAL_FUND"]),
  )).orderBy(portfolios.id);
  // All callers lock the destination before alternatives, in sorted order.
  // Both review and confirmation load the same candidate set and signature.
  if (args.lock) {
    for (const portfolio of alternatives) await acquirePortfolioWriteLock(tx, args.tenantId, portfolio.id);
  }
  const result: ApplicationSource[] = [];
  for (const portfolio of alternatives) {
    for (const holding of await applicationPortfolioRows(tx, portfolio.id)) {
      if ((holding.entityId || portfolio.entityId || null) !== args.ownerId) continue;
      result.push({
        family: "equity_holding", holding: { ...holding, currency: holding.currency || portfolio.currency || "INR" },
        portfolioId: portfolio.id,
        location: `${portfolio.type === "MUTUAL_FUND" ? "Equity ETFs" : "Alternatives"} · ${portfolio.name}`,
        equityEtf: portfolio.type === "MUTUAL_FUND",
        valueOnly: Number(holding.quantity) === 1 && !holding.isin && !holding.ticker,
      });
    }
  }
  const query = tx.select().from(equityLineHoldings).where(and(
    eq(equityLineHoldings.tenantId, args.tenantId),
    eq(equityLineHoldings.entityName, args.ownerName),
    eq(equityLineHoldings.bucket, "STF"),
  )).orderBy(equityLineHoldings.id);
  const shortTerm = args.lock ? await query.for("update") : await query;
  for (const holding of shortTerm) result.push({
    family: "equity_line", holding,
    location: "Short Term Funds", valueOnly: false,
  });
  return result;
}

/** Write one derived snapshot from effective current rows; keep prior evidence. */
export async function writeApplicationSnapshot(tx: any, args: {
  portfolioId: string; date: string; sourceName: string; rows: any[];
}): Promise<string> {
  // Never move the cumulative snapshot date backward when applying an earlier
  // contract note on top of a newer contract-note-derived snapshot.
  const existing = await tx.select({ id: snapshots.id, asOfDate: snapshots.asOfDate })
    .from(snapshots)
    .where(and(eq(snapshots.portfolioId, args.portfolioId), sql`${snapshots.evidenceKind} is distinct from 'HISTORY_ONLY'`));
  const latestExisting = sortSnapshotsByStatementDate(existing)[0];
  const effectiveDate = latestExisting &&
    sortSnapshotsByStatementDate([
      { id: latestExisting.id, asOfDate: latestExisting.asOfDate },
      { id: "__candidate__", asOfDate: args.date },
    ])[0]?.id === latestExisting.id
    ? latestExisting.asOfDate
    : args.date;
  const [snapshot] = await tx.insert(snapshots).values({
    portfolioId: args.portfolioId, asOfDate: effectiveDate, sourceName: args.sourceName,
    totalValue: args.rows.reduce((total, row) => total + Number(row.currentValue || 0), 0),
  }).returning();
  const values = args.rows.map(({ id, snapshotId: _snapshotId, ...row }) => ({
    ...row, positionId: row.positionId || id || null, snapshotId: snapshot.id,
  }));
  // Keep below PostgreSQL's parameter limit and avoid one round trip per row.
  for (let i = 0; i < values.length; i += 250) await tx.insert(equityHoldings).values(values.slice(i, i + 250));
  return snapshot.id;
}