import { AlertTriangle, CheckCircle2, CircleHelp, Database } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ValuationMark } from "@shared/valuation-mark";

/**
 * The valuation mark is deliberately rendered independently from a value.
 * A statement or manually entered value can be perfectly usable while still
 * not being a live market valuation, and an unavailable mark must not become
 * a misleading zero.
 */
export type ValuationLike = Omit<Partial<ValuationMark>, "source" | "status"> & {
  source?: ValuationMark["source"] | string | null;
  status?: ValuationMark["status"] | string | null;
};

type LegacyValuationFields = {
  valuation?: ValuationLike | null;
  valuationSource?: string | null;
  priceDate?: string | null;
  asOfDate?: string | null;
  valuationDate?: string | null;
  priceStatus?: string | null;
  stale?: boolean | null;
  livePriced?: boolean | null;
  reason?: string | null;
};

export interface ValuationCoverage {
  marketCurrent?: number;
  marketTotal?: number;
  current?: number;
  stale?: number;
  undated?: number;
  unavailable?: number;
  statement?: number;
  manual?: number;
  total?: number;
  complete?: boolean;
}

type ValuationCoverageRow = {
  valuation?: ValuationLike | null;
  valuationSource?: string | null;
  priceDate?: string | null;
  asOfDate?: string | null;
  valuationDate?: string | null;
  priceStatus?: string | null;
  stale?: boolean | null;
  livePriced?: boolean | null;
  reason?: string | null;
  value?: unknown;
  currentValue?: unknown;
  marketValue?: unknown;
  amount?: unknown;
  latestValue?: unknown;
  latestNav?: unknown;
  navLatest?: unknown;
  marketPrice?: unknown;
};

const SOURCES = new Set(["market-close", "nav", "statement", "manual"]);
const STATUSES = new Set(["current", "stale", "reported", "undated", "unavailable"]);

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(parsed));
}

function sourceLabel(source: string | null | undefined) {
  switch (source) {
    case "market-close": return "Market close";
    case "nav": return "NAV";
    case "statement": return "Statement";
    case "manual": return "Manual";
    default: return source || "Valuation";
  }
}

function statusLabel(status: string) {
  switch (status) {
    case "current": return "Current";
    case "stale": return "Stale";
    case "reported": return "Reported";
    case "undated": return "Undated";
    case "unavailable": return "Unavailable";
    default: return status;
  }
}

/**
 * Converts the pre-provenance response fields still returned by older
 * endpoints to the shared mark shape. This keeps a partially rolled-out
 * backend readable without ever calling statement/manual values live.
 */
export function normalizeValuation(
  fields?: LegacyValuationFields | ValuationCoverageRow | null,
): ValuationLike | null {
  if (fields?.valuation) {
    const mark = fields.valuation;
    return {
      ...mark,
      source: SOURCES.has(String(mark.source)) ? mark.source : "statement",
      status: STATUSES.has(String(mark.status))
        ? mark.status
        : mark.asOfDate
          ? "undated"
          : "unavailable",
    };
  }

  const oldSource = String(fields?.valuationSource || "").toLowerCase();
  const source = oldSource === "live" || oldSource === "cached" || oldSource === "market-close"
    ? "market-close"
    : oldSource === "nav" ? "nav"
      : oldSource === "manual" ? "manual"
        : oldSource === "statement" ? "statement"
          : fields?.livePriced ? "market-close" : null;
  const asOfDate = fields?.asOfDate || fields?.valuationDate || fields?.priceDate || null;
  if (!source && !asOfDate && !fields?.priceStatus) return null;
  const oldStatus = String(fields?.priceStatus || "").toLowerCase();
  const status = (STATUSES.has(oldStatus)
    ? oldStatus
    : fields?.stale ? "stale"
      : asOfDate ? "current"
        : "undated") as ValuationLike["status"];
  return {
    value: null,
    currency: "INR",
    asOfDate,
    source: source || "statement",
    status,
    expectedDate: null,
    reason: fields?.reason || null,
  };
}

function rowHasFiniteValue(row: ValuationCoverageRow | null | undefined): boolean {
  if (!row) return false;
  const candidate = row.value
    ?? row.currentValue
    ?? row.marketValue
    ?? row.amount
    ?? row.latestValue
    ?? row.latestNav
    ?? row.navLatest
    ?? row.marketPrice;
  return candidate !== null && candidate !== undefined && candidate !== "" && Number.isFinite(Number(candidate));
}

/**
 * Array endpoints predate the envelope-shaped coverage contract. Derive the
 * same bounded summary from the rows actually rendered by a page so an
 * array response cannot silently produce a blank coverage notice. A row
 * without a usable mark is retained as undated/unavailable rather than being
 * filtered out of the denominator.
 */
export function summarizeValuations(rows: readonly unknown[] | null | undefined): ValuationCoverage {
  const summary: ValuationCoverage = {
    marketCurrent: 0,
    marketTotal: 0,
    current: 0,
    stale: 0,
    undated: 0,
    unavailable: 0,
    statement: 0,
    manual: 0,
    total: rows?.length || 0,
    complete: false,
  };
  for (const item of rows || []) {
    const row = (item && typeof item === "object" ? item : null) as ValuationCoverageRow | null;
    const normalized = normalizeValuation(row);
    const mark = normalized || {
      value: rowHasFiniteValue(row)
        ? Number(row?.value ?? row?.currentValue ?? row?.marketValue ?? row?.amount ?? row?.latestValue ?? row?.latestNav ?? row?.navLatest ?? row?.marketPrice)
        : null,
      currency: "INR",
      asOfDate: null,
      source: null,
      status: rowHasFiniteValue(row) ? "undated" as const : "unavailable" as const,
      expectedDate: null,
      reason: rowHasFiniteValue(row)
        ? "Valuation observation date is unavailable"
        : "Valuation evidence is unavailable",
    };
    const status = (String(mark.status || "unavailable") === "reported"
      ? "undated"
      : String(mark.status || "unavailable")) as keyof Pick<ValuationCoverage, "current" | "stale" | "undated" | "unavailable">;
    if (status in summary) summary[status] = Number(summary[status] || 0) + 1;
    if (mark.source === "market-close" || mark.source === "nav") {
      summary.marketTotal = Number(summary.marketTotal || 0) + 1;
      if (status === "current") summary.marketCurrent = Number(summary.marketCurrent || 0) + 1;
    }
    if (mark.source === "statement") summary.statement = Number(summary.statement || 0) + 1;
    if (mark.source === "manual") summary.manual = Number(summary.manual || 0) + 1;
  }
  summary.complete = Number(summary.total || 0) > 0
    && summary.current === summary.total
    && summary.stale === 0
    && summary.undated === 0
    && summary.unavailable === 0
    && summary.statement === 0
    && summary.manual === 0;
  return summary;
}

function statusIcon(status: string) {
  if (status === "current") return CheckCircle2;
  if (status === "unavailable") return CircleHelp;
  if (status === "undated" || status === "reported") return Database;
  return AlertTriangle;
}

export function ValuationStatus({
  valuation,
  source,
  asOfDate,
  stale,
  className,
  compact = false,
}: {
  valuation?: ValuationLike | null;
  /** Legacy fields are accepted so this component can be adopted endpoint by endpoint. */
  source?: string | null;
  asOfDate?: string | null;
  stale?: boolean | null;
  className?: string;
  compact?: boolean;
}) {
  const mark = valuation
    ? normalizeValuation({ valuation })
    : normalizeValuation({ valuationSource: source, asOfDate, priceDate: asOfDate, stale });
  if (!mark) return null;

  const status = String(mark.status || "unavailable");
  const sourceName = sourceLabel(mark.source);
  const date = formatDate(mark.asOfDate);
  const StatusIcon = statusIcon(status);
  const isSafeCurrent = status === "current" && mark.source !== "statement" && mark.source !== "manual";
  const colour = isSafeCurrent
    ? "text-emerald-700 dark:text-emerald-400"
     : status === "unavailable" || status === "undated" || status === "stale" || status === "reported"
      ? "text-amber-700 dark:text-amber-400"
      : "text-sky-700 dark:text-sky-400";
  const details = [
    statusLabel(status),
    sourceName,
    date ? `as of ${date}` : null,
  ].filter(Boolean).join(" · ");

  return (
    <span
      className={cn("inline-flex max-w-full items-start gap-1 whitespace-normal leading-tight", colour, compact ? "text-[10px]" : "text-[11px]", className)}
      title={mark.reason || details}
      aria-label={details}
      data-testid="valuation-status"
      data-valuation-status={status}
      data-valuation-source={String(mark.source || "")}
    >
      <StatusIcon className={cn(compact ? "size-2.5" : "size-3", "shrink-0")} />
      <span className="min-w-0 break-words">{details}</span>
    </span>
  );
}

export function ValuationCoverageNotice({
  coverage,
  className,
  compact = false,
}: {
  coverage?: ValuationCoverage | null;
  className?: string;
  compact?: boolean;
}) {
  if (!coverage) return null;
  const current = Number(coverage.current || 0);
  const stale = Number(coverage.stale || 0);
  const undated = Number(coverage.undated || 0);
  const unavailable = Number(coverage.unavailable || 0);
  const statement = Number(coverage.statement || 0);
  const manual = Number(coverage.manual || 0);
  const total = Number(coverage.total || current + stale + undated + unavailable);
  if (total === 0) return null;

  // Source totals overlap all statuses. Subtracting them from `current`
  // incorrectly subtracts undated/stale statement values a second time.
  const currentLive = coverage.marketCurrent == null
    ? (statement + manual === 0 ? current : null)
    : Number(coverage.marketCurrent);
  const marketTotal = Number(coverage.marketTotal ?? Math.max(0, total - statement - manual));
  const incomplete = stale > 0 || undated > 0 || unavailable > 0;
  const details = [
    marketTotal > 0 && currentLive != null ? `${currentLive}/${marketTotal} market/NAV values up to date` : null,
    stale ? `${stale} older valuations` : null,
    undated ? `${undated} valuations need dates` : null,
    unavailable ? `${unavailable} unavailable valuations` : null,
    !marketTotal && !incomplete ? `${total} recorded valuations` : null,
  ].filter(Boolean).join(" · ");
  const sources = [
    statement ? `${statement} statement` : null,
    manual ? `${manual} manual` : null,
  ].filter(Boolean).join(" · ");
  const isComplete = coverage.complete === true && !incomplete;

  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md border px-3 py-2 text-xs",
        incomplete
          ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
          : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200",
        className,
      )}
      data-testid="valuation-coverage-notice"
      data-valuation-complete={isComplete ? "true" : "false"}
      data-valuation-current-raw={String(current)}
      data-valuation-current-live={String(currentLive)}
      role={incomplete ? "status" : undefined}
    >
      {incomplete ? <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> : <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />}
      <span>
        <span className="font-medium">Valuation coverage: {details}.</span>
        {sources && <span className="ml-1">Recorded values: {sources}. These use their recorded valuation dates, not daily market prices.</span>}
        {!compact && incomplete && <span className="ml-1">Review older or undated entries in their asset sections; refreshing market prices cannot supply missing statement dates.</span>}
      </span>
    </div>
  );
}
