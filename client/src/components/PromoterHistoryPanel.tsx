import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { aggregatePeriodRows } from "@shared/period-report";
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
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const { privacyMode } = usePrivacy();
  const query = useQuery<ReturnType<typeof buildPromoterHistory>>({
    queryKey: [endpoint, range, scopeKey, includeUnassigned], enabled: !!range, retry: false, staleTime: 0,
    queryFn: async () => {
      const params = new URLSearchParams(range!);
      if (isIifl && entityIds !== null) {
        params.set("entityIds", entityIds.join(","));
        if (includeUnassigned) params.set("includeUnassigned", "1");
      }
      const response = await fetch(`${endpoint}?${params}`,
      { credentials: "include" }); const result = await response.json();
      if (!response.ok) throw new Error(result.message || `Could not load ${label} history.`); return result; },
  });
  const draft = { from: bridge ? from : to, to }, fresh = JSON.stringify(draft) === JSON.stringify(range);
  const valid = !!to && to <= today && (!bridge || (!!from && from <= to));
  const rows = (query.data?.investments || []).filter(row => isIifl || matches(row.entityName));
  const totals = isIifl && query.data ? query.data.totals :
    [aggregatePeriodRows(rows, assetClass, "INR", range?.from || to, range?.to || to)];
  const money = (value: number | null) => value == null || !Number.isFinite(value)
    ? "Unavailable / not recorded" : privacyMode ? "••••" :
      `INR ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return <details className="min-w-0 max-w-full rounded-lg border bg-card p-4" data-testid={isIifl ? "iifl-history" : "promoter-history"}>
    <summary className="cursor-pointer font-semibold">Historical positions &amp; {label} bridge</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm">Scope: {scopeLabel}. Dates are end-of-day; movements are after From through To.</p>
      <p className="text-sm text-muted-foreground">Uses exact dated holding totals and recorded cash flows.
        Units, prices, purchase value, current value, reported XIRR and edit dates are not period evidence.</p>
      <div className="flex flex-wrap gap-2"><Button variant={bridge ? "outline" : "default"}
        onClick={() => setBridge(false)}>Position on a date</Button><Button variant={bridge ? "default" : "outline"}
        onClick={() => setBridge(true)}>Movement bridge</Button></div>
      <div className="flex flex-wrap items-end gap-3">
        {bridge && <label className="w-full text-sm sm:w-auto">From date<Input type="date"
          aria-label={`${label} from date`} max={to} value={from} onChange={event => setFrom(event.target.value)} /></label>}
        <label className="w-full text-sm sm:w-auto">{bridge ? "To date" : "Position date"}<Input type="date"
          aria-label={`${label} to date`} max={today} value={to} onChange={event => setTo(event.target.value)} /></label>
        <Button disabled={!valid || query.isFetching} onClick={() => fresh ? void query.refetch() : setRange(draft)}>
          {query.isFetching ? "Loading…" : `Show ${label} history`}</Button>
      </div>
      {!valid && <p role="alert">Choose valid dates in order, on or before today.</p>}
      {range && !fresh && <p role="status">Dates changed. Show history again to calculate them.</p>}
      {fresh && query.isError && <p role="alert">{query.error.message}</p>}
      {fresh && query.data && !query.isFetching && <>
        <p className="font-medium">{bridge ? `${range!.from} → ${range!.to}` : `Position at close on ${range!.to}`}</p>
        {totals.map(total => <section key={total.currency} className="rounded border p-3 text-sm">
          <strong>{total.complete ? "Recorded-evidence total" : `Known subtotal — ${total.excludedCount} unresolved`} · INR</strong>
          {total.investmentCount ? <><p>{bridge && <>Opening {money(total.startValue)} · </>}
            Closing {money(total.endValue)}</p>{bridge && <p>Gain after recorded movements: {money(total.gain)}</p>}</>
            : <p>Valuation unavailable, not a zero portfolio value.</p>}</section>)}
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">{rows.map(row =>
          <article key={row.key} className="min-w-0 rounded border p-3 text-sm" data-testid={isIifl ? "iifl-history-row" : "promoter-history-row"}>
            <h3 className="break-words font-semibold">{row.name}</h3><p>{row.entityName || "Unassigned"} · INR</p>
            {row.status !== "ok" && <p className="font-medium text-amber-700">Unresolved — excluded from subtotal; dated figures are unverified</p>}
            {row.reasons.map(reason => <p key={reason} className="mt-1 break-words text-amber-700">{reason}</p>)}
            <dl className="mt-3 grid grid-cols-2 gap-3 [&_dd]:break-words">{(bridge ? [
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