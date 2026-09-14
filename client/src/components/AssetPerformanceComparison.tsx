import { AlertTriangle, Calculator, CheckCircle2 } from "lucide-react";
import { formatAssetDate } from "@shared/asset-date";
import {
  performanceRateToPercentagePoints,
  type AssetPerformanceComparison,
} from "@shared/asset-performance";

export type { AssetPerformanceComparison } from "@shared/asset-performance";

function pct(value: number | null | undefined) {
  return value == null || !Number.isFinite(value)
    ? "—"
    : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function PerformanceMetric({
  label,
  value,
  sub,
  emphasis = false,
}: {
  label: string;
  value: string;
  sub?: string | null;
  emphasis?: boolean;
}) {
  return (
    <div className={`rounded-md border px-3 py-2 ${emphasis ? "border-primary/30 bg-primary/5" : "bg-muted/20"}`}>
      <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-1 font-mono text-sm font-semibold" data-private>{value}</div>
      {sub && <div className="mt-1 text-[10px] leading-snug text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function AssetPerformanceComparisonCard({
  performance,
  isLoading = false,
}: {
  performance: AssetPerformanceComparison;
  isLoading?: boolean;
}) {
  if (isLoading) {
    return (
      <div className="rounded-lg border bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
        Loading independent performance check…
      </div>
    );
  }

  const calculated = performanceRateToPercentagePoints(
    performance.calculatedXirr,
    performance.rateUnit,
  );
  const calculatedOnly = performance.presentation === "calculated-only";
  const reported = calculatedOnly ? null : performanceRateToPercentagePoints(
    performance.reportedXirr,
    performance.rateUnit,
  );
  const calculatedPostTax = performanceRateToPercentagePoints(
    performance.calculatedPostTaxXirr,
    performance.rateUnit,
  );
  const variance = calculatedOnly || performance.reportedReturnComparable === false ? null
    : performance.variancePercentagePoints
      ?? (calculated != null && reported != null ? calculated - reported : null);
  const status = performance.calculationStatus
    ?? (calculated != null ? "ok" : "unavailable");
  const calculatedAsOf = performance.asOfDate
    ? `${calculatedOnly ? "NAV valuation" : "Terminal value"} ${formatAssetDate(performance.asOfDate)}`
    : null;
  const reportedAsOf = performance.reportedSourceDetail || (performance.reportedAsOfDate
    ? `Statement ${formatAssetDate(performance.reportedAsOfDate)}`
    : performance.reportedSource || "Not reported");

  return (
    <section className="space-y-3" aria-label={calculatedOnly ? "Investment XIRR" : "Calculated and reported XIRR comparison"} data-testid="asset-performance-comparison">
      <div className="flex items-center gap-2">
        <Calculator className="size-4 text-muted-foreground" />
        <div>
          <h3 className="text-sm font-semibold">{calculatedOnly ? "Investment XIRR" : "Independent XIRR check"}</h3>
          <p className="text-[11px] text-muted-foreground">{performance.calculationBasis || "Calculated from dated ledger cash flows, not blended holding returns."}</p>
        </div>
      </div>

      <div className={`grid grid-cols-2 gap-2 ${calculatedOnly ? "" : "sm:grid-cols-4"}`}>
        <PerformanceMetric
          label="Calculated XIRR"
          value={pct(calculated)}
          sub={calculated != null
            ? `${performance.includedFlowCount ?? 0} ${performance.calculationBasis ? "cash flows" : "ledger entries"}${calculatedAsOf ? ` · ${calculatedAsOf}` : ""}`
            : calculatedAsOf}
          emphasis
        />
        {!calculatedOnly && <PerformanceMetric label={performance.reportedReturnLabel || "Reported XIRR"} value={pct(reported)} sub={reportedAsOf} />}
        {!calculatedOnly && <PerformanceMetric
          label="Variance"
          value={variance == null ? "—" : `${variance >= 0 ? "+" : ""}${variance.toFixed(2)} pp`}
          sub={performance.reportedReturnComparable === false ? "Different return methods; not directly comparable" : "Calculated minus reported"}
        />}
        <PerformanceMetric
          label="After-tax XIRR"
          value={pct(calculatedPostTax)}
          sub={calculatedPostTax == null ? "No complete tax-adjusted ledger" : "Uses net investor cash"}
        />
      </div>

      {performance.historyReviewNote && (
        <p className="rounded-md border bg-muted/20 p-3 text-xs text-muted-foreground" data-testid="performance-history-review">
          {performance.historyReviewNote}
        </p>
      )}
      {status === "ok" && calculated != null && !performance.historyReviewNote && (
        <div className="flex items-start gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-xs">
          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
          <span>
            {performance.calculationBasis ? "Calculated using the basis described above." : "Complete dated history was used for this independent calculation."}
            {variance != null && ` It is ${Math.abs(variance).toFixed(2)} percentage points ${variance >= 0 ? "above" : "below"} the reported figure.`}
          </span>
        </div>
      )}

      {(status === "incomplete" || status === "unavailable") && (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
          <div>
            <p className="font-medium text-amber-700 dark:text-amber-400">{calculatedOnly ? "XIRR cannot be calculated from the current records." : "Calculated XIRR unavailable—complete history required."}</p>
            <p className="mt-0.5 text-muted-foreground">
              {performance.unavailableReason || "Record every dated investment and investor receipt before calculating XIRR. Purchase value alone is not treated as transaction history."}
            </p>
          </div>
        </div>
      )}

      {status === "not-applicable" && (
        <div className="rounded-md border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
          {performance.unavailableReason || "XIRR is not applicable to this balance."}
        </div>
      )}

      {(performance.afterValuationFlowCount ?? 0) > 0 && (
        <div className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
          {performance.afterValuationFlowCount} cash flow{performance.afterValuationFlowCount === 1 ? "" : "s"} after the terminal valuation will enter XIRR after a newer valuation is recorded.
        </div>
      )}
    </section>
  );
}