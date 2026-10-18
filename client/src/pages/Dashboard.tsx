import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { entityShortName } from "@/lib/entity-utils";
import { formatCurrency, formatCurrencyExact, formatMarketCap, detectCurrencyFromMarket, type CurrencyCode } from "@/lib/utils";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { ValuationSourceLabel } from "@/components/PriceFreshness";
import { ValuationCoverageNotice, ValuationStatus, summarizeValuations } from "@/components/ValuationStatus";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ResponsiveContainer, Cell, PieChart, Pie, Tooltip, BarChart, Bar, XAxis, YAxis } from "recharts";
import { ArrowUpRight, ArrowDownRight, Eye, Layers, Upload, Briefcase, TrendingUp, RefreshCw, Landmark, CircleAlert } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Link } from "wouter";
import { Input } from "@/components/ui/input";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "../../../shared/asset-date";
import { currentIstIsoDate } from "../../../shared/ist-date";
import { dashboardAssetClassLabel, DASHBOARD_ASSET_CLASS_LABELS } from "../../../shared/dashboard-bridge";
import { AprilOpeningReview } from "@/components/AprilOpeningReview";
import { PortfolioPeriodEstimate } from "@/components/PortfolioPeriodEstimate";

const TYPE_COLORS: Record<string, string> = {
  "Direct Equity": "#6366f1",
  "PMS": "#06b6d4",
  "LRS": "#8b5cf6",
  "Mutual Funds": "#f59e0b",
  "Private Investments": "#10b981",
  "Private Equity": "#ef4444",
  "Promoter Investments": "#ec4899",
  "IIFL": "#14b8a6",
  "Bank Cash": "#84cc16",
  "Short Term Funds": "#0ea5e9",
  "Insurance Investments": "#2563eb",
};

const ENTITY_COLORS = ["#6366f1", "#06b6d4", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"];

const MCAP_COLORS: Record<string, string> = {
  "Large Cap": "#6366f1",
  "Mid Cap": "#06b6d4",
  "Small Cap": "#f59e0b",
  "Unclassified": "#94a3b8",
};

const SECTOR_COLORS = [
  "#6366f1", "#06b6d4", "#f59e0b", "#10b981", "#ef4444",
  "#8b5cf6", "#ec4899", "#14b8a6", "#f97316", "#84cc16",
  "#a855f7", "#0ea5e9", "#d946ef", "#22c55e", "#eab308",
];

type BridgeDetail = {
  key: string; name: string; entityName?: string | null; accountName?: string | null; status?: string | null;
  reasons?: string[]; startValue: number | null; endValue: number | null; invested: number; withdrawn: number; gain: number | null;
  startValuationDate?: string | null; endValuationDate?: string | null;
  startPositionDate?: string | null; endPositionDate?: string | null;
};
type BridgeClass = {
  assetClass: string; currency: string; startValue: number | null; endValue: number | null; invested: number | null; withdrawn: number | null;
  gain: number | null; totalDelta: number | null; investmentCount: number; excludedCount: number; complete: boolean; details: BridgeDetail[];
  notInScope?: boolean;
};

function isoToday(offsetDays = 0) {
  return currentIstIsoDate(new Date(), offsetDays);
}

function SignedAmount({ value, currency = "INR" }: { value: number; currency?: string }) {
  const positive = value >= 0;
  return <span className={`font-mono tabular-nums ${positive ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-private>{positive ? "+" : ""}{formatCurrency(value, currency)}</span>;
}


export default function Dashboard() {
  const [showBreakup, setShowBreakup] = useState(false);
  const [showReconciliation, setShowReconciliation] = useState(false);
  const [range, setRange] = useState(() => ({ startDate: "2026-04-01", endDate: isoToday() }));
  const [draftRange, setDraftRange] = useState(() => ({
    startDate: formatAssetDate("2026-04-01"),
    endDate: formatAssetDate(isoToday()),
  }));
  const { privacyMode } = usePrivacy();
  // The master entity filter (sidebar) drives every number on the page.
  const { selection, setSelection, entityIds, includeUnassigned, isActive, label, entities, groups } = useEntityFilter();
  const idsKey = useMemo(() => (entityIds ? [...entityIds].sort().join(",") : "") + (includeUnassigned ? ":u1" : ""), [entityIds, includeUnassigned]);
  const draftStartIso = assetDateToIso(draftRange.startDate);
  const draftEndIso = assetDateToIso(draftRange.endDate);
  const draftRangeError = !draftStartIso || !draftEndIso
    ? "Enter dates as DD-MM-YY"
    : draftStartIso > draftEndIso
      ? "End date must be on or after the start date"
      : draftEndIso > isoToday()
        ? "End date cannot be in the future"
        : null;

  const { data, isLoading } = useQuery({
    queryKey: ["dashboard", idsKey],
    queryFn: () => api.getDashboard(entityIds, includeUnassigned),
    // Current totals are backed by market-close/NAV/FX workers. Keep this
    // surface short-lived; historical evidence is queried separately below.
    staleTime: 60_000,
    refetchInterval: (query) => query.state.data?.priceFreshness?.refreshPending ? 3000 : false,
  });

  const { data: classData, isLoading: classLoading } = useQuery({
    queryKey: ["dashboard-classification", idsKey],
    queryFn: () => api.getDashboardClassification(entityIds, includeUnassigned),
    staleTime: 5 * 60 * 1000,
  });

  const bridgeQuery = useQuery({
    queryKey: ["dashboard-bridge", range.startDate, range.endDate, idsKey],
    queryFn: () => api.getDashboardBridge(range.startDate, range.endDate, entityIds, includeUnassigned),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    enabled: showReconciliation && range.startDate <= range.endDate,
  });

  const activityQuery = useQuery({
    queryKey: ["dashboard-activity", range.startDate, range.endDate, idsKey],
    queryFn: () => api.getDashboardActivity(range.startDate, range.endDate, entityIds, includeUnassigned),
    staleTime: 60 * 1000,
    enabled: showReconciliation && range.startDate <= range.endDate,
  });

  const activeEntityName = isActive ? label : undefined;

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-lg" />)}
        </div>
        <Skeleton className="h-[300px] w-full rounded-lg" />
      </div>
    );
  }

  const dashboardRows = Array.isArray((data as any)?.holdings)
    ? (data as any).holdings
    : Array.isArray((data as any)?.topPositions)
      ? (data as any).topPositions
      : [];
  const dashboardValuationCoverage = data?.valuationCoverage
    || data?.coverage
    || (dashboardRows.length > 0 ? summarizeValuations(dashboardRows) : undefined);

  const entitySelect = (
    <Select value={selection} onValueChange={setSelection}>
      <SelectTrigger className="w-full md:w-[240px]" data-testid="select-dashboard-entity">
        <SelectValue placeholder="All entities" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All entities</SelectItem>
        {groups.map(g => (
          <SelectItem key={g.id} value={`group:${g.id}`}>{g.name}</SelectItem>
        ))}
        {entities.map(e => (
          <SelectItem key={e.id} value={`entity:${e.id}`}>{e.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (!data?.hasSnapshot && isActive) {
    return (
      <div className="space-y-8 animate-in fade-in duration-500">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <h2 className="text-3xl font-bold tracking-tight" data-testid="text-dashboard-title">Dashboard</h2>
            <p className="text-muted-foreground">No investments found for {activeEntityName || "this entity"}</p>
          </div>
          {entitySelect}
        </div>
        <div className="flex flex-col items-center justify-center min-h-[40vh] text-center text-muted-foreground">
          <p>Nothing is tagged to this entity yet. Choose another entity or switch back to All entities.</p>
        </div>
      </div>
    );
  }

  if (!data?.hasSnapshot) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center space-y-6">
        <div className="size-20 rounded-2xl bg-muted flex items-center justify-center">
          <Upload className="size-10 text-muted-foreground" />
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl font-bold tracking-tight">Welcome to Equity Decision Desk</h2>
          <p className="text-muted-foreground max-w-md">
            Import your first equity register snapshot to see portfolio analytics, track positions, and start your research workflow.
          </p>
        </div>
        <Link href="/portfolio" className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90" data-testid="button-import-first">
            <Upload className="mr-2 h-4 w-4" /> Import Portfolio Snapshot
        </Link>
      </div>
    );
  }

  const typeData = Object.entries(data.typeBreakdown || {}).map(([name, value]) => ({
    name,
    value: value as number,
    fill: TYPE_COLORS[name] || "#94a3b8",
  }));

  const entityData = Object.entries(data.entityBreakdown || {}).map(([name, value], i) => ({
    name: entityShortName(name),
    value: value as number,
    fill: ENTITY_COLORS[i % ENTITY_COLORS.length],
  }));

  const portfolioData = (data.portfolioBreakdown || []).map((p: any) => ({
    name: p.name,
    value: p.value,
    valueInr: p.valueInr || p.value,
    type: p.type,
    date: p.snapshotDate,
    currency: p.currency || "INR",
    fxRate: p.fxRate || 1,
    valuationSource: p.valuationSource,
    priceDate: p.priceDate,
    valuationStale: p.valuationStale,
    valuation: p.valuation,
  }));
  const valuationIncomplete = data.valuationComplete === false;
  const linkedBridgeLabels = new Set(
    (bridgeQuery.data?.assetClasses || []).map((row: BridgeClass) => dashboardAssetClassLabel(row.assetClass)),
  );
  const bridgeAssetClasses: BridgeClass[] = bridgeQuery.data
    ? [
        ...(bridgeQuery.data.assetClasses || []),
        ...[...new Set(Object.keys(data.typeBreakdown || {})
          .map((name) => dashboardAssetClassLabel(name))
          .filter((label) => !linkedBridgeLabels.has(label)))]
          .map((label) => ({
            assetClass: label,
            currency: "—",
            startValue: null,
            endValue: null,
            invested: null,
            withdrawn: null,
            gain: null,
            totalDelta: null,
            investmentCount: 0,
            excludedCount: 1,
            complete: false,
            details: [{
              key: `unavailable:${label}`,
              name: "Historical bridge unavailable",
              status: "unavailable",
              reasons: [`${label} has a current holding but no dated bridge row for this range. Its currency and historical value cannot be assumed.`],
              startValue: null,
              endValue: null,
              invested: 0,
              withdrawn: 0,
              gain: null,
            }],
          })),
        ...[...new Set(Object.values(DASHBOARD_ASSET_CLASS_LABELS))]
          .filter(label => !linkedBridgeLabels.has(label) &&
            !Object.keys(data.typeBreakdown || {}).some(name => dashboardAssetClassLabel(name) === label))
          .map(label => ({
            assetClass: label, currency: "—", startValue: null, endValue: null,
            invested: null, withdrawn: null, gain: null, totalDelta: null,
            investmentCount: 0, excludedCount: 0, complete: false, notInScope: true,
            details: [],
          })),
      ]
    : [];
  const inrBridge = bridgeQuery.data?.inrSheet;
  const inrBridgeClasses: any[] = inrBridge
    ? [
        ...inrBridge.classes,
        ...bridgeAssetClasses
          .filter(asset => !inrBridge.classes.some((row: any) =>
            dashboardAssetClassLabel(row.assetClass) === dashboardAssetClassLabel(asset.assetClass)))
          .map(asset => ({
            assetClass: asset.assetClass, startValue: null, endValue: null, change: null,
            complete: false, notInScope: asset.notInScope, excludedCount: asset.excludedCount,
          })),
      ]
    : [];
  const estimatedBridge = inrBridgeClasses.some(asset => (asset.estimatedCount || 0) > 0);
  const dashboardClosing = range.endDate === isoToday() && data.grandTotal != null &&
    Number.isFinite(Number(data.grandTotal)) ? Number(data.grandTotal) : null;
  const dashboardClasses = new Map<string, number>();
  if (dashboardClosing != null) {
    for (const [rawLabel, value] of Object.entries(data.typeBreakdown || {})) {
      if (!Number.isFinite(Number(value))) continue;
      const classLabel = dashboardAssetClassLabel(rawLabel);
      dashboardClasses.set(classLabel, (dashboardClasses.get(classLabel) || 0) + Number(value));
    }
  }
  const currentClosingComparison = dashboardClosing != null && inrBridge?.total?.endValue != null
    ? dashboardClosing - inrBridge.total.endValue : null;
  const closingMatchesDashboard = currentClosingComparison == null ||
    Math.abs(currentClosingComparison) < 0.01;
  const classesMatchDashboard = dashboardClosing == null || (
    [...dashboardClasses].every(([label, value]) => {
      const row = inrBridgeClasses.find(asset => dashboardAssetClassLabel(asset.assetClass) === label);
      return row?.complete && row.endValue != null && Math.abs(row.endValue - value) < 0.01;
    }) &&
    inrBridgeClasses.every(asset =>
      asset.endValue == null || Math.abs(asset.endValue) < 0.01 ||
      dashboardClasses.has(dashboardAssetClassLabel(asset.assetClass)))
  );
  const reconciledBridge = inrBridge?.total?.complete === true &&
    (range.endDate !== isoToday() || (dashboardClosing != null && data.valuationComplete === true)) &&
    closingMatchesDashboard && classesMatchDashboard;
  const netWorthOpening = reconciledBridge ? inrBridge?.total?.startValue : null;
  const netWorthClosing = dashboardClosing ??
    (reconciledBridge ? inrBridge?.total?.endValue : null);

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-dashboard-title">Dashboard</h2>
          <p className="text-muted-foreground">
            {activeEntityName
              ? <>Showing investments of <span className="font-medium text-foreground">{activeEntityName}</span> only</>
              : <>Consolidated view across {data.portfolioCount || 0} portfolios</>}
          </p>
        </div>
        <div className="flex w-full items-center gap-2 md:w-auto">
          <Button
            variant="outline"
            onClick={() => setShowReconciliation(true)}
            className="shrink-0"
            data-testid="button-open-reconciliation"
          >
            <Landmark className="mr-2 size-4" />
             Bridge
          </Button>
          <div className="min-w-0 flex-1 md:flex-none">{entitySelect}</div>
        </div>
      </div>

      <ValuationCoverageNotice coverage={dashboardValuationCoverage} />
      <PortfolioPeriodEstimate entityIds={entityIds ?? undefined} includeUnassigned={includeUnassigned} scopeLabel={label}
        currentDashboardValue={data.totalValue} />
      {valuationIncomplete && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-800 dark:text-amber-300" data-testid="dashboard-valuation-incomplete">
          <p className="font-semibold">Complete INR valuation unavailable</p>
          <p className="mt-0.5 text-xs">Dashboard amounts and allocation grids show the known INR subtotal only.</p>
          {(data.valuationWarnings || []).length > 0 && <ul className="mt-2 space-y-1 text-xs">{data.valuationWarnings.map((warning: string, index: number) => <li key={`${warning}-${index}`}>• {warning}</li>)}</ul>}
        </div>
      )}

      <Dialog open={showReconciliation} onOpenChange={setShowReconciliation}>
        <DialogContent className="max-h-[92vh] w-[calc(100vw-1rem)] max-w-7xl overflow-y-auto p-0 sm:w-[calc(100vw-2rem)]">
          <DialogHeader className="border-b px-5 py-4 text-left">
            <DialogTitle className="flex items-center gap-2">
              <Landmark className="size-4 text-primary" />
               Bridge
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 p-3 sm:p-5">
       <section className="rounded-xl border border-primary/20 bg-primary/[0.035] shadow-sm" data-testid="section-net-worth-bridge">
         <div className="flex flex-col gap-4 border-b border-primary/15 px-5 py-4 lg:flex-row lg:items-end lg:justify-between">
           <div>
             <div className="mb-1 flex items-center gap-2">
               <Landmark className="size-4 text-primary" />
                <h3 className="text-base font-semibold tracking-tight">Net-worth bridge</h3>
                <Badge variant="outline" className="border-primary/20 bg-background/60 text-[10px] font-semibold uppercase tracking-[0.12em]">Dated movement</Badge>
             </div>
               <p className="text-xs text-muted-foreground">How much did net worth change, and which asset classes contributed? Each contribution is its closing position minus its opening position, in INR.</p>
           </div>
           <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
             <label className="grid gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
               From
                <Input aria-label="Bridge start date" type="text" placeholder="DD-MM-YY" value={assetDateInputValue(draftRange.startDate)} onChange={(event) => setDraftRange(current => ({ ...current, startDate: event.target.value }))} className="h-8 w-full bg-background text-xs sm:w-[142px]" />
             </label>
             <label className="grid gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
               To
                <Input aria-label="Bridge end date" type="text" placeholder="DD-MM-YY" value={assetDateInputValue(draftRange.endDate)} onChange={(event) => setDraftRange(current => ({ ...current, endDate: event.target.value }))} className="h-8 w-full bg-background text-xs sm:w-[142px]" />
             </label>
               <Button size="sm" className="h-8" disabled={!!draftRangeError} onClick={() => {
                if (draftStartIso && draftEndIso) setRange({ startDate: draftStartIso, endDate: draftEndIso });
               }} data-testid="button-apply-bridge-range">Show bridge</Button>
           </div>
         </div>

         {draftRangeError && <div className="mx-5 mt-3 flex items-center gap-2 text-xs text-destructive"><CircleAlert className="size-3.5" /> {draftRangeError}.</div>}

          {!entityIds?.length && range.startDate === "2026-04-01" && (
            <details className="mx-4 my-3 rounded-md border bg-background text-sm" data-testid="april-opening-source">
              <summary className="cursor-pointer px-3 py-2 font-medium">April opening workbook and source review</summary>
              <AprilOpeningReview
                opening={bridgeQuery.data?.approvedOpening ?? null}
                onSaved={() => { void bridgeQuery.refetch(); }}
              />
            </details>
          )}

         {bridgeQuery.isError && bridgeQuery.data && <div role="alert" className="px-5 py-3 text-sm text-amber-700">
           Could not refresh the bridge. The last successful result remains below and has not been updated.
         </div>}
         {bridgeQuery.isLoading ? (
            <div className="space-y-2 p-4"><Skeleton className="h-8 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
         ) : bridgeQuery.isError && !bridgeQuery.data ? (
           <div className="flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
             <div role="alert"><p className="text-sm font-medium">The reconciliation could not be loaded.</p>
               <p className="text-xs text-muted-foreground">{(bridgeQuery.error as Error)?.message || "Please retry the calculation."}</p>
               <p className="text-xs text-muted-foreground">Your consolidated dashboard remains available. No financial records have been changed.</p></div>
             <Button variant="outline" size="sm" disabled={bridgeQuery.isFetching} onClick={() => bridgeQuery.refetch()}>
               <RefreshCw className={`mr-2 size-3.5 ${bridgeQuery.isFetching ? "animate-spin" : ""}`} />
               {bridgeQuery.isFetching ? "Retrying bridge…" : "Retry"}
             </Button>
           </div>
         ) : bridgeQuery.data ? (
           <>
              <div className="space-y-4 p-3 sm:p-5" data-testid="dashboard-bridge-sheet">
                {bridgeQuery.data.approvedOpening && range.startDate === "2026-04-01" && !entityIds?.length && (
                  <p className="rounded border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950/20 dark:text-amber-200">
                    Approved working opening: <strong data-private>{formatCurrency(bridgeQuery.data.approvedOpening.total, "INR")}</strong> (estimated for {formatAssetDate(bridgeQuery.data.approvedOpening.effectiveDate)} from the {formatAssetDate(bridgeQuery.data.approvedOpening.sourceDate)} statement). It is not reconciled to the dated rows below.
                  </p>
                )}
                {bridgeQuery.data.inrSheet ? (
                  <div className="overflow-x-auto rounded-md border bg-background">
                    <table className="w-full min-w-[380px] border-collapse text-xs" data-testid="bridge-sheet-INR">
                      <thead className="bg-muted/40 text-muted-foreground">
                        <tr>
                          <th scope="col" className="w-[40%] border-b px-3 py-3 text-left font-medium">Asset class · INR</th>
                          <th scope="col" className="w-[20%] border-b px-2 py-3 text-right font-medium">Opening<br />{formatAssetDate(bridgeQuery.data.inrSheet.openingDate)}</th>
                          <th scope="col" className="w-[20%] border-b px-2 py-3 text-right font-medium">Closing<br />{formatAssetDate(bridgeQuery.data.inrSheet.endDate)}</th>
                          <th scope="col" className="w-[20%] border-b px-3 py-3 text-right font-medium">Contribution<br />to change</th>
                        </tr>
                      </thead>
                      <tbody>
                         <tr className="bg-primary/[0.055] font-semibold" data-testid="bridge-sheet-total-INR">
                           <th scope="row" className="border-b px-3 py-2 text-left">
                             {dashboardClosing != null && data.valuationComplete !== true
                               ? "Dashboard known subtotal"
                               : reconciledBridge && estimatedBridge ? "Estimated net worth"
                               : !reconciledBridge && dashboardClosing == null ? "Net worth unavailable" : "Net worth"}
                             {!reconciledBridge && <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300">Net-worth change cannot be reconciled from these positions yet</span>}
                           </th>
                           <td className="border-b px-2 py-2 text-right" data-private>{netWorthOpening == null ? "—" : <AmountWithTooltip value={netWorthOpening} currency="INR" />}</td>
                           <td className="border-b px-2 py-2 text-right" data-private>{netWorthClosing == null ? "—" : <AmountWithTooltip value={netWorthClosing} currency="INR" />}</td>
                           <td className="border-b px-3 py-2 text-right" data-private>{!reconciledBridge || bridgeQuery.data.inrSheet.total.change == null ? "—" : <SignedAmount value={bridgeQuery.data.inrSheet.total.change} />}</td>
                        </tr>
                         {inrBridgeClasses.map((asset: any) => <tr key={asset.assetClass} className="even:bg-muted/20">
                          <th scope="row" className="border-b px-3 py-2 text-left font-medium">
                            {dashboardAssetClassLabel(asset.assetClass)}
                             {!asset.complete && <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300">{asset.notInScope ? "No recorded holdings in this view" : "Incomplete history"}</span>}
                             {dashboardClosing != null && asset.complete && dashboardClasses.has(dashboardAssetClassLabel(asset.assetClass)) &&
                               Math.abs((asset.endValue ?? 0) - dashboardClasses.get(dashboardAssetClassLabel(asset.assetClass))!) >= 0.01 &&
                               <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300">Closing differs from dashboard class</span>}
                             {!!asset.estimatedCount && <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300">Includes {asset.estimatedCount} position{asset.estimatedCount === 1 ? "" : "s"} with estimated prices or purchase history</span>}
                          </th>
                          <td className="border-b px-2 py-2 text-right" data-private>{asset.startValue == null ? "—" : <AmountWithTooltip value={asset.startValue} currency="INR" />}</td>
                          <td className="border-b px-2 py-2 text-right" data-private>{asset.endValue == null ? "—" : <AmountWithTooltip value={asset.endValue} currency="INR" />}</td>
                          <td className="border-b px-3 py-2 text-right" data-private>{asset.change == null ? "—" : <SignedAmount value={asset.change} />}</td>
                        </tr>)}
                         <tr className="bg-muted/40 font-semibold" data-testid="bridge-sheet-asset-total-INR">
                           <th scope="row" className="px-3 py-2 text-left">
                             {reconciledBridge ? "Sum of asset-class contributions" : "Known asset-class subtotal"}
                             {!reconciledBridge && <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300">Not the full net-worth change until all classes reconcile</span>}
                           </th>
                           <td className="px-2 py-2 text-right" data-private>{bridgeQuery.data.inrSheet.total.startValue == null ? "—" : <AmountWithTooltip value={bridgeQuery.data.inrSheet.total.startValue} currency="INR" />}</td>
                           <td className="px-2 py-2 text-right" data-private>{bridgeQuery.data.inrSheet.total.endValue == null ? "—" : <AmountWithTooltip value={bridgeQuery.data.inrSheet.total.endValue} currency="INR" />}</td>
                           <td className="px-3 py-2 text-right" data-private>{!reconciledBridge || bridgeQuery.data.inrSheet.total.change == null ? "—" : <SignedAmount value={bridgeQuery.data.inrSheet.total.change} />}</td>
                         </tr>
                         {currentClosingComparison != null && Math.abs(currentClosingComparison) >= 0.01 && <tr className="bg-amber-50/70 dark:bg-amber-950/20" data-testid="bridge-sheet-closing-gap-INR">
                           <th scope="row" className="px-3 py-2 text-left">Closing dashboard / dated coverage difference
                             <span className="block text-[10px] font-normal">Unattributed difference; not assigned to an asset class</span>
                           </th>
                           <td className="px-2 py-2 text-right">—</td>
                           <td className="px-2 py-2 text-right" data-private><SignedAmount value={currentClosingComparison} /></td>
                           <td className="px-3 py-2 text-right">—</td>
                         </tr>}
                      </tbody>
                    </table>
                  </div>
                ) : <p role="alert" className="rounded-md border p-4 text-sm text-destructive">Dated INR bridge unavailable. No native USD totals are substituted.</p>}
                 {currentClosingComparison != null && !closingMatchesDashboard && <p role="alert" className="rounded border border-amber-500/40 p-3 text-xs text-amber-900 dark:text-amber-200" data-private>
                   The closing net worth above is the current dashboard value. The dated asset rows differ by {formatCurrency(currentClosingComparison, "INR")}; the opening and change remain unavailable until coverage and valuation match.
                 </p>}
                 {dashboardClosing != null && closingMatchesDashboard && !classesMatchDashboard && <p role="alert" className="rounded border border-amber-500/40 p-3 text-xs text-amber-900 dark:text-amber-200">
                   The total happens to match the current dashboard, but one or more asset classes do not. Offsetting differences are not a reconciled bridge.
                 </p>}
                 {dashboardClosing != null && data.valuationComplete !== true && <p role="alert" className="rounded border border-amber-500/40 p-3 text-xs text-amber-900 dark:text-amber-200">
                   The current dashboard has incomplete valuation coverage; its figure cannot verify a complete net-worth change.
                 </p>}
                 <p className="text-xs text-muted-foreground">{bridgeQuery.data.inrSheet?.note} The dated subtotal adds the asset rows; the top closing uses the current dashboard when To is today. A carried-forward valuation is an estimate, not a fresh quote. A dash means unavailable, not zero; a known subtotal excludes missing history.</p>
              </div>
              <details className="border-t" data-testid="bridge-supporting-details">
                <summary className="cursor-pointer px-5 py-3 text-sm font-medium">Review valuation dates, FX and missing history</summary>
                <div className="space-y-3 border-t p-4 text-xs">
                   {inrBridgeClasses.flatMap((asset: any) => asset.rows || []).map((row: any) =>
                    <div key={row.key} className="border-b pb-2 last:border-0">
                      <p className="font-medium">{row.name} · {dashboardAssetClassLabel(row.assetClass)}</p>
                      <p className="text-muted-foreground" data-private>Opening {row.startValue == null ? "unavailable" : formatCurrency(row.startValue, "INR")}
                        {" · "}Closing {row.endValue == null ? "unavailable" : formatCurrency(row.endValue, "INR")}
                         {row.valuationEstimated && ` · Carried forward from ${row.startValuationDate || "unknown"} / ${row.endValuationDate || "unknown"}`}
                        {row.sourceCurrency !== "INR" && row.startFx.rate != null && row.endFx.rate != null &&
                          ` · ${row.sourceCurrency}/INR rates ${row.startFx.rate.toFixed(4)} (${formatAssetDate(row.startFx.date)}) → ${row.endFx.rate.toFixed(4)} (${formatAssetDate(row.endFx.date)})`}
                      </p>
                      {row.reasons?.length > 0 && <p className="text-amber-700">{row.reasons.join(" · ")}</p>}
                    </div>)}
                  {bridgeAssetClasses.filter(asset => asset.currency === "—").map(asset =>
                    <p key={asset.assetClass} className="text-amber-700">{asset.assetClass}: {asset.details?.[0]?.reasons?.join(" · ") || "No dated records in this scope."}</p>)}
                  {(bridgeQuery.data.warnings || []).map((warning: string, index: number) =>
                    <p key={index} className="text-muted-foreground">{warning}</p>)}
                  {(bridgeQuery.data.excludedAssetClasses || []).map((excluded: { assetClass: string; reason: string }) =>
                    <p key={excluded.assetClass} className="text-amber-700">{dashboardAssetClassLabel(excluded.assetClass)}: {excluded.reason}</p>)}
                </div>
              </details>
           </>
         ) : null}
       </section>

        <details className="rounded-xl border bg-card shadow-sm" data-testid="section-action-feed">
          <summary className="cursor-pointer border-b px-5 py-3 text-sm font-semibold">
            Recorded activity · {formatAssetDate(range.startDate)} — {formatAssetDate(range.endDate)}
           {activityQuery.isFetching && <RefreshCw className="size-3.5 animate-spin text-muted-foreground" />}
          </summary>
         {activityQuery.isLoading ? <div className="space-y-3 p-5">{[1, 2, 3].map(item => <Skeleton key={item} className="h-10 w-full" />)}</div> :
           activityQuery.isError ? <div className="flex items-center justify-between p-5"><p className="text-sm text-muted-foreground">The action feed is temporarily unavailable.</p><Button variant="outline" size="sm" onClick={() => activityQuery.refetch()}>Retry</Button></div> :
           activityQuery.data?.items?.length ? <div className="divide-y">{activityQuery.data.items.map((item: any) => <div key={item.id} className="grid grid-cols-[82px_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 transition-colors hover:bg-muted/35">
             <span className="text-[11px] font-mono text-muted-foreground">{formatAssetDate(item.date)}</span>
             <div className="min-w-0"><div className="flex items-center gap-2"><span className="truncate text-xs font-semibold">{item.name}</span><Badge variant="outline" className="h-4 rounded-sm px-1 text-[9px] font-medium">{item.action}</Badge>{item.isCorrection && <span className="text-[9px] font-semibold uppercase tracking-wide text-amber-700">Correction</span>}{item.isReversal && <span className="text-[9px] font-semibold uppercase tracking-wide text-red-600">Reversal</span>}</div><p className="truncate text-[10px] text-muted-foreground">{[item.assetClass, item.entityName, item.accountName, item.source].filter(Boolean).join(" · ")}</p></div>
              <span className="text-right">
                {item.amountInr == null ? <span className="text-amber-700">INR unavailable</span> : <SignedAmount value={item.amountInr} currency="INR" />}
                {item.amountInr == null && item.amount != null && item.currency !== "INR" &&
                  <span className="block text-xs"><SignedAmount value={item.amount} currency={item.currency} /></span>}
                {item.currency !== "INR" && <span className="block text-[10px] text-muted-foreground">
                  {item.amount == null ? "Cash amount not recorded" : item.amount === 0 ? "Recorded zero cash; no FX conversion needed" :
                    item.fxDate ? `${item.currency}/INR ${Number(item.fxRateToInr).toFixed(4)} · ${formatAssetDate(item.fxDate)}` : "Dated FX unavailable"}
                </span>}
              </span>
           </div>)}</div> : <div className="p-8 text-center"><p className="text-sm font-medium">No recorded actions in this window</p><p className="mt-1 text-xs text-muted-foreground">Change the reconciliation dates to inspect another period.</p></div>}
        </details>
          </div>
        </DialogContent>
      </Dialog>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="card-total-value" className="border-primary/20 bg-primary/5 cursor-pointer hover:bg-primary/10 transition-colors" onClick={() => setShowBreakup(true)}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
             <CardTitle className="text-sm font-medium">{valuationIncomplete ? "Known INR subtotal" : "Total Investments"}</CardTitle>
            <Briefcase className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <AmountWithTooltip value={data.totalValue} className="text-2xl font-bold font-mono tracking-tight" testId="text-total-value" />
            <p className="text-xs text-muted-foreground mt-1" data-testid="text-total-positions">{data.holdingsCount} holdings + {data.privateInvestmentsCount || 0} private investments</p>
            <p className="text-[10px] text-primary mt-1" data-testid="text-click-breakup">Click for breakup</p>
          </CardContent>
        </Card>

        <Dialog open={showBreakup} onOpenChange={setShowBreakup}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
               <DialogTitle data-testid="text-breakup-title">{valuationIncomplete ? "Known INR subtotal breakup" : "Total Investments Breakup"}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="flex items-center justify-between py-2 border-b">
                 <span className="text-sm font-medium">{valuationIncomplete ? "Known INR subtotal" : "Grand Total"}</span>
                <AmountWithTooltip value={data.totalValue} className="text-lg font-bold font-mono" testId="text-breakup-grand-total" />
              </div>
              <div className="space-y-2">
                {Object.entries(data.typeBreakdown || {})
                  .sort(([, a], [, b]) => (b as number) - (a as number))
                  .map(([type, value]) => (
                    <div key={type} className="flex items-center justify-between py-2" data-testid={`row-breakup-${type.toLowerCase().replace(/\s+/g, "-")}`}>
                      <div className="flex items-center gap-2">
                        <div className="size-3 rounded-sm" style={{ backgroundColor: TYPE_COLORS[type] || "#94a3b8" }} />
                        <span className="text-sm">{type}</span>
                      </div>
                      <div className="text-right" data-private>
                        <AmountWithTooltip value={value as number} className="text-sm font-mono font-medium" />
                        <span className="text-xs text-muted-foreground ml-2">
                          ({(((value as number) / (data.totalValue || 1)) * 100).toFixed(2)}%)
                        </span>
                      </div>
                    </div>
                  ))}
              </div>
              <div className="h-3 rounded-full overflow-hidden flex bg-muted mt-2">
                {Object.entries(data.typeBreakdown || {})
                  .sort(([, a], [, b]) => (b as number) - (a as number))
                  .map(([type, value]) => (
                    <div
                      key={type}
                      className="h-full"
                      style={{
                        width: `${(((value as number) / (data.totalValue || 1)) * 100)}%`,
                        backgroundColor: TYPE_COLORS[type] || "#94a3b8",
                      }}
                    />
                  ))}
              </div>
              <div className="flex flex-wrap gap-3 mt-2">
                {Object.entries(data.typeBreakdown || {}).sort(([, a], [, b]) => (b as number) - (a as number)).map(([type]) => (
                  <div key={type} className="flex items-center gap-1.5 text-xs">
                    <div className="size-2 rounded-full" style={{ backgroundColor: TYPE_COLORS[type] || "#94a3b8" }} />
                    <span>{type}</span>
                  </div>
                ))}
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <Card data-testid="card-portfolios" className="border-border/60">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-1 px-5 pt-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Portfolios</p>
            <TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />
          </CardHeader>
          <CardContent className="px-5 pb-4">
            <div className="text-2xl font-bold tracking-tight">{data.portfolioCount || 0}</div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {Object.keys(data.typeBreakdown || {}).join(", ")}
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-watchlist" className="border-border/60">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-1 px-5 pt-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Watchlist</p>
            <Eye className="h-3.5 w-3.5 text-muted-foreground" />
          </CardHeader>
          <CardContent className="px-5 pb-4">
            <div className="text-2xl font-bold tracking-tight">{data.watchlistCount || 0}</div>
            <p className="text-xs text-muted-foreground mt-0.5">Companies being tracked</p>
          </CardContent>
        </Card>

        <Card data-testid="card-themes" className="border-border/60">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-1 px-5 pt-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Active Themes</p>
            <Layers className="h-3.5 w-3.5 text-muted-foreground" />
          </CardHeader>
          <CardContent className="px-5 pb-4">
            <div className="text-2xl font-bold tracking-tight">{data.themesCount || 0}</div>
            <p className="text-xs text-muted-foreground mt-0.5">Opportunity explorations</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-7">
        <Card className="col-span-4" data-testid="card-portfolio-breakdown">
          <CardHeader>
            <CardTitle>Portfolio Breakdown</CardTitle>
            <CardDescription>Value by portfolio type and individual portfolio</CardDescription>
          </CardHeader>
          <CardContent>
            {typeData.length > 0 && (
              <div className="mb-6">
                <div className="flex gap-4 flex-wrap mb-4">
                  {typeData.map((t, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <div className="size-3 rounded-sm" style={{ backgroundColor: t.fill }} />
                      <span className="text-sm font-medium">{t.name}</span>
                      <AmountWithTooltip value={t.value} className="text-sm font-mono text-muted-foreground" />
                      <span className="text-xs text-muted-foreground" data-private>
                        ({((t.value / (data.totalValue || 1)) * 100).toFixed(2)}%)
                      </span>
                    </div>
                  ))}
                </div>
                <div className="h-3 rounded-full overflow-hidden flex bg-muted">
                  {typeData.map((t, i) => (
                    <div
                      key={i}
                      className="h-full transition-all"
                      style={{
                        width: `${((t.value / (data.totalValue || 1)) * 100)}%`,
                        backgroundColor: t.fill,
                      }}
                    />
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-3">
              {portfolioData.map((p: any, i: number) => (
                <div key={i} className="flex items-center justify-between py-2 border-b border-border last:border-0">
                  <div className="flex items-center gap-3">
                    <div className="size-2.5 rounded-full" style={{ backgroundColor: TYPE_COLORS[p.type === "DIRECT_EQUITY" ? "Direct Equity" : p.type === "PMS" ? "PMS" : p.type === "FOREIGN_STOCKS" ? "LRS" : p.type === "PROMOTER" ? "Promoter Investments" : p.type === "CASH" ? "Bank Cash" : p.type === "STF" ? "Short Term Funds" : p.type] || "#94a3b8" }} />
                    <div>
                      <p className="text-sm font-medium">{p.name}</p>
                      {p.date && <p className="text-xs text-muted-foreground">statement as of {p.date}</p>}
                      <ValuationStatus
                        valuation={p.valuation}
                        source={p.valuationSource}
                        asOfDate={p.priceDate}
                        stale={p.valuationStale}
                        compact
                      />
                      {!p.valuation && <ValuationSourceLabel source={p.valuationSource} priceDate={p.priceDate} stale={p.valuationStale} />}
                    </div>
                  </div>
                  <div className="text-right" data-private>
                    <p className="text-sm font-mono font-medium">
                      {p.currency !== "INR" ? (
                        <>
                          <AmountWithTooltip value={p.value} currency={p.currency as CurrencyCode} />
                          <span className="text-xs text-muted-foreground ml-1">(<AmountWithTooltip value={p.valueInr} />)</span>
                        </>
                      ) : <AmountWithTooltip value={p.value} />}
                    </p>
                    {p.currency !== "INR" && p.fxRate > 1 && (
                      <p className="text-[10px] text-muted-foreground font-mono">1 {p.currency} = ₹{p.fxRate.toFixed(2)}</p>
                    )}
                    <p className="text-xs text-muted-foreground font-mono">
                      {((p.valueInr / (data.totalValue || 1)) * 100).toFixed(2)}%
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="col-span-3" data-testid="card-industry-distribution">
          <CardHeader>
            <CardTitle>Industry Distribution</CardTitle>
            <CardDescription>Portfolio allocation by sector</CardDescription>
          </CardHeader>
          <CardContent>
            {classLoading ? (
              <div className="flex items-center justify-center py-12">
                <Skeleton className="h-[200px] w-[200px] rounded-full" />
              </div>
            ) : classData?.sectorBreakdown && Object.keys(classData.sectorBreakdown).length > 0 ? (
              (() => {
                const sectorData = Object.entries(classData.sectorBreakdown as Record<string, number>)
                  .filter(([_, v]) => v > 0)
                  .sort((a, b) => b[1] - a[1])
                  .map(([name, value], i) => ({
                    name,
                    value,
                    fill: SECTOR_COLORS[i % SECTOR_COLORS.length],
                  }));
                const total = sectorData.reduce((s, d) => s + d.value, 0);
                const topSectors = sectorData.slice(0, 8);
                const otherValue = sectorData.slice(8).reduce((s, d) => s + d.value, 0);
                const displayData = otherValue > 0
                  ? [...topSectors, { name: "Others", value: otherValue, fill: "#94a3b8" }]
                  : topSectors;
                return (
                  <div className="flex flex-col items-center">
                    <div className="h-[220px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={displayData} cx="50%" cy="50%" innerRadius={55} outerRadius={85} paddingAngle={2} dataKey="value">
                            {displayData.map((entry, index) => (
                              <Cell key={index} fill={entry.fill} />
                            ))}
                          </Pie>
                          {!privacyMode && <Tooltip formatter={(value: number) => formatCurrencyExact(value)} />}
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-2 mt-4 justify-center">
                      {displayData.map((e, i) => (
                        <div key={i} className="flex items-center gap-2 text-xs">
                          <div className="size-2.5 rounded-full" style={{ backgroundColor: e.fill }} />
                          <span className="font-medium">{e.name}</span>
                          <span className="font-mono text-muted-foreground">
                            {((e.value / total) * 100).toFixed(2)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()
            ) : (
              <p className="text-sm text-muted-foreground text-center py-8">No sector data available</p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card data-testid="card-top-positions">
          <CardHeader>
            <CardTitle>Top Positions</CardTitle>
            <CardDescription>Largest holdings across all portfolios</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {(data.topPositions || []).map((h: any, i: number) => (
                <div key={i} className="flex items-center justify-between border-b border-border last:border-0 pb-2.5 last:pb-0">
                  <div className="flex items-center gap-3">
                    <div className="size-7 rounded-md bg-muted flex items-center justify-center text-xs font-bold text-muted-foreground font-mono">
                      {(i + 1).toString().padStart(2, "0")}
                    </div>
                    <div>
                      <p className="text-sm font-medium leading-none">{h.companyName}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">{h.portfolioName}</p>
                    </div>
                  </div>
                  <div className="text-right" data-private>
                    <AmountWithTooltip value={h.currentValue} className="text-sm font-mono font-medium" />
                      <ValuationStatus
                        valuation={h.valuation}
                        source={h.valuationSource}
                        asOfDate={h.priceDate || h.asOfDate}
                        stale={h.valuationStale}
                        className="justify-end"
                        compact
                      />
                    {h.gainPct !== null && (
                      <p className={`text-xs font-mono flex items-center gap-0.5 justify-end ${h.gainPct >= 0 ? "text-emerald-700 dark:text-emerald-700 font-semibold" : "text-red-600 dark:text-red-400"}`}>
                        {h.gainPct >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                        {h.gainPct?.toFixed(2)}%
                      </p>
                    )}
                  </div>
                </div>
              ))}
              {(data.topPositions || []).length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-4">No positions data available</p>
              )}
            </div>
          </CardContent>
        </Card>

        {(data.biggestMovers || []).length > 0 && (
          <Card data-testid="card-biggest-movers">
            <CardHeader>
              <CardTitle>Biggest Movers</CardTitle>
              <CardDescription>Holdings with largest gain/loss percentage</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {(data.biggestMovers || []).map((h: any, i: number) => (
                  <div key={i} className="flex items-center justify-between border-b border-border last:border-0 pb-2.5 last:pb-0">
                    <div>
                      <p className="text-sm font-medium">{h.companyName}</p>
                      <p className="text-xs text-muted-foreground">{h.portfolioName}</p>
                    </div>
                    <div className="text-right" data-private>
                      <div className={`text-sm font-bold font-mono ${(h.gainPct || 0) >= 0 ? "text-emerald-700 dark:text-emerald-700 font-semibold" : "text-red-600 dark:text-red-400"}`}>
                        {(h.gainPct || 0) >= 0 ? "+" : ""}{h.gainPct?.toFixed(2)}%
                      </div>
                      <AmountWithTooltip value={h.gainValue} className="text-xs text-muted-foreground font-mono" />
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card data-testid="card-mcap-distribution">
          <CardHeader>
            <CardTitle>Market Cap Distribution</CardTitle>
            <CardDescription>Portfolio allocation by market capitalization</CardDescription>
          </CardHeader>
          <CardContent>
            {classLoading ? (
              <div className="flex items-center justify-center py-12">
                <Skeleton className="h-[200px] w-[200px] rounded-full" />
              </div>
            ) : classData?.mcapBreakdown && Object.keys(classData.mcapBreakdown).length > 0 ? (
              (() => {
                const mcapData = Object.entries(classData.mcapBreakdown as Record<string, number>)
                  .filter(([_, v]) => v > 0)
                  .sort((a, b) => b[1] - a[1])
                  .map(([name, value]) => ({
                    name,
                    value,
                    fill: MCAP_COLORS[name] || "#94a3b8",
                  }));
                const total = mcapData.reduce((s, d) => s + d.value, 0);
                return (
                  <div className="flex flex-col items-center">
                    <div className="h-[220px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={mcapData} cx="50%" cy="50%" innerRadius={55} outerRadius={85} paddingAngle={2} dataKey="value">
                            {mcapData.map((entry, index) => (
                              <Cell key={index} fill={entry.fill} />
                            ))}
                          </Pie>
                          {!privacyMode && <Tooltip formatter={(value: number) => formatCurrencyExact(value)} />}
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex flex-wrap gap-4 mt-4 justify-center">
                      {mcapData.map((e, i) => (
                        <div key={i} className="flex items-center gap-2 text-xs">
                          <div className="size-2.5 rounded-full" style={{ backgroundColor: e.fill }} />
                          <span className="font-medium">{e.name}</span>
                          <span className="font-mono text-muted-foreground">
                            {((e.value / total) * 100).toFixed(2)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()
            ) : (
              <p className="text-sm text-muted-foreground text-center py-8">No classification data available</p>
            )}
          </CardContent>
        </Card>

        <Card data-testid="card-entity-breakdown">
          <CardHeader>
            <CardTitle>Entity Concentration</CardTitle>
            <CardDescription>Allocation by investing entity</CardDescription>
          </CardHeader>
          <CardContent>
            {entityData.length > 0 ? (
              <div className="flex flex-col items-center">
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={entityData} cx="50%" cy="50%" innerRadius={55} outerRadius={85} paddingAngle={2} dataKey="value">
                        {entityData.map((entry, index) => (
                          <Cell key={index} fill={entry.fill} />
                        ))}
                      </Pie>
                      {!privacyMode && <Tooltip formatter={(value: number) => formatCurrencyExact(value)} />}
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex flex-wrap gap-3 mt-4 justify-center">
                  {entityData.map((e, i) => (
                    <div key={i} className="flex items-center gap-2 text-xs">
                      <div className="size-2.5 rounded-full" style={{ backgroundColor: e.fill }} />
                      <span className="text-muted-foreground">{e.name}</span>
                      <AmountWithTooltip value={e.value} className="font-mono text-muted-foreground" />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center py-4">No entity data</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
