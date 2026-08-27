import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { entityShortName } from "@/lib/entity-utils";
import { formatCurrency, formatCurrencyExact, formatMarketCap, detectCurrencyFromMarket, type CurrencyCode } from "@/lib/utils";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { PriceFreshnessNotice, ValuationSourceLabel } from "@/components/PriceFreshness";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ResponsiveContainer, Cell, PieChart, Pie, Tooltip, BarChart, Bar, XAxis, YAxis } from "recharts";
import { ArrowUpRight, ArrowDownRight, AlertCircle, Eye, Layers, Upload, Briefcase, TrendingUp } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Link } from "wouter";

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


export default function Dashboard() {
  const [showBreakup, setShowBreakup] = useState(false);
  const { privacyMode } = usePrivacy();
  // The master entity filter (sidebar) drives every number on the page.
  const { selection, setSelection, entityIds, includeUnassigned, isActive, label, entities, groups } = useEntityFilter();
  const idsKey = (entityIds ? [...entityIds].sort().join(",") : "") + (includeUnassigned ? ":u1" : "");

  const { data, isLoading } = useQuery({
    queryKey: ["dashboard", idsKey],
    queryFn: () => api.getDashboard(entityIds, includeUnassigned),
    staleTime: 24 * 60 * 60 * 1000,
    refetchInterval: (query) => query.state.data?.priceFreshness?.refreshPending ? 3000 : 24 * 60 * 60 * 1000,
  });

  const { data: classData, isLoading: classLoading } = useQuery({
    queryKey: ["dashboard-classification", idsKey],
    queryFn: () => api.getDashboardClassification(entityIds, includeUnassigned),
    enabled: !!data?.hasSnapshot,
    staleTime: 5 * 60 * 1000,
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
        <Link href="/portfolio">
          <Button size="lg" data-testid="button-import-first">
            <Upload className="mr-2 h-4 w-4" /> Import Portfolio Snapshot
          </Button>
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
  }));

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
        {entitySelect}
      </div>

      <PriceFreshnessNotice freshness={data.priceFreshness} />

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="card-total-value" className="border-primary/20 bg-primary/5 cursor-pointer hover:bg-primary/10 transition-colors" onClick={() => setShowBreakup(true)}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Investments</CardTitle>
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
              <DialogTitle data-testid="text-breakup-title">Total Investments Breakup</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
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
                      <ValuationSourceLabel source={p.valuationSource} priceDate={p.priceDate} stale={p.valuationStale} />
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
