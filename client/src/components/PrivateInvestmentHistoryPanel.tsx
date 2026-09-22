import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { aggregatePeriodRows } from "@shared/period-report";
import type { buildPrivateInvestmentHistory } from "../../../server/private-investment-dated-history";
export function PrivateInvestmentHistoryPanel({ matches, scopeLabel }: {
  matches: (id?: string | null) => boolean; scopeLabel: string }) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [bridge, setBridge] = useState(false), [from, setFrom] = useState(today), [to, setTo] = useState(today);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const { privacyMode } = usePrivacy();
  const query = useQuery<ReturnType<typeof buildPrivateInvestmentHistory>>({
    queryKey: ["/api/private-investments", "history", range], enabled: !!range, retry: false, staleTime: 0,
    queryFn: async () => { const response = await fetch(`/api/private-investments/history?${new URLSearchParams(range!)}`,
      { credentials: "include" }); const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not load private-investment history."); return result; },
  });
  const draft = { from: bridge ? from : to, to }, fresh = JSON.stringify(draft) === JSON.stringify(range);
  const valid = !!to && to <= today && (!bridge || (!!from && from <= to));
  const rows = (query.data?.investments || []).filter(row => matches(row.entityId));
  const totals = [...new Set(rows.map(row => row.currency))].map(currency => aggregatePeriodRows(
    rows.filter(row => row.currency === currency), "PRIVATE_INVESTMENT", currency, range?.from || to, range?.to || to));
  const money = (value: number | null, currency: string) => value == null || !Number.isFinite(value)
    ? "Unavailable / not recorded" : privacyMode ? "••••" :
      `${currency} ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return <details className="min-w-0 max-w-full rounded-lg border bg-card p-4" data-testid="private-investment-history">
    <summary className="cursor-pointer font-semibold">Historical positions &amp; Private Investments bridge</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm">Scope: {scopeLabel}. Status and view filters do not restrict this report.
        Dates are end-of-day; movements are after From through To.</p>
      <p className="text-sm text-muted-foreground">Uses exact dated valuations and recorded cash flows.
        Investment amount/date, units, prices, stake, status, exit fields, MOIC and reported XIRR are not period evidence.
        Contribution, distribution and exit completeness is not verified, and no bank entries are created.</p>
      <div className="flex flex-wrap gap-2"><Button variant={bridge ? "outline" : "default"}
        onClick={() => setBridge(false)}>Position on a date</Button><Button variant={bridge ? "default" : "outline"}
        onClick={() => setBridge(true)}>Movement bridge</Button></div>
      <div className="flex flex-wrap items-end gap-3">
        {bridge && <label className="w-full text-sm sm:w-auto">From date<Input type="date"
          aria-label="Private investment from date" max={to} value={from} onChange={e => setFrom(e.target.value)} /></label>}
        <label className="w-full text-sm sm:w-auto">{bridge ? "To date" : "Position date"}<Input type="date"
          aria-label="Private investment to date" max={today} value={to} onChange={e => setTo(e.target.value)} /></label>
        <Button disabled={!valid || query.isFetching} onClick={() => fresh ? void query.refetch() : setRange(draft)}>
          {query.isFetching ? "Loading…" : "Show private-investment history"}</Button>
      </div>
      {!valid && <p role="alert">Choose valid dates in order, on or before today.</p>}
      {range && !fresh && <p role="status">Dates changed. Show history again to calculate them.</p>}
      {fresh && query.isError && <p role="alert">{query.error.message}</p>}
      {fresh && query.data && !query.isFetching && <>
        <p className="font-medium">{bridge ? `${range!.from} → ${range!.to}` : `Position at close on ${range!.to}`}</p>
        {totals.map(total => <section key={total.currency} className="rounded border p-3 text-sm">
          <strong>{total.complete ? "Recorded-evidence total" : `Known subtotal — ${total.excludedCount} unresolved`} · {total.currency}</strong>
          {total.investmentCount ? <><p>{bridge && <>Opening {money(total.startValue, total.currency)} · </>}
            Closing {money(total.endValue, total.currency)}</p>{bridge && <p>Gain after recorded movements: {money(total.gain, total.currency)}</p>}</>
            : <p>Valuation unavailable, not a zero portfolio value.</p>}</section>)}
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">{rows.map(row =>
          <article key={row.key} className="min-w-0 rounded border p-3 text-sm" data-testid="private-investment-history-row">
            <h3 className="break-words font-semibold">{row.name}</h3><p>{row.entityName || "Unassigned"} · {row.currency}</p>
            {row.status !== "ok" && <p className="font-medium text-amber-700">Unresolved — excluded from subtotal</p>}
            {row.reasons.map(reason => <p key={reason} className="mt-1 break-words text-amber-700">{reason}</p>)}
            <dl className="mt-3 grid grid-cols-2 gap-3 [&_dd]:break-words">{(bridge ? [
              ["Opening value", row.startValue], ["Closing value", row.endValue],
              ["Contributions", row.contributions], ["Capital returned", row.capitalReturned],
              ["Net income", row.netIncome], ["Gross income recorded", row.grossIncome],
              ["Tax withheld", row.withholdingTax], ["Separate tax payments", row.taxPayments],
              ["Gain on recorded evidence", row.gain],
            ] : [["Dated value", row.endValue], ["Current register value", row.currentValue]]).map(([label, value]) =>
              <div key={String(label)}><dt className="text-xs text-muted-foreground">{label}</dt>
                <dd>{money(value as number | null, row.currency)}</dd></div>)}</dl>
          </article>)}</div>
        {!rows.length && <p>No private investments or retained evidence in this scope.</p>}
      </>}
    </div>
  </details>;
}