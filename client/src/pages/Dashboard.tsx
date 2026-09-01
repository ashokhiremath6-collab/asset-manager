import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { resolveEntitySelection, useEntityFilter } from "@/contexts/EntityFilterContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { entityShortName } from "@/lib/entity-utils";
import { formatCurrency, formatCurrencyExact, formatMarketCap, detectCurrencyFromMarket, type CurrencyCode } from "@/lib/utils";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { ExternalCashEvents } from "@/components/ExternalCashEvents";
import { PriceFreshnessNotice, ValuationSourceLabel } from "@/components/PriceFreshness";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ResponsiveContainer, Cell, PieChart, Pie, Tooltip, BarChart, Bar, XAxis, YAxis } from "recharts";
import { ArrowUpRight, ArrowDownRight, AlertCircle, Eye, Layers, Upload, Briefcase, TrendingUp, ChevronDown, ChevronRight, RefreshCw, Landmark, CircleAlert, MoreHorizontal, Banknote, Check, FileUp } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Link } from "wouter";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { assetDateToIso, formatAssetDate } from "../../../shared/asset-date";
import { AssetDatePicker } from "@/components/AssetDatePicker";
import { currentIstIsoDate } from "../../../shared/ist-date";
import { useToast } from "@/hooks/use-toast";
import type { CoverageIssue } from "../../../shared/coverage-issues";
import { projectLiveReconciliationClass } from "../../../shared/dashboard-bridge";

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
  accountId?: string | null;
  assetClassKey?: string;
  reasons?: string[]; startValue: number | null; endValue: number | null; invested: number; withdrawn: number; gain: number | null;
  startValuationDate?: string | null; endValuationDate?: string | null;
  knownCurrentValue?: number | null;
};
type BridgeClass = {
  assetClass: string; currency: string; startValue: number | null; endValue: number | null; invested: number | null; withdrawn: number | null;
  assetClassKey?: string;
  gain: number | null; totalDelta: number | null; investmentCount: number; excludedCount: number; complete: boolean; details: BridgeDetail[];
  recordCount?: number; knownOpening?: number | null; knownClosing?: number | null;
  knownCurrentValue?: number | null;
  dashboardVariance?: number | null;
  varianceReason?: string;
};
type DashboardAccountTally = {
  id: string; name: string; currency: string; statementDate: string | null; rowCount: number;
  sourceValueInr: number; rowValueInr: number; adjustmentInr: number; dashboardValueInr: number;
  statementRowVarianceInr: number | null; equationVarianceInr: number;
  sourceFamily: "statement" | "source_rows"; status: "tallied" | "adjusted" | "review"; notes?: string[];
};
type DashboardClassTally = {
  assetClass: string; sourceValueInr: number; rowValueInr: number; adjustmentInr: number;
  dashboardValueInr: number; statementRowVarianceInr: number; accountCount: number; rowCount: number;
  status: "tallied" | "adjusted" | "review"; accounts: DashboardAccountTally[];
};
type DashboardTally = {
  status: "tallied" | "review"; toleranceInr: number; totalValue: number;
  classVarianceInr: number; portfolioVarianceInr: number; entityVarianceInr: number;
  duplicateIds: string[]; reviewReasons: string[]; assetClasses: DashboardClassTally[];
};

function isoToday(offsetDays = 0) {
  return currentIstIsoDate(new Date(), offsetDays);
}

function previousIsoDate(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

function SignedAmount({ value, currency = "INR" }: { value: number; currency?: string }) {
  const positive = value >= 0;
  return <span className={`font-mono tabular-nums ${positive ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-private>{positive ? "+" : ""}{formatCurrency(value, currency)}</span>;
}


export default function Dashboard() {
  const [asOf, setAsOf] = useState(() =>
    new URLSearchParams(window.location.search).get("asOf") || isoToday()
  );
  const setDashboardAsOf = (value: string) => {
    setAsOf(value);
    const url = new URL(window.location.href);
    url.searchParams.set("asOf", value);
    window.history.replaceState(null, "", `${url.pathname}?${url.searchParams.toString()}${url.hash}`);
  };
  const bridgeStartDate = "2026-08-26";
  const bridgeEndDate = "2026-08-31";
  const [showBreakup, setShowBreakup] = useState(false);
  const [showReconciliation, setShowReconciliation] = useState(false);
  const [reconciliationSelection, setReconciliationSelection] = useState("all");
  const [range, setRange] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const startDate = query.get("startDate") || bridgeStartDate;
    const endDate = query.get("endDate") || bridgeEndDate;
    return /^\d{4}-\d{2}-\d{2}$/.test(startDate)
      && /^\d{4}-\d{2}-\d{2}$/.test(endDate)
      && startDate <= endDate
      ? { startDate, endDate }
      : { startDate: bridgeStartDate, endDate: bridgeEndDate };
  });
  const [draftRange, setDraftRange] = useState(() => ({
    startDate: formatAssetDate(range.startDate),
    endDate: formatAssetDate(range.endDate),
  }));
  const [expandedClasses, setExpandedClasses] = useState<Record<string, boolean>>({});
  const [valuationTarget, setValuationTarget] = useState<{ assetClass: string; assetId: string; name: string; currency: string } | null>(null);
  const [valuationForm, setValuationForm] = useState({ valuationDate: "", amount: "", externalInflows: "0", externalOutflows: "0", evidenceReference: "" });
  const [valuationCorrectionId, setValuationCorrectionId] = useState<string | null>(null);
  const [bridgeSetupOpen, setBridgeSetupOpen] = useState(false);
  const setupStartDate = bridgeStartDate;
  const { toast } = useToast();
  const { privacyMode } = usePrivacy();
  // The master entity filter (sidebar) drives every number on the page.
  const { selection, setSelection, entityIds, includeUnassigned, isActive, label, entities, groups, members } = useEntityFilter();
  const idsKey = useMemo(() => (entityIds ? [...entityIds].sort().join(",") : "") + (includeUnassigned ? ":u1" : ""), [entityIds, includeUnassigned]);
  const reconciliationScope = useMemo(
    () => resolveEntitySelection(reconciliationSelection, entities, groups, members),
    [reconciliationSelection, entities, groups, members],
  );
  const reconciliationIdsKey = useMemo(
    () => (reconciliationScope.entityIds ? [...reconciliationScope.entityIds].sort().join(",") : "")
      + (reconciliationScope.includeUnassigned ? ":u1" : ""),
    [reconciliationScope.entityIds, reconciliationScope.includeUnassigned],
  );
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
    queryKey: ["dashboard", idsKey, asOf],
    queryFn: () => api.getDashboard(entityIds, includeUnassigned, asOf),
    staleTime: 24 * 60 * 60 * 1000,
    refetchInterval: (query) => query.state.data?.priceFreshness?.refreshPending ? 3000 : 24 * 60 * 60 * 1000,
  });

  const { data: classData, isLoading: classLoading } = useQuery({
    queryKey: ["dashboard-classification", idsKey, asOf],
    queryFn: () => api.getDashboardClassification(entityIds, includeUnassigned, asOf),
    staleTime: 5 * 60 * 1000,
  });

  const bridgeQuery = useQuery({
    queryKey: ["dashboard-bridge", range.startDate, range.endDate, reconciliationIdsKey],
    queryFn: () => api.getDashboardBridge(
      range.startDate,
      range.endDate,
      reconciliationScope.entityIds,
      reconciliationScope.includeUnassigned,
    ),
    staleTime: 60 * 1000,
    enabled: showReconciliation && range.startDate <= range.endDate,
  });
  const reconciliationDashboardQuery = useQuery({
    queryKey: ["dashboard", reconciliationIdsKey, range.endDate],
    queryFn: () => api.getDashboard(
      reconciliationScope.entityIds,
      reconciliationScope.includeUnassigned,
      range.endDate,
    ),
    staleTime: 60 * 1000,
    enabled: showReconciliation,
  });
  const reconciliationCurrentDashboardQuery = useQuery({
    queryKey: ["dashboard", reconciliationIdsKey, isoToday()],
    queryFn: () => api.getDashboard(
      reconciliationScope.entityIds,
      reconciliationScope.includeUnassigned,
      isoToday(),
    ),
    staleTime: 60 * 1000,
    enabled: showReconciliation,
  });
  const setupOpeningDate = previousIsoDate(setupStartDate);
  const bankInputsAvailable = setupOpeningDate <= isoToday();
  const bankSetupQuery = useQuery({
    queryKey: ["bank-bridge-setup", setupOpeningDate],
    queryFn: () => api.getBankBridgeSetup(setupOpeningDate),
    enabled: bridgeSetupOpen && !!setupOpeningDate,
  });
  const visibleBankAccounts = useMemo(
    () => (bankSetupQuery.data || []).filter(account =>
      (!reconciliationScope.entityIds || reconciliationScope.entityIds.includes(account.entityId || ""))
      && (account.entityId != null || reconciliationScope.includeUnassigned)),
    [bankSetupQuery.data, reconciliationScope.entityIds, reconciliationScope.includeUnassigned],
  );
  const missingBankAccounts = visibleBankAccounts.filter(account => !account.openingCovered);
  const coveredBankAccounts = visibleBankAccounts.filter(account => account.openingCovered);
  const valuationHistoryQuery = useQuery({
    queryKey: ["asset-valuations", valuationTarget?.assetClass, valuationTarget?.assetId],
    queryFn: () => api.getAssetValuations(valuationTarget!.assetClass, valuationTarget!.assetId),
    enabled: !!valuationTarget,
  });
  const valuationMutation = useMutation({
    mutationFn: () => {
      const input = {
      assetClass: valuationTarget!.assetClass,
      assetId: valuationTarget!.assetId,
      valuationDate: valuationForm.valuationDate,
      amount: Number(valuationForm.amount),
      externalInflows: Number(valuationForm.externalInflows),
      externalOutflows: Number(valuationForm.externalOutflows),
      currency: valuationTarget!.currency,
      evidenceReference: valuationForm.evidenceReference.trim() || null,
      };
      return valuationCorrectionId
        ? api.correctAssetValuation(valuationCorrectionId, input)
        : api.createAssetValuation(input);
    },
    onSuccess: async () => {
      toast({ title: valuationCorrectionId ? "Valuation correction saved" : "Dated valuation saved" });
      setValuationCorrectionId(null);
      setValuationForm({ valuationDate: "", amount: "", externalInflows: "0", externalOutflows: "0", evidenceReference: "" });
      await Promise.all([bridgeQuery.refetch(), reconciliationDashboardQuery.refetch(), valuationHistoryQuery.refetch()]);
    },
    onError: (error: any) => toast({ title: "Could not save valuation", description: error.message, variant: "destructive" }),
  });
  const reverseValuationMutation = useMutation({
    mutationFn: (id: string) => api.reverseAssetValuation(id),
    onSuccess: async () => {
      toast({ title: "Valuation reversed" });
      await Promise.all([bridgeQuery.refetch(), reconciliationDashboardQuery.refetch(), valuationHistoryQuery.refetch()]);
    },
    onError: (error: any) => toast({ title: "Could not reverse valuation", description: error.message, variant: "destructive" }),
  });

  const activityQuery = useQuery({
    queryKey: ["dashboard-activity", range.startDate, range.endDate, reconciliationIdsKey],
    queryFn: () => api.getDashboardActivity(
      range.startDate,
      range.endDate,
      reconciliationScope.entityIds,
      reconciliationScope.includeUnassigned,
    ),
    staleTime: 60 * 1000,
    enabled: showReconciliation && range.startDate <= range.endDate,
  });

  const activeEntityName = isActive ? label : undefined;
  const emptyBridgeSetup = bridgeSetupOpen ? (
    <section className="w-full max-w-3xl rounded-xl border border-primary/20 bg-background p-4 text-left" data-testid="section-empty-bridge-setup">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">Complete bridge setup</h3><p className="text-xs text-muted-foreground">Bridge starts {formatAssetDate(setupStartDate)}. Opening evidence must be dated {formatAssetDate(setupOpeningDate)}.</p></div><Badge variant="secondary">Fixed opening boundary</Badge></div>
      <div className="space-y-4">
        <div><p className="text-sm font-semibold">1. Bank balances</p><p className="mt-1 text-[10px] text-muted-foreground">Maintain weekly dated balances permanently on Bank & Cash. Reconciliation accepts the latest explicit balance on or before the boundary when it is no more than 7 days old.</p><div className="mt-2 space-y-2">{bankSetupQuery.isLoading ? <Skeleton className="h-14 w-full" /> : missingBankAccounts.length ? missingBankAccounts.map(account => <div key={account.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3"><div><p className="text-xs font-medium">{account.bankName} · {account.entityName || "Unassigned"}</p><p className="text-[10px] text-muted-foreground">{account.boundaryBalance ? `Latest eligible: ${formatAssetDate(account.boundaryBalance.balanceDate)} (stale)` : "No eligible balance"} · boundary {formatAssetDate(setupOpeningDate)}</p></div><div className="flex gap-2"><Link href={`/bank-cash?balance=${encodeURIComponent(account.id)}`}><Button size="sm" variant="outline">Weekly balance</Button></Link><Link href={`/bank-cash?upload=${encodeURIComponent(account.id)}`}><Button size="sm">Upload statement</Button></Link></div></div>) : <p className="rounded-lg border p-3 text-xs text-emerald-700">{visibleBankAccounts.length ? "All bank accounts have fresh boundary evidence." : "No bank accounts yet."}</p>}</div></div>
        <div className="rounded-lg border p-3"><p className="text-sm font-semibold">2. Monthly PMS statements</p><p className="mt-1 text-xs text-muted-foreground">Upload statements permanently from each mandate on the PMS page. Reconciliation automatically uses the latest monthly statement available on or before its boundary.</p><Link href="/pms"><Button className="mt-3" size="sm" variant="outline"><FileUp className="mr-1.5 size-3.5" />Manage PMS statements</Button></Link></div>
      </div>
    </section>
  ) : null;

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
  const asOfSelect = (
    <div className="flex shrink-0 items-center gap-2 text-xs font-medium text-muted-foreground">
      <span>As of</span>
      <AssetDatePicker
        value={formatAssetDate(asOf)}
        onValueChange={(value) => {
          const iso = assetDateToIso(value);
          if (iso && iso <= isoToday() && iso !== asOf) {
            setDashboardAsOf(iso);
          }
        }}
        maxDate={isoToday()}
        aria-label="Dashboard as of date"
        className="h-9 w-[130px] text-foreground"
        data-testid="input-dashboard-as-of"
      />
    </div>
  );

  if (!data?.hasSnapshot && isActive) {
    return (
      <div className="space-y-8 animate-in fade-in duration-500">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <h2 className="text-3xl font-bold tracking-tight" data-testid="text-dashboard-title">Dashboard</h2>
            <p className="text-muted-foreground">No investments found for {activeEntityName || "this entity"}</p>
          </div>
          <div className="flex items-center gap-2">{asOfSelect}{entitySelect}</div>
        </div>
        <div className="flex flex-col items-center justify-center min-h-[40vh] text-center text-muted-foreground">
          <p>Nothing is tagged to this entity yet. Choose another entity or switch back to All entities.</p>
          <Button className="mt-5" onClick={() => setBridgeSetupOpen(current => !current)}><Banknote className="mr-2 size-4" />Complete bridge setup</Button>
          <div className="mt-4">{emptyBridgeSetup}</div>
        </div>
      </div>
    );
  }

  if (!data?.hasSnapshot) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center space-y-6">
        {asOfSelect}
        <div className="size-20 rounded-2xl bg-muted flex items-center justify-center">
          <Upload className="size-10 text-muted-foreground" />
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl font-bold tracking-tight">Welcome to Equity Decision Desk</h2>
          <p className="text-muted-foreground max-w-md">
            Import your first equity register snapshot to see portfolio analytics, track positions, and start your research workflow.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/portfolio" className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90" data-testid="button-import-first"><Upload className="mr-2 h-4 w-4" /> Import Portfolio Snapshot</Link>
          <Button variant="outline" onClick={() => setBridgeSetupOpen(current => !current)}><Banknote className="mr-2 size-4" />Complete bridge setup</Button>
        </div>
        {emptyBridgeSetup}
      </div>
    );
  }

  const unavailableRows = [
    ...(Array.isArray(data.unavailableRows) ? data.unavailableRows : []),
    ...(Array.isArray(data.omittedRows) ? data.omittedRows : []),
  ];
  const omittedAssetClasses = [
    ...(Array.isArray(data.omittedAssetClasses) ? data.omittedAssetClasses : []),
    ...unavailableRows.map((row: any) => row.assetClass || row.type).filter(Boolean),
  ].map((row: any) => typeof row === "string" ? { name: row } : row)
    .filter((row: any, index: number, rows: any[]) => rows.findIndex(candidate => (candidate.name || candidate.assetClass) === (row.name || row.assetClass)) === index);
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

  const portfolioData = [
    ...(data.portfolioBreakdown || []),
    ...unavailableRows.filter((row: any) => !((data.portfolioBreakdown || []) as any[]).some((portfolio: any) =>
      (row.id && row.id === portfolio.id) || (row.name && row.name === portfolio.name && row.type === portfolio.type),
    )),
  ].map((p: any) => ({
    id: p.id,
    name: p.name,
    value: p.value,
    valueInr: p.valueInr ?? p.value ?? null,
    type: p.type,
    date: p.snapshotDate,
    currency: p.currency || "INR",
    fxRate: p.fxRate ?? (p.currency === "INR" || !p.currency ? 1 : null),
    valuationSource: p.valuationSource,
    priceDate: p.priceDate,
    valuationStale: p.valuationStale,
    coverageStatus: p.availability || p.coverageStatus || p.status,
    unavailableReason: p.unavailableReason || p.coverageReason || p.reason,
  }));
  const historicalClassificationRequested = asOf !== isoToday();
  const classificationStatus = String(classData?.status || classData?.coverageStatus || "").toLowerCase();
  // A date echoed by an endpoint is not proof that classification itself was
  // reconstructed from dated evidence. Historical charts require both an
  // explicit bounded flag and an affirmative success status.
  const classificationHistoricallyBounded = !historicalClassificationRequested || (
    classData?.historicallyBounded === true
    && ["available", "complete", "ok", "success"].includes(classificationStatus)
  );
  const classificationUnavailableMessage = `Classification is unavailable for ${formatAssetDate(asOf)}. Current sector and market-cap classifications are not substituted without historically bounded server evidence.`;
  const dashboardTally = data.tally as DashboardTally | undefined;
  const reconciliationDashboardTally = reconciliationDashboardQuery.data?.tally as DashboardTally | undefined;
  const reconciliationCurrentDashboardTally = reconciliationCurrentDashboardQuery.data?.tally as DashboardTally | undefined;
  const isAuthorizedDisplayedValueBaseline = range.startDate === bridgeStartDate
    && range.endDate === bridgeEndDate
    && !!reconciliationDashboardTally;
  // The fixed 25-Aug opening was explicitly authorized as a displayed-value
  // baseline. Build it from the exact same scoped contribution tally as the
  // dashboard, rather than replaying older statements into this one bridge.
  const bridgeAssetClasses: BridgeClass[] = isAuthorizedDisplayedValueBaseline
    ? reconciliationDashboardTally.assetClasses.map((assetClass) => {
      const raw = (bridgeQuery.data?.assetClasses || []).find((row: BridgeClass) => row.assetClass === assetClass.assetClass);
      const currentClass = reconciliationCurrentDashboardTally?.assetClasses
        .find((row) => row.assetClass === assetClass.assetClass);
      const rawOpening = raw?.currency === "INR" ? (raw.knownOpening ?? raw.startValue ?? null) : null;
      const variance = rawOpening == null ? null : assetClass.dashboardValueInr - rawOpening;
      const unavailableReasons = raw?.details
        ?.filter((detail: BridgeDetail) => detail.status === "unavailable")
        .flatMap((detail: BridgeDetail) => detail.reasons || [])
        .filter(Boolean) || [];
      const detailInvested = raw?.currency === "INR"
        ? raw.details.reduce((sum: number, detail: BridgeDetail) => sum + Number(detail.invested || 0), 0)
        : 0;
      const detailWithdrawn = raw?.currency === "INR"
        ? raw.details.reduce((sum: number, detail: BridgeDetail) => sum + Number(detail.withdrawn || 0), 0)
        : 0;
      const hasInrDetails = raw?.currency === "INR" && raw.details.length > 0;
      const projection = projectLiveReconciliationClass({
        liveClosing: assetClass.dashboardValueInr,
        dashboardSourceOpening: assetClass.sourceValueInr,
        coveredOpening: rawOpening,
        coveredCurrent: raw?.currency === "INR"
          ? (raw.knownCurrentValue ?? null)
          : null,
        invested: hasInrDetails ? detailInvested : (raw?.currency === "INR" ? raw.invested : 0),
        withdrawn: hasInrDetails ? detailWithdrawn : (raw?.currency === "INR" ? raw.withdrawn : 0),
      });
      const usedPartialCarry = projection.method === "dated-plus-uncovered-carry"
        && Math.abs(projection.carriedUnchanged) > reconciliationDashboardTally.toleranceInr;
      const hasReviewExceptions = !raw
        || raw.currency !== "INR"
        || raw.complete === false
        || (raw.excludedCount ?? 0) > 0
        || unavailableReasons.length > 0;
      return {
        assetClass: assetClass.assetClass,
        assetClassKey: raw?.assetClassKey,
        currency: "INR",
        startValue: projection.opening,
        endValue: assetClass.dashboardValueInr,
        knownOpening: projection.opening,
        knownClosing: assetClass.dashboardValueInr,
        knownCurrentValue: currentClass?.dashboardValueInr ?? assetClass.dashboardValueInr,
        invested: projection.invested,
        withdrawn: projection.withdrawn,
        gain: projection.gain,
        totalDelta: projection.totalDelta,
        investmentCount: assetClass.accountCount,
        excludedCount: raw?.excludedCount ?? 0,
        recordCount: assetClass.rowCount,
        complete: !hasReviewExceptions,
        dashboardVariance: variance,
        varianceReason: raw?.currency && raw.currency !== "INR"
          ? `${raw.currency} movement is kept in a separate native-currency row. The INR opening uses the dashboard source basis and FX-aware live closing.`
          : usedPartialCarry
            ? `Opening keeps covered 25 August evidence and carries the remaining ${formatCurrencyExact(projection.carriedUnchanged, "INR")} dashboard balance unchanged. Review the underlying exceptions.`
            : String(projection.method) === "dashboard-source"
              ? "No complete dated opening was available, so opening uses the dashboard source basis; the difference to live closing is shown as valuation gain/loss."
          : variance == null || Math.abs(variance) <= reconciliationDashboardTally.toleranceInr
            ? "Opening uses the dashboard's scoped live value."
            : "The live dashboard baseline includes current price/NAV and FX overlays; statements remain audit evidence and fallback only.",
        details: [{
          key: `dashboard-baseline:${assetClass.assetClass}`,
          name: `${assetClass.assetClass} live dashboard total`,
          status: raw?.excludedCount ? "projected · review exceptions" : "ok",
          reasons: [
            `Conserves ${assetClass.accountCount} dashboard valuation source${assetClass.accountCount === 1 ? "" : "s"} and ${assetClass.rowCount} underlying row${assetClass.rowCount === 1 ? "" : "s"}.`,
            ...(usedPartialCarry
              ? [`The uncovered live balance of ${formatCurrencyExact(projection.carriedUnchanged, "INR")} is carried unchanged in opening.`]
              : []),
            ...unavailableReasons,
          ],
          startValue: projection.opening,
          endValue: assetClass.dashboardValueInr,
          knownCurrentValue: currentClass?.dashboardValueInr ?? assetClass.dashboardValueInr,
          invested: projection.invested,
          withdrawn: projection.withdrawn,
          gain: projection.gain,
          startValuationDate: "2026-08-25",
          endValuationDate: range.endDate,
        }],
      };
    })
    : (bridgeQuery.data?.assetClasses || []).map((asset: BridgeClass) => {
      const currentClass = reconciliationCurrentDashboardTally?.assetClasses.find((row) => row.assetClass === asset.assetClass);
      if (!currentClass) return asset;
      const datedClosing = asset.currency === "INR" ? (asset.knownClosing ?? asset.endValue) : null;
      const variance = datedClosing == null ? null : currentClass.dashboardValueInr - datedClosing;
      const reason = ["Direct Equity", "Mutual Funds", "LRS"].includes(asset.assetClass)
        ? "Current dashboard can differ from the dated closing because it uses later market price/NAV and FX evidence."
        : asset.assetClass === "PMS"
          ? "Current dashboard can differ because it uses the latest available PMS statement."
          : asset.assetClass === "Bank Cash"
            ? "Current dashboard can differ because its cash balance evidence is newer than this closing boundary."
            : "Current dashboard can differ because its latest recorded valuation is newer than this closing boundary.";
      return {
        ...asset,
        knownCurrentValue: asset.currency === "INR" ? currentClass.dashboardValueInr : asset.knownCurrentValue,
        dashboardVariance: variance,
        varianceReason: variance != null && Math.abs(variance) > (reconciliationDashboardTally?.toleranceInr || 0.5)
          ? reason
          : undefined,
      };
    });
  const nativeMovementClasses: BridgeClass[] = isAuthorizedDisplayedValueBaseline
    ? (bridgeQuery.data?.assetClasses || [])
      .filter((asset: BridgeClass) => asset.currency !== "INR")
      .map((asset: BridgeClass) => ({
        ...asset,
        assetClass: `${asset.assetClass} — native movement evidence`,
        knownCurrentValue: null,
        dashboardVariance: null,
        varianceReason: `${asset.currency} movement is shown separately and is not added to or subtracted from the live INR dashboard tally without dated FX evidence.`,
      }))
    : [];
  const displayedBridgeAssetClasses = [...bridgeAssetClasses, ...nativeMovementClasses];
  const reconciliationCurrencyTotals = (() => {
    const totals = bridgeQuery.data?.currencyTotals || [];
    if (!isAuthorizedDisplayedValueBaseline || !reconciliationDashboardTally) return totals;
    const source = totals.find((total: any) => total.currency === "INR") || {};
    const freshInfusions = Number(source.freshInfusions ?? source.freshInfusion ?? 0);
    const spending = Number(source.householdSpending ?? source.spending ?? 0);
    const taxes = Number(source.taxes ?? source.taxPaid ?? 0);
    const otherInflows = Number(source.otherInflows ?? 0);
    const otherOutflows = Number(source.otherOutflows ?? 0);
    const totalValue = reconciliationDashboardTally.totalValue;
    const openingValue = bridgeAssetClasses
      .filter((asset) => asset.currency === "INR")
      .reduce((sum, asset) => sum + Number(asset.startValue || 0), 0);
    const postBaselineDelta = totalValue - openingValue;
    const informationalPurchases = bridgeAssetClasses
      .filter((asset) => asset.currency === "INR")
      .reduce((sum, asset) => sum + Number(asset.invested || 0), 0);
    const informationalSales = bridgeAssetClasses
      .filter((asset) => asset.currency === "INR")
      .reduce((sum, asset) => sum + Number(asset.withdrawn || 0), 0);
    const hasProjectedExceptions = bridgeAssetClasses
      .filter((asset) => asset.currency === "INR")
      .some((asset) => !asset.complete);
    return [{
      ...source,
      currency: "INR",
      complete: !hasProjectedExceptions,
      projected: hasProjectedExceptions,
      opening: openingValue,
      openingValue,
      startValue: openingValue,
      closing: totalValue,
      closingValue: totalValue,
      endValue: totalValue,
      freshInfusions,
      householdSpending: spending,
      taxes,
      otherInflows,
      otherOutflows,
      changeInValue: totalValue - openingValue - freshInfusions - otherInflows + spending + taxes + otherOutflows,
      totalDelta: postBaselineDelta,
      coveredOpening: openingValue,
      coveredClosing: totalValue,
      coveredNetChange: postBaselineDelta,
      informationalPurchases,
      informationalSales,
      coveredInformationalPurchases: informationalPurchases,
      coveredInformationalSales: informationalSales,
    }];
  })();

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
          {asOfSelect}
          <Button
            variant="outline"
            onClick={() => {
              setReconciliationSelection(selection);
              setShowReconciliation(true);
            }}
            className="shrink-0"
            data-testid="button-open-reconciliation"
          >
            <Landmark className="mr-2 size-4" />
            Reco
          </Button>
          <div className="min-w-0 flex-1 md:flex-none">{entitySelect}</div>
        </div>
      </div>

      <PriceFreshnessNotice freshness={data.priceFreshness} />
      {(data.coverageIssues?.length || data.unavailableReasons?.length) ? (
        <Card className="border-amber-500/30 bg-amber-500/5" data-testid="dashboard-as-of-coverage">
          <CardContent className="flex gap-3 py-3 text-xs text-amber-800 dark:text-amber-300">
            <CircleAlert className="size-4 shrink-0" />
            <div>
              <p className="font-semibold">Historical coverage as of {formatAssetDate(asOf)}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {[...(data.coverageIssues || []), ...(data.unavailableReasons || [])].map((issue: any, index: number) => (
                  <li key={issue.id || index}>{typeof issue === "string" ? issue : issue.reason || issue.message || `${issue.assetClass || "Asset"} is unavailable`}</li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Dialog open={showReconciliation} onOpenChange={setShowReconciliation}>
        <DialogContent className="max-h-[92vh] w-[calc(100vw-1rem)] max-w-7xl overflow-y-auto p-0 sm:w-[calc(100vw-2rem)]">
          <DialogHeader className="border-b px-5 py-4 text-left">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <DialogTitle className="flex items-center gap-2">
                  <Landmark className="size-4 text-primary" />
                  Reconciliation
                </DialogTitle>
                <p className="mt-1 text-xs text-muted-foreground">Scope: {reconciliationScope.label}</p>
              </div>
              <label className="grid gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                Reconciliation scope
                <Select value={reconciliationSelection} onValueChange={setReconciliationSelection}>
                  <SelectTrigger className="h-9 w-full bg-background text-xs normal-case tracking-normal text-foreground sm:w-[260px]" data-testid="select-reconciliation-entity">
                    <SelectValue placeholder="Choose a family or entity" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All entities</SelectItem>
                    {groups.map(group => <SelectItem key={group.id} value={`group:${group.id}`}>{group.name}</SelectItem>)}
                    {entities.map(entity => <SelectItem key={entity.id} value={`entity:${entity.id}`}>{entity.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </label>
            </div>
          </DialogHeader>
          <div className="space-y-4 p-3 sm:p-5">
       <section className="rounded-xl border border-primary/20 bg-primary/[0.035] shadow-sm" data-testid="section-net-worth-bridge">
         <div className="flex flex-col gap-4 border-b border-primary/15 px-5 py-4 lg:flex-row lg:items-end lg:justify-between">
           <div>
             <div className="mb-1 flex items-center gap-2">
               <Landmark className="size-4 text-primary" />
               <h3 className="text-base font-semibold tracking-tight">Net-worth reconciliation</h3>
               <Badge variant="outline" className="border-primary/20 bg-background/60 text-[10px] font-semibold uppercase tracking-[0.12em]">Movement ledger</Badge>
             </div>
              <p className="text-xs text-muted-foreground">Opening plus actual external flows and value change — reconciled across every asset class.</p>
           </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setBridgeSetupOpen(current => !current)} data-testid="button-open-bridge-setup">
                <Banknote className="mr-2 size-3.5" />Complete bridge setup
              </Button>
              <div className="grid gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                <span>From</span>
                  <AssetDatePicker
                   aria-label="Bridge start date"
                   value={draftRange.startDate}
                   onValueChange={(value) => setDraftRange(current => ({ ...current, startDate: value }))}
                    maxDate={draftEndIso && draftEndIso <= isoToday() ? draftEndIso : isoToday()}
                    align="start"
                   className="h-8 w-full bg-background text-xs sm:w-[142px]"
                 />
              </div>
              <div className="grid gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                <span>To</span>
                  <AssetDatePicker
                   aria-label="Bridge end date"
                   value={draftRange.endDate}
                   onValueChange={(value) => setDraftRange(current => ({ ...current, endDate: value }))}
                    minDate={draftStartIso || "1950-01-01"}
                    maxDate={isoToday()}
                    align="end"
                   className="h-8 w-full bg-background text-xs sm:w-[142px]"
                 />
              </div>
              <Button size="sm" className="h-8" disabled={!!draftRangeError} onClick={() => {
                 if (draftStartIso && draftEndIso) {
                   setRange({ startDate: draftStartIso, endDate: draftEndIso });
                   const url = new URL(window.location.href);
                   url.searchParams.set("startDate", draftStartIso);
                   url.searchParams.set("endDate", draftEndIso);
                   window.history.replaceState(null, "", `${url.pathname}?${url.searchParams.toString()}${url.hash}`);
                 }
              }} data-testid="button-apply-bridge-range">Reconcile</Button>
           </div>
         </div>

         {draftRangeError && <div className="mx-5 mt-3 flex items-center gap-2 text-xs text-destructive"><CircleAlert className="size-3.5" /> {draftRangeError}.</div>}

           {isAuthorizedDisplayedValueBaseline && (
             <div className="mx-5 mt-3 flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/[0.045] px-3 py-2 text-xs">
               <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-700" />
                <span><strong>Dashboard reconciliation for {reconciliationScope.label}.</strong> The 31 August closing tallies to the scoped dashboard valued on 31 August. The current-value column separately shows today&apos;s scoped dashboard. The 25 August opening keeps dated evidence, carries only any uncovered balance unchanged, and separates recorded transactions from valuation gain/loss. Statements remain evidence or fallback; purchase dates and costs are unchanged.</span>
             </div>
           )}

           {bridgeSetupOpen && bridgeQuery.data && (
            <section className="m-3 overflow-hidden rounded-xl border border-primary/20 bg-background sm:m-5" data-testid="section-bridge-setup">
              <div className="flex flex-col gap-2 border-b bg-primary/[0.035] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h4 className="text-sm font-semibold">Complete bridge setup</h4>
                  <p className="text-xs text-muted-foreground">One section at a time. Target bridge start: {formatAssetDate(setupStartDate)}; opening evidence: {formatAssetDate(setupOpeningDate)}.</p>
                </div>
                <Badge variant="secondary">Bridge starts {formatAssetDate(setupStartDate)}</Badge>
              </div>
              <div className="grid gap-3 p-4">
                <div className="rounded-lg border p-3">
                    <div className="flex items-center gap-2">
                    <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">1</span>
                     <div className="flex-1"><p className="text-sm font-semibold">Bank balances</p><p className="text-[11px] text-muted-foreground">The latest explicit balance on or before {formatAssetDate(setupOpeningDate)} must be no more than 7 days old.</p></div>
                    <Badge variant={missingBankAccounts.length ? "outline" : "secondary"}>{coveredBankAccounts.length}/{visibleBankAccounts.length} ready</Badge>
                  </div>
                  {bankSetupQuery.isLoading ? <Skeleton className="mt-3 h-20 w-full" /> : bankSetupQuery.isError ? (
                    <div className="mt-3 flex items-center justify-between rounded-lg border border-destructive/30 p-3 text-xs"><span>Bank setup could not be loaded.</span><Button size="sm" variant="outline" onClick={() => bankSetupQuery.refetch()}>Retry</Button></div>
                  ) : visibleBankAccounts.length === 0 ? (
                    <div className="mt-3 rounded-lg border border-dashed p-4 text-xs text-muted-foreground">No dedicated bank accounts are available in this entity view. {bankInputsAvailable ? <Link href="/bank-cash?upload=new" className="font-medium text-primary underline">Review a statement to add one.</Link> : "31 August balance entry opens on 31 August."}</div>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {missingBankAccounts.map(account => <div key={account.id} className="flex flex-col gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 sm:flex-row sm:items-center sm:justify-between" data-testid={`bridge-bank-missing-${account.id}`}>
                        <div className="min-w-0"><p className="truncate text-xs font-semibold">{account.bankName} · {account.entityName || "Unassigned"}</p><p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{account.accountNumberMasked || account.crnMasked || "Account identifier not recorded"} · {account.currency}</p><p className="mt-1 text-[10px] text-amber-800">{account.boundaryBalance ? `Latest eligible balance is dated ${formatAssetDate(account.boundaryBalance.balanceDate)}.` : "No eligible balance exists."} Needed: {formatAssetDate(setupOpeningDate)}.</p></div>
                        <div className="flex shrink-0 gap-2"><Link href={`/bank-cash?balance=${encodeURIComponent(account.id)}`}><Button size="sm" variant="outline">Weekly balance</Button></Link><Link href={`/bank-cash?upload=${encodeURIComponent(account.id)}`}><Button size="sm"><FileUp className="mr-1.5 size-3.5" />Upload statement</Button></Link></div>
                      </div>)}
                      {coveredBankAccounts.length > 0 && <details className="rounded-lg border bg-muted/20 px-3 py-2">
                        <summary className="cursor-pointer text-xs font-medium text-emerald-700"><Check className="mr-1.5 inline size-3.5" />Already covered ({coveredBankAccounts.length})</summary>
                        <div className="mt-2 space-y-1">{coveredBankAccounts.map(account => <div key={account.id} className="flex justify-between gap-3 text-[11px]"><span className="truncate">{account.bankName} · {account.entityName}</span><span className="shrink-0 text-muted-foreground">{account.currency} · {formatAssetDate(account.boundaryBalance!.balanceDate)}</span></div>)}</div>
                      </details>}
                    </div>
                  )}
                </div>
                <div className="rounded-lg border p-3" data-testid="section-pms-setup">
                  <div className="flex items-center gap-2"><span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">2</span><div className="flex-1"><p className="text-sm font-semibold">Monthly PMS statements</p><p className="text-[11px] text-muted-foreground">Statements are maintained monthly on the PMS page. Reconciliation automatically uses the latest available statement on or before each boundary.</p></div></div>
                  <Link href="/pms"><Button className="mt-3" size="sm" variant="outline"><FileUp className="mr-1.5 size-3.5" />Manage monthly statements</Button></Link>
                </div>
                <aside className="flex flex-wrap gap-2 rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground"><span className="font-semibold">Later:</span><span>Equity identity exceptions</span><span>·</span><span>LRS identifiers & currencies</span><span>·</span><span>Non-market valuations</span></aside>
              </div>
            </section>
          )}

         {bridgeQuery.isLoading ? (
           <div className="grid gap-px bg-border md:grid-cols-4">{[1, 2, 3, 4].map(item => <div key={item} className="bg-card p-5"><Skeleton className="h-3 w-24" /><Skeleton className="mt-3 h-7 w-32" /><Skeleton className="mt-3 h-3 w-20" /></div>)}</div>
         ) : bridgeQuery.isError ? (
           <div className="flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
             <div><p className="text-sm font-medium">The reconciliation could not be loaded.</p><p className="text-xs text-muted-foreground">Your consolidated dashboard remains available while this is retried.</p></div>
             <Button variant="outline" size="sm" onClick={() => bridgeQuery.refetch()}><RefreshCw className="mr-2 size-3.5" />Retry</Button>
           </div>
         ) : bridgeQuery.data ? (
           <>
               {reconciliationCurrencyTotals.length > 0 ? reconciliationCurrencyTotals.map((total: any) => {
                  const projected = total.projected === true;
                 const reportedOpening = total.opening ?? total.openingValue ?? total.startValue ?? null;
                 const reportedFreshInfusions = total.freshInfusions ?? total.freshInfusion ?? null;
                 const reportedSpending = total.householdSpending ?? total.spending ?? null;
                 const reportedTaxes = total.taxes ?? total.taxPaid ?? null;
                 const reportedOtherInflows = total.otherInflows ?? null;
                 const reportedOtherOutflows = total.otherOutflows ?? null;
                 const reportedChange = total.changeInValue ?? null;
                 const reportedClosing = total.closing ?? total.closingValue ?? total.endValue ?? null;
                 // A partial boundary valuation is not an accounting total. Never
                 // substitute zeroes or manufacture a residual to make it balance.
                 const complete = total.complete !== false
                   && reportedOpening != null
                   && reportedClosing != null
                   && reportedChange != null;
                   const opening = complete || projected ? reportedOpening : (total.coveredOpening ?? null);
                  const freshInfusions = reportedFreshInfusions;
                  const spending = reportedSpending;
                  const taxes = reportedTaxes;
                  const otherInflows = reportedOtherInflows;
                  const otherOutflows = reportedOtherOutflows;
                   const changeInValue = complete || projected ? reportedChange : (total.coveredNetChange ?? null);
                   const closing = complete || projected ? reportedClosing : (total.coveredClosing ?? null);
                   const purchases = complete || projected
                    ? (total.informationalPurchases ?? total.purchases ?? total.invested ?? null)
                    : (total.coveredInformationalPurchases ?? total.informationalPurchases ?? null);
                   const sales = complete || projected
                    ? (total.informationalSales ?? total.salesRedemptions ?? total.sales ?? total.withdrawn ?? null)
                    : (total.coveredInformationalSales ?? total.informationalSales ?? null);
                 const cards: Array<[string, number | null, string]> = [
                     [complete ? "Opening" : projected ? "Projected opening" : "Covered opening", opening, bridgeQuery.data.openingDate],
                   ["Fresh infusions", freshInfusions, "External capital"],
                 ];
                 if (otherInflows != null && Number(otherInflows) !== 0) cards.push(["Other inflows", otherInflows, "External flow"]);
                 cards.push(
                   ["Household spending", spending == null ? null : -Number(spending), "Actual spending"],
                   ["Taxes", taxes == null ? null : -Number(taxes), "Actual tax paid"],
                 );
                 if (otherOutflows != null && Number(otherOutflows) !== 0) cards.push(["Other outflows", -Number(otherOutflows), "External flow"]);
                  cards.push(
                     [complete ? "Change in value" : projected ? "Projected change in value" : "Covered net change", changeInValue, complete || projected ? "Valuation movement" : "Known holdings only"],
                    [complete ? "Closing" : projected ? "Dated closing" : "Covered closing", closing, bridgeQuery.data.endDate],
                  );
                 return <div key={total.currency}>
                  {!complete && <div className="flex items-center gap-2 border-y border-amber-500/30 bg-amber-500/10 px-5 py-2 text-xs text-amber-800"><CircleAlert className="size-3.5 shrink-0" /><span>{projected ? <><strong>Projected reconciliation with review exceptions.</strong> The opening is shown by carrying only uncovered balances unchanged; recorded activity and residual valuation movement still reconcile to the live closing.</> : <><strong>Unavailable / partial coverage.</strong> Opening, change in value, or closing valuation is incomplete; no aggregate reconciliation is reported for {total.currency}.</>}</span></div>}
                 <div className={`grid gap-px border-y border-border bg-border sm:grid-cols-2 ${cards.length > 6 ? "xl:grid-cols-8" : "xl:grid-cols-6"}`}>
                   {cards.map(([label, value, note], index) => <div key={`${total.currency}-${String(label)}`} className={`bg-card px-4 py-4 ${label === "Closing" ? "xl:bg-primary/[0.055]" : ""}`}>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{label} · {total.currency}</p>
                     <div className="mt-1 text-lg font-semibold tracking-tight">{value == null ? <span className="text-sm font-medium text-muted-foreground">Unavailable</span> : <AmountWithTooltip value={Number(value)} currency={total.currency} className="font-mono tabular-nums" />}</div>
                    <p className="mt-1 text-[10px] text-muted-foreground">{typeof note === "string" && note.includes("-") ? formatAssetDate(note) : note}</p>
                  </div>)}
                </div>
                  <p className="px-5 py-2 text-[10px] text-muted-foreground">{complete || projected
                    ? `Opening + Fresh infusions${otherInflows != null && Number(otherInflows) !== 0 ? " + Other inflows" : ""} − Household spending − Taxes${otherOutflows != null && Number(otherOutflows) !== 0 ? " − Other outflows" : ""} + Change in value = Closing`
                    : "Covered figures include only holdings with valid boundary evidence. They are shown for inspection and are not a complete net-worth reconciliation."}</p>
                 <div className="flex flex-wrap gap-x-8 gap-y-2 border-b bg-muted/20 px-5 py-2.5 text-xs">
                   <span className="font-medium text-muted-foreground">Internal activity (informational only)</span>
                   <span>Purchases: {purchases == null ? "Unavailable" : <AmountWithTooltip value={Number(purchases)} currency={total.currency} className="font-mono" />}</span>
                   <span>Sales / redemptions: {sales == null ? "Unavailable" : <AmountWithTooltip value={Number(sales)} currency={total.currency} className="font-mono" />}</span>
                 </div>
                 </div>;
               }) : <div className="border-y border-border p-5 text-sm text-muted-foreground">No complete currency total is available for this period. Review the coverage notes below.</div>}
             <div className="grid gap-0 xl:grid-cols-[minmax(0,1fr)_340px]">
               <div className="p-3">
                   <div className="mb-2 grid grid-cols-[minmax(150px,1.5fr)_minmax(82px,.7fr)_minmax(82px,.7fr)_minmax(82px,.7fr)_minmax(92px,.8fr)_20px] gap-2 px-2 text-[9px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                     <span>Asset class</span><span className="text-right">Opening</span><span className="text-right">Investment gain / loss</span><span className="text-right">Closing</span><span className="text-right">Current value</span><span />
                 </div>
                 <div className="space-y-1">
                     {displayedBridgeAssetClasses.map((asset: BridgeClass) => {
                      const rowKey = `${asset.assetClass}-${asset.currency}`;
                      const open = !!expandedClasses[rowKey];
                       const displayedOpening = asset.knownOpening !== undefined ? asset.knownOpening : asset.startValue;
                       const displayedClosing = asset.knownClosing !== undefined ? asset.knownClosing : asset.endValue;
                       const displayedRecordCount = asset.recordCount ?? (asset.investmentCount + asset.excludedCount);
                       return <div key={`${asset.assetClass}-${asset.currency}`} className="overflow-hidden rounded-lg border border-border/80 bg-background transition-colors hover:border-primary/30">
                          <button type="button" className="grid w-full grid-cols-[minmax(150px,1.5fr)_minmax(82px,.7fr)_minmax(82px,.7fr)_minmax(82px,.7fr)_minmax(92px,.8fr)_20px] items-center gap-2 px-2 py-2.5 text-left" onClick={() => setExpandedClasses(current => ({ ...current, [rowKey]: !open }))} aria-expanded={open}>
                           <span className="min-w-0"><span className="block truncate text-xs font-semibold">{asset.assetClass}</span><span className="block text-[10px] text-muted-foreground">{asset.currency} · {displayedRecordCount} records{asset.complete ? "" : " · needs review"}</span>{asset.startValue != null && asset.endValue != null && asset.startValue !== asset.endValue ? <span className="block text-[10px] text-muted-foreground">Net change <SignedAmount value={asset.endValue - asset.startValue} currency={asset.currency} />{asset.invested ? <> · added <AmountWithTooltip value={asset.invested} currency={asset.currency} /></> : null}{asset.withdrawn ? <> · withdrawn <AmountWithTooltip value={asset.withdrawn} currency={asset.currency} /></> : null}</span> : null}{asset.varianceReason ? <span className="block text-[10px] text-primary">{asset.varianceReason}{asset.dashboardVariance != null && Math.abs(asset.dashboardVariance) > 0.5 ? <> Difference from dated evidence: <SignedAmount value={asset.dashboardVariance} currency="INR" /></> : null}</span> : null}</span>
                           <span className="text-right text-xs font-mono">{displayedOpening == null ? "—" : <AmountWithTooltip value={displayedOpening} currency={asset.currency} />}</span>
                          <span className="text-right text-xs">{asset.gain == null ? "—" : <SignedAmount value={asset.gain} currency={asset.currency} />}</span>
                           <span className="text-right text-xs font-mono font-semibold">{displayedClosing == null ? "—" : <AmountWithTooltip value={displayedClosing} currency={asset.currency} />}</span>
                           <span className="text-right text-xs font-mono font-semibold">{asset.knownCurrentValue == null ? "—" : <><AmountWithTooltip value={asset.knownCurrentValue} currency={asset.currency} /><span className="block text-[8px] font-sans font-normal text-muted-foreground">undated</span></>}</span>
                         {open ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
                       </button>
                       {open && <div className="border-t border-border bg-muted/25 px-3 py-2">
                           <div className="grid grid-cols-[minmax(0,1fr)_82px_82px_82px_92px] gap-2 border-b pb-1 text-[9px] font-semibold uppercase text-muted-foreground"><span>Holding</span><span className="text-right">Opening</span><span className="text-right">Investment gain / loss</span><span className="text-right">Closing</span><span className="text-right">Current value</span></div>
                            {asset.details?.length ? asset.details.map(detail => <div key={detail.key} className="grid grid-cols-[minmax(0,1fr)_82px_82px_82px_92px] gap-2 border-b border-border/60 py-2 last:border-0">
                            <div className="min-w-0"><p className="truncate text-xs font-medium">{detail.name}</p><p className="truncate text-[10px] text-muted-foreground">{[detail.entityName, detail.accountName, detail.status].filter(Boolean).join(" · ")}</p>{detail.reasons?.length ? <details className="mt-0.5 text-[10px] text-amber-700"><summary className="cursor-pointer">Why unavailable</summary><p className="mt-1">{detail.reasons.join(" · ")}</p></details> : null}
                              {detail.accountId && ["REAL_ESTATE", "PRIVATE_INVESTMENT", "PRIVATE_EQUITY", "INSURANCE_INVESTMENT", "DEBT_FUND", "FIXED_INCOME", "PROMOTER", "IIFL", "LEGACY_BANK_CASH", "SHORT_TERM_FUNDS"].includes(detail.assetClassKey || asset.assetClassKey || "")
                                ? <Button type="button" variant="link" size="sm" className="mt-1 h-auto p-0 text-[10px]" onClick={() => {
                                    setValuationTarget({ assetClass: detail.assetClassKey || asset.assetClassKey!, assetId: detail.accountId!, name: detail.name, currency: asset.currency });
                                    setValuationCorrectionId(null);
                                    setValuationForm({ valuationDate: "", amount: "", externalInflows: "0", externalOutflows: "0", evidenceReference: "" });
                                  }}>Add dated valuation</Button>
                                : null}
                              {detail.accountId && (detail.assetClassKey || asset.assetClassKey) === "BANK_CASH"
                                ? <div className="mt-1 flex gap-2"><Link href={`/bank-cash?balance=${encodeURIComponent(detail.accountId)}`} className="text-[10px] font-medium text-primary underline">Enter weekly balance</Link><Link href={`/bank-cash?upload=${encodeURIComponent(detail.accountId)}`} className="text-[10px] font-medium text-primary underline">Upload statement</Link></div>
                                : null}
                            </div>
                             <span className="self-center text-right text-[11px] font-mono">{detail.startValue == null ? "—" : <><AmountWithTooltip value={detail.startValue} currency={asset.currency} /><span className="block text-[8px] font-sans text-muted-foreground">{detail.startValuationDate ? formatAssetDate(detail.startValuationDate) : ""}</span></>}</span>
                            <span className="self-center text-right text-[11px]">{detail.gain == null ? "—" : <SignedAmount value={detail.gain} currency={asset.currency} />}</span>
                              <span className="self-center text-right text-[11px] font-mono">{detail.endValue == null ? "—" : <><AmountWithTooltip value={detail.endValue} currency={asset.currency} /><span className="block text-[8px] font-sans text-muted-foreground">{detail.endValuationDate ? formatAssetDate(detail.endValuationDate) : ""}</span></>}</span>
                              <span className="self-center text-right text-[11px] font-mono">{detail.knownCurrentValue == null ? "—" : <><AmountWithTooltip value={detail.knownCurrentValue} currency={asset.currency} /><span className="block text-[8px] font-sans text-muted-foreground">undated</span></>}</span>
                         </div>) : <p className="py-2 text-xs text-muted-foreground">No underlying records were returned for this asset class.</p>}
                       </div>}
                     </div>;
                   })}
                 </div>
                   {displayedBridgeAssetClasses.length === 0 && <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No valuations were available for this period. Try a wider date range.</div>}
               </div>
               <aside className="border-t border-border bg-muted/20 p-4 xl:border-l xl:border-t-0">
                 <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Reconciliation notes</p>
                 <div className="mt-3 space-y-2">
                    {(bridgeQuery.data.issues || []).map((issue: CoverageIssue) => <div key={`${issue.code}-${issue.assetClass}-${issue.boundary}`} className="rounded-md border border-amber-700/20 bg-amber-500/5 px-2.5 py-2 text-xs text-amber-900"><div className="flex items-start gap-2"><AlertCircle className="mt-0.5 size-3.5 shrink-0" /><div><p className="font-semibold">{issue.summary}</p><p className="mt-0.5 text-[10px] text-amber-800/80">{issue.assetClass ? `${issue.assetClass} · ` : ""}Open the matching asset row for details.</p></div></div></div>)}
                    {!(bridgeQuery.data.issues || []).length && (bridgeQuery.data.warnings || []).map((warning: string, index: number) => <div key={`${warning}-${index}`} className="flex gap-2 text-xs leading-relaxed text-muted-foreground"><AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-700" />{warning}</div>)}
                    {!(bridgeQuery.data.issues || []).length && (bridgeQuery.data.excludedAssetClasses || []).map((excluded: { assetClass: string; reason: string }) => <div key={excluded.assetClass} className="rounded-md border border-amber-700/20 bg-amber-500/5 px-2 py-1.5 text-xs text-amber-800">Excluded: {excluded.assetClass} — {excluded.reason}</div>)}
                    {!(bridgeQuery.data.issues || []).length && !(bridgeQuery.data.warnings || []).length && !(bridgeQuery.data.excludedAssetClasses || []).length && <p className="text-xs leading-relaxed text-muted-foreground">All returned asset classes are represented. Open a row to audit the records behind its movement.</p>}
                 </div>
               </aside>
             </div>
           </>
         ) : null}
       </section>

        <ExternalCashEvents
          startDate={range.startDate}
          endDate={range.endDate}
           entityIds={reconciliationScope.entityIds}
          entities={entities}
        />

       <section className="rounded-xl border bg-card shadow-sm" data-testid="section-action-feed">
         <div className="flex items-center justify-between border-b px-5 py-3">
            <div><h3 className="text-sm font-semibold">Purchases and sales / redemptions</h3><p className="text-[11px] text-muted-foreground">{formatAssetDate(range.startDate)} — {formatAssetDate(range.endDate)} · informational internal activity, not external capital</p></div>
           {activityQuery.isFetching && <RefreshCw className="size-3.5 animate-spin text-muted-foreground" />}
         </div>
         {activityQuery.isLoading ? <div className="space-y-3 p-5">{[1, 2, 3].map(item => <Skeleton key={item} className="h-10 w-full" />)}</div> :
           activityQuery.isError ? <div className="flex items-center justify-between p-5"><p className="text-sm text-muted-foreground">The action feed is temporarily unavailable.</p><Button variant="outline" size="sm" onClick={() => activityQuery.refetch()}>Retry</Button></div> :
           activityQuery.data?.items?.length ? <div className="divide-y">{activityQuery.data.items.map((item: any) => <div key={item.id} className="grid grid-cols-[82px_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 transition-colors hover:bg-muted/35">
             <span className="text-[11px] font-mono text-muted-foreground">{formatAssetDate(item.date)}</span>
             <div className="min-w-0"><div className="flex items-center gap-2"><span className="truncate text-xs font-semibold">{item.name}</span><Badge variant="outline" className="h-4 rounded-sm px-1 text-[9px] font-medium">{item.action}</Badge>{item.isCorrection && <span className="text-[9px] font-semibold uppercase tracking-wide text-amber-700">Correction</span>}{item.isReversal && <span className="text-[9px] font-semibold uppercase tracking-wide text-red-600">Reversal</span>}</div><p className="truncate text-[10px] text-muted-foreground">{[item.assetClass, item.entityName, item.accountName, item.source].filter(Boolean).join(" · ")}</p></div>
             <SignedAmount value={Number(item.amount || 0)} currency={item.currency || "INR"} />
           </div>)}</div> : <div className="p-8 text-center"><p className="text-sm font-medium">No recorded actions in this window</p><p className="mt-1 text-xs text-muted-foreground">Change the reconciliation dates to inspect another period.</p></div>}
       </section>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!valuationTarget} onOpenChange={(open) => { if (!open) setValuationTarget(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{valuationCorrectionId ? "Correct dated valuation" : "Add dated valuation"}</DialogTitle></DialogHeader>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); valuationMutation.mutate(); }}>
            <div><p className="text-sm font-medium">{valuationTarget?.name}</p><p className="text-xs text-muted-foreground">This is append-only valuation evidence. The current value is not used as a historical date unless you save it here with an explicit as-of date.</p></div>
            <label className="grid gap-1 text-xs font-medium">As-of date
              <Input type="date" required max={isoToday()} value={valuationForm.valuationDate} onChange={(event) => setValuationForm(current => ({ ...current, valuationDate: event.target.value }))} />
            </label>
            <label className="grid gap-1 text-xs font-medium">Amount ({valuationTarget?.currency})
              <Input type="number" required min="0" step="0.01" value={valuationForm.amount} onChange={(event) => setValuationForm(current => ({ ...current, amount: event.target.value }))} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-xs font-medium">External capital added
                <Input type="number" required min="0" step="0.01" value={valuationForm.externalInflows} onChange={(event) => setValuationForm(current => ({ ...current, externalInflows: event.target.value }))} />
              </label>
              <label className="grid gap-1 text-xs font-medium">External capital withdrawn
                <Input type="number" required min="0" step="0.01" value={valuationForm.externalOutflows} onChange={(event) => setValuationForm(current => ({ ...current, externalOutflows: event.target.value }))} />
              </label>
            </div>
            <p className="-mt-2 text-[10px] text-muted-foreground">Enter flows since the preceding dated valuation. Internal reallocations stay at zero.</p>
            <label className="grid gap-1 text-xs font-medium">Evidence reference <span className="font-normal text-muted-foreground">(optional)</span>
              <Input placeholder="Statement name, valuation report, or note" value={valuationForm.evidenceReference} onChange={(event) => setValuationForm(current => ({ ...current, evidenceReference: event.target.value }))} />
            </label>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => {
              if (valuationCorrectionId) {
                setValuationCorrectionId(null);
                setValuationForm({ valuationDate: "", amount: "", externalInflows: "0", externalOutflows: "0", evidenceReference: "" });
              } else setValuationTarget(null);
            }}>{valuationCorrectionId ? "Cancel correction" : "Close"}</Button><Button type="submit" disabled={valuationMutation.isPending || !valuationForm.valuationDate || valuationForm.amount === ""}>{valuationMutation.isPending ? "Saving…" : valuationCorrectionId ? "Append correction" : "Save valuation"}</Button></div>
          </form>
          <div className="border-t pt-4">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Valuation history</p>
            {valuationHistoryQuery.isLoading ? <Skeleton className="h-14 w-full" /> : valuationHistoryQuery.data?.length
              ? <div className="max-h-48 space-y-1 overflow-y-auto">{valuationHistoryQuery.data.map((row: any) => <div key={row.id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-2">
                  <div className="min-w-0"><p className="text-xs font-medium">{formatAssetDate(row.valuationDate)} · <AmountWithTooltip value={Number(row.amount)} currency={row.currency} /></p><p className="truncate text-[10px] text-muted-foreground">{row.entryKind}{row.effective ? " · active" : " · superseded"}{row.evidenceReference ? ` · ${row.evidenceReference}` : ""}</p></div>
                  {row.effective && <div className="flex shrink-0 items-center gap-1">
                    <Button type="button" variant="outline" size="sm" className="h-7 text-[10px]" onClick={() => {
                      setValuationCorrectionId(row.id);
                      setValuationForm({ valuationDate: row.valuationDate, amount: String(row.amount), externalInflows: String(row.externalInflows || 0), externalOutflows: String(row.externalOutflows || 0), evidenceReference: row.evidenceReference || "" });
                    }}>Correct</Button>
                    <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-7"><MoreHorizontal className="size-4" /><span className="sr-only">Valuation actions</span></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem className="text-destructive" disabled={reverseValuationMutation.isPending} onClick={() => reverseValuationMutation.mutate(row.id)}>Reverse valuation</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
                  </div>}
                </div>)}</div>
              : <p className="text-xs text-muted-foreground">No dated valuations have been recorded yet.</p>}
          </div>
        </DialogContent>
      </Dialog>


      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="card-total-value" className="border-primary/20 bg-primary/5 cursor-pointer hover:bg-primary/10 transition-colors" onClick={() => setShowBreakup(true)}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Investments</CardTitle>
            <Briefcase className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <AmountWithTooltip value={data.totalValue} className="text-2xl font-bold font-mono tracking-tight" testId="text-total-value" />
             <p className="text-xs text-muted-foreground mt-1" data-testid="text-total-positions">{data.holdingsCount} source records included</p>
             {dashboardTally && <div className="mt-2">
               <Badge
                 variant="outline"
                 className={dashboardTally.status === "tallied"
                   ? "border-emerald-600/30 bg-emerald-500/10 text-emerald-700"
                   : "border-amber-600/30 bg-amber-500/10 text-amber-800"}
                 data-testid="badge-dashboard-tally"
               >
                 {dashboardTally.status === "tallied" ? "All source totals tally" : "Source variance needs review"}
               </Badge>
             </div>}
            <p className="text-[10px] text-primary mt-1" data-testid="text-click-breakup">Click for breakup</p>
          </CardContent>
        </Card>

        <Dialog open={showBreakup} onOpenChange={setShowBreakup}>
          <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle data-testid="text-breakup-title">Total Investments Breakup</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
               {dashboardTally && <div className={`rounded-lg border px-3 py-2 text-xs ${dashboardTally.status === "tallied" ? "border-emerald-600/25 bg-emerald-500/5 text-emerald-800" : "border-amber-600/25 bg-amber-500/10 text-amber-900"}`}>
                 <div className="flex items-center gap-2 font-semibold">
                   {dashboardTally.status === "tallied" ? <CircleAlert className="size-4 text-emerald-700" /> : <AlertCircle className="size-4" />}
                   {dashboardTally.status === "tallied"
                     ? "Verified: source totals + disclosed market adjustments equal the dashboard."
                     : "Not verified: one or more source or aggregate checks needs review."}
                 </div>
                 <p className="mt-1 opacity-80">Allowed rounding tolerance: {formatCurrencyExact(dashboardTally.toleranceInr)}. Open the affected class below to see the account and variance.</p>
                 {dashboardTally.status === "review" && <ul className="mt-2 list-disc space-y-0.5 pl-5">
                   {dashboardTally.reviewReasons.map(reason => <li key={reason}>{reason}</li>)}
                   {dashboardTally.duplicateIds.map(id => <li key={id}>Duplicate source: <span className="font-mono">{id}</span></li>)}
                 </ul>}
               </div>}
              <div className="flex items-center justify-between py-2 border-b">
                <span className="text-sm font-medium">Grand Total</span>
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
               {dashboardTally?.assetClasses?.length ? <div className="space-y-2 border-t pt-4" data-testid="section-dashboard-tally">
                 <div>
                   <h4 className="text-sm font-semibold">Statement-to-dashboard audit</h4>
                   <p className="text-[11px] text-muted-foreground">Source is the full statement header when comparable; filtered or merged views use only the selected source rows.</p>
                 </div>
                 <div className="grid grid-cols-[minmax(150px,1fr)_100px_100px_100px_100px_26px] gap-2 px-2 text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
                   <span>Asset class</span><span className="text-right">Source</span><span className="text-right">Rows</span><span className="text-right">Market adj.</span><span className="text-right">Dashboard</span><span />
                 </div>
                 {dashboardTally.assetClasses.map(asset => <details key={asset.assetClass} className={`group overflow-hidden rounded-lg border ${asset.status === "review" ? "border-amber-600/40 bg-amber-500/5" : "border-border"}`}>
                   <summary className="grid cursor-pointer list-none grid-cols-[minmax(150px,1fr)_100px_100px_100px_100px_26px] items-center gap-2 px-2 py-2.5">
                     <span className="min-w-0">
                       <span className="block truncate text-xs font-semibold">{asset.assetClass}</span>
                       <span className={`text-[10px] ${asset.status === "review" ? "text-amber-800" : "text-muted-foreground"}`}>
                         {asset.rowCount} records · {asset.accountCount} sources · {asset.status === "review" ? "needs review" : asset.status === "adjusted" ? "tallied after market update" : "tallied"}
                       </span>
                     </span>
                     <AmountWithTooltip value={asset.sourceValueInr} className="text-right text-[11px] font-mono" />
                     <AmountWithTooltip value={asset.rowValueInr} className="text-right text-[11px] font-mono" />
                     <span className="text-right text-[11px]">{Math.abs(asset.adjustmentInr) <= dashboardTally.toleranceInr ? "—" : <SignedAmount value={asset.adjustmentInr} />}</span>
                     <AmountWithTooltip value={asset.dashboardValueInr} className="text-right text-[11px] font-mono font-semibold" />
                     <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" />
                   </summary>
                   <div className="border-t bg-background/70 px-3 py-2">
                     <div className="grid grid-cols-[minmax(160px,1fr)_90px_90px_90px_90px] gap-2 border-b pb-1 text-[9px] font-semibold uppercase text-muted-foreground">
                       <span>Account / source</span><span className="text-right">Statement</span><span className="text-right">Rows</span><span className="text-right">Adjustment</span><span className="text-right">Final</span>
                     </div>
                     {asset.accounts.map(account => <div key={account.id} className="grid grid-cols-[minmax(160px,1fr)_90px_90px_90px_90px] gap-2 border-b border-border/60 py-2 last:border-0">
                       <div className="min-w-0">
                         <p className="truncate text-xs font-medium">{account.name}</p>
                         <p className="text-[10px] text-muted-foreground">{account.rowCount} rows · {account.statementDate ? formatAssetDate(account.statementDate) : "current source rows"}</p>
                         {account.status === "review" && account.statementRowVarianceInr != null && <p className="text-[10px] font-medium text-amber-800">Holding rows differ from statement by <SignedAmount value={account.statementRowVarianceInr} /></p>}
                         {Math.abs(account.equationVarianceInr) > dashboardTally.toleranceInr && <p className="text-[10px] font-medium text-amber-800">Source + adjustment differs from final by <SignedAmount value={account.equationVarianceInr} /></p>}
                         {account.notes?.map(note => <p key={note} className="text-[10px] text-muted-foreground">{note}</p>)}
                       </div>
                       <span className="self-center text-right text-[11px] font-mono">{account.sourceFamily === "statement" ? <AmountWithTooltip value={account.sourceValueInr} /> : "—"}</span>
                       <AmountWithTooltip value={account.rowValueInr} className="self-center text-right text-[11px] font-mono" />
                       <span className="self-center text-right text-[11px]">{Math.abs(account.adjustmentInr) <= dashboardTally.toleranceInr ? "—" : <SignedAmount value={account.adjustmentInr} />}</span>
                       <AmountWithTooltip value={account.dashboardValueInr} className="self-center text-right text-[11px] font-mono font-semibold" />
                     </div>)}
                   </div>
                 </details>)}
               </div> : null}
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
            {omittedAssetClasses.length > 0 && (
              <div className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-800 dark:text-amber-300" data-testid="dashboard-omitted-asset-classes">
                <p className="font-semibold">Asset classes retained without a value</p>
                <p className="mt-1">These classes have no eligible evidence on or before {formatAssetDate(asOf)} and are excluded from totals, not treated as zero.</p>
                <ul className="mt-2 list-disc space-y-1 pl-4">
                  {omittedAssetClasses.map((asset: any, index: number) => (
                    <li key={asset.id || asset.name || asset.assetClass || index}>
                      {asset.name || asset.assetClass}{asset.reason ? ` — ${asset.reason}` : ""}
                    </li>
                  ))}
                </ul>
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
                      <ValuationSourceLabel source={p.valuationSource} priceDate={p.priceDate} stale={p.valuationStale} />
                      {(p.coverageStatus === "unavailable" || p.coverageStatus === "stale" || p.unavailableReason) && (
                        <p className="mt-0.5 max-w-sm text-[10px] text-amber-700 dark:text-amber-300">
                          {p.coverageStatus === "stale" ? "Stale evidence: " : "Unavailable: "}
                          {p.unavailableReason || `No eligible evidence on or before ${formatAssetDate(asOf)}`}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="text-right" data-private>
                    <p className="text-sm font-mono font-medium">
                      {p.coverageStatus === "unavailable" || p.value == null ? "Unavailable" :
                      p.currency !== "INR" ? (
                        <>
                          <AmountWithTooltip value={p.value} currency={p.currency as CurrencyCode} />
                          <span className="text-xs text-muted-foreground ml-1">(<AmountWithTooltip value={p.valueInr} />)</span>
                        </>
                      ) : <AmountWithTooltip value={p.value} />}
                    </p>
                    {p.currency !== "INR" && p.fxRate > 1 && (
                      <p className="text-[10px] text-muted-foreground font-mono">1 {p.currency} = ₹{p.fxRate.toFixed(2)}</p>
                    )}
                    {p.valueInr != null && <p className="text-xs text-muted-foreground font-mono">
                      {((p.valueInr / (data.totalValue || 1)) * 100).toFixed(2)}%
                    </p>}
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
            {!classificationHistoricallyBounded ? (
              <p className="text-sm text-muted-foreground text-center py-8" data-testid="historical-classification-unavailable">{classificationUnavailableMessage}</p>
            ) : classLoading ? (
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
            {!classificationHistoricallyBounded ? (
              <p className="text-sm text-muted-foreground text-center py-8" data-testid="historical-classification-unavailable">{classificationUnavailableMessage}</p>
            ) : classLoading ? (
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
