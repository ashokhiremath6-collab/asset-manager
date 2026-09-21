import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";

export function DatedStockHistoryPanel({ entityIds, includeUnassigned }: {
  entityIds?: string[] | null; includeUnassigned?: boolean;
}) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [mode, setMode] = useState<"position" | "bridge">("position");
  const [from, setFrom] = useState(today), [to, setTo] = useState(today);
  const [range, setRange] = useState<{ from: string; to: string; mode: string } | null>(null);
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
  });
  const money = (v: number | null, currency: string) => v == null ? "Unavailable" :
    privacyMode ? "••••" : `${currency} ${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const shares = (q: number | null) => q == null ? "Unverified" : q.toLocaleString("en-IN", { maximumFractionDigits: 6 });
  const valid = !!to && to <= today && (mode === "position" || (!!from && from <= to));
  const draft = { from: mode === "position" ? to : from, to, mode };
  const matchesDraft = JSON.stringify(draft) === JSON.stringify(range);
  const switchMode = (nextMode: "position" | "bridge") => {
    if (nextMode === mode) return;
    setMode(nextMode);
    if (nextMode === "bridge") {
      // Compare the selected historical position with today, never a reversed interval.
      const start = to && to <= today ? to : today;
      setFrom(start); setTo(today);
      setRange({ from: start, to: today, mode: nextMode });
    } else if (to && to <= today) {
      setRange({ from: to, to, mode: nextMode });
    }
  };
  const rows = (query.data?.investments || []).filter((r: any) => range?.mode === "bridge" ||
    r.closingQuantity !== 0 || r.quantityStatus !== "verified");
  const unresolved = (query.data?.investments || []).filter((r: any) => r.status === "unavailable" || r.reasons?.length);
  return <details className="rounded-lg border bg-card p-4" data-testid="dated-stock-history">
    <summary className="cursor-pointer font-semibold">Historical positions &amp; Direct Stocks bridge</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm text-muted-foreground">Reconstruct recorded holdings at a past day’s close, or compare two closing positions. Read-only: current holdings, trades and bank balances are never changed.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant={mode === "position" ? "default" : "outline"} onClick={() => switchMode("position")}>Position on a date</Button>
        <Button variant={mode === "bridge" ? "default" : "outline"} onClick={() => switchMode("bridge")}>Movement bridge</Button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {mode === "bridge" && <label className="text-sm">From date<Input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} aria-label="Stock history from date" /></label>}
        <label className="text-sm">{mode === "position" ? "Position date" : "To date"}<Input type="date" value={to} max={today} onChange={e => setTo(e.target.value)} aria-label="Stock history to date" /></label>
        <Button disabled={!valid || query.isFetching} onClick={() => {
          const next = { from: mode === "position" ? to : from, to, mode };
          if (JSON.stringify(next) === JSON.stringify(range)) void query.refetch(); else setRange(next);
        }}>{query.isFetching ? "Reconstructing…" : "Show history"}</Button>
      </div>
      {!valid && <p role="alert" className="text-sm text-destructive">{!to || (mode === "bridge" && !from)
        ? "Choose both dates to compare the stock values." : to > today ? "Choose an end date on or before today."
        : "The start date must be on or before the end date."}</p>}
      {valid && range && !matchesDraft && <p role="status" className="text-sm text-muted-foreground">Dates changed. Click Show history to calculate the selected dates.</p>}
      {query.isError && matchesDraft && <p role="alert" className="text-sm text-destructive">{(query.error as Error).message}</p>}
      {query.data && !query.isFetching && matchesDraft && <div className="space-y-3">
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
          {t.estimatedCount > 0 && <p>{t.estimatedCount} positions automatically valued using older available closes.</p>}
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
          <td className="p-2 font-medium">{r.name}<span className="block font-normal text-muted-foreground">{r.entityName || "Unassigned"}</span></td>
          <td className="p-2 tabular-nums">{range?.mode === "bridge" ? `${shares(r.openingQuantity)} / ` : ""}{shares(r.closingQuantity)}</td>
          <td className="p-2 tabular-nums">{range?.mode === "bridge" && <>{money(r.startValue, r.currency)}<br /></>}{money(r.endValue, r.currency)}</td>
          {range?.mode === "bridge" && <><td className="p-2">{money(r.purchases, r.currency)} / {money(r.sales, r.currency)}</td>
            <td className="p-2">{money(r.income, r.currency)} / {money(r.fees, r.currency)}</td><td className="p-2">{money(r.marketMovement, r.currency)}</td></>}
          <td className="p-2 text-xs">{r.quantityStatus === "verified" ? "Quantity reconciled" : "History unresolved"}
            <p>Prices: {r.startValuationDate || "—"} / {r.endValuationDate || "—"}</p>
            {r.valuationEstimated && <p className="text-muted-foreground">Estimated using latest available earlier close.</p>}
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
  </details>;
}