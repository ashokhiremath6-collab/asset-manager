import { useState } from "react";
import { HistoryModeControls } from "@/components/HistoryModeControls";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { aggregatePeriodRows } from "@shared/period-report";
import type { buildFixedIncomeHistory } from "../../../server/fixed-income-dated-history";

export function FixedIncomeHistoryPanel({ matches, scopeLabel }: {
  matches: (id?: string | null) => boolean; scopeLabel: string;
}) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [bridge, setBridge] = useState(false);
  const [from, setFrom] = useState(today), [to, setTo] = useState(today);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const { privacyMode } = usePrivacy();
  const query = useQuery<ReturnType<typeof buildFixedIncomeHistory>>({
    queryKey: ["/api/fixed-income", "dated-history", range], enabled: !!range, retry: false, staleTime: 0,
    queryFn: async () => {
      const response = await fetch(`/api/fixed-income/history?${new URLSearchParams(range!)}`, { credentials: "include" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not load fixed-income history.");
      return result;
    },
  });
  const draft = { from: bridge ? from : to, to };
  const fresh = JSON.stringify(draft) === JSON.stringify(range);
  const valid = !!to && to <= today && (!bridge || (!!from && from <= to));
  const rows = (query.data?.investments || []).filter(r => matches(r.entityId));
  const totals = [...new Set(rows.map(r => r.currency))].map(c => aggregatePeriodRows(
    rows.filter(r => r.currency === c), "FIXED_INCOME", c, range?.from || to, range?.to || to));
  const money = (value: number | null, currency: string) => value == null || !Number.isFinite(value) ? "Unavailable / not recorded" :
    privacyMode ? "••••" : `${currency} ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return <details className="min-w-0 max-w-full rounded-lg border bg-card p-4" data-testid="fixed-income-history">
    <summary className="cursor-pointer font-semibold">Fixed Income period XIRR, historical positions &amp; bridge</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm">Scope: {scopeLabel}. Search and sort do not restrict this report. Dates are end-of-day; movements are after From through To.</p>
      <p className="text-sm text-muted-foreground">Uses exact dated valuations and recorded cash flows. Coupon schedule completeness is not verified.
        Face value, purchase price, coupon rates and maturity dates are not substituted for historical valuations.
        No purchases, accrued interest, maturity proceeds or bank entries are created. Record missing dated valuations using Fixed-income cash-flow entry below.</p>
      <div className="flex flex-wrap gap-2">
        <HistoryModeControls mode={bridge ? "bridge" : "position"}
          onPosition={() => setBridge(false)} onBridge={() => setBridge(true)} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {bridge && <label className="w-full sm:w-auto text-sm">From date<Input type="date" aria-label="Fixed income from date" max={to} value={from} onChange={e => setFrom(e.target.value)} /></label>}
        <label className="w-full sm:w-auto text-sm">{bridge ? "To date" : "Position date"}<Input type="date" aria-label="Fixed income to date" max={today} value={to} onChange={e => setTo(e.target.value)} /></label>
        <Button disabled={!valid || query.isFetching} onClick={() => {
          if (fresh) void query.refetch(); else setRange(draft);
        }}>{query.isFetching ? "Loading…" : "Show fixed-income history"}</Button>
      </div>
      {!valid && <p role="alert">Choose valid dates in order, on or before today.</p>}
      {range && !fresh && <p role="status">Dates changed. Show history again to calculate them.</p>}
      {fresh && query.isError && <p role="alert">{query.error.message}</p>}
      {fresh && query.data && !query.isFetching && <>
        <p className="font-medium">{bridge ? `${range!.from} → ${range!.to}` : `Position at close on ${range!.to}`}</p>
        {totals.map(t => <section key={t.currency} className="rounded border p-3 text-sm">
          <strong>{t.complete ? "Recorded-evidence total" : `Known subtotal — ${t.excludedCount} unresolved`} · {t.currency}</strong>
          {t.investmentCount ? <>
            <p>{bridge && <>Opening {money(t.startValue, t.currency)} · </>}Closing {money(t.endValue, t.currency)}</p>
            {bridge && <p>Gain after recorded net income and tax payments: {money(t.gain, t.currency)}</p>}
          </> : <p>Valuation unavailable, not a zero portfolio value.</p>}
        </section>)}
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">
          {rows.map(row => <article key={row.key} className="min-w-0 rounded border p-3 text-sm" data-testid="fixed-income-history-row">
            <h3 className="break-words font-semibold">{row.name}</h3><p>{row.entityName || "Unassigned"} · {row.currency}</p>
            {row.status !== "ok" && <p className="font-medium text-amber-700">Unresolved — excluded from subtotal</p>}
            {row.reasons.map(reason => <p key={reason} className="mt-1 break-words text-amber-700">{reason}</p>)}
            <dl className="mt-3 grid grid-cols-2 gap-3 [&_dd]:break-words">
              {(bridge ? [
                ["Opening value", row.startValue], ["Closing value", row.endValue],
                ["Contributions / purchases", row.contributions], ["Principal / capital returned", row.principalRepaid],
                ["Net income received", row.netIncome], ["Gross income recorded", row.grossIncome],
                ["Tax withheld", row.withholdingTax], ["Separate tax payments", row.taxPayments],
                ["Gain on recorded evidence", row.gain],
              ] : [["Dated value", row.endValue], ["Current register value", row.currentValue]]).map(([label, value]) =>
                <div key={String(label)}><dt className="text-xs text-muted-foreground">{label}</dt><dd>{money(value as number | null, row.currency)}</dd></div>)}
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">Valuation dates: {row.startValuationDate || "—"} / {row.endValuationDate || "—"}.
              Net income enters returns once; gross income and withholding are disclosures, not extra cash flows.</p>
          </article>)}
        </div>
        {!rows.length && <p>No recorded fixed-income positions or retained cash-flow evidence in this scope.</p>}
      </>}
    </div>
  </details>;
}