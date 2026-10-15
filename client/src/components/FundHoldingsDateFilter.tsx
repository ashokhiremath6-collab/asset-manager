import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";

const DEFAULT_START_DATE = "2026-04-01";
const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const money = (value: number, currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(value);

export function FundHoldingsDateFilter({ date, onChange, matchesOwner, viewMode, portfolios }: {
  date: string;
  onChange: (date: string) => void;
  matchesOwner: (holding: { entityId?: string; entityName?: string }) => boolean;
  viewMode: "list" | "cards";
  portfolios: any[];
}) {
  const [startDate, setStartDate] = useState(DEFAULT_START_DATE);
  const [requested, setRequested] = useState<{ from: string; to: string } | null>(null);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const valid = !!date && !!startDate && assetDateToIso(startDate) === startDate &&
    assetDateToIso(date) === date && startDate < date && date <= today;
  const query = useQuery<any>({
    queryKey: ["mf-consolidated", "holdings-date", startDate, date],
    enabled: valid && requested?.from === startDate && requested.to === date,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ historyFrom: startDate, historyTo: date });
      const response = await fetch(`/api/portfolios/mf-consolidated?${params}`, {
        credentials: "include", signal,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || "Dated fund holdings could not be loaded.");
      if (body.datedHistory?.from !== startDate || body.datedHistory?.to !== date ||
          !Array.isArray(body.datedHistory?.investments))
        throw new Error("The fund history response does not match the selected period.");
      return body.datedHistory;
    },
  });
  // Never substitute the live holdings response for a historical response.
  const submitted = valid && requested?.from === startDate && requested.to === date;
  const matchesPeriod = submitted && query.data?.from === startDate && query.data?.to === date;
  const scopeInvestments: PeriodInvestmentRow[] = (matchesPeriod ? query.data.investments : [])
    .filter((row: any) => matchesOwner(row));
  // Exited funds still belong in the period return, including their sale receipts.
  const investments = scopeInvestments.filter((row: any) => row.closingUnits !== 0);
  const combined = [...new Set(scopeInvestments.map(row => row.currency))].map(currency =>
    aggregatePeriodRows(scopeInvestments.filter(row => row.currency === currency),
      "MUTUAL_FUND", currency, startDate, date));
  const groupXirr = Object.fromEntries([...new Set(investments.map(row => row.entityId || "unassigned"))].map(id => {
    const members = scopeInvestments.filter(row => (row.entityId || "unassigned") === id);
    const currencies = [...new Set(members.map(row => row.currency))];
    const total = currencies.length === 1
      ? aggregatePeriodRows(members, "MUTUAL_FUND", currencies[0], startDate, date) : null;
    return [id, {
      status: total?.irrPct != null ? "calculated" as const : "unavailable" as const,
      value: total?.irrPct ?? null,
      reason: currencies.length > 1 ? "See the separate currency totals above." : "Insufficient dated cash flows.",
      label: total?.complete ? "Combined period XIRR" : "Partial estimated period XIRR",
      description: "Calculated from pooled dated cash flows, including exited funds—not an average of percentages.",
      partial: total ? !total.complete : true,
      positionCount: total?.investmentCount, totalPositionCount: members.length,
    }];
  }));
  const rows: ChevronRow[] = investments.map((row: any) => {
    const quantity = finite(row.closingUnits);
    const value = finite(row.endValue);
    const rate = finite(row.irrPct);
    return {
      id: row.key, name: row.name, entityId: row.entityId, folio: row.folio,
      groupId: row.entityId || "unassigned", groupLabel: row.entityName || "Unassigned",
      subLabel: row.entityName || "Unassigned", currency: row.currency,
      quantity, currentValue: value,
      purchaseDate: row.purchaseDate ?? null,
      purchaseValue: finite(row.purchaseValue), avgCost: finite(row.avgCost),
      gainValue: finite(row.gainValue), gainPct: finite(row.gainPct),
      marketPrice: quantity != null && quantity > 0 && value != null ? value / quantity : null,
      priceDate: row.endValuationDate, valuationSource: "nav", irr: rate,
      performance: {
        rateUnit: "percentage-points", calculatedXirr: rate, reportedXirr: null,
        calculationStatus: rate == null ? "incomplete" : "ok", asOfDate: date,
        calculationBasis: `Period XIRR from ${formatAssetDate(startDate)} to ${formatAssetDate(date)}. ${row.basisNote || "Saved dated transactions and historical NAVs."}`,
        unavailableReason: rate == null ? (row.reasons || []).join(" ") || "Insufficient dated evidence." : null,
      },
    };
  });
  const summaries = [...new Set<string>(investments.map((row: any) => row.currency))].map(currency => {
    const members = investments.filter((row: any) => row.currency === currency);
    return { currency, value: members.every((row: any) => finite(row.endValue) != null)
      ? members.reduce((sum: number, row: any) => sum + row.endValue, 0) : null };
  });
  const accounts = [...new Set<string>(investments.map((row: any) =>
    `${row.accountId || ""}:${row.entityId || ""}:${row.currency}`))];
  return <section className="space-y-4" data-testid="mf-holdings-date-filter">
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <Label htmlFor="mf-xirr-start-date">Start date</Label>
        <Input id="mf-xirr-start-date" type="date" className="w-44"
          aria-label="Equity mutual funds XIRR start date" data-testid="input-mf-xirr-start-date"
          max={date || today} value={startDate}
          onChange={event => {
            setRequested(null);
            setStartDate(event.target.value);
            if (!date) onChange(today);
          }} />
      </div>
      <div>
        <Label htmlFor="mf-holdings-date">End date / holdings date</Label>
        <Input id="mf-holdings-date" type="date" className="w-44"
          aria-label="Equity mutual funds holdings date" data-testid="input-mf-holdings-date"
          min={startDate || undefined} max={today} value={date || today}
          onChange={event => { setRequested(null); onChange(event.target.value); }} />
      </div>
      <Button disabled={!valid || query.isFetching} data-testid="button-mf-calculate-xirr"
        onClick={() => {
          if (submitted) void query.refetch();
          else setRequested({ from: startDate, to: date });
        }}>{query.isFetching ? "Calculating…" : "Calculate XIRR"}</Button>
      <Button variant="outline" onClick={() => { setRequested(null); onChange(""); }}
        data-testid="button-mf-current-holdings">Current holdings</Button>
    </div>
    {date && (
      !valid ? <p role="alert">Choose valid start and end dates. The end date must be after the start date and no later than {formatAssetDate(today)}.</p>
      : !submitted ? <p className="text-sm text-muted-foreground">Click Calculate XIRR to calculate the selected period.</p>
      : query.isError ? <Card><CardContent className="flex items-center justify-between gap-3 p-5">
        <p role="alert">{(query.error as Error).message}</p>
        <Button variant="outline" onClick={() => void query.refetch()}>Retry dated funds</Button>
      </CardContent></Card>
      : query.isPending || !matchesPeriod ? <Skeleton className="h-64" data-testid="mf-dated-loading" />
      : <div className="space-y-4" data-testid="mf-dated-holdings">
        <div className="rounded-md border p-3 text-sm space-y-1">
          <p>Holdings as of {formatAssetDate(date)} · {rows.length} funds</p>
          <p data-testid="mf-xirr-period">Period XIRR: {formatAssetDate(startDate)} to {formatAssetDate(date)} (annualised)</p>
          {combined.map(total => <div key={total.currency} data-testid={`mf-combined-xirr-${total.currency}`}>
            <p className="font-semibold">{total.complete ? "Combined period XIRR" : "Partial estimated combined period XIRR"} ({total.currency}): {total.irrPct == null ? "Unavailable" : `${total.irrPct.toFixed(2)}%`}</p>
            <p className="text-xs text-muted-foreground">{total.investmentCount} supported · {total.excludedCount} excluded. Includes exited funds and their recorded receipts. Calculated from pooled cash flows, not an average of fund XIRRs.
              {!total.complete && " This partial estimate is not the return of the entire selected scope."}</p>
          </div>)}
          {summaries.map(summary => <p key={summary.currency} data-testid={`mf-dated-total-${summary.currency}`}>
            Historical value ({summary.currency}): {summary.value == null ? "Unavailable — incomplete coverage" : money(summary.value, summary.currency)}
          </p>)}
          <p className="text-xs text-muted-foreground">Historical NAVs and saved purchase evidence only. XIRR uses the opening value at the selected start date, cash flows after that date through the end date, and the closing value at the end date. Purchase value is the supported remaining cost at the end date; unrealised gain compares that cost with the dated value. These are period XIRRs, not lifetime returns. Missing evidence stays unavailable.</p>
        </div>
        {!rows.length ? <p className="p-5 text-center text-muted-foreground">No fund holdings match this date and owner filter.</p>
          : viewMode === "list" ? <ChevronHoldingsTable rows={rows}
            testIdPrefix="mf-dated" xirrLabel="Period XIRR"
            groupXirr={groupXirr} requireCompleteFinancialTotals rowSort="name" />
          : <div className="grid gap-4 md:grid-cols-2">{accounts.map(account => {
            const members = investments.filter((row: any) =>
              `${row.accountId || ""}:${row.entityId || ""}:${row.currency}` === account);
            const first = members[0];
            const value = members.every((row: any) => finite(row.endValue) != null)
              ? members.reduce((sum: number, row: any) => sum + row.endValue, 0) : null;
            return <Card key={account}><CardContent className="p-5 space-y-2">
              <p className="font-semibold">{portfolios.find(p => p.id === first.accountId)?.name || first.name}</p>
              <p>{first.entityName || "Unassigned"} · {members.length} funds</p>
              <p>{value == null ? "Historical value unavailable" : money(value, first.currency)}</p>
              <p className="text-xs text-muted-foreground">As of {formatAssetDate(date)}</p>
            </CardContent></Card>;
          })}</div>}
        <details className="text-xs text-muted-foreground">
          <summary>Historical calculation notes</summary>
          <ul className="mt-2 space-y-2">{investments.filter((row: any) =>
            row.basisNote || row.costBasisNote || row.reasons?.length).map((row: any) =>
            <li key={row.key}>{row.name} · {row.entityName || "Unassigned"}: {[row.basisNote, row.costBasisNote, ...(row.reasons || [])].filter(Boolean).join(" ")}</li>)}</ul>
        </details>
      </div>
    )}
  </section>;
}
