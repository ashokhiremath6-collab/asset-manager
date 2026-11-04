import { useState } from "react";
import { HistoryWorkspace } from "@/components/HistoryModeControls";
import { StatementDateBasis, StatementDatePolicy } from "@/components/StatementDateBasis";
import { useQuery } from "@tanstack/react-query";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { api } from "@/lib/api";
import { selectPmsPeriodRows, summarizePmsPeriodRows } from "@/lib/pms-period-view";
import { type PeriodInvestmentRow } from "@shared/period-report";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Report {
  startDate: string;
  endDate: string;
  openingDate: string;
  investments: PeriodInvestmentRow[];
}

const money = (value: number | null, currency: string) => value == null ? "Unavailable" :
  new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);

export default function PmsPeriodReturns({ entityName, search }: { entityName: string; search: string }) {
  const scope = useEntityFilter();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [start, setStart] = useState("2026-04-01");
  const [end, setEnd] = useState(today);
  const [requested, setRequested] = useState<{ start: string; end: string } | null>(null);
  const scopeKey = JSON.stringify([scope.entityIds, scope.includeUnassigned]);
  const valid = !!start && !!end && start < end && end <= today;
  const query = useQuery<Report>({
    queryKey: ["pms-period-performance", requested?.start, requested?.end, scopeKey],
    enabled: !!requested && (scope.entityIds == null || scope.entityIds.length > 0 || scope.includeUnassigned),
    queryFn: () => api.getPmsPeriodPerformance(requested!.start, requested!.end, scope.entityIds, scope.includeUnassigned),
    retry: false,
    staleTime: 60_000,
  });
  const report = requested?.start === start && requested.end === end &&
    query.data?.startDate === start && query.data.endDate === end ? query.data : null;
  const rows = selectPmsPeriodRows(report?.investments || [], entityName, search);
  const totals = report ? summarizePmsPeriodRows(rows, start, end) : [];
  return <HistoryWorkspace label="PMS" scope={scope.label} period={
    <section className="space-y-4" data-testid="pms-period-returns">
    <div>
      <h2 className="font-semibold">PMS period XIRR</h2>
      <p className="text-xs text-muted-foreground mt-1">
        Select a period. Uses saved statement values and actual contributions, withdrawals and distributions—not an average of fund returns.
      </p>
    </div>
    <div className="flex flex-wrap items-end gap-3">
      <div><Label htmlFor="pms-period-start">Start date</Label>
        <Input id="pms-period-start" type="date" value={start} max={end || today} onChange={e => setStart(e.target.value)} /></div>
      <div><Label htmlFor="pms-period-end">End date</Label>
        <Input id="pms-period-end" type="date" value={end} min={start} max={today} onChange={e => setEnd(e.target.value)} /></div>
      <Button disabled={!valid || query.isFetching} onClick={() => {
        if (requested?.start === start && requested.end === end) void query.refetch();
        else setRequested({ start, end });
      }}>{query.isFetching ? "Calculating…" : "Calculate period XIRR"}</Button>
    </div>
    {!valid && <p className="text-sm text-destructive">Choose a start before the end date; the end cannot be in the future.</p>}
    <p className="text-xs text-muted-foreground">
      Each boundary uses the nearest saved PMS statement. XIRR uses the actual statement dates shown below.
      Cash flows outside those actual dates are not included in this statement-based return.
      The existing since-inception returns below remain unchanged.
    </p>
    <StatementDatePolicy approximateCombined />
    {query.isError && <p role="alert" className="text-sm text-destructive">
      Could not load PMS period returns. If your session expired, sign in again; otherwise use Calculate to retry.
    </p>}
    {report && <>
      <p className="text-sm font-medium">Statement-based period XIRR — selected dates: {start} to {end} · {scope.label} · annualised</p>
      <div className="flex flex-wrap gap-3">{totals.map(total => <div key={total.currency} className="rounded border p-3">
        <p className="text-sm font-semibold">{total.complete ? "Total PMS holdings" : "PMS holdings — available subtotal"} ({total.currency})</p>
        <dl className="my-3 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-8">
          <div>
            <dt className="text-xs text-muted-foreground">Start date · {start}</dt>
            <dd className="text-lg font-semibold tabular-nums" data-testid={`pms-opening-total-${total.currency}`}>
              {money(total.investmentCount > 0 ? total.startValue : null, total.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">End date · {end}</dt>
            <dd className="text-lg font-semibold tabular-nums" data-testid={`pms-closing-total-${total.currency}`}>
              {money(total.investmentCount > 0 ? total.endValue : null, total.currency)}
            </dd>
          </div>
        </dl>
        <p className="mb-2 text-xs text-muted-foreground">Both totals cover the same {total.investmentCount} PMS investments with usable period evidence, using their nearest saved statements. Actual statement dates are listed below.</p>
        <p className="text-sm font-semibold">{!total.complete ? "Partial estimated combined" : total.statementWindowEstimated ? "Estimated combined" : "Combined"} period XIRR ({total.currency}): {total.irrPct == null ? "Unavailable" : `${total.irrPct.toFixed(2)}%`}</p>
        <p className="text-xs text-muted-foreground">{total.investmentCount} supported · {total.excludedCount} unavailable in the displayed scope</p>
        {!total.complete && <p className="text-xs text-amber-700">Partial estimate: excludes the unavailable investments listed below; not the whole PMS portfolio.</p>}
        {total.statementWindowEstimated && <p className="text-xs text-muted-foreground">Approximation using each included fund’s actual statement dates and recorded cash flows. Different windows are pooled, not averaged or treated as exact selected-date values. Long statement gaps can materially affect the estimate.</p>}
        {total.irrPct == null && <p className="text-xs text-amber-700">No usable dated cash-flow combination produces a valid XIRR.</p>}
      </div>)}</div>
      {!rows.length && <p className="text-sm">No PMS history matches the current scope and filters.</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead><tr className="border-b"><th className="p-2">PMS / owner</th><th className="p-2">Period XIRR</th>
            <th className="p-2">Opening / date</th><th className="p-2">Closing / date</th><th className="p-2">Contributions / receipts</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.key} className="border-b align-top" data-testid="pms-period-row">
            <td className="p-2 min-w-48">{row.name}<p className="text-xs text-muted-foreground">{row.entityName || "Unassigned"} · {row.currency}</p>
              {row.reasons.map(reason => <p key={reason} className="text-xs text-amber-700 mt-1">{reason}</p>)}
              <StatementDateBasis from={start} to={end} opening={row.startValuationDate} closing={row.endValuationDate} /></td>
            <td className="p-2 font-mono">{row.status !== "ok" || row.irrPct == null ? "Unavailable" : `${row.irrPct.toFixed(2)}%`}</td>
            <td className="p-2 whitespace-nowrap">{money(row.startValue, row.currency)}<p className="text-xs text-muted-foreground">{row.startValuationDate || "—"}</p></td>
            <td className="p-2 whitespace-nowrap">{money(row.endValue, row.currency)}<p className="text-xs text-muted-foreground">{row.endValuationDate || "—"}</p></td>
            <td className="p-2 whitespace-nowrap">{money(row.invested, row.currency)} / {money(row.withdrawn, row.currency)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
    {requested && !report && !query.isFetching && !query.isError &&
      <p className="text-xs text-muted-foreground">Select Calculate to load the selected period. No previous-period result is displayed.</p>}
  </section>} />;
}
