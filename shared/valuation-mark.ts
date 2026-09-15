/**
 * A value and the evidence that makes it usable.
 *
 * This is deliberately a small, transport-friendly contract.  In particular,
 * a statement/manual value is not silently promoted to a live market value
 * merely because it has a number in it.
 */
export type ValuationMarkSource = "market-close" | "nav" | "statement" | "manual";
export type ValuationMarkStatus = "current" | "stale" | "undated" | "unavailable";

export type ValuationFxMark = {
  asOfDate: string | null;
  status: ValuationMarkStatus;
  source: string | null;
};

export type ValuationMark = {
  value: number | null;
  currency: string;
  asOfDate: string | null;
  source: ValuationMarkSource;
  status: ValuationMarkStatus;
  expectedDate: string | null;
  reason: string | null;
  fx?: ValuationFxMark;
};

export type ValuationMarkInput = {
  value: number | null;
  currency: string;
  asOfDate: string | null;
  source: ValuationMarkSource;
  expectedDate?: string | null;
  reason?: string | null;
  fx?: ValuationFxMark;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseIsoDate(value: unknown): number | null {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return null;
  return parsed.getTime();
}

function mergeReason(existing: string | null, fallback: string): string {
  return existing || fallback;
}

function normaliseFx(
  fx: ValuationFxMark | undefined,
  nowMs: number,
): ValuationFxMark | undefined {
  if (!fx) return undefined;
  const asOfMs = fx.asOfDate == null ? null : parseIsoDate(fx.asOfDate);
  let status = fx.status;
  let asOfDate = asOfMs == null ? null : fx.asOfDate;
  if (fx.asOfDate != null && asOfMs == null) {
    status = "unavailable";
    asOfDate = null;
  } else if (asOfMs != null && asOfMs > nowMs) {
    status = "unavailable";
    asOfDate = null;
  } else if (status !== "unavailable" && asOfMs == null) {
    status = "undated";
  }
  return { asOfDate, status, source: fx.source ?? null };
}

/**
 * Build one dated valuation mark without inventing an observation date.
 *
 * `expectedDate` is the date a live source was expected to provide.  A dated
 * value before that date is retained as evidence but marked stale.  Statement
 * and manual values can therefore be surfaced honestly, while
 * `summarizeValuations` keeps them out of the verified-live completion count.
 */
export function buildValuationMark(input: ValuationMarkInput, now = new Date()): ValuationMark {
  const nowMs = now.getTime();
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const currency = typeof input.currency === "string" ? input.currency.trim().toUpperCase() : "";
  const value = typeof input.value === "number" && Number.isFinite(input.value) ? input.value : null;
  const asOfMs = input.asOfDate == null ? null : parseIsoDate(input.asOfDate);
  const expectedMs = input.expectedDate == null ? null : parseIsoDate(input.expectedDate);
  const asOfDate = asOfMs == null ? null : input.asOfDate;
  const expectedDate = expectedMs == null ? null : input.expectedDate!;
  const fx = normaliseFx(input.fx, safeNowMs);
  const providedReason = input.reason || null;

  let status: ValuationMarkStatus;
  let reason = providedReason;
  if (!currency) {
    status = "unavailable";
    reason = mergeReason(reason, "Valuation currency is unavailable");
  } else if (value == null) {
    status = "unavailable";
    reason = mergeReason(reason, "Valuation value is unavailable or non-finite");
  } else if (input.asOfDate != null && asOfMs == null) {
    status = "unavailable";
    reason = mergeReason(reason, "Valuation date is invalid");
  } else if (asOfMs != null && asOfMs > safeNowMs) {
    status = "unavailable";
    reason = mergeReason(reason, "Valuation date is in the future");
  } else if (input.expectedDate != null && expectedMs == null) {
    status = "unavailable";
    reason = mergeReason(reason, "Expected valuation date is invalid");
  } else if (expectedMs != null && expectedMs > safeNowMs) {
    status = "unavailable";
    reason = mergeReason(reason, "Expected valuation date is in the future");
  } else if (asOfMs == null) {
    status = "undated";
    reason = mergeReason(reason, "Valuation observation date is unavailable");
  } else if (expectedMs != null && asOfMs < expectedMs) {
    status = "stale";
    reason = mergeReason(reason, "Valuation is older than the expected date");
  } else {
    status = "current";
  }

  // A market quote and its FX rate are one valuation.  Do not report a
  // current INR value when the dated conversion evidence is older/unavailable.
  if (status !== "unavailable" && fx) {
    if (fx.status === "unavailable") {
      status = "unavailable";
      reason = mergeReason(reason, "Exchange-rate valuation is unavailable");
    } else if (fx.status === "undated") {
      if (status === "current") status = "undated";
      reason = mergeReason(reason, "Exchange-rate observation date is unavailable");
    } else if (fx.status === "stale" && status === "current") {
      status = "stale";
      reason = mergeReason(reason, "Exchange-rate valuation is stale");
    }
  }

  return {
    value,
    currency,
    asOfDate,
    source: input.source,
    status,
    expectedDate,
    reason,
    ...(fx ? { fx } : {}),
  };
}

export type ValuationSummary = {
  marketCurrent?: number;
  marketTotal?: number;
  current: number;
  stale: number;
  undated: number;
  unavailable: number;
  statement: number;
  manual: number;
  total: number;
  complete: boolean;
};

/**
 * Summarise marks for UI/API consumers.  `complete` means every mark is
 * verified live and current; statement/manual evidence is intentionally not
 * considered complete even when it happens to have today's date.
 */
export function summarizeValuations(marks: ValuationMark[]): ValuationSummary {
  const summary: ValuationSummary = {
    marketCurrent: 0,
    marketTotal: 0,
    current: 0,
    stale: 0,
    undated: 0,
    unavailable: 0,
    statement: 0,
    manual: 0,
    total: marks.length,
    complete: false,
  };
  for (const mark of marks) {
    summary[mark.status]++;
    if (mark.source === "market-close" || mark.source === "nav") {
      summary.marketTotal!++;
      if (mark.status === "current") summary.marketCurrent!++;
    }
    if (mark.source === "statement") summary.statement++;
    if (mark.source === "manual") summary.manual++;
  }
  summary.complete = summary.total > 0
    && summary.current === summary.total
    && summary.stale === 0
    && summary.undated === 0
    && summary.unavailable === 0
    && summary.statement === 0
    && summary.manual === 0;
  return summary;
}
