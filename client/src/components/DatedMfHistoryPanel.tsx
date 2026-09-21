import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { aggregatePeriodRows } from "@shared/period-report";
import type { DatedMfRow } from "../../../server/mf-dated-history";

export function DatedMfHistoryPanel({ matches, scopeLabel }: {
  matches: (row: { entityId?: string | null; entityName?: string | null }) => boolean;
  scopeLabel: string;
}) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [bridge, setBridge] = useState(false);
  const [from, setFrom] = useState(today), [to, setTo] = useState(today);
  const [range, setRange] = useState<{ from: string; to: string; bridge: boolean } | null>(null);
  const { privacyMode } = usePrivacy();
  const query = useQuery<{ from: string; to: string; investments: DatedMfRow[] }>({
    queryKey: ["mf-consolidated", "dated-history", range], enabled: !!range, retry: false, staleTime: 0,
    queryFn: async () => {
      const params = new URLSearchParams({ historyFrom: range!.from, historyTo: range!.to });
      const response = await fetch(`/api/portfolios/mf-consolidated?${params}`, { credentials: "include" });
      const result = await response.json();
      if (!response.ok || !result.datedHistory) throw new Error(result.message || "Could not load fund history.");
      return result.datedHistory;
    },
  });
  const money = (n: number | null, c: string) => n == null ? "Unavailable" : privacyMode ? "••••" : `${c} ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const units = (n: number | null) => n == null ? "Unverified" : privacyMode ? "••••" : n.toLocaleString("en-IN", { maximumFractionDigits: 6 });
  const draft = { from: bridge ? from : to, to, bridge };
  const fresh = JSON.stringify(draft) === JSON.stringify(range);
  const valid = !!to && to <= today && (!bridge || (!!from && from <= to));
  const rows = (query.data?.investments || []).filter(matches);
  const totals = [...new Set(rows.map(r => r.currency))].map(c =>
    aggregatePeriodRows(rows.filter(r => r.currency === c), "MUTUAL_FUND", c, range?.from || to, range?.to || to));
  const display = rows.filter(r => bridge || r.closingUnits !== 0 || r.status !== "ok");
  const load = (next = draft) => {
    if (JSON.stringify(next) === JSON.stringify(range)) void query.refetch(); else setRange(next);
  };
  return <details className="rounded-lg border bg-card p-4" data-testid="dated-mf-history">
    <summary className="cursor-pointer font-semibold">Historical positions &amp; Equity Mutual Funds bridge</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm">Scope: {scopeLabel}. Includes recorded redeemed funds; excludes the separate Equity ETFs section. Search and sort do not restrict this report.</p>
      <p className="text-sm text-muted-foreground">Read-only reconciliation based on current entries. Recorded transactions take priority. Where there is no related ledger history, saved units, purchase date and purchase value are used with the assumption shown below. Dates are end-of-day; movements are after From through To.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant={!bridge ? "default" : "outline"} onClick={() => setBridge(false)}>Position on a date</Button>
        <Button variant={bridge ? "default" : "outline"} onClick={() => { setFrom(to); setTo(today); setBridge(true); }}>Movement bridge</Button>
        <Button variant="outline" disabled={query.isFetching} onClick={() => {
          setBridge(false); setFrom(today); setTo(today); load({ from: today, to: today, bridge: false });
        }}>Compare with current holdings</Button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {bridge && <label className="text-sm">From date<Input type="date" aria-label="Fund history from date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>}
        <label className="text-sm">{bridge ? "To date" : "Position date"}<Input type="date" aria-label="Fund history to date" value={to} max={today} onChange={e => setTo(e.target.value)} /></label>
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
        {range?.to === today && <section className="rounded border p-3 text-sm" data-testid="mf-current-comparison">
          <strong>Same-date check against the current fund register</strong>
          <p>{rows.filter(r => r.currentHoldingId && r.status === "ok" && r.closingUnits != null && r.currentUnits != null &&
            Math.abs(r.closingUnits - r.currentUnits) <= Math.max(0.000001, Math.abs(r.currentUnits) * 0.00001) &&
            r.endValue === r.currentValue && r.endValuationDate === r.currentDate).length} current positions reconcile in units, value and valuation date.</p>
          <p>Today uses the current register's dated NAV or statement mark, not an invented today NAV. Matches based on saved entries confirm agreement with the register, not independently verified history. Unresolved rows below are not counted as matches.</p>
        </section>}
        <div className="overflow-x-auto"><table className="w-full text-sm">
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
            <td className="p-2 text-xs">{r.status === "ok" ? r.historyBasis === "saved_entries" ? "Based on saved entries" : "Recorded units reconciled" : "Unresolved — excluded from subtotal"}
              {r.basisNote && <p className="text-amber-700">{r.basisNote}</p>}
              <p>NAV / mark dates: {r.startValuationDate || "—"} / {r.endValuationDate || "—"}</p>
              {r.reasons.map(reason => <p key={reason} className="text-amber-700">{reason}</p>)}</td>
          </tr>)}</tbody>
        </table></div>
        {!display.length && <p>No recorded positions in this scope on the selected date.</p>}
      </>}
      <p className="text-xs text-muted-foreground">Historical NAVs must be on or within seven days before the requested date and match the scheme identity. Switches are transfers, not gains; both recorded legs offset when both funds are in scope. Reinvestments require distribution and purchase entries. The saved-entry assumption never overrides related transaction history or creates ledger records. Unrecorded exits cannot be inferred. This is not a certified broker statement, and no bank entries are created.</p>
    </div>
  </details>;
}