import {
  buildValuationMark,
  summarizeValuations,
  type ValuationMark,
  type ValuationMarkSource,
  type ValuationSummary,
} from "@shared/valuation-mark";

export type StoredHoldingMarkOptions = {
  value?: number | null;
  currency?: string | null;
  asOfDate?: string | null;
  expectedDate?: string | null;
  fx?: ValuationMark["fx"];
  source?: ValuationMarkSource;
  reason?: string | null;
  now?: Date;
};

function finite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function sourceForHolding(holding: Record<string, any>): "statement" | "manual" {
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? holding.rawRowJson as Record<string, unknown>
    : {};
  return holding.valuationSource === "manual"
    || holding.source === "manual"
    || holding.sourceKind === "manual"
    || raw.sourceKind === "manual"
    ? "manual"
    : "statement";
}

/**
 * Mark a stored value without borrowing a purchase/updated timestamp.  The
 * caller must provide the statement/snapshot date when one exists.
 */
export function markStoredHolding(
  holding: Record<string, any>,
  options: StoredHoldingMarkOptions = {},
): ValuationMark {
  const currency = String(options.currency || holding.currency || "INR").trim().toUpperCase() || "INR";
  const value = Object.prototype.hasOwnProperty.call(options, "value")
    ? finite(options.value)
    : finite(holding.currentValue);
  const asOfDate = Object.prototype.hasOwnProperty.call(options, "asOfDate")
    ? options.asOfDate
    : holding.asOfDate ?? null;
  return buildValuationMark({
    value,
    currency,
    asOfDate,
    source: options.source ?? sourceForHolding(holding),
    expectedDate: options.expectedDate ?? null,
    reason: options.reason ?? null,
    fx: options.fx,
  }, options.now);
}

export function aggregateValuationMarks(marks: readonly ValuationMark[]): ValuationSummary {
  return summarizeValuations([...marks]);
}

/** The weakest (oldest) dated evidence, used for mixed-date coverage labels. */
export function minimumValuationDate(marks: readonly ValuationMark[]): string | null {
  return marks
    .map((mark) => mark.asOfDate)
    .filter((date): date is string => !!date)
    .sort()[0] ?? null;
}
