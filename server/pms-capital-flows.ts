// ─── PMS Capital Flow extraction helpers ────────────────────────────────────
// Statements often include a capital-account / contribution-history section.
// The AI parser extracts those rows; these helpers normalize + validate them
// and deduplicate against flows already recorded for the same fund, so that
// re-importing a statement (which typically repeats the full flow history)
// never double-counts money movements in the Period Performance report.

import { normalizeDateToIso } from "./xirr";
import { activeCashFlows, reconcilePmsContributionDuplicates, pmsContributionReference, type PmsCashFlowForXirr } from "./pms-cash-flow-xirr";
import { PmsStatementValidationError } from "./pms-statement-semantics";

export const CAPITAL_FLOW_TYPES = ["INVESTMENT", "WITHDRAWAL", "DISTRIBUTION"] as const;
export type CapitalFlowType = (typeof CAPITAL_FLOW_TYPES)[number];

export interface ExtractedCapitalFlow {
  date: string; // ISO YYYY-MM-DD
  type: CapitalFlowType;
  amount: number; // always positive
  description: string | null;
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
        ? "INVESTMENT"
        : typeRaw === "WITHDRAWAL" || typeRaw === "REDEMPTION" || typeRaw === "CAPITAL_OUT" || typeRaw === "OUTFLOW"
          ? "WITHDRAWAL"
          : typeRaw === "DISTRIBUTION" || typeRaw === "DIVIDEND" || typeRaw === "PAYOUT"
            ? "DISTRIBUTION"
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
    flows.push({ date: iso, type, amount, description });
  }
  return { flows, dropped };
}

export interface ExistingFlowLike extends PmsCashFlowForXirr {
  date: string;
  type: string;
  amount: number;
}

const flowKey = (f: ExistingFlowLike): string => {
  const iso = normalizeDateToIso(f.date) || f.date;
  return `${iso}|${f.type === "CONTRIBUTION" ? "INVESTMENT" : f.type}|${Math.abs(f.amount).toFixed(2)}`;
};

/**
 * Splits candidate flows into rows to insert vs. rows already recorded for
 * this fund (matched on date + type + amount, across all re-import portfolio
 * rows of the fund group). Also collapses duplicates within the candidates
 * themselves.
 */
export function dedupeCapitalFlows(
  candidates: ExtractedCapitalFlow[],
  existing: ExistingFlowLike[],
): { toInsert: ExtractedCapitalFlow[]; skipped: ExtractedCapitalFlow[] } {
  // Correction chains must resolve before comparison, but keep statement
  // originals here so repeated imports are still recognized on their dates.
  const active = activeCashFlows(existing, false);
  const seenCandidates = new Set<string>();
  const toInsert: ExtractedCapitalFlow[] = [];
  const skipped: ExtractedCapitalFlow[] = [];
  for (const c of candidates) {
    const key = flowKey(c);
    const reference = pmsContributionReference(c);
    const matches = active.filter(flow => flowKey(flow) === key && (
      !reference || !pmsContributionReference(flow) || reference === pmsContributionReference(flow)));
    const candidateKey = `${key}|${reference || ""}`;
    if (seenCandidates.has(candidateKey) || (matches.length &&
      matches.filter(flow => flow.sourceType === "MANUAL").length <= 1)) {
      skipped.push(c);
    } else {
      seenCandidates.add(candidateKey);
      toInsert.push(c);
    }
  }
  const pending = toInsert.map((flow, index) => ({ ...flow, id: `pending:${index}`, sourceType: "STATEMENT" }));
  const completeReview = reconcilePmsContributionDuplicates([...active, ...pending]);
  if (completeReview.ambiguous.size) throw new PmsStatementValidationError(
    "A statement contribution has multiple possible manual matches within three days. Review the dates and transfer references before importing.");
  const duplicateIds = new Set([...completeReview.duplicates.keys()].map(flow => flow.id));
  const fresh = toInsert.filter((flow, index) => {
    if (!duplicateIds.has(`pending:${index}`)) return true;
    skipped.push(flow); return false;
  });
  return { toInsert: fresh, skipped };
}
