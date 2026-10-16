import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Calculator, ChevronDown, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency } from "@/lib/utils";
import { currentIstIsoDate } from "../../../shared/ist-date";
import { formatAssetDate } from "../../../shared/asset-date";

type PortfolioEstimate = {
  startDate: string;
  endDate: string;
  openingDate: string;
  closingDate: string;
  monthlyWithdrawal: number;
  withdrawals: Array<{ date: string; amount: number }>;
  withdrawalTotal: number;
  openingValue: number | null;
  closingValue: number | null;
  knownOpeningSubtotal: number | null;
  knownClosingSubtotal: number | null;
  gain: number | null;
  irrPct: number | null;
  complete: boolean;
  includedCount?: number;
  excludedCount?: number;
  registerEstimatedCount?: number;
  issues: string[];
  classes: Array<{
    assetClass: string;
    startValue: number | null;
    endValue: number | null;
    startComplete: boolean;
    endComplete: boolean;
  }>;
  valuationRows: Array<{
    key: string;
    name: string;
    entityName?: string | null;
    assetClass: string;
    startValue: number | null;
    endValue: number | null;
    startValuationDate: string | null;
    endValuationDate: string | null;
    reasons: string[];
  }>;
  openingSource: string | null;
};

const formatDate = (date: string | null | undefined) =>
  date ? formatAssetDate(date) : "Unavailable";

function amount(value: number | null) {
  return value == null ? "—" : formatCurrency(value, "INR");
}

export function PortfolioPeriodEstimate({
  entityIds,
  includeUnassigned = false,
  scopeLabel,
  currentDashboardValue,
}: {
  entityIds?: string[];
  includeUnassigned?: boolean;
  scopeLabel: string;
  currentDashboardValue?: number | null;
}) {
  const [startDate, setStartDate] = useState("2026-04-01");
  const [endDate, setEndDate] = useState("2026-10-01");
  const [submittedRange, setSubmittedRange] = useState<{ startDate: string; endDate: string } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const todayIst = currentIstIsoDate(new Date());
  const normalizedIds = useMemo(
    () => (entityIds ? [...entityIds].sort() : undefined),
    [entityIds],
  );
  const scopeKey = `${normalizedIds?.join(",") ?? "all"}|unassigned:${includeUnassigned ? "1" : "0"}`;
  const validationError = !startDate || !endDate
    ? "Choose both boundary dates."
    : !/^\d{4}-\d{2}-01$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)
      ? "The opening date must be the first day of a month; choose any valid closing date."
      : startDate >= endDate
        ? "The closing date must be after the opening date."
        : startDate > todayIst || endDate > todayIst
          ? "Dates cannot be in the future (India time)."
          : null;

  const estimateQuery = useQuery<PortfolioEstimate>({
    queryKey: [
      "dashboard-portfolio-estimate",
      submittedRange?.startDate ?? null,
      submittedRange?.endDate ?? null,
      normalizedIds ?? null,
      includeUnassigned,
    ],
    enabled: isOpen && submittedRange !== null,
    retry: false,
    // Reviewing/capturing a calculated report must not start another request
    // merely because the user switches back to this browser tab.
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!submittedRange) throw new Error("Choose a period to calculate.");
      const query = new URLSearchParams({
        startDate: submittedRange.startDate,
        endDate: submittedRange.endDate,
      });
      if (normalizedIds !== undefined) query.set("entityIds", normalizedIds.join(","));
      if (includeUnassigned) query.set("includeUnassigned", "1");
      const response = await fetch(`/api/dashboard/portfolio-estimate?${query.toString()}`, {
        credentials: "include",
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.message || body.error || response.statusText || "Could not calculate estimate.");
      }
      return body as PortfolioEstimate;
    },
  });

  const calculate = () => {
    if (validationError || estimateQuery.isFetching) return;
    if (submittedRange?.startDate === startDate && submittedRange.endDate === endDate) {
      void estimateQuery.refetch();
    } else {
      setSubmittedRange({ startDate, endDate });
    }
  };
  const estimate = estimateQuery.data;
  const rangeMatchesRequest = !!estimate && !!submittedRange &&
    estimate.startDate === submittedRange.startDate && estimate.endDate === submittedRange.endDate;
  const excludedRows = estimate?.valuationRows.filter(row =>
    (!estimate.openingSource && row.startValue == null) || row.endValue == null) ?? [];

  return (
    <details
      className="rounded-lg border bg-card text-card-foreground"
      data-testid="portfolio-period-estimate"
      onToggle={(event) => setIsOpen(event.currentTarget.open)}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block text-sm font-semibold">Portfolio period XIRR (estimated)</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{scopeLabel}</span>
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform [details[open]_&]:rotate-180" />
      </summary>

      <div className="space-y-4 border-t px-4 py-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs font-medium">
              Requested opening boundary
              <Input
                aria-label="Requested opening boundary date"
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className="h-9"
              />
            </label>
            <label className="grid gap-1.5 text-xs font-medium">
              Requested closing boundary
              <Input
                aria-label="Requested closing boundary date"
                type="date"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className="h-9"
              />
            </label>
          </div>
          <Button type="button" onClick={calculate} disabled={!!validationError || estimateQuery.isFetching}
            aria-busy={estimateQuery.isFetching} className="shrink-0">
            {estimateQuery.isFetching
              ? <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin" data-testid="portfolio-calculation-spinner" />
              : <Calculator aria-hidden="true" className="mr-2 size-4" />}
            {estimateQuery.isFetching ? "Calculating…" : "Calculate"}
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          Opening uses the previous month-end. A closing date on the 1st uses the previous month-end;
          any other closing date uses that day's position. To value 15 October, select 15 October.
          Monthly statements retain their disclosed source dates. Expenses are scheduled only at completed month-ends.
        </p>
        <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          Expense assumption: <strong className="font-semibold text-foreground">₹30 lakh per month</strong> for the selected scope, with no additions.
          The scheduled expenses are treated as positive receipts for XIRR; the closing value is already after these expenses.
        </div>

        {validationError && (
          <p role="alert" className="flex items-start gap-2 text-xs text-destructive">
            <AlertCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {validationError}
          </p>
        )}

        {!submittedRange && (
          <p className="text-xs text-muted-foreground">Choose a valid period, then calculate to load its estimate.</p>
        )}

        {submittedRange && estimateQuery.isFetching && (
          <div aria-label="Loading portfolio estimate" aria-busy="true" role="status" className="space-y-2">
            <p className="text-sm text-muted-foreground">{rangeMatchesRequest
              ? "Refreshing the calculation. The last successful result remains visible below."
              : "Calculating portfolio values and period XIRR…"}</p>
            {!rangeMatchesRequest && <>
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-20 w-full" />
            </>}
          </div>
        )}

        {submittedRange && estimateQuery.isError && (
          <div role="alert" className="flex flex-col gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium">{rangeMatchesRequest
                ? "The refresh failed. The last successful result is still displayed below; it has not been updated."
                : "The period estimate could not be loaded."}</p>
              <p className="mt-1 text-xs text-muted-foreground">{estimateQuery.error instanceof Error ? estimateQuery.error.message : "Please try again."}</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void estimateQuery.refetch()}>
              <RefreshCw aria-hidden="true" className="mr-2 size-3.5" />
              Retry
            </Button>
          </div>
        )}

        {rangeMatchesRequest && estimate && (
          <div className="space-y-4">
            {currentDashboardValue != null && Number.isFinite(currentDashboardValue) &&
              <div className="rounded-md border bg-muted/30 p-3 text-xs" data-testid="portfolio-current-value-reference">
                <p>Current dashboard reference · {formatDate(todayIst)}: <strong data-private>{amount(currentDashboardValue)}</strong></p>
                <p className="mt-1 text-muted-foreground">
                  Historical closing position requested: {formatDate(estimate.closingDate)}.
                  {estimate.knownClosingSubtotal != null && <>
                    {" "}Difference from current dashboard: <span data-private>{amount(currentDashboardValue - estimate.knownClosingSubtotal)}</span>.
                  </>}
                  {" "}Different valuation dates and coverage can change this total; the current value is not substituted into historical XIRR.
                </p>
              </div>}
            {!estimate.complete && estimate.knownClosingSubtotal != null &&
              estimate.knownClosingSubtotal !== estimate.closingValue &&
              <div className="rounded-md border bg-background p-3" data-testid="portfolio-known-closing">
                <p className="text-xs font-medium">All available closing valuations</p>
                <p className="mt-1 font-mono text-lg font-semibold" data-private>{amount(estimate.knownClosingSubtotal)}</p>
                <p className="text-xs text-muted-foreground">Includes closing values even where opening evidence is missing. This is still a known subtotal, not a verified whole-portfolio value. The XIRR below uses only matched opening/closing coverage.</p>
              </div>}
            {!!estimate.registerEstimatedCount && <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="portfolio-register-assumptions">
              {estimate.registerEstimatedCount} investments use unchanged-value assumptions where dated values are missing. Recorded dated valuations take precedence. These assumptions are not saved transactions.
            </p>}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-md border bg-background p-3">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{estimate.complete ? "Estimated annualised XIRR" : "Partial estimated annualised XIRR"}</p>
                <p className="mt-1 font-mono text-lg font-semibold tabular-nums" data-private>
                  {estimate.irrPct != null
                    ? `${estimate.irrPct.toFixed(2)}%`
                    : "Unavailable"}
                </p>
                {!estimate.complete && <p className="text-[11px] text-muted-foreground">Not the whole portfolio. Only matching opening/closing coverage is included; full assumed expenses retained.</p>}
                {estimate.includedCount != null && <p className="text-[11px] text-muted-foreground">{estimate.includedCount} investments included · {estimate.excludedCount ?? 0} excluded. Unsupported classes are listed in the gaps below.</p>}
              </div>
              <div className="rounded-md border bg-background p-3">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Opening value</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums" data-private>{amount(estimate.openingValue)}</p>
                {estimate.openingValue == null && <p className="text-[11px] text-muted-foreground">Known subtotal: {amount(estimate.knownOpeningSubtotal)} (partial)</p>}
              </div>
              <div className="rounded-md border bg-background p-3">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{estimate.complete ? "Closing value · after expenses" : "Return-scope closing value · after expenses"}</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums" data-private>{amount(estimate.closingValue)}</p>
                {estimate.closingValue == null && <p className="text-[11px] text-muted-foreground">Known subtotal: {amount(estimate.knownClosingSubtotal)} (partial)</p>}
              </div>
              <div className="rounded-md border bg-background p-3">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Scheduled withdrawals</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums" data-private>{amount(estimate.withdrawalTotal)}</p>
                <p className="text-[11px] text-muted-foreground">{estimate.withdrawals.length} monthly receipt{estimate.withdrawals.length === 1 ? "" : "s"}</p>
              </div>
            </div>

            {excludedRows.length > 0 && <details open className="rounded-md border p-3" data-testid="portfolio-excluded-investments">
              <summary className="cursor-pointer text-sm font-medium">
                Investments excluded from XIRR ({excludedRows.length})
              </summary>
              <p className="mt-2 text-xs text-muted-foreground">These are the excluded investments, not the longer list of date and estimation disclosures.</p>
              <ul className="mt-2 space-y-3 text-xs">
                {excludedRows.map(row => <li key={row.key}>
                  <p className="font-medium">{row.name}{row.entityName ? ` · ${row.entityName}` : ""} · {row.assetClass}</p>
                  <p>Missing: {[!estimate.openingSource && row.startValue == null ? "opening value" : "",
                    row.endValue == null ? "closing value" : ""].filter(Boolean).join(" and ")}.</p>
                  {row.reasons.map((reason, index) => <p key={index} className="text-muted-foreground">{reason}</p>)}
                </li>)}
              </ul>
            </details>}
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-[520px] border-collapse text-xs">
                <caption className="sr-only">Portfolio estimate requested and actual boundary dates, values, and gain</caption>
                <thead className="bg-muted/40 text-muted-foreground">
                  <tr>
                    <th scope="col" className="border-b px-3 py-2 text-left font-medium">Boundary</th>
                    <th scope="col" className="border-b px-3 py-2 text-left font-medium">Requested date</th>
                    <th scope="col" className="border-b px-3 py-2 text-left font-medium">Actual date</th>
                    <th scope="col" className="border-b px-3 py-2 text-right font-medium">Value</th>
                    <th scope="col" className="border-b px-3 py-2 text-right font-medium">Known subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row" className="border-b px-3 py-2 text-left font-medium">Opening</th>
                    <td className="border-b px-3 py-2">{formatDate(estimate.startDate)}</td>
                    <td className="border-b px-3 py-2">{formatDate(estimate.openingDate)}</td>
                    <td className="border-b px-3 py-2 text-right font-mono tabular-nums" data-private>{amount(estimate.openingValue)}</td>
                    <td className="border-b px-3 py-2 text-right font-mono tabular-nums" data-private>{amount(estimate.knownOpeningSubtotal)}{estimate.openingValue == null ? " · partial" : ""}</td>
                  </tr>
                  <tr>
                    <th scope="row" className="px-3 py-2 text-left font-medium">Closing</th>
                    <td className="px-3 py-2">{formatDate(estimate.endDate)}</td>
                    <td className="px-3 py-2">{formatDate(estimate.closingDate)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums" data-private>{amount(estimate.closingValue)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums" data-private>{amount(estimate.knownClosingSubtotal)}{estimate.closingValue == null ? " · partial" : ""}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <details className="rounded-md border">
              <summary className="cursor-pointer px-3 py-2.5 text-xs font-medium">Audit monthly expense receipts ({estimate.withdrawals.length})</summary>
              <div className="border-t">
                {estimate.withdrawals.length ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[280px] text-xs">
                      <thead className="bg-muted/30 text-muted-foreground">
                        <tr><th scope="col" className="px-3 py-2 text-left font-medium">Receipt date</th><th scope="col" className="px-3 py-2 text-right font-medium">Amount</th></tr>
                      </thead>
                      <tbody>{estimate.withdrawals.map((withdrawal, index) => (
                        <tr key={`${withdrawal.date}-${index}`} className="border-t">
                          <td className="px-3 py-2">{formatDate(withdrawal.date)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums" data-private>{amount(withdrawal.amount)}</td>
                        </tr>
                      ))}</tbody>
                      <tfoot className="border-t bg-muted/30 font-semibold">
                        <tr><th scope="row" className="px-3 py-2 text-left">Total</th><td className="px-3 py-2 text-right font-mono tabular-nums" data-private>{amount(estimate.withdrawalTotal)}</td></tr>
                      </tfoot>
                    </table>
                  </div>
                ) : <p className="px-3 py-3 text-xs text-muted-foreground">No withdrawal schedule was returned.</p>}
              </div>
            </details>

            <details className="rounded-md border">
              <summary className="cursor-pointer px-3 py-2.5 text-xs font-medium">Review gaps, asset classes &amp; valuation source dates</summary>
              <div className="space-y-4 border-t p-3">
                {estimate.issues.length > 0 && (
                  <section aria-labelledby="portfolio-estimate-gaps" className="space-y-2">
                    <h4 id="portfolio-estimate-gaps" className="text-xs font-semibold">Coverage gaps</h4>
                    <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">{estimate.issues.map((issue, index) => <li key={`${issue}-${index}`}>{issue}</li>)}</ul>
                  </section>
                )}
                <section className="space-y-2">
                  <h4 className="text-xs font-semibold">Asset-class coverage</h4>
                  {estimate.classes.length ? (
                    <div className="overflow-x-auto rounded border">
                      <table className="w-full min-w-[440px] text-xs">
                        <thead className="bg-muted/30 text-muted-foreground"><tr>
                          <th scope="col" className="px-3 py-2 text-left font-medium">Asset class</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">Opening value</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">Closing value</th>
                        </tr></thead>
                        <tbody>{estimate.classes.map((row) => <tr key={row.assetClass} className="border-t">
                          <th scope="row" className="px-3 py-2 text-left font-medium">{row.assetClass}</th>
                          <td className="px-3 py-2 text-right font-mono tabular-nums" data-private>{amount(row.startValue)}{!row.startComplete ? " · partial" : ""}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums" data-private>{amount(row.endValue)}{!row.endComplete ? " · partial" : ""}</td>
                        </tr>)}</tbody>
                      </table>
                    </div>
                  ) : <p className="text-xs text-muted-foreground">No asset-class rows returned.</p>}
                </section>
                <section className="space-y-2">
                  <h4 className="text-xs font-semibold">Position valuation dates &amp; reasons</h4>
                  {estimate.valuationRows.length ? estimate.valuationRows.map((row) => (
                    <div key={row.key} className="border-b pb-2 text-xs last:border-0">
                      <p className="font-medium">{row.name} <span className="font-normal text-muted-foreground">· {row.assetClass}</span></p>
                      <p className="mt-1 text-muted-foreground">Opening {amount(row.startValue)} on {formatDate(row.startValuationDate)} · Closing {amount(row.endValue)} on {formatDate(row.endValuationDate)}</p>
                      {row.reasons.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">{row.reasons.map((reason, index) => <li key={`${row.key}-${index}`}>{reason}</li>)}</ul>}
                    </div>
                  )) : <p className="text-xs text-muted-foreground">No position-level valuation rows returned.</p>}
                </section>
                <p className="text-xs text-muted-foreground">Opening source: {estimate.openingSource || "Not provided"}</p>
              </div>
            </details>

            {estimate.gain != null && (
              <p className="text-xs text-muted-foreground" data-private>Estimated gain over this period: {formatCurrency(estimate.gain, "INR")}.</p>
            )}
            <p className="border-t pt-3 text-xs leading-relaxed text-muted-foreground">
              This is an estimate based on available valuations and the stated monthly expense assumption—not a realised return or a forecast. Missing source history is not treated as zero. XIRR is shown only when the API marks the period complete and returns a rate.
            </p>
          </div>
        )}
      </div>
    </details>
  );
}

export default PortfolioPeriodEstimate;
