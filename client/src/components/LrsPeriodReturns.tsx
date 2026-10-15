import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import type { PeriodAggregateRow, PeriodInvestmentRow } from "@shared/period-report";
import { StatementDateBasis, StatementDatePolicy } from "@/components/StatementDateBasis";

type Report = { from: string; to: string; investments: PeriodInvestmentRow[];
  total: PeriodAggregateRow; dates: string[]; excludedCash: number };

export function LrsPeriodReturns({ entityIds, includeUnassigned, advisorId, investmentType, embedded = false }: {
  entityIds: string[] | null; includeUnassigned: boolean; advisorId?: string; investmentType?: string;
  embedded?: boolean;
}) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [from, setFrom] = useState("2026-04-01"), [to, setTo] = useState(today);
  const [requested, setRequested] = useState<{ from: string; to: string } | null>(null);
  const { privacyMode } = usePrivacy();
  const scope = JSON.stringify([entityIds, includeUnassigned, advisorId, investmentType]);
  const valid = !!from && !!to && from < to && to <= today;
  const query = useQuery<Report>({
    queryKey: ["lrs-period-returns", scope, requested],
    enabled: !!requested, retry: false, staleTime: 60_000,
    queryFn: async () => {
      const params = new URLSearchParams(requested!);
      params.set("nearestStatements", "1");
      if (entityIds !== null) params.set("entityIds", entityIds.join(","));
      if (includeUnassigned) params.set("includeUnassigned", "1");
      if (advisorId && advisorId !== "all") params.set("advisorId", advisorId);
      if (investmentType && investmentType !== "all") params.set("investmentType", investmentType);
      const response = await fetch(`/api/lrs/period-performance?${params}`, { credentials: "include" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not load LRS period returns.");
      return result;
    },
  });
  const report = requested?.from === from && requested.to === to &&
    query.data?.from === from && query.data.to === to ? query.data : null;
  const money = (value: number | null) => value == null ? "Unavailable" : privacyMode ? "••••" :
    `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  const Panel = embedded ? "section" : "details";
  return <Panel className={embedded ? "" : "rounded-lg border bg-card p-4"} data-testid="lrs-period-returns">
    {!embedded && <summary className="cursor-pointer font-semibold">LRS period XIRR (INR)</summary>}
    <div className="mt-4 space-y-4 text-sm">
      <p>Select any start and end dates. Uses nearest saved dated values and reconciled history.
        Each boundary and cash flow is converted at its own dated exchange rate—not today’s rate.
        The existing since-inception return is unchanged.</p>
      <StatementDatePolicy />
      <div className="flex flex-wrap items-end gap-3">
        <label>Start date<Input type="date" aria-label="LRS period start date" max={to}
          value={from} onChange={e => setFrom(e.target.value)} list="lrs-period-dates" /></label>
        <label>End date<Input type="date" aria-label="LRS period end date" max={today} min={from}
          value={to} onChange={e => setTo(e.target.value)} list="lrs-period-dates" /></label>
        <datalist id="lrs-period-dates">{query.data?.dates.map(date => <option key={date} value={date} />)}</datalist>
        <Button disabled={!valid || query.isFetching} onClick={() =>
          requested?.from === from && requested.to === to ? void query.refetch() : setRequested({ from, to })}>
          {query.isFetching ? "Calculating…" : "Calculate period XIRR"}
        </Button>
      </div>
      {!valid && <p role="alert" className="text-destructive">Select a start before the end date; no future end date.</p>}
      {query.data?.dates.length ? <p className="text-xs text-muted-foreground">
        Saved valuation dates in this scope: {query.data.dates.join(", ")}. Coverage may differ by position.
      </p> : null}
      {requested && !report && !query.isFetching && !query.isError &&
        <p>Dates changed. Calculate again; no previous-period return is displayed.</p>}
      {query.isError && <p role="alert" className="text-destructive">{(query.error as Error).message}</p>}
      {report && !query.isFetching && <>
        <p className="font-medium">Statement-based period XIRR — selected dates: {from} to {to} · annualised XIRR in INR</p>
        <section className="rounded border p-3" data-testid="lrs-period-combined">
          <strong>{!report.total.complete ? "Partial estimated combined" : "Estimated combined"} investment period XIRR: {report.total.irrPct == null ? "Unavailable" : `${report.total.irrPct.toFixed(2)}%`}</strong>
          <p>{report.total.investmentCount} supported · {report.total.excludedCount} unavailable</p>
          {!report.total.complete && <p className="text-amber-700">Partial estimate: unavailable investments are excluded, not treated as zero.</p>}
          {report.total.irrPct == null && <p className="text-amber-700">No usable combination of dated values and cash flows produces a valid XIRR.</p>}
          <p className="text-xs text-muted-foreground">
            Combines actual investment cash flows, not average returns. Liquidity cash is excluded ({report.excludedCash} positions).
            This is an investment-only return, not the return of the entire LRS account including cash.
          </p>
        </section>
        {!report.investments.length && <p>No investment history matches the selected scope.</p>}
        <div className="grid gap-3 lg:grid-cols-2">{report.investments.map(row => <article key={row.key}
          className="min-w-0 rounded border p-3" data-testid="lrs-period-row">
          <h3 className="font-semibold break-words">{row.name}</h3>
          <p className="text-xs text-muted-foreground">{row.entityName || "Unassigned"} · {row.accountName}</p>
          <p className="font-semibold mt-2">Period XIRR: {row.status !== "ok" || row.irrPct == null ? "Unavailable" : `${row.irrPct.toFixed(2)}%`}</p>
          <p>Opening: {money(row.startValue)} · {row.startValuationDate || "Missing"}</p>
          <p>Closing: {money(row.endValue)} · {row.endValuationDate || "Missing"}</p>
          <StatementDateBasis from={from} to={to} opening={row.startValuationDate} closing={row.endValuationDate} />
          <p>Contributions: {money(row.status === "ok" ? row.invested : null)} · Receipts: {money(row.status === "ok" ? row.withdrawn : null)}</p>
          {row.reasons.map(reason => <p key={reason} className="mt-1 text-xs text-amber-700 break-words">{reason}</p>)}
        </article>)}</div>
      </>}
    </div>
  </Panel>;
}
