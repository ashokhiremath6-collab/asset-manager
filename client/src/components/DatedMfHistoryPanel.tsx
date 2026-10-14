import { useState, type ReactNode } from "react";
import { HistoryModeControls } from "@/components/HistoryModeControls";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { aggregatePeriodRows } from "@shared/period-report";
import type { DatedMfRow } from "../../../server/mf-dated-history";

export function DatedMfHistoryPanel({ matches, scopeLabel, equityEtfs = false, debtFunds = false, shortTermFunds = false, periodContent }: {
  matches: (row: { entityId?: string | null; entityName?: string | null }) => boolean;
  scopeLabel: string;
  equityEtfs?: boolean;
  debtFunds?: boolean;
  shortTermFunds?: boolean;
  periodContent?: ReactNode;
}) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [bridge, setBridge] = useState(false);
  const [period, setPeriod] = useState(false);
  const [from, setFrom] = useState(today), [to, setTo] = useState(today);
  const [range, setRange] = useState<{ from: string; to: string; bridge: boolean } | null>(null);
  const { privacyMode } = usePrivacy();
  const query = useQuery<{ from: string; to: string; investments: DatedMfRow[] }>({
    queryKey: [shortTermFunds ? "/api/short-term-funds" : debtFunds ? "debt-funds" : "mf-consolidated", "dated-history", equityEtfs, range], enabled: !!range, retry: false, staleTime: 0,
    queryFn: async () => {
      const params = new URLSearchParams({ historyFrom: range!.from, historyTo: range!.to });
      const endpoint = shortTermFunds
        ? `/api/short-term-funds/history?${new URLSearchParams({ from: range!.from, to: range!.to })}`
        : debtFunds
        ? `/api/debt-funds/history?${new URLSearchParams({ from: range!.from, to: range!.to })}`
        : `/api/portfolios/mf-consolidated?${params}`;
      const response = await fetch(endpoint, { credentials: "include" });
      const result = await response.json();
      const history = debtFunds || shortTermFunds ? result : equityEtfs ? result.datedEtfHistory : result.datedHistory;
      if (!response.ok || !history) throw new Error(result.message || "Could not load fund history.");
      return history;
    },
  });
  const money = (n: number | null, c: string) => n == null ? "Unavailable" : privacyMode ? "••••" : `${c} ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const units = (n: number | null) => n == null ? "Unverified" : privacyMode ? "••••" : n.toLocaleString("en-IN", { maximumFractionDigits: 6 });
  const draft = { from: bridge ? from : to, to, bridge };
  const fresh = JSON.stringify(draft) === JSON.stringify(range);
  const valid = !!to && to <= today && (!bridge || (!!from && from <= to));
  const rows = (query.data?.investments || []).filter(matches);
  const totals = [...new Set(rows.map(r => r.currency))].map(c =>
    aggregatePeriodRows(rows.filter(r => r.currency === c), shortTermFunds ? "SHORT_TERM_FUNDS" : debtFunds ? "DEBT_FUND" : equityEtfs ? "EQUITY_ETF" : "MUTUAL_FUND", c, range?.from || to, range?.to || to));
  const display = rows.filter(r => bridge || r.closingUnits !== 0 || r.status !== "ok");
  const unresolved = rows.filter(r => r.status !== "ok");
  const retryable = unresolved.filter(r => r.retryable);
  const basisLabel = (r: DatedMfRow) => r.status !== "ok" ? "Unresolved — excluded from subtotal"
    : r.historyBasis === "saved_entries" ? "Saved entries" : "Recorded units reconciled";
  const markDates = (r: DatedMfRow) => bridge
    ? `${r.startValuationDate || "—"} / ${r.endValuationDate || "—"}`
    : r.endValuationDate || "—";
  const load = (next = draft) => {
    if (JSON.stringify(next) === JSON.stringify(range)) void query.refetch(); else setRange(next);
  };
  return <details className="min-w-0 max-w-full rounded-lg border bg-card p-4" data-testid="dated-mf-history">
    <summary className="cursor-pointer font-semibold">{shortTermFunds ? "Short-Term Funds" : debtFunds ? "Debt Funds" : equityEtfs ? "Equity ETFs" : "Equity Mutual Funds"} period XIRR, historical positions &amp; bridge</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm">Scope: {scopeLabel}. {shortTermFunds
        ? "Uses only the Short-Term Funds register and its related transactions, separate from Debt Funds, equity funds and ETFs. Recorded exits remain in history. Removing an entry is not a sale. Historical values require exact-scheme NAVs; an update timestamp is not a valuation date."
        : debtFunds
        ? "Uses only the Debt Funds register and its related debt transactions, including recorded exits needing review. Other asset registers are separate. Historical values require exact-scheme NAVs; cash-flow-only entries cannot establish units."
        : equityEtfs
        ? "Includes recorded exited equity ETFs; excludes mutual funds, Liquid BeES, debt and commodity ETFs. Dated values use exact-scheme NAVs, not exchange execution prices."
        : "Includes recorded redeemed funds; excludes the separate Equity ETFs section."} Search and sort do not restrict this report.</p>
      <p className="text-sm text-muted-foreground">Read-only reconciliation based on current entries. Recorded transactions take priority. Where there is no related ledger history, saved units, purchase date and purchase value are used with the assumption shown below. Dates are end-of-day; movements are after From through To.</p>
      <div className="flex flex-wrap gap-2">
        <HistoryModeControls mode={period ? "period" : bridge ? "bridge" : "position"}
          onPosition={() => { setPeriod(false); setBridge(false); }}
          onBridge={() => { setPeriod(false); setFrom(to); setTo(today); setBridge(true); }}
          onPeriod={periodContent ? () => setPeriod(true) : undefined} />
        <Button variant="outline" disabled={query.isFetching} onClick={() => {
          setPeriod(false); setBridge(false); setFrom(today); setTo(today); load({ from: today, to: today, bridge: false });
        }}>Compare with current holdings</Button>
      </div>
      {periodContent && <div hidden={!period}>{periodContent}</div>}
      <div hidden={period} className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {bridge && <label className="min-w-0 w-full sm:w-auto text-sm">From date<Input className="min-w-0 w-full" type="date" aria-label="Fund history from date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>}
        <label className="min-w-0 w-full sm:w-auto text-sm">{bridge ? "To date" : "Position date"}<Input className="min-w-0 w-full" type="date" aria-label="Fund history to date" value={to} max={today} onChange={e => setTo(e.target.value)} /></label>
        <Button disabled={!valid || query.isFetching} onClick={() => load()}>{query.isFetching ? "Reconstructing…" : "Show fund history"}</Button>
      </div>
      {!valid && <p role="alert">Choose valid dates in order, on or before today.</p>}
      {range && !fresh && <p role="status">Dates changed. Click Show fund history to calculate them.</p>}
      {query.isError && fresh && <p role="alert" className="text-destructive">{query.error.message}</p>}
      {query.data && fresh && !query.isFetching && <>
        <p className="font-medium">{bridge ? `${range!.from} → ${range!.to}` : `Position at close on ${range!.to}`}</p>
        {rows.some(r => r.historyBasis === "saved_entries") && <p className="rounded border border-amber-300 p-3 text-sm" data-testid="mf-saved-entry-basis">
          {rows.filter(r => r.historyBasis === "saved_entries").length} positions use saved entries rather than a transaction ledger. Their current units are treated as purchased on the saved date for the saved purchase value. No intervening purchases or redemptions are assumed. Totals include these rows when a dated valuation is available; no transactions have been created.
        </p>}
        {totals.map(t => <section key={t.currency} className="rounded border p-3 text-sm">
          <strong>{t.complete ? "Current-entry report total" : `Known subtotal — ${t.excludedCount} unresolved`} · {t.currency}</strong>
          {!t.investmentCount ? <p>Valuation unavailable, not a zero portfolio value.</p> : <>
            <p>{bridge ? `Opening ${money(t.startValue, t.currency)} · Closing` : "Fund value"} {money(t.endValue, t.currency)}</p>
            {bridge && <p>Value movement: {money(t.endValue - t.startValue, t.currency)} · Gain including distributions and fees: {money(t.gain, t.currency)}</p>}
          </>}
        </section>)}
        {!!unresolved.length && <section className="rounded border border-amber-300 p-3 text-sm" data-testid="mf-unresolved-summary">
          <h3 className="font-semibold">Needs attention · {unresolved.length} {unresolved.length === 1 ? "position" : "positions"}</h3>
          <p className="text-muted-foreground">These positions are excluded from the subtotal.</p>
          {!!retryable.length && <div className="mt-2 space-y-2" role="status">
            <p>{retryable.length} {retryable.length === 1 ? "position is" : "positions are"} awaiting a successful NAV lookup, not confirmed missing prices. The subtotal is incomplete.</p>
            <Button variant="outline" className="max-w-full whitespace-normal" onClick={() => void query.refetch()}>Retry pending NAV lookups</Button>
          </div>}
          <ul className="mt-2 space-y-3">{unresolved.map(r => <li key={r.key} className="break-words">
            <strong>{r.name}</strong><p>{r.entityName} · {privacyMode ? "••••" : r.folio || "Folio unavailable"}</p>
            {r.reasons.map(reason => <p key={reason} className="text-amber-700">{reason}</p>)}
          </li>)}</ul>
        </section>}
        {range?.to === today && <section className="rounded border p-3 text-sm" data-testid="mf-current-comparison">
          <strong>Same-date check against the current fund register</strong>
          <p>{rows.filter(r => r.currentHoldingId && r.status === "ok" && r.closingUnits != null && r.currentUnits != null &&
            Math.abs(r.closingUnits - r.currentUnits) <= Math.max(0.000001, Math.abs(r.currentUnits) * 0.00001) &&
            r.endValue === r.currentValue && r.endValuationDate === r.currentDate).length} current positions reconcile in units, value and valuation date.</p>
          <p>Today uses the current register's dated NAV or statement mark, not an invented today NAV. Matches based on saved entries confirm agreement with the register, not independently verified history. Unresolved rows below are not counted as matches.</p>
        </section>}
        <div className="space-y-3 md:hidden" data-testid="mf-history-mobile">
          {display.map(r => <article key={r.key} className="min-w-0 rounded border p-3 text-sm">
            <h3 className="break-words font-semibold">{r.name}</h3>
            <p className="break-words text-xs text-muted-foreground">{r.entityName} · {privacyMode ? "••••" : r.folio || "Folio unavailable"}</p>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 [&_dd]:break-words">
              {bridge && <><div><dt className="text-xs text-muted-foreground">Opening units</dt><dd>{units(r.openingUnits)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Opening value</dt><dd>{money(r.startValue, r.currency)}</dd></div></>}
              <div><dt className="text-xs text-muted-foreground">{bridge ? "Closing units" : "Units"}</dt><dd>{units(r.closingUnits)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{bridge ? "Closing value" : "Fund value"}</dt><dd>{money(r.endValue, r.currency)}</dd></div>
              {bridge && <>
                <div><dt className="text-xs text-muted-foreground">Purchases (incl. reinvestments)</dt><dd>{money(r.purchases, r.currency)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Redemptions</dt><dd>{money(r.redemptions, r.currency)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Switch in / out</dt><dd>{money(r.switchIn, r.currency)} / {money(r.switchOut, r.currency)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Distributions / fees</dt><dd>{money(r.distributions, r.currency)} / {money(r.fees, r.currency)}</dd></div>
                <div className="col-span-2"><dt className="text-xs text-muted-foreground">Market / other movement</dt><dd>{money(r.marketMovement, r.currency)}</dd></div>
              </>}
            </dl>
            <div className="mt-3 border-t pt-2 text-xs"><p>{basisLabel(r)}</p><p className="text-muted-foreground">NAV / mark {bridge ? "dates" : "date"}: {markDates(r)}</p>
              {r.status !== "ok" && <p className="text-amber-700">See Needs attention above for the reason.</p>}
            </div>
          </article>)}
        </div>
        <div className="hidden overflow-x-auto md:block" data-testid="mf-history-desktop"><table className="w-full text-sm">
          <thead><tr className="border-b text-left"><th className="p-2">Fund / owner / folio</th><th className="p-2">Units {bridge ? "start / end" : ""}</th>
            <th className="p-2">{bridge ? "Opening / closing value" : "Fund value"}</th>
            {bridge && <><th className="p-2">Purchases (incl. reinvestments) / redemptions</th><th className="p-2">Switch in / out</th><th className="p-2">Distributions / fees</th><th className="p-2">Market / other movement</th></>}
            <th className="p-2">Evidence</th></tr></thead>
          <tbody>{display.map(r => <tr key={r.key} className="border-b align-top">
            <td className="p-2">{r.name}<p className="text-muted-foreground">{r.entityName} · {privacyMode ? "••••" : r.folio || "Folio unavailable"}</p></td>
            <td className="p-2">{bridge && <>{units(r.openingUnits)} / </>}{units(r.closingUnits)}</td>
            <td className="p-2">{bridge && <>{money(r.startValue, r.currency)} / </>}{money(r.endValue, r.currency)}</td>
            {bridge && <><td className="p-2">{money(r.purchases, r.currency)} / {money(r.redemptions, r.currency)}</td>
              <td className="p-2">{money(r.switchIn, r.currency)} / {money(r.switchOut, r.currency)}</td>
              <td className="p-2">{money(r.distributions, r.currency)} / {money(r.fees, r.currency)}</td>
              <td className="p-2">{money(r.marketMovement, r.currency)}</td></>}
            <td className="p-2 text-xs">{basisLabel(r)}
              <p>NAV / mark {bridge ? "dates" : "date"}: {markDates(r)}</p>
              {r.status !== "ok" && <p className="text-amber-700">See Needs attention above for the reason.</p>}</td>
          </tr>)}</tbody>
        </table></div>
        {!display.length && <p>No recorded positions in this scope on the selected date.</p>}
      </>}
      <p className="text-xs text-muted-foreground">Historical NAVs must be on or within seven days before the requested date and match the scheme identity. Switches are transfers, not gains; both recorded legs offset when both funds are in scope. Reinvestments require distribution and purchase entries. The saved-entry assumption never overrides related transaction history or creates ledger records. Unrecorded exits cannot be inferred. This is not a certified broker statement, and no bank entries are created.</p>
      </div>
    </div>
  </details>;
}