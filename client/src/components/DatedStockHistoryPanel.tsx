import { useState, type ReactNode } from "react";
import { HistoryModeControls } from "@/components/HistoryModeControls";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { compareCurrentStockRows } from "@shared/stock-current-comparison";
import { assetDateToIso } from "@shared/asset-date";
import { Loader2 } from "lucide-react";

export const DIRECT_STOCKS_FIRST_DATE = "2026-04-01";
const isValidIso = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && assetDateToIso(date) === date;

export function DatedStockHistoryPanel({ entityIds, includeUnassigned, scopeLabel, currentHoldings = [],
  visibleHoldings = [], tableScopeLabel = "All stocks", currentLoading = false, onShowAllStocks,
  positionDate, periodContent, periodActive = false, onPeriod, onHistoryMode }: {
  entityIds?: string[] | null; includeUnassigned?: boolean;
  scopeLabel?: string; currentHoldings?: any[]; visibleHoldings?: any[]; tableScopeLabel?: string;
  currentLoading?: boolean; onShowAllStocks?: () => void;
  /** Controlled, automatically loaded main-page holdings view. */
  positionDate?: string;
  periodContent?: ReactNode; periodActive?: boolean; onPeriod?: () => void; onHistoryMode?: () => void;
}) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const controlledPosition = positionDate !== undefined;
  const [modeState, setMode] = useState<"position" | "bridge">("position");
  const [fromState, setFrom] = useState(today), [toState, setTo] = useState(today);
  const [submittedRange, setRange] = useState<{ from: string; to: string; mode: string } | null>(null);
  const mode = controlledPosition ? "position" : modeState;
  const from = controlledPosition ? positionDate : fromState;
  const to = controlledPosition ? positionDate : toState;
  const valid = isValidIso(to) && to <= today
    && (!controlledPosition || to >= DIRECT_STOCKS_FIRST_DATE)
    && (mode === "position" || (isValidIso(from) && from <= to));
  const range = controlledPosition
    ? valid ? { from: to, to, mode: "position" } : null
    : submittedRange;
  const { privacyMode } = usePrivacy();
  const query = useQuery<any>({
    queryKey: ["direct-stock-dated-history", range, entityIds, includeUnassigned], enabled: !!range, retry: false,
    queryFn: async () => {
      const params = new URLSearchParams({ from: range!.from, to: range!.to });
      if (entityIds != null) params.set("entityIds", entityIds.join(","));
      if (includeUnassigned) params.set("includeUnassigned", "1");
      const response = await fetch(`/api/direct-stocks/dated-history?${params}`, { credentials: "include" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || "Could not load the dated history.");
      return body;
    },
    staleTime: 0,
    // Explicitly calculated reports stay on screen while being reviewed.
    // Source-change invalidations still refresh them without clearing the result.
    refetchOnWindowFocus: controlledPosition,
    refetchOnReconnect: controlledPosition,
  });
  const money = (v: number | null, currency: string) => v == null ? "Unavailable" :
    privacyMode ? "••••" : `${currency} ${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const shares = (q: number | null) => q == null ? "Unverified" : q.toLocaleString("en-IN", { maximumFractionDigits: 6 });
  const draft = { from: mode === "position" ? to : from, to, mode };
  const matchesDraft = JSON.stringify(draft) === JSON.stringify(range);
  const switchMode = (nextMode: "position" | "bridge") => {
    if (nextMode === mode) return;
    setMode(nextMode);
    if (nextMode === "bridge") {
      // Compare the selected historical position with today, never a reversed interval.
      const start = to && to <= today ? to : today;
      setFrom(start); setTo(today);
      // Let the user choose both dates before calculating the bridge.
      setRange(null);
    } else if (to && to <= today) {
      setRange({ from: to, to, mode: nextMode });
    }
  };
  const rows = (query.data?.investments || []).filter((r: any) => range?.mode === "bridge" ||
    r.closingQuantity !== 0 || r.quantityStatus !== "verified");
  const unresolved = (query.data?.investments || []).filter((r: any) => r.status === "unavailable" || r.reasons?.length);
   const comparison = query.data && matchesDraft && range?.mode === "position" && range?.to === today && !currentLoading
    ? compareCurrentStockRows(currentHoldings, query.data.investments || []) : null;
  const currentCurrencies = [...new Set(currentHoldings.map(h => h.currency || "INR"))];
  const total = (holdings: any[], currency: string) => {
    const rows = holdings.filter(h => (h.currency || "INR") === currency);
    return rows.some(h => typeof h.currentValue !== "number" || !Number.isFinite(h.currentValue))
      ? null : rows.reduce((n, h) => n + h.currentValue, 0);
  };
  const Panel = controlledPosition ? "section" : "details";
  return <Panel className="rounded-lg border bg-card p-4"
    data-testid={controlledPosition ? "direct-stock-dated-holdings" : "dated-stock-history"}>
    {controlledPosition
      ? <h3 className="font-semibold">Direct Stocks · historical holdings</h3>
      : <summary className="cursor-pointer font-semibold">Direct Stocks period XIRR, historical positions &amp; bridge</summary>}
    <div className="mt-4 space-y-4">
      <p className="text-sm text-muted-foreground">Reconstruct recorded holdings at a past day’s close, or compare two closing positions. Read-only: current holdings, trades and bank balances are never changed.</p>
      {controlledPosition && <p className="text-sm text-muted-foreground">
        All stocks · {scopeLabel || "Selected owners"}. Shares and values are for the selected date, including positions since sold.
        Shares start from the current position, with later purchases subtracted and later sales added back.
        Historical prices are applied separately; current prices are not substituted.
      </p>}
      {!controlledPosition && <section className="rounded border p-3 text-sm space-y-2" data-testid="stock-history-scope">
        <p><strong>History scope: All stocks · {scopeLabel || "Selected owners"}</strong></p>
        <p>History includes recorded exits. Strategy, search and sector filters on the holdings table do not restrict this report.</p>
        {currentLoading ? <p>Loading current holdings for comparison…</p> : currentCurrencies.map(currency => <div key={currency}>
          <p>Current all-stock value ({currentHoldings.filter(h => (h.currency || "INR") === currency).length} holdings): <strong>{money(total(currentHoldings, currency), currency)}</strong></p>
          {tableScopeLabel !== "All stocks" && <p>Holdings table · {tableScopeLabel} ({visibleHoldings.filter(h => (h.currency || "INR") === currency).length} holdings): <strong>{money(total(visibleHoldings, currency), currency)}</strong></p>}
        </div>)}
        {tableScopeLabel !== "All stocks" && <p className="text-amber-700">The table is a filtered subset, not the all-stock total used by history. Historical strategy allocations cannot be inferred from today’s allocations.</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={query.isFetching || currentLoading} onClick={() => {
            const next = { from: today, to: today, mode: "position" };
            setMode("position"); setFrom(today); setTo(today);
            if (JSON.stringify(next) === JSON.stringify(range)) void query.refetch(); else setRange(next);
          }}>Compare with current holdings</Button>
          {tableScopeLabel !== "All stocks" && onShowAllStocks && <Button variant="outline" onClick={onShowAllStocks}>Show all stocks in table</Button>}
        </div>
        <p className="text-xs text-muted-foreground">Current values use the holdings page’s dated prices. A same-date check compares quantities, values and price dates; it does not assume every mark is today’s close.</p>
      </section>}
      {!controlledPosition && <><div className="flex flex-wrap gap-2">
        <HistoryModeControls mode={periodActive ? "period" : mode}
          periodTestId="button-direct-stocks-period"
          onPosition={() => { onHistoryMode?.(); switchMode("position"); }}
          onBridge={() => { onHistoryMode?.(); switchMode("bridge"); }}
          onPeriod={onPeriod} />
      </div>
      {periodActive && periodContent}
      <div className={`${periodActive ? "hidden" : "flex"} flex-wrap items-end gap-3`}>
        {mode === "bridge" && <label className="text-sm">From date<Input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} aria-label="Stock history from date" /></label>}
        <label className="text-sm">{mode === "position" ? "Position date" : "To date"}<Input type="date" value={to} max={today} onChange={e => setTo(e.target.value)} aria-label="Stock history to date" /></label>
        <Button disabled={!valid || query.isFetching} onClick={() => {
          const next = { from: mode === "position" ? to : from, to, mode };
          if (JSON.stringify(next) === JSON.stringify(range)) void query.refetch(); else setRange(next);
        }} aria-busy={query.isFetching}>
          {query.isFetching && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {mode === "bridge"
            ? query.isFetching ? "Calculating bridge…" : "Calculate bridge"
            : query.isFetching ? "Reconstructing…" : "Show history"}
        </Button>
      </div></>}
      <div hidden={periodActive && !controlledPosition} className="space-y-4">
      {!valid && <p role="alert" className="text-sm text-destructive">{controlledPosition
        ? `Choose a valid holdings date from 1 April 2026 through ${today}.`
        : !to || (mode === "bridge" && !from)
        ? "Choose both dates to compare the stock values." : to > today ? "Choose an end date on or before today."
        : "The start date must be on or before the end date."}</p>}
      {valid && range && !matchesDraft && <p role="status" className="text-sm text-muted-foreground">Dates changed. Click {mode === "bridge" ? "Calculate bridge" : "Show history"} to calculate the selected dates.</p>}
      {controlledPosition && valid && query.isFetching && <p role="status" className="text-sm text-muted-foreground">
        Loading holdings and values for {to}…
      </p>}
      {query.isError && matchesDraft && <div role="alert" className="text-sm text-destructive">
        <p>{(query.error as Error).message}</p>
        {query.data && <p>The last calculated result remains below. Refresh failed; its values have not been updated.</p>}
        <Button variant="outline" size="sm" className="mt-2" onClick={() => void query.refetch()}>Retry</Button>
      </div>}
      {valid && query.data && matchesDraft && <div className="space-y-3">
        {comparison && <section className="rounded border p-3 text-sm" data-testid="stock-current-comparison">
          <h3 className="font-semibold">Same-date check · {today} · All stocks</h3>
          <p>{comparison.matched} holdings match the current table’s full scope; {comparison.differences.length} differences require attention.</p>
          {comparison.differences.length > 0 && <details open><summary className="cursor-pointer">Stock-by-stock differences</summary>
            <ul className="mt-2 space-y-2">{comparison.differences.map((r, index) => <li key={index}>
              <strong>{r.name}</strong> · {r.reason}
              <p>Current: {shares(r.currentQuantity)} shares · {money(r.currentValue, r.currency)}; reconstructed: {shares(r.historyQuantity)} shares · {money(r.historyValue, r.currency)}</p>
            </li>)}</ul>
          </details>}
        </section>}
        <p className="text-sm font-medium">{range?.mode === "position" ? `Position at close on ${query.data.to}` :
          `Closing positions: ${query.data.from} → ${query.data.to}. Transactions after From, through To.`}</p>
        {(query.data.totals || []).map((t: any) => <div key={t.currency} className="rounded border p-3 text-sm">
          <strong>{t.complete ? (t.estimatedCount > 0 ? "Estimated recorded-position total" : "Recorded-position total") : t.investmentCount === 0
            ? `Valuation unavailable — ${t.excludedCount} unresolved`
            : `Known subtotal — ${t.excludedCount} unresolved`} ({t.currency})</strong>
          {t.investmentCount === 0 ? <p>No positions could be fully valued. This is unavailable, not a zero portfolio value.</p> :
            range?.mode === "position" ? <p className="mt-2 text-lg font-semibold">Stock value on {query.data.to}: {money(t.endValue, t.currency)}</p> :
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div data-testid={`start-stock-value-${t.currency}`}><p>Stock value on start date · {query.data.from}</p><p className="text-lg font-semibold">{money(t.startValue, t.currency)}</p></div>
              <div data-testid={`end-stock-value-${t.currency}`}><p>Stock value on end date · {query.data.to}</p><p className="text-lg font-semibold">{money(t.endValue, t.currency)}</p></div>
              <div><p>Value movement</p><p className="text-lg font-semibold">{money(t.endValue - t.startValue, t.currency)}</p></div>
            </div>}
          {t.estimatedCount > 0 && <p>{t.estimatedCount} positions use estimated prices or approved purchase-history assumptions.</p>}
        </div>)}
        {!!unresolved.length && <section className="rounded border border-amber-300 p-3 text-sm" data-testid="dated-stock-unresolved">
          <h3 className="font-semibold">{unresolved.length} unresolved stock positions — excluded from the totals above</h3>
          <p className="mb-2 text-muted-foreground">These are the specific gaps, not a zero valuation. Other valued stocks remain included.</p>
          <ul className="space-y-3">{unresolved.map((r: any) => <li key={r.key}>
            <strong>{r.name}</strong> · {r.entityName || "Unassigned"} · {r.currency}
            {(r.reasons?.length ? r.reasons : ["Verified quantity or valuation evidence is missing."]).map((reason: string) => <p key={reason}>{reason}</p>)}
          </li>)}</ul>
        </section>}
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left">
          <th className="p-2">Stock / owner</th><th className="p-2">{range?.mode === "bridge" ? "Shares at start / end" : "Shares on selected date"}</th><th className="p-2">{range?.mode === "bridge" ? "Start / end value" : "Stock value"}</th>
          {range?.mode === "bridge" && <><th className="p-2">Purchases / sales</th><th className="p-2">Income / fees</th><th className="p-2">Market / other movement</th></>}
          <th className="p-2">Evidence</th>
        </tr></thead><tbody>{rows.map((r: any) => <tr key={r.key} className="border-b align-top">
          <td className="p-2 font-medium">{r.name}<span className="block font-normal text-muted-foreground">{r.entityName || "Unassigned"}</span>
            {r.historyEvidenceNote && <p className="mt-1 max-w-sm text-xs font-normal text-muted-foreground" data-testid="reviewed-closed-stock-evidence">{r.historyEvidenceNote}</p>}
            {r.historyEstimated && <p className="text-xs font-semibold text-amber-700" data-testid="estimated-closed-stock-history">Estimated history, gain and XIRR—not verified purchase evidence.</p>}
          </td>
          <td className="p-2 tabular-nums">{range?.mode === "bridge" ? `${shares(r.openingQuantity)} / ` : ""}{shares(r.closingQuantity)}</td>
          <td className="p-2 tabular-nums">{range?.mode === "bridge" && <>{money(r.startValue, r.currency)}<br /></>}{money(r.endValue, r.currency)}</td>
          {range?.mode === "bridge" && <><td className="p-2">{money(r.purchases, r.currency)} / {money(r.sales, r.currency)}</td>
            <td className="p-2">{money(r.income, r.currency)} / {money(r.fees, r.currency)}</td><td className="p-2">{money(r.marketMovement, r.currency)}</td></>}
          <td className="p-2 text-xs">{r.quantityStatus === "verified"
            ? r.historyEstimated ? "Estimated history; unit cycle matched." : query.data.quantityBasis === "current-position-backtrack"
              ? "Current shares adjusted for later transactions" : "Quantity reconciled"
            : "History unresolved"}
            <p>{controlledPosition ? `Price date: ${r.endValuationDate || "—"}` :
              `Prices: ${r.startValuationDate || "—"} / ${r.endValuationDate || "—"}`}</p>
            {r.valuationNotes?.length
              ? r.valuationNotes.map((note: string) => <p key={note} className="text-muted-foreground">{note}</p>)
              : r.valuationEstimated && <p className="text-muted-foreground">Estimated using latest available earlier close.</p>}
            {r.reasons?.length > 0 && <details><summary className="cursor-pointer text-amber-700">Why unavailable</summary>{r.reasons.map((s: string) => <p key={s}>{s}</p>)}</details>}
            {!!r.events?.length && <details><summary className="cursor-pointer underline">{r.events.length} period entries</summary>
              {r.events.map((e: any) => <p key={e.id}>{e.date} · {e.action} · {shares(e.quantity)} · {money(e.amount, r.currency)}</p>)}</details>}
          </td>
        </tr>)}</tbody></table></div>
        {!rows.length && <p className="text-sm">No recorded positions in this scope on the selected date.</p>}
        <p className="text-xs text-muted-foreground">For total net worth, use Dashboard → Net-worth reconciliation with the same dates. Stock purchases and sales are internal transfers when funded by your recorded bank accounts; the stock report does not create cash entries.</p>
        <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Coverage and calculation notes</summary>{query.data.warnings.map((s: string) => <p key={s}>{s}</p>)}</details>
      </div>}
      </div>
    </div>
  </Panel>;
}