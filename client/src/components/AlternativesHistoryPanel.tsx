import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { HistoryModeControls, type HistoryMode } from "@/components/HistoryModeControls";
import { StatementDateBasis, StatementDatePolicy } from "@/components/StatementDateBasis";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { aggregateStatementPeriodRows } from "@shared/period-report";
import type { buildAlternativesHistory } from "../../../server/alternatives-dated-history";

export function AlternativesHistoryPanel({ matches, scopeLabel }: {
  matches: (name?: string | null) => boolean; scopeLabel: string;
}) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [mode, setMode] = useState<HistoryMode>("position");
  const [from, setFrom] = useState("2026-04-01"), [to, setTo] = useState(today);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const { privacyMode } = usePrivacy();
  const query = useQuery<ReturnType<typeof buildAlternativesHistory>>({
    queryKey: ["/api/alternatives/history", range], enabled: !!range, retry: false, staleTime: 60_000,
    queryFn: async () => {
      const response = await fetch(`/api/alternatives/history?${new URLSearchParams(range!)}`, { credentials: "include" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not load Alternatives history.");
      return result;
    },
  });
  const draft = { from: mode === "position" ? to : from, to };
  const fresh = JSON.stringify(draft) === JSON.stringify(range);
  const valid = !!to && to <= today && (mode === "position" ||
    (!!from && (mode === "period" ? from < to : from <= to)));
  const rows = (query.data?.investments || []).filter(row => matches(row.entityName));
  const totals = [...new Set(rows.map(row => row.currency))].map(currency =>
    aggregateStatementPeriodRows(rows.filter(row => row.currency === currency), "ALTERNATIVES", currency,
      range?.from || to, range?.to || to));
  const money = (amount: number | null, currency: string) => amount == null ? "Unavailable" :
    privacyMode ? "••••" : `${currency} ${amount.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  const switchMode = (next: HistoryMode) => { setMode(next); setRange(null); };
  return <details className="rounded-lg border bg-card p-4" data-testid="alternatives-history">
    <summary className="cursor-pointer font-semibold">Alternatives period XIRR, historical positions &amp; bridge</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm">Scope: {scopeLabel}. Uses saved Alternatives portfolio statements and recorded cash flows.
        Commitments and cumulative tax allocations do not establish period values or cash movements.
        Missing dated valuations or history remain unavailable; this report does not create bank entries.</p>
      <StatementDatePolicy />
      <HistoryModeControls mode={mode} onPosition={() => switchMode("position")}
        onBridge={() => switchMode("bridge")} onPeriod={() => switchMode("period")} />
      <div className="flex flex-wrap items-end gap-3">
        {mode !== "position" && <label className="text-sm">Start date
          <Input type="date" aria-label="Alternatives history start date" value={from} max={to}
            onChange={e => setFrom(e.target.value)} /></label>}
        <label className="text-sm">{mode === "position" ? "Position date" : "End date"}
          <Input type="date" aria-label="Alternatives history end date" value={to} max={today}
            onChange={e => setTo(e.target.value)} /></label>
        <Button disabled={!valid || query.isFetching} onClick={() =>
          fresh ? void query.refetch() : setRange(draft)}>
          {query.isFetching ? "Calculating…" : mode === "period" ? "Calculate period XIRR" : "Show Alternatives history"}
        </Button>
      </div>
      {!valid && <p role="alert">Choose valid dates in order, on or before today.</p>}
      {range && !fresh && <p>Dates changed. Calculate again; no previous-period result is displayed.</p>}
      {fresh && query.isError && <p role="alert" className="text-destructive">{query.error.message}</p>}
      {fresh && query.data && !query.isFetching && <>
        <p className="text-sm font-medium">Selected dates: {range!.from} → {range!.to}.
          {mode === "period" && " Statement-based period XIRR (annualised)."}</p>
        {totals.map(total => <section key={total.currency} className="rounded border p-3 text-sm">
          <strong>{total.currency} · {total.investmentCount} supported · {total.excludedCount} unavailable</strong>
          <p>Opening {money(total.startValue, total.currency)} · Closing {money(total.endValue, total.currency)}
            {!total.complete && " · Known subtotal only, not a complete portfolio value"}</p>
          {mode === "period" && <p>{!total.complete ? "Partial estimated combined" : "Estimated combined"} statement-based period XIRR: {total.irrPct == null ? "Unavailable" : `${total.irrPct.toFixed(2)}%`}</p>}
          {mode === "period" && total.irrPct == null && <p className="text-amber-700">
            No usable combination of dated values and cash flows produces a valid XIRR.
          </p>}
        </section>)}
        {!rows.length && <p>No Alternatives statements match this owner scope.</p>}
        <div className="grid gap-3 lg:grid-cols-2">{rows.map(row => <article key={row.key} className="rounded border p-3 text-sm">
          <h3 className="font-semibold">{row.name}</h3><p>{row.entityName || "Unassigned"} · {row.currency}</p>
          <StatementDateBasis from={range!.from} to={range!.to} opening={row.startValuationDate} closing={row.endValuationDate} />
          {mode === "period" && <p>Statement-based period XIRR: {row.status !== "ok" || row.irrPct == null ? "Unavailable" : `${row.irrPct.toFixed(2)}%`}</p>}
          <p>Opening {money(row.startValue, row.currency)} · Closing {money(row.endValue, row.currency)}</p>
          {mode !== "position" && <p>Contributions {money(row.status === "ok" ? row.invested : null, row.currency)}
            {" · "}Receipts {money(row.status === "ok" ? row.withdrawn : null, row.currency)}
            {" · "}Gain after recorded movements {money(row.gain, row.currency)}</p>}
          {row.reasons.map(reason => <p key={reason} className="mt-1 text-amber-700">{reason}</p>)}
        </article>)}</div>
      </>}
    </div>
  </details>;
}
