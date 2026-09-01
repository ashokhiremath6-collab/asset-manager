import { Fragment, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import {
  aggregatePeriodRows,
  type PeriodAggregateRow as AggregateRow,
  type PeriodInvestmentRow as InvestmentRow,
} from "@shared/period-report";
import type { CoverageIssue } from "@shared/coverage-issues";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  AlertTriangle, CalendarRange, ChevronDown, ChevronRight, Info, TrendingUp,
} from "lucide-react";

const TYPE_LABELS: Record<string, string> = {
  DIRECT_EQUITY: "Direct Equity",
  MUTUAL_FUND: "Mutual Funds",
  FOREIGN_STOCKS: "LRS / Foreign Stocks",
  PMS: "PMS",
  ALL: "All Asset Classes",
  PROMOTER_IIFL_EQUITY_LINES: "Promoter / IIFL",
};

interface PeriodReport {
  startDate: string;
  endDate: string;
  openingDate: string;
  investments: InvestmentRow[];
  assetClasses: AggregateRow[];
  totals: AggregateRow[];
  excludedAssetClasses: Array<{ assetClass: string; reason: string }>;
  warnings: string[];
  issues: CoverageIssue[];
}

interface CoverageWindow {
  assetClass: string;
  groupCount: number;
  firstData: string | null;
  fullFrom: string | null;
  lastData: string | null;
}

const UNASSIGNED = "__unassigned__";

function entityKeyOf(row: InvestmentRow): string {
  return row.entityId ?? (row.entityName ? `name:${row.entityName}` : UNASSIGNED);
}
function entityLabelOf(row: InvestmentRow): string {
  return row.entityName || "Unassigned";
}
function accountKeyOf(row: InvestmentRow): string {
  return row.accountId ?? UNASSIGNED;
}
function accountLabelOf(row: InvestmentRow): string {
  return row.accountName || "Unassigned";
}

function todayIso(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function currentFyStartIso(): string {
  const today = todayIso();
  const year = Number(today.slice(0, 4));
  const fyStartYear = today >= `${year}-04-01` ? year : year - 1;
  return `${fyStartYear}-04-01`;
}

function IrrCell({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  const color = value >= 0 ? "text-green-600 dark:text-green-500" : "text-red-600 dark:text-red-500";
  return <span className={`font-semibold ${color}`}>{value.toFixed(1)}%</span>;
}

function GainCell({ value, currency }: { value: number | null; currency: string }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  const color = value >= 0 ? "text-green-600 dark:text-green-500" : "text-red-600 dark:text-red-500";
  return <span className={color}>{formatCurrency(value, currency)}</span>;
}

function ValuationDate({ iso, boundary }: { iso: string | null; boundary: string }) {
  if (!iso) return null;
  if (iso === boundary) return null;
  return (
    <div className="text-[10px] text-muted-foreground" data-testid="text-valuation-date">
      as of {formatAssetDate(iso)}
    </div>
  );
}

/** Per-entity or per-account breakdown of one asset class's rows. */
function ClassDrillPanel({
  rows, assetClass, currency, openingDate, endDate,
}: {
  rows: InvestmentRow[];
  assetClass: string;
  currency: string;
  openingDate: string;
  endDate: string;
}) {
  const [groupBy, setGroupBy] = useState<"entity" | "account">("entity");
  const groups = useMemo(() => {
    const byKey = new Map<string, { label: string; rows: InvestmentRow[] }>();
    for (const row of rows) {
      const key = groupBy === "entity" ? entityKeyOf(row) : accountKeyOf(row);
      const label = groupBy === "entity" ? entityLabelOf(row) : accountLabelOf(row);
      if (!byKey.has(key)) byKey.set(key, { label, rows: [] });
      byKey.get(key)!.rows.push(row);
    }
    return Array.from(byKey.entries())
      .map(([key, group]) => ({
        key,
        label: group.label,
        rows: group.rows,
        aggregate: aggregatePeriodRows(group.rows, assetClass, currency, openingDate, endDate),
      }))
      .sort((a, b) => b.aggregate.endValue - a.aggregate.endValue || a.label.localeCompare(b.label));
  }, [rows, groupBy, assetClass, currency, openingDate, endDate]);

  return (
    <div className="space-y-2" data-testid={`drill-panel-${assetClass}-${currency}`}>
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">Group by</span>
        <Button
          size="sm"
          variant={groupBy === "entity" ? "default" : "outline"}
          onClick={() => setGroupBy("entity")}
          data-testid={`button-drill-entity-${assetClass}-${currency}`}
        >
          Entity
        </Button>
        <Button
          size="sm"
          variant={groupBy === "account" ? "default" : "outline"}
          onClick={() => setGroupBy("account")}
          data-testid={`button-drill-account-${assetClass}-${currency}`}
        >
          {assetClass === "PMS" ? "Fund" : "Account"}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{groupBy === "entity" ? "Entity" : assetClass === "PMS" ? "Fund" : "Account"}</TableHead>
            <TableHead className="text-right">Start Value</TableHead>
            <TableHead className="text-right">Added</TableHead>
            <TableHead className="text-right">Withdrawn</TableHead>
            <TableHead className="text-right">End Value</TableHead>
            <TableHead className="text-right">Gain</TableHead>
            <TableHead className="text-right">XIRR</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((group) => (
            <TableRow key={group.key} data-testid={`row-drill-${assetClass}-${currency}-${group.key}`}>
              <TableCell>
                <div className="font-medium">{group.label}</div>
                <div className="text-xs text-muted-foreground">
                  {group.aggregate.investmentCount} investment{group.aggregate.investmentCount === 1 ? "" : "s"}
                  {group.aggregate.excludedCount > 0 && (
                    <span className="text-amber-600"> · {group.aggregate.excludedCount} unavailable</span>
                  )}
                </div>
              </TableCell>
              <TableCell className="text-right">{formatCurrency(group.aggregate.startValue, currency)}</TableCell>
              <TableCell className="text-right">{formatCurrency(group.aggregate.invested, currency)}</TableCell>
              <TableCell className="text-right">{formatCurrency(group.aggregate.withdrawn, currency)}</TableCell>
              <TableCell className="text-right">{formatCurrency(group.aggregate.endValue, currency)}</TableCell>
              <TableCell className="text-right"><GainCell value={group.aggregate.gain} currency={currency} /></TableCell>
              <TableCell className="text-right"><IrrCell value={group.aggregate.irrPct} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-[11px] text-muted-foreground">
        Group figures are computed from exactly the rows in each group; unavailable rows are
        excluded from the figures but always counted and disclosed.
      </p>
    </div>
  );
}

export default function PeriodPerformance() {
  const { entityIds, includeUnassigned, label: entityLabel } = useEntityFilter();
  const [startInput, setStartInput] = useState(formatAssetDate(currentFyStartIso()));
  const [endInput, setEndInput] = useState(formatAssetDate(todayIso()));
  const [inputError, setInputError] = useState<string | null>(null);
  const [params, setParams] = useState<{ start: string; end: string } | null>(null);
  const [classFilter, setClassFilter] = useState("all");
  const [entityFilter, setEntityFilter] = useState("all");
  const [accountFilter, setAccountFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [expandedClasses, setExpandedClasses] = useState<Record<string, boolean>>({});

  const scopeKey = `${entityIds ? entityIds.join(",") : "all"}|${includeUnassigned ? 1 : 0}`;

  const { data: report, isFetching, error } = useQuery<PeriodReport>({
    queryKey: ["period-performance", params?.start, params?.end, scopeKey],
    queryFn: () => api.getPeriodPerformance(params!.start, params!.end, entityIds, includeUnassigned),
    enabled: params != null,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  // Statement-date coverage only — cheap, no price lookups, safe on page load.
  const { data: coverageData } = useQuery<{ classes: CoverageWindow[] }>({
    queryKey: ["period-performance-coverage", scopeKey],
    queryFn: () => api.getPeriodPerformanceCoverage(entityIds, includeUnassigned),
    staleTime: 5 * 60 * 1000,
  });
  const coverage = coverageData?.classes || [];
  const earliestData = coverage
    .map((w) => w.firstData)
    .filter((d): d is string => !!d)
    .sort()[0] || null;

  const startIsoLive = assetDateToIso(startInput);
  // Incomplete for the chosen start: statements begin after it, or some
  // accounts in the class have no dated statements at all (fullFrom null —
  // those can never be fully covered, whatever the period).
  const incompleteClasses = coverage.filter((w) =>
    w.fullFrom == null || (startIsoLive != null && startIsoLive < w.fullFrom));

  const applyPreset = (preset: string) => {
    const today = todayIso();
    const year = Number(today.slice(0, 4));
    const fyStart = currentFyStartIso();
    if (preset === "sinceData") {
      if (!earliestData) return;
      setStartInput(formatAssetDate(earliestData));
      setEndInput(formatAssetDate(today));
      setInputError(null);
      return;
    }
    if (preset === "fy") {
      setStartInput(formatAssetDate(fyStart));
      setEndInput(formatAssetDate(today));
    } else if (preset === "lastFy") {
      const start = `${Number(fyStart.slice(0, 4)) - 1}-04-01`;
      const end = `${Number(fyStart.slice(0, 4))}-03-31`;
      setStartInput(formatAssetDate(start));
      setEndInput(formatAssetDate(end));
    } else if (preset === "1y") {
      setStartInput(formatAssetDate(`${year - 1}${today.slice(4)}`));
      setEndInput(formatAssetDate(today));
    } else if (preset === "3y") {
      setStartInput(formatAssetDate(`${year - 3}${today.slice(4)}`));
      setEndInput(formatAssetDate(today));
    }
    setInputError(null);
  };

  const generate = () => {
    const start = assetDateToIso(startInput);
    const end = assetDateToIso(endInput);
    if (!start || !end) {
      setInputError("Enter dates as DD-MM-YY, e.g. 01-04-25");
      return;
    }
    if (start >= end) {
      setInputError("The start date must be before the end date");
      return;
    }
    if (end > todayIso()) {
      setInputError("The end date cannot be in the future");
      return;
    }
    setInputError(null);
    setParams({ start, end });
  };

  const entityOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const row of report?.investments || []) {
      byKey.set(entityKeyOf(row), entityLabelOf(row));
    }
    return Array.from(byKey.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => (a.value === UNASSIGNED ? 1 : b.value === UNASSIGNED ? -1 : a.label.localeCompare(b.label)));
  }, [report]);

  const accountOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const row of report?.investments || []) {
      if (classFilter !== "all" && row.assetClass !== classFilter) continue;
      if (entityFilter !== "all" && entityKeyOf(row) !== entityFilter) continue;
      byKey.set(accountKeyOf(row), accountLabelOf(row));
    }
    return Array.from(byKey.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => (a.value === UNASSIGNED ? 1 : b.value === UNASSIGNED ? -1 : a.label.localeCompare(b.label)));
  }, [report, classFilter, entityFilter]);

  // A narrowed class/entity selection can strand a stale account choice.
  useEffect(() => {
    if (accountFilter !== "all" && !accountOptions.some((o) => o.value === accountFilter)) {
      setAccountFilter("all");
    }
  }, [accountFilter, accountOptions]);

  const investments = useMemo(() => {
    if (!report) return [];
    return report.investments.filter((row) => {
      if (classFilter !== "all" && row.assetClass !== classFilter) return false;
      if (entityFilter !== "all" && entityKeyOf(row) !== entityFilter) return false;
      if (accountFilter !== "all" && accountKeyOf(row) !== accountFilter) return false;
      if (search && !row.name.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [report, classFilter, entityFilter, accountFilter, search]);

  const filtersActive =
    classFilter !== "all" || entityFilter !== "all" || accountFilter !== "all" || search !== "";

  // Totals for exactly the filtered rows (same-rows rule): recomputed with the
  // same shared aggregation the server uses, never sliced from wider totals.
  const filteredTotals = useMemo(() => {
    if (!report || !filtersActive) return [];
    const currencies = Array.from(new Set(investments.map((r) => r.currency))).sort();
    return currencies.map((currency) => aggregatePeriodRows(
      investments.filter((r) => r.currency === currency),
      classFilter === "all" ? "ALL" : classFilter,
      currency,
      report.openingDate,
      report.endDate,
    ));
  }, [report, filtersActive, investments, classFilter]);

  // Filtering must never hide incompleteness: unavailable rows that carry no
  // entity/account attribution cannot be assigned to any specific selection,
  // so a specific filter would silently drop them. Count and disclose.
  const unattributedUnavailable = useMemo(() => {
    if (!report) return 0;
    const entitySpecific = entityFilter !== "all" && entityFilter !== UNASSIGNED;
    const accountSpecific = accountFilter !== "all" && accountFilter !== UNASSIGNED;
    if (!entitySpecific && !accountSpecific) return 0;
    return report.investments.filter((row) => {
      if (classFilter !== "all" && row.assetClass !== classFilter) return false;
      if (row.status !== "unavailable") return false;
      return (entitySpecific && entityKeyOf(row) === UNASSIGNED)
        || (accountSpecific && accountKeyOf(row) === UNASSIGNED);
    }).length;
  }, [report, classFilter, entityFilter, accountFilter]);

  const availableClasses = useMemo(
    () => Array.from(new Set((report?.investments || []).map((r) => r.assetClass))).sort(),
    [report],
  );

  return (
    <TooltipProvider>
      <div className="space-y-6 p-6" data-testid="page-period-performance">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CalendarRange className="h-6 w-6" />
            Period Performance
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Money-weighted return (XIRR) between any two dates — per investment, per asset
            class, or combined. Scope: {entityLabel || "All entities"}.
          </p>
        </div>

        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="text-xs text-muted-foreground block mb-1">Start date</label>
                <Input
                  value={startInput}
                  onChange={(e) => setStartInput(e.target.value)}
                  placeholder="DD-MM-YY"
                  className="w-32"
                  data-testid="input-start-date"
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground block mb-1">End date</label>
                <Input
                  value={endInput}
                  onChange={(e) => setEndInput(e.target.value)}
                  placeholder="DD-MM-YY"
                  className="w-32"
                  data-testid="input-end-date"
                />
              </div>
              <Select onValueChange={applyPreset}>
                <SelectTrigger className="w-40" data-testid="select-preset">
                  <SelectValue placeholder="Presets" />
                </SelectTrigger>
                <SelectContent>
                  {earliestData && (
                    <SelectItem value="sinceData">All available history</SelectItem>
                  )}
                  <SelectItem value="fy">Current FY</SelectItem>
                  <SelectItem value="lastFy">Last FY</SelectItem>
                  <SelectItem value="1y">Last 1 year</SelectItem>
                  <SelectItem value="3y">Last 3 years</SelectItem>
                </SelectContent>
              </Select>
              <Button onClick={generate} disabled={isFetching} data-testid="button-generate">
                <TrendingUp className="h-4 w-4 mr-2" />
                {isFetching ? "Computing…" : "Compute XIRR"}
              </Button>
            </div>
            {inputError && (
              <p className="text-sm text-red-600 mt-2" data-testid="text-input-error">{inputError}</p>
            )}
            {coverage.length > 0 && (
              <p className="text-xs text-muted-foreground mt-3" data-testid="text-coverage">
                <span className="font-medium">Data coverage:</span>{" "}
                {coverage.map((w, index) => (
                  <span key={w.assetClass}>
                    {index > 0 && " · "}
                    {TYPE_LABELS[w.assetClass] || w.assetClass}{" "}
                    {w.firstData ? `from ${formatAssetDate(w.firstData)}` : "no dated statements"}
                    {w.firstData && !w.fullFrom ? " (some accounts lack statements)" : ""}
                  </span>
                ))}
              </p>
            )}
            {incompleteClasses.length > 0 && (
              <p className="text-xs text-amber-600 mt-2" data-testid="text-coverage-warning">
                Coverage is incomplete for{" "}
                {incompleteClasses.map((w) => TYPE_LABELS[w.assetClass] || w.assetClass).join(", ")}{" "}
                — statements begin after the chosen start date or are missing for some accounts,
                so those holdings will show as unavailable. No software can reconstruct values
                that were never captured; import older statements to extend coverage.
              </p>
            )}
            <p className="text-xs text-muted-foreground mt-3">
              XIRR counts every rupee in and out: the value at the start, buys and sells (or
              PMS contributions and withdrawals) during the period, and the value at the end.
              Values come from your imported statements and historical market prices — anything
              that can't be valued reliably is listed as unavailable, never guessed.
            </p>
          </CardContent>
        </Card>

        {error != null && (
          <Alert variant="destructive" data-testid="alert-error">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Could not build the report</AlertTitle>
            <AlertDescription>{(error as Error).message}</AlertDescription>
          </Alert>
        )}

        {isFetching && (
          <div className="space-y-3">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        )}

        {report && !isFetching && (
          <>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {report.totals.map((total) => (
                <Card key={total.currency} data-testid={`card-total-${total.currency}`}>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium flex items-center justify-between">
                      <span>All Asset Classes ({total.currency})</span>
                      {!total.complete && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Badge variant="outline" className="text-amber-600 border-amber-600">
                              Partial
                            </Badge>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-xs">
                            {total.excludedCount} investment{total.excludedCount === 1 ? "" : "s"} could
                            not be valued for this period and are excluded from this figure.
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-3xl font-bold" data-testid={`text-total-irr-${total.currency}`}>
                      <IrrCell value={total.irrPct} />
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 mt-3 text-sm">
                      <span className="text-muted-foreground">Start value</span>
                      <span className="text-right">{formatCurrency(total.startValue, total.currency)}</span>
                      <span className="text-muted-foreground">End value</span>
                      <span className="text-right">{formatCurrency(total.endValue, total.currency)}</span>
                      <span className="text-muted-foreground">Added</span>
                      <span className="text-right">{formatCurrency(total.invested, total.currency)}</span>
                      <span className="text-muted-foreground">Withdrawn</span>
                      <span className="text-right">{formatCurrency(total.withdrawn, total.currency)}</span>
                      <span className="text-muted-foreground">Gain</span>
                      <span className="text-right"><GainCell value={total.gain} currency={total.currency} /></span>
                    </div>
                  </CardContent>
                </Card>
              ))}
              {report.totals.length === 0 && (
                <Card className="md:col-span-2 lg:col-span-3">
                  <CardContent className="pt-6 text-sm text-muted-foreground">
                    Nothing could be measured for this period — see the notes below.
                  </CardContent>
                </Card>
              )}
            </div>

            {(report.issues?.length > 0 || report.warnings.length > 0 || report.excludedAssetClasses.length > 0) && (
              <Alert data-testid="alert-coverage">
                <Info className="h-4 w-4" />
                <AlertTitle>Coverage actions</AlertTitle>
                <AlertDescription>
                  {report.issues?.length ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {report.issues.map((issue) => (
                        <div key={`${issue.code}-${issue.assetClass}-${issue.boundary}`} className="rounded-md border bg-background/70 px-3 py-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <strong>{issue.summary}</strong>
                            {issue.assetClass ? <Badge variant="outline">{TYPE_LABELS[issue.assetClass] || issue.assetClass}</Badge> : null}
                          </div>
                          <p className="mt-1 text-muted-foreground">
                            Open the affected asset class or investment rows for the exact records and source evidence.
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <ul className="list-disc pl-4 space-y-1 mt-1 text-xs">
                      {report.excludedAssetClasses.map((item) => (
                        <li key={item.assetClass}><strong>{TYPE_LABELS[item.assetClass] || item.assetClass}:</strong> {item.reason}</li>
                      ))}
                      {report.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
                    </ul>
                  )}
                </AlertDescription>
              </Alert>
            )}

            <Tabs defaultValue="by-class">
              <TabsList>
                <TabsTrigger value="by-class" data-testid="tab-by-class">By Asset Class</TabsTrigger>
                <TabsTrigger value="by-investment" data-testid="tab-by-investment">Individual Investments</TabsTrigger>
              </TabsList>

              <TabsContent value="by-class">
                <Card>
                  <CardContent className="pt-4">
                    <p className="text-xs text-muted-foreground mb-2">
                      Expand an asset class to break its return down by entity or by account.
                    </p>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Asset Class</TableHead>
                          <TableHead className="text-right">Start Value</TableHead>
                          <TableHead className="text-right">Added</TableHead>
                          <TableHead className="text-right">Withdrawn</TableHead>
                          <TableHead className="text-right">End Value</TableHead>
                          <TableHead className="text-right">Gain</TableHead>
                          <TableHead className="text-right">XIRR</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {report.assetClasses.map((row) => {
                          const classKey = `${row.assetClass}|${row.currency}`;
                          const isExpanded = !!expandedClasses[classKey];
                          const classRows = report.investments.filter(
                            (r) => r.assetClass === row.assetClass && r.currency === row.currency,
                          );
                          return (
                            <Fragment key={classKey}>
                              <TableRow data-testid={`row-class-${row.assetClass}-${row.currency}`}>
                                <TableCell>
                                  <button
                                    type="button"
                                    className="flex items-start gap-1 text-left"
                                    onClick={() => setExpandedClasses((prev) => ({ ...prev, [classKey]: !prev[classKey] }))}
                                    data-testid={`button-expand-${row.assetClass}-${row.currency}`}
                                  >
                                    {isExpanded
                                      ? <ChevronDown className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                                      : <ChevronRight className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />}
                                    <span>
                                      <span className="font-medium block">{TYPE_LABELS[row.assetClass] || row.assetClass}</span>
                                      <span className="text-xs text-muted-foreground">
                                        {row.currency} · {row.investmentCount} investment{row.investmentCount === 1 ? "" : "s"}
                                        {row.excludedCount > 0 && (
                                          <span className="text-amber-600"> · {row.excludedCount} unavailable</span>
                                        )}
                                      </span>
                                    </span>
                                  </button>
                                </TableCell>
                                <TableCell className="text-right">{formatCurrency(row.startValue, row.currency)}</TableCell>
                                <TableCell className="text-right">{formatCurrency(row.invested, row.currency)}</TableCell>
                                <TableCell className="text-right">{formatCurrency(row.withdrawn, row.currency)}</TableCell>
                                <TableCell className="text-right">{formatCurrency(row.endValue, row.currency)}</TableCell>
                                <TableCell className="text-right"><GainCell value={row.gain} currency={row.currency} /></TableCell>
                                <TableCell className="text-right"><IrrCell value={row.irrPct} /></TableCell>
                              </TableRow>
                              {isExpanded && (
                                <TableRow>
                                  <TableCell colSpan={7} className="bg-muted/30">
                                    <ClassDrillPanel
                                      rows={classRows}
                                      assetClass={row.assetClass}
                                      currency={row.currency}
                                      openingDate={report.openingDate}
                                      endDate={report.endDate}
                                    />
                                  </TableCell>
                                </TableRow>
                              )}
                            </Fragment>
                          );
                        })}
                        {report.assetClasses.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                              No measurable asset classes in this period.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="by-investment">
                <Card>
                  <CardContent className="pt-4 space-y-3">
                    <div className="flex flex-wrap gap-3">
                      <Select value={classFilter} onValueChange={setClassFilter}>
                        <SelectTrigger className="w-48" data-testid="select-class-filter">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All asset classes</SelectItem>
                          {availableClasses.map((assetClass) => (
                            <SelectItem key={assetClass} value={assetClass}>
                              {TYPE_LABELS[assetClass] || assetClass}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={entityFilter} onValueChange={setEntityFilter}>
                        <SelectTrigger className="w-44" data-testid="select-entity-filter">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All entities</SelectItem>
                          {entityOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={accountFilter} onValueChange={setAccountFilter}>
                        <SelectTrigger className="w-52" data-testid="select-account-filter">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All accounts / funds</SelectItem>
                          {accountOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search investments…"
                        className="w-56"
                        data-testid="input-search"
                      />
                    </div>

                    {unattributedUnavailable > 0 && (
                      <p className="text-xs text-amber-600" data-testid="text-unattributed-warning">
                        {unattributedUnavailable} unavailable investment{unattributedUnavailable === 1 ? "" : "s"} in
                        this asset class {unattributedUnavailable === 1 ? "has" : "have"} no entity/account
                        attribution and may belong to this selection — clear the filter or pick
                        "Unassigned" to see {unattributedUnavailable === 1 ? "it" : "them"}.
                      </p>
                    )}

                    {filtersActive && filteredTotals.map((total) => (
                      <div
                        key={total.currency}
                        className="rounded-md border bg-muted/30 px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm"
                        data-testid={`summary-filtered-${total.currency}`}
                      >
                        <span className="font-medium">
                          Filtered total ({total.currency})
                          {!total.complete && (
                            <Badge variant="outline" className="text-amber-600 border-amber-600 ml-2">
                              {total.excludedCount} unavailable
                            </Badge>
                          )}
                        </span>
                        <span className="text-muted-foreground">Start {formatCurrency(total.startValue, total.currency)}</span>
                        <span className="text-muted-foreground">Added {formatCurrency(total.invested, total.currency)}</span>
                        <span className="text-muted-foreground">Withdrawn {formatCurrency(total.withdrawn, total.currency)}</span>
                        <span className="text-muted-foreground">End {formatCurrency(total.endValue, total.currency)}</span>
                        <span>Gain <GainCell value={total.gain} currency={total.currency} /></span>
                        <span data-testid={`text-filtered-irr-${total.currency}`}>XIRR <IrrCell value={total.irrPct} /></span>
                      </div>
                    ))}

                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Investment</TableHead>
                          <TableHead className="text-right">Start Value</TableHead>
                          <TableHead className="text-right">Added</TableHead>
                          <TableHead className="text-right">Withdrawn</TableHead>
                          <TableHead className="text-right">End Value</TableHead>
                          <TableHead className="text-right">Gain</TableHead>
                          <TableHead className="text-right">XIRR</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {investments.map((row) => (
                          <TableRow key={row.key} data-testid={`row-investment-${row.key}`}>
                            <TableCell>
                              <div className="font-medium">{row.name}</div>
                              <div className="text-xs text-muted-foreground">
                                {TYPE_LABELS[row.assetClass] || row.assetClass} · {row.currency}
                                {row.entityName ? <> · {row.entityName}</> : null}
                                {row.accountName && row.accountName !== row.name ? <> · {row.accountName}</> : null}
                              </div>
                              {(row.openingEvidence || row.closingEvidence) && (
                                <div className="text-xs text-muted-foreground mt-1" data-testid={`evidence-${row.key}`}>
                                  {row.openingEvidence && (
                                    <div>
                                      Opening read: {row.openingEvidence.sourceName} · {formatAssetDate(row.openingEvidence.sourceDate || row.openingEvidence.requestedDate)}
                                      {row.openingEvidence.method !== "EXACT_STATEMENT" ? " · not an exact-boundary statement" : ""}
                                    </div>
                                  )}
                                  {row.closingEvidence && (
                                    <div>
                                      Closing read: {row.closingEvidence.sourceName} · {formatAssetDate(row.closingEvidence.sourceDate || row.closingEvidence.requestedDate)}
                                      {row.closingEvidence.method !== "EXACT_STATEMENT" ? " · not an exact-boundary statement" : ""}
                                    </div>
                                  )}
                                </div>
                              )}
                              {row.status === "unavailable" && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Badge variant="outline" className="text-amber-600 border-amber-600 mt-1">
                                      Unavailable
                                    </Badge>
                                  </TooltipTrigger>
                                  <TooltipContent className="max-w-sm">
                                    <ul className="list-disc pl-4">
                                      {row.reasons.length > 0
                                        ? row.reasons.map((reason, index) => <li key={index}>{reason}</li>)
                                        : <li>This investment could not be valued for the period.</li>}
                                    </ul>
                                  </TooltipContent>
                                </Tooltip>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              {row.startValue != null ? formatCurrency(row.startValue, row.currency) : "—"}
                              <ValuationDate iso={row.startValuationDate} boundary={report.openingDate} />
                            </TableCell>
                            <TableCell className="text-right">{formatCurrency(row.invested, row.currency)}</TableCell>
                            <TableCell className="text-right">{formatCurrency(row.withdrawn, row.currency)}</TableCell>
                            <TableCell className="text-right">
                              {row.endValue != null ? formatCurrency(row.endValue, row.currency) : "—"}
                              <ValuationDate iso={row.endValuationDate} boundary={report.endDate} />
                            </TableCell>
                            <TableCell className="text-right"><GainCell value={row.gain} currency={row.currency} /></TableCell>
                            <TableCell className="text-right"><IrrCell value={row.irrPct} /></TableCell>
                          </TableRow>
                        ))}
                        {investments.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                              No investments match this filter.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          </>
        )}

        {!report && !isFetching && !error && (
          <Card>
            <CardContent className="pt-6 text-sm text-muted-foreground">
              Pick a start and end date, then Compute XIRR. The report values your holdings at
              both dates from statements and historical prices, and counts every cash flow in
              between.
            </CardContent>
          </Card>
        )}
      </div>
    </TooltipProvider>
  );
}
