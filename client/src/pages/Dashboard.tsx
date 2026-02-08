import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { entityShortName } from "@/lib/entity-utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ResponsiveContainer, Cell, PieChart, Pie, Tooltip, BarChart, Bar, XAxis, YAxis } from "recharts";
import { ArrowUpRight, ArrowDownRight, AlertCircle, Eye, Layers, Upload, Briefcase, TrendingUp } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";

const TYPE_COLORS: Record<string, string> = {
  "Direct Equity": "#6366f1",
  "PMS": "#06b6d4",
  "Mutual Funds": "#f59e0b",
  "Private Investments": "#10b981",
  "Private Equity": "#ef4444",
};

const ENTITY_COLORS = ["#6366f1", "#06b6d4", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"];

function formatINR(value: number | null | undefined) {
  if (!value && value !== 0) return "---";
  if (value >= 10000000) return `₹${(value / 10000000).toFixed(2)} Cr`;
  if (value >= 100000) return `₹${(value / 100000).toFixed(2)} L`;
  return `₹${value.toLocaleString("en-IN")}`;
}

function formatCr(value: number) {
  return `₹${(value / 10000000).toFixed(2)} Cr`;
}

export default function Dashboard() {
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.getDashboard,
  });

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
    type: p.type,
    date: p.snapshotDate,
  }));

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-dashboard-title">Dashboard</h2>
          <p className="text-muted-foreground">
            Consolidated view across {data.portfolioCount || 0} portfolios
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="card-total-value" className="border-primary/20 bg-primary/5">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Investments</CardTitle>
            <Briefcase className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono tracking-tight">{formatINR(data.totalValue)}</div>
            <p className="text-xs text-muted-foreground mt-1">{data.holdingsCount} positions across {data.portfolioCount} portfolios</p>
          </CardContent>
        </Card>

        <Card data-testid="card-portfolios">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Portfolios</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.portfolioCount || 0}</div>
            <p className="text-xs text-muted-foreground mt-1">
              {Object.keys(data.typeBreakdown || {}).join(", ")}
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-watchlist">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Watchlist</CardTitle>
            <Eye className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.watchlistCount || 0}</div>
            <p className="text-xs text-muted-foreground mt-1">Companies being tracked</p>
          </CardContent>
        </Card>

        <Card data-testid="card-themes">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Active Themes</CardTitle>
            <Layers className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.themesCount || 0}</div>
            <p className="text-xs text-muted-foreground mt-1">Opportunity explorations</p>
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
                      <span className="text-sm font-mono text-muted-foreground">{formatCr(t.value)}</span>
                      <span className="text-xs text-muted-foreground">
                        ({((t.value / (data.totalValue || 1)) * 100).toFixed(1)}%)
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
                    <div className="size-2.5 rounded-full" style={{ backgroundColor: TYPE_COLORS[p.type === "DIRECT_EQUITY" ? "Direct Equity" : p.type === "PMS" ? "PMS" : p.type] || "#94a3b8" }} />
                    <div>
                      <p className="text-sm font-medium">{p.name}</p>
                      {p.date && <p className="text-xs text-muted-foreground">as of {p.date}</p>}
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-mono font-medium">{formatINR(p.value)}</p>
                    <p className="text-xs text-muted-foreground font-mono">
                      {((p.value / (data.totalValue || 1)) * 100).toFixed(1)}%
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="col-span-3" data-testid="card-entity-breakdown">
          <CardHeader>
            <CardTitle>Entity Concentration</CardTitle>
            <CardDescription>Allocation by investing entity</CardDescription>
          </CardHeader>
          <CardContent>
            {entityData.length > 0 ? (
              <div className="flex flex-col items-center">
                <div className="h-[200px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={entityData} cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={2} dataKey="value">
                        {entityData.map((entry, index) => (
                          <Cell key={index} fill={entry.fill} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value: number) => formatINR(value)} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex flex-wrap gap-3 mt-4 justify-center">
                  {entityData.map((e, i) => (
                    <div key={i} className="flex items-center gap-2 text-xs">
                      <div className="size-2.5 rounded-full" style={{ backgroundColor: e.fill }} />
                      <span className="text-muted-foreground">{e.name}</span>
                      <span className="font-mono text-muted-foreground">{formatINR(e.value)}</span>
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
                  <div className="text-right">
                    <p className="text-sm font-mono font-medium">{formatINR(h.currentValue)}</p>
                    {h.gainPct !== null && (
                      <p className={`text-xs font-mono flex items-center gap-0.5 justify-end ${h.gainPct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                        {h.gainPct >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                        {h.gainPct?.toFixed(1)}%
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
                    <div className="text-right">
                      <div className={`text-sm font-bold font-mono ${(h.gainPct || 0) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                        {(h.gainPct || 0) >= 0 ? "+" : ""}{h.gainPct?.toFixed(1)}%
                      </div>
                      <p className="text-xs text-muted-foreground font-mono">{formatINR(h.gainValue)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
