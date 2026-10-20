import { useState } from "react";
import { HistoryModeControls } from "@/components/HistoryModeControls";
import { StatementDateBasis, StatementDatePolicy } from "@/components/StatementDateBasis";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { aggregateStatementPeriodRows } from "@shared/period-report";
import type { buildPromoterHistory } from "../../../server/promoter-dated-history";
export function PromoterHistoryPanel({ matches, scopeLabel, assetClass = "PROMOTER",
  entityIds = null, includeUnassigned = false }: {
  matches: (name?: string | null) => boolean; scopeLabel: string; assetClass?: "PROMOTER" | "IIFL";
  entityIds?: string[] | null; includeUnassigned?: boolean }) {
  const isIifl = assetClass === "IIFL";
  const label = isIifl ? "IIFL" : "Promoter Investments";
  const endpoint = isIifl ? "/api/iifl-investments/history" : "/api/promoter-investments/history";
  const scopeKey = entityIds?.join(",") ?? null;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [bridge, setBridge] = useState(false), [from, setFrom] = useState(today), [to, setTo] = useState(today);
  const [period, setPeriod] = useState(false);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const { privacyMode } = usePrivacy();
  const query = useQuery<ReturnType<typeof buildPromoterHistory>>({
    queryKey: [endpoint, range, scopeKey, includeUnassigned, period], enabled: !!range, retry: false, staleTime: 0,
    queryFn: async () => {
      const params = new URLSearchParams(range!);
      params.set("nearestStatements", "1");
      if (isIifl) params.set("view", period ? "returns" : "positions");
      if (isIifl && entityIds !== null) {
        params.set("entityIds", entityIds.join(","));
        if (includeUnassigned) params.set("includeUnassigned", "1");
      }
      const response = await fetch(`${endpoint}?${params}`,
      { credentials: "include" }); const result = await response.json();
      if (!response.ok) throw new Error(result.message || `Could not load ${label} history.`); return result; },
  });
  const draft = { from: bridge || period ? from : to, to }, fresh = JSON.stringify(draft) === JSON.stringify(range);
  const valid = !!to && to <= today && (!(bridge || period) || (!!from && (period ? from < to : from <= to)));
  const rows = (query.data?.investments || []).filter(row => row.assetClass === assetClass &&
    (isIifl || matches(row.entityName)));
  const periodTotals = [aggregateStatementPeriodRows(rows, assetClass, "INR", range?.from || to, range?.to || to)];
  const totals = isIifl && query.data ? query.data.totals :
    [aggregateStatementPeriodRows(rows, assetClass, "INR", range?.from || to, range?.to || to)];
  const money = (value: number | null) => value == null || !Number.isFinite(value)
    ? "Unavailable / not recorded" : privacyMode ? "••••" :
      `INR ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return <details className="min-w-0 max-w-full rounded-lg border bg-card p-4" data-testid={isIifl ? "iifl-history" : "promoter-history"}>
    <summary className="cursor-pointer font-semibold">{label} period XIRR, historical positions &amp; bridge</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm">Scope: {scopeLabel}. Dates are end-of-day; movements are after From through To.</p>
      <p className="text-sm text-muted-foreground">Uses saved dated holding totals and recorded cash flows.
        Units, prices, purchase value, current value, reported XIRR and edit dates are not period evidence.</p>
      <StatementDatePolicy />
      <HistoryModeControls mode={period ? "period" : bridge ? "bridge" : "position"}
        periodTestId={`${assetClass.toLowerCase()}-period-mode`}
        onPosition={() => { setBridge(false); setPeriod(false); setRange(null); }}
        onBridge={() => { setBridge(true); setPeriod(false); setRange(null); }}
        onPeriod={() => { setPeriod(true); setBridge(false); setRange(null);
          if (from === to) setFrom("2026-04-01"); }} />
      {period && <p className="text-xs text-muted-foreground">
        Annualised money-weighted return between the actual statement valuation dates.
        Includes recorded contributions, sales, capital returned, net income and separate tax payments between those dates.
        Combined XIRR uses pooled cash flows, not an average of individual returns. Missing dated evidence remains unavailable.
        Existing since-inception returns are unchanged.
      </p>}
      <div className="flex flex-wrap items-end gap-3">
        {(bridge || period) && <label className="w-full text-sm sm:w-auto">{period ? "Start date" : "From date"}<Input type="date"
          aria-label={`${label} from date`} max={to} value={from} onChange={event => setFrom(event.target.value)} /></label>}
        <label className="w-full text-sm sm:w-auto">{period ? "End date" : bridge ? "To date" : "Position date"}<Input type="date"
          aria-label={`${label} to date`} max={today} value={to} onChange={event => setTo(event.target.value)} /></label>
        <Button disabled={!valid || query.isFetching} onClick={() => fresh ? void query.refetch() : setRange(draft)}>
          {query.isFetching ? "Loading…" : period ? "Calculate period XIRR" : `Show ${label} history`}</Button>
      </div>
      {!valid && <p role="alert">Choose valid dates in order, on or before today.</p>}
      {range && !fresh && <p role="status">Dates changed. Show history again to calculate them.</p>}
      {fresh && query.isError && <p role="alert">{query.error.message}</p>}
      {fresh && query.data && !query.isFetching && <>
        <p className="font-medium">{period ? `Statement-based period XIRR — selected dates: ${range!.from} → ${range!.to} (annualised)` :
          bridge ? `${range!.from} → ${range!.to}` : `Position at close on ${range!.to}`}</p>
        {period && periodTotals.map(total => <section key={total.currency} className="rounded border p-3 text-sm"
          data-testid={`${assetClass.toLowerCase()}-period-combined`}>
          <strong>Combined {label} period XIRR ({total.currency}): {total.irrPct == null ? "Unavailable" :
            `${total.irrPct.toFixed(2)}%`}</strong>
          <p>{total.investmentCount} supported · {total.excludedCount} unavailable in this scope.</p>
          <p className="text-xs text-muted-foreground">{!total.complete ? "Partial estimate: unavailable investments are excluded." : "Estimated return using actual statement dates."} Different statement windows do not block aggregation.</p>
          {total.irrPct == null && <p className="text-amber-700">No usable combination of dated values and cash flows produces a valid XIRR.</p>}
        </section>)}
        {period && !rows.length && <p>No {label} dated positions match this scope.</p>}
        {totals.map(total => <section key={total.currency} className="rounded border p-3 text-sm">
          <strong>{total.complete ? "Recorded-evidence total" : `Known subtotal — ${total.excludedCount} unresolved`} · INR</strong>
          {total.investmentCount ? <><p>{(bridge || period) && <>Opening {money(total.startValue)} · </>}
            Closing {money(total.endValue)}</p>{(bridge || period) && <p>Gain after recorded movements: {money(total.gain)}</p>}</>
            : <p>Valuation unavailable, not a zero portfolio value.</p>}</section>)}
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">{rows.map(row =>
          <article key={row.key} className="min-w-0 rounded border p-3 text-sm" data-testid={isIifl ? "iifl-history-row" : "promoter-history-row"}>
            <h3 className="break-words font-semibold">{row.name}</h3><p>{row.entityName || "Unassigned"} · INR</p>
            {period && <p className="mt-2 font-semibold" data-testid={`${assetClass.toLowerCase()}-period-individual`}>
              Period XIRR: {row.status !== "ok" || row.irrPct == null ? "Unavailable" : `${row.irrPct.toFixed(2)}%`}
            </p>}
            <StatementDateBasis from={range!.from} to={range!.to}
              opening={row.startValuationDate} closing={row.endValuationDate} />
            {row.statementAccount && <p className="mt-2 text-xs text-muted-foreground">
              Saved monthly account statement totals. Cash flows and period XIRR are not inferred from these values.
            </p>}
            {row.status !== "ok" && <p className="font-medium text-amber-700">Unresolved — excluded from subtotal; dated figures are unverified</p>}
            {row.reasons.map(reason => <p key={reason} className="mt-1 break-words text-amber-700">{reason}</p>)}
            <dl className="mt-3 grid grid-cols-2 gap-3 [&_dd]:break-words">{(row.statementAccount ? (bridge ? [
              ["Opening value", row.startValue], ["Closing value", row.endValue],
              ["Value movement", row.startValue == null || row.endValue == null ? null : row.endValue - row.startValue],
            ] : [["Dated value", row.endValue]]) : bridge || period ? [
              ["Opening value", row.startValue], ["Closing value", row.endValue],
              ["Contributions", row.contributions], ["Sales / capital returned", row.salesAndCapitalReturned],
              ["Net income", row.netIncome], ["Tax withheld", row.withholdingTax],
              ["Separate tax payments", row.taxPayments], ["Gain on recorded evidence", row.gain],
            ] : [["Dated value", row.endValue], ["Current register value", row.currentValue]]).map(([label, value]) =>
              <div key={String(label)}><dt className="text-xs text-muted-foreground">{label}</dt>
                <dd>{row.status !== "ok" && label !== "Current register value"
                  ? "Unverified / unavailable" : money(value as number | null)}</dd></div>)}</dl>
          </article>)}</div>
        {!rows.length && <p>No {label} holdings or retained evidence in this scope.</p>}
      </>}
    </div>
  </details>;
}