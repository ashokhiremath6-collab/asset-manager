import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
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
import { AlertTriangle, CalendarRange, Info, TrendingUp } from "lucide-react";

const TYPE_LABELS: Record<string, string> = {
  DIRECT_EQUITY: "Direct Equity",
  MUTUAL_FUND: "Mutual Funds",
  FOREIGN_STOCKS: "LRS / Foreign Stocks",
  PMS: "PMS",
  ALL: "All Asset Classes",
  PROMOTER_IIFL_EQUITY_LINES: "Promoter / IIFL",
};

interface InvestmentRow {
  key: string;
  name: string;
  assetClass: string;
  currency: string;
  status: "ok" | "unavailable";
  reasons: string[];
  startValue: number | null;
  endValue: number | null;
  startValuationDate: string | null;
  endValuationDate: string | null;
  invested: number;
  withdrawn: number;
  gain: number | null;
  irrPct: number | null;
}

interface AggregateRow {
  assetClass: string;
  currency: string;
  startValue: number;
  endValue: number;
  invested: number;
  withdrawn: number;
  gain: number;
  irrPct: number | null;
  investmentCount: number;
  excludedCount: number;
  complete: boolean;
}

interface PeriodReport {
  startDate: string;
  endDate: string;
  openingDate: string;
  investments: InvestmentRow[];
  assetClasses: AggregateRow[];
  totals: AggregateRow[];
  excludedAssetClasses: Array<{ assetClass: string; reason: string }>;
  warnings: string[];
}

interface CoverageWindow {
  assetClass: string;
  groupCount: number;
  firstData: string | null;
  fullFrom: string | null;
  lastData: string | null;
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

export default function PeriodPerformance() {
  const { entityIds, includeUnassigned, label: entityLabel } = useEntityFilter();
  const [startInput, setStartInput] = useState(formatAssetDate(currentFyStartIso()));
  const [endInput, setEndInput] = useState(formatAssetDate(todayIso()));
  const [inputError, setInputError] = useState<string | null>(null);
  const [params, setParams] = useState<{ start: string; end: string } | null>(null);
  const [classFilter, setClassFilter] = useState("all");
  const [search, setSearch] = useState("");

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

  const investments = useMemo(() => {
    if (!report) return [];
    return report.investments.filter((row) => {
      if (classFilter !== "all" && row.assetClass !== classFilter) return false;
      if (search && !row.name.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [report, classFilter, search]);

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
            Money-weighted return (IRR) between any two dates — per investment, per asset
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
                {isFetching ? "Computing…" : "Compute IRR"}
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
              IRR counts every rupee in and out: the value at the start, buys and sells (or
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

            {(report.warnings.length > 0 || report.excludedAssetClasses.length > 0) && (
              <Alert data-testid="alert-coverage">
                <Info className="h-4 w-4" />
                <AlertTitle>Coverage notes</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-4 space-y-1 mt-1 text-xs">
                    {report.excludedAssetClasses.map((item) => (
                      <li key={item.assetClass}>
                        <strong>{TYPE_LABELS[item.assetClass] || item.assetClass}:</strong> {item.reason}
                      </li>
                    ))}
                    {report.warnings.map((warning, index) => (
                      <li key={index}>{warning}</li>
                    ))}
                  </ul>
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
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Asset Class</TableHead>
                          <TableHead className="text-right">Start Value</TableHead>
                          <TableHead className="text-right">Added</TableHead>
                          <TableHead className="text-right">Withdrawn</TableHead>
                          <TableHead className="text-right">End Value</TableHead>
                          <TableHead className="text-right">Gain</TableHead>
                          <TableHead className="text-right">IRR</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {report.assetClasses.map((row) => (
                          <TableRow key={`${row.assetClass}-${row.currency}`} data-testid={`row-class-${row.assetClass}-${row.currency}`}>
                            <TableCell>
                              <div className="font-medium">{TYPE_LABELS[row.assetClass] || row.assetClass}</div>
                              <div className="text-xs text-muted-foreground">
                                {row.currency} · {row.investmentCount} investment{row.investmentCount === 1 ? "" : "s"}
                                {row.excludedCount > 0 && (
                                  <span className="text-amber-600"> · {row.excludedCount} unavailable</span>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">{formatCurrency(row.startValue, row.currency)}</TableCell>
                            <TableCell className="text-right">{formatCurrency(row.invested, row.currency)}</TableCell>
                            <TableCell className="text-right">{formatCurrency(row.withdrawn, row.currency)}</TableCell>
                            <TableCell className="text-right">{formatCurrency(row.endValue, row.currency)}</TableCell>
                            <TableCell className="text-right"><GainCell value={row.gain} currency={row.currency} /></TableCell>
                            <TableCell className="text-right"><IrrCell value={row.irrPct} /></TableCell>
                          </TableRow>
                        ))}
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
                      <Input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search investments…"
                        className="w-56"
                        data-testid="input-search"
                      />
                    </div>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Investment</TableHead>
                          <TableHead className="text-right">Start Value</TableHead>
                          <TableHead className="text-right">Added</TableHead>
                          <TableHead className="text-right">Withdrawn</TableHead>
                          <TableHead className="text-right">End Value</TableHead>
                          <TableHead className="text-right">Gain</TableHead>
                          <TableHead className="text-right">IRR</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {investments.map((row) => (
                          <TableRow key={row.key} data-testid={`row-investment-${row.key}`}>
                            <TableCell>
                              <div className="font-medium">{row.name}</div>
                              <div className="text-xs text-muted-foreground">
                                {TYPE_LABELS[row.assetClass] || row.assetClass} · {row.currency}
                              </div>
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
              Pick a start and end date, then Compute IRR. The report values your holdings at
              both dates from statements and historical prices, and counts every cash flow in
              between.
            </CardContent>
          </Card>
        )}
      </div>
    </TooltipProvider>
  );
}
