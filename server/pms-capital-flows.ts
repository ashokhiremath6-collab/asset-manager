// ─── PMS Capital Flow extraction helpers ────────────────────────────────────
// Statements often include a capital-account / contribution-history section.
// The AI parser extracts those rows; these helpers normalize + validate them
// and deduplicate against flows already recorded for the same fund, so that
// re-importing a statement (which typically repeats the full flow history)
// never double-counts money movements in the Period Performance report.

import { normalizeDateToIso } from "./xirr";

export const CAPITAL_FLOW_TYPES = ["CONTRIBUTION", "WITHDRAWAL", "CAPITAL_DISTRIBUTION"] as const;
export type CapitalFlowType = (typeof CAPITAL_FLOW_TYPES)[number];

export interface ExtractedCapitalFlow {
  date: string; // ISO YYYY-MM-DD
  type: CapitalFlowType;
  amount: number; // always positive
  description: string | null;
  evidenceIdentity: string | null;
}

/** Indian financial year label for an ISO date, e.g. "FY2024-25" (Apr–Mar). */
export function financialYearOf(isoDate: string): string | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const startYear = month >= 4 ? year : year - 1;
  return `FY${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

/**
 * Normalizes raw AI-extracted capital flow rows into validated
 * ExtractedCapitalFlow entries. Silently drops rows that are unusable
 * (bad date, non-positive amount, unknown type) and reports them.
 */
export function normalizeExtractedCapitalFlows(raw: unknown): {
  flows: ExtractedCapitalFlow[];
  dropped: number;
} {
  if (!Array.isArray(raw)) return { flows: [], dropped: 0 };
  const flows: ExtractedCapitalFlow[] = [];
  let dropped = 0;
  for (const row of raw) {
    if (!row || typeof row !== "object") { dropped++; continue; }
    const r = row as Record<string, unknown>;
    const iso = normalizeDateToIso(typeof r.date === "string" ? r.date : null);
    const typeRaw = typeof r.type === "string" ? r.type.trim().toUpperCase() : "";
    // Statements label inflows many ways — map common synonyms.
    const type: CapitalFlowType | null =
      typeRaw === "INVESTMENT" || typeRaw === "CONTRIBUTION" || typeRaw === "CAPITAL_IN" || typeRaw === "INFLOW"
        ? "CONTRIBUTION"
        : typeRaw === "WITHDRAWAL" || typeRaw === "REDEMPTION" || typeRaw === "CAPITAL_OUT" || typeRaw === "OUTFLOW"
          ? "WITHDRAWAL"
           : typeRaw === "CAPITAL_DISTRIBUTION" || typeRaw === "RETURN_OF_CAPITAL" || typeRaw === "DISTRIBUTION"
            ? "CAPITAL_DISTRIBUTION"
            : null;
    const amountNum = typeof r.amount === "number"
      ? r.amount
      : parseFloat(String(r.amount ?? "").replace(/[^0-9.\-]/g, ""));
    // Negative amounts on outflow rows are a sign convention, not an error.
    const amount = Number.isFinite(amountNum) ? Math.abs(amountNum) : NaN;
    if (!iso || !type || !Number.isFinite(amount) || amount <= 0) { dropped++; continue; }
    const description = typeof r.description === "string" && r.description.trim()
      ? r.description.trim().slice(0, 300)
      : null;
    const evidenceIdentity = typeof r.evidenceIdentity === "string" && r.evidenceIdentity.trim()
      ? r.evidenceIdentity.trim().slice(0, 500)
      : null;
    flows.push({ date: iso, type, amount, description, evidenceIdentity });
  }
  return { flows, dropped };
}

/** Stable row identity for a recurring statement history. The ordinal is only
 * among exactly equal normalized rows, so a later report can repeat prior
 * events without depending on its file hash while genuine duplicate tranches
 * in one report remain separate evidence rows. */
export function assignStatementEvidenceIdentities(flows: ExtractedCapitalFlow[]): ExtractedCapitalFlow[] {
  const occurrences = new Map<string, number>();
  return flows.map((flow) => {
    const content = JSON.stringify([
      flow.date,
      flow.type,
      Number(flow.amount).toFixed(2),
      (flow.description || "").trim().replace(/\s+/g, " ").toUpperCase(),
    ]);
    const ordinal = occurrences.get(content) || 0;
    occurrences.set(content, ordinal + 1);
    return { ...flow, evidenceIdentity: `pms-statement-row:${content}:${ordinal}` };
  });
}

export interface ExistingFlowLike {
  date: string;
  type: string;
  amount: number;
  evidenceIdentity?: string | null;
}

const flowKey = (f: ExistingFlowLike): string | null =>
  f.evidenceIdentity?.trim() ? `evidence:${f.evidenceIdentity.trim()}` : null;

/**
 * Splits candidate flows into rows to insert vs. rows already recorded for
 * this fund. Only exact evidence identities deduplicate. Amount/date equality
 * is not identity: it is valid for two same-day tranches to be identical.
 */
export function dedupeCapitalFlows(
  candidates: ExtractedCapitalFlow[],
  existing: ExistingFlowLike[],
): { toInsert: ExtractedCapitalFlow[]; skipped: ExtractedCapitalFlow[] } {
  const seen = new Set(existing.map(flowKey).filter((key): key is string => !!key));
  const toInsert: ExtractedCapitalFlow[] = [];
  const skipped: ExtractedCapitalFlow[] = [];
  for (const c of candidates) {
    const key = flowKey(c);
    if (key && seen.has(key)) {
      skipped.push(c);
    } else {
      if (key) seen.add(key);
      toInsert.push(c);
    }
  }
  return { toInsert, skipped };
}

export interface PmsLedgerRowLike extends ExistingFlowLike {
  id: string;
  entryKind?: string | null;
  supersedesId?: string | null;
  sourceType?: string | null;
  evidenceReference?: string | null;
}

/** Live leaves of the immutable correction graph, restricted to an as-of date. */
export function effectivePmsCapitalFlows<T extends PmsLedgerRowLike>(rows: T[], asOf?: string): T[] {
  const eligible = rows.filter((row) => !asOf || (normalizeDateToIso(row.date) || row.date) <= asOf);
  const superseded = new Set(eligible.map((row) => row.supersedesId).filter((id): id is string => !!id));
  return eligible.filter((row) => !superseded.has(row.id) && row.entryKind !== "REVERSAL");
}

export function pmsCapitalMetrics(rows: PmsLedgerRowLike[], asOf: string) {
  const eligible = effectivePmsCapitalFlows(rows, asOf);
  const contributions = eligible
    .filter((row) => row.type === "CONTRIBUTION" || row.type === "INVESTMENT")
    .reduce((sum, row) => sum + Math.abs(row.amount), 0);
  const capitalDistributed = eligible
    .filter((row) => row.type === "WITHDRAWAL" || row.type === "CAPITAL_DISTRIBUTION" || row.type === "DISTRIBUTION")
    .reduce((sum, row) => sum + Math.abs(row.amount), 0);
  return { contributions, capitalDistributed, costBasis: contributions - capitalDistributed };
}

export function buildPmsFundTimeline<T extends PmsLedgerRowLike, S extends {
  id: string; asOfDate: string; totalValue?: number | null; createdAt?: Date | string;
}>(flows: T[], snapshots: S[], asOf: string) {
  const events = effectivePmsCapitalFlows(flows, asOf).map((row) => ({
    kind: "FLOW" as const, date: normalizeDateToIso(row.date) || row.date, row,
  }));
  const valuations = snapshots
    .map((row) => ({ row, date: normalizeDateToIso(row.asOfDate) }))
    .filter((item): item is { row: S; date: string } => !!item.date && item.date <= asOf)
    .map(({ row, date }) => ({ kind: "VALUATION" as const, date, row }));
  return [...events, ...valuations].sort((a, b) =>
    b.date.localeCompare(a.date) || (a.kind === "FLOW" ? -1 : 1));
}
