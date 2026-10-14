import { useState } from "react";
import { HistoryModeControls } from "@/components/HistoryModeControls";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { aggregatePeriodRows } from "@shared/period-report";
import type { buildInsuranceInvestmentHistory } from "../../../server/insurance-investment-dated-history";

export function InsuranceInvestmentHistoryPanel({ matches, scopeLabel }: {
  matches: (id?: string | null) => boolean;
  scopeLabel: string;
}) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [bridge, setBridge] = useState(false);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const { privacyMode } = usePrivacy();
  const query = useQuery<ReturnType<typeof buildInsuranceInvestmentHistory>>({
    queryKey: ["/api/insurance-policies", "investment-history", range],
    enabled: !!range,
    retry: false,
    staleTime: 0,
    queryFn: async () => {
      const response = await fetch(`/api/insurance-policies/investment-history?${new URLSearchParams(range!)}`, {
        credentials: "include",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not load investment-policy history.");
      return result;
    },
  });
  const draft = { from: bridge ? from : to, to };
  const fresh = JSON.stringify(draft) === JSON.stringify(range);
  const valid = !!to && to <= today && (!bridge || (!!from && from <= to));
  const rows = (query.data?.investments || []).filter(row => matches(row.entityId));
  const total = rows.length
    ? aggregatePeriodRows(rows, "INSURANCE_INVESTMENT", "INR", range?.from || to, range?.to || to)
    : null;
  const money = (value: number | null) =>
    value == null || !Number.isFinite(value)
      ? "Unavailable / not recorded"
      : privacyMode ? "••••" : `INR ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

  return <details className="min-w-0 max-w-full rounded-lg border bg-card p-4"
    data-testid="insurance-investment-history">
    <summary className="cursor-pointer font-semibold">Investment Insurance period XIRR, historical positions &amp; bridge</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm">Scope: {scopeLabel}. Policy-section filters do not restrict this report.
        Dates are end-of-day; movements are after From through To.</p>
      <p className="text-sm text-muted-foreground">Includes investment-linked policies only and uses exact dated fund or surrender values plus recorded cash flows.
        Protection cover is excluded. Premium amount/frequency, cover, policy dates, units, NAV, maturity, status and document dates are not period evidence.
        Premium, benefit, withdrawal, surrender and maturity completeness is not verified, and no bank entries are created.
        Record missing dated marks using Investment policy cash-flow entry below.</p>
      <div className="flex flex-wrap gap-2">
        <HistoryModeControls mode={bridge ? "bridge" : "position"}
          onPosition={() => setBridge(false)} onBridge={() => setBridge(true)} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {bridge && <label className="w-full text-sm sm:w-auto">From date
          <Input type="date" aria-label="Investment insurance from date" max={to} value={from}
            onChange={event => setFrom(event.target.value)} />
        </label>}
        <label className="w-full text-sm sm:w-auto">{bridge ? "To date" : "Position date"}
          <Input type="date" aria-label="Investment insurance to date" max={today} value={to}
            onChange={event => setTo(event.target.value)} />
        </label>
        <Button disabled={!valid || query.isFetching} onClick={() => {
          if (fresh) void query.refetch();
          else setRange(draft);
        }}>{query.isFetching ? "Loading…" : "Show investment-policy history"}</Button>
      </div>
      {!valid && <p role="alert">Choose valid dates in order, on or before today.</p>}
      {range && !fresh && <p role="status">Dates changed. Show history again to calculate them.</p>}
      {fresh && query.isError && <p role="alert">{query.error.message}</p>}
      {fresh && query.data && !query.isFetching && <>
        <p className="font-medium">{bridge
          ? `${range!.from} → ${range!.to}`
          : `Position at close on ${range!.to}`}</p>
        {total && <section className="rounded border p-3 text-sm">
          <strong>{total.complete
            ? "Recorded-evidence total"
            : `Known subtotal — ${total.excludedCount} unresolved`} · INR</strong>
          {total.investmentCount ? <>
            <p>{bridge && <>Opening {money(total.startValue)} · </>}Closing {money(total.endValue)}</p>
            {bridge && <p>Gain after recorded policy movements: {money(total.gain)}</p>}
          </> : <p>Valuation unavailable, not a zero investment value.</p>}
        </section>}
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">
          {rows.map(row => <article key={row.key} className="min-w-0 rounded border p-3 text-sm"
            data-testid="insurance-investment-history-row">
            <h3 className="break-words font-semibold">{row.name}</h3>
            <p>{row.entityName || "Unassigned"} · INR{row.archived ? " · Archived policy" : ""}</p>
            {row.status !== "ok" && <p className="font-medium text-amber-700">Unresolved — excluded from subtotal</p>}
            {row.reasons.map(reason =>
              <p key={reason} className="mt-1 break-words text-amber-700">{reason}</p>)}
            <dl className="mt-3 grid grid-cols-2 gap-3 [&_dd]:break-words">
              {(bridge ? [
                ["Opening value", row.startValue],
                ["Closing value", row.endValue],
                ["Recorded premiums / contributions", row.contributions],
                ["Withdrawals / surrender / benefits recorded", row.capitalReturned],
                ["Net policy income", row.netIncome],
                ["Gross income recorded", row.grossIncome],
                ["Tax withheld", row.withholdingTax],
                ["Separate tax payments", row.taxPayments],
                ["Gain on recorded evidence", row.gain],
              ] : [
                ["Dated fund / surrender value", row.endValue],
                ["Current register value", row.currentValue],
              ]).map(([label, value]) =>
                <div key={String(label)}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd>{money(value as number | null)}</dd>
                </div>)}
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">Valuation dates: {row.startValuationDate || "—"} / {row.endValuationDate || "—"}.
              Net income enters returns once; gross income and withholding are disclosures, not extra cash flows.</p>
          </article>)}
        </div>
        {!rows.length && <p>No investment-linked policies or retained investment-policy evidence in this scope.</p>}
      </>}
    </div>
  </details>;
}