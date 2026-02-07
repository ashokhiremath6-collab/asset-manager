import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { entityShortName } from "@/lib/entity-utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Area, AreaChart, ResponsiveContainer, XAxis, YAxis, Tooltip, Cell, PieChart, Pie } from "recharts";
import { ArrowUpRight, ArrowDownRight, TrendingUp, AlertCircle, Eye, Layers, Upload } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";

const ENTITY_COLORS = ["#6366f1", "#06b6d4", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6"];

function formatINR(value: number | null | undefined) {
  if (!value) return "---";
  if (value >= 10000000) return `₹${(value / 10000000).toFixed(2)} Cr`;
  if (value >= 100000) return `₹${(value / 100000).toFixed(2)} L`;
  return `₹${value.toLocaleString("en-IN")}`;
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

  const entityData = Object.entries(data.entityBreakdown || {}).map(([name, value], i) => ({
    name: entityShortName(name),
    value: value as number,
    fill: ENTITY_COLORS[i % ENTITY_COLORS.length],
  }));

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-dashboard-title">Dashboard</h2>
          <p className="text-muted-foreground">
            Snapshot as of {data.latestSnapshot?.asOfDate || "N/A"}
          </p>
        </div>
        <Badge variant="outline" className="text-xs font-mono" data-testid="badge-demo">
          Demo Data
        </Badge>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="card-total-value">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Portfolio Value</CardTitle>
            <span className="text-xs text-muted-foreground font-mono">INR</span>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono tracking-tight">{formatINR(data.totalValue)}</div>
            <p className="text-xs text-muted-foreground mt-1">{data.holdingsCount} positions</p>
          </CardContent>
        </Card>

        <Card data-testid="card-needs-review">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Needs Review</CardTitle>
            <AlertCircle className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.needsReviewCount || 0}</div>
            <p className="text-xs text-muted-foreground mt-1">Holdings need entity mapping</p>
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

      {/* Main Content */}
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-7">
        {/* Top Positions */}
        <Card className="col-span-4" data-testid="card-top-positions">
          <CardHeader>
            <CardTitle>Top Positions</CardTitle>
            <CardDescription>Largest holdings by current value</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {(data.topPositions || []).map((h: any, i: number) => (
                <div key={i} className="flex items-center justify-between border-b border-border last:border-0 pb-3 last:pb-0">
                  <div className="flex items-center gap-3">
                    <div className="size-8 rounded-md bg-muted flex items-center justify-center text-xs font-bold text-muted-foreground font-mono">
                      {(i + 1).toString().padStart(2, "0")}
                    </div>
                    <div>
                      <p className="text-sm font-medium leading-none">{h.companyName}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">Qty: {h.quantity}</p>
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

        {/* Entity Concentration */}
        <Card className="col-span-3" data-testid="card-entity-breakdown">
          <CardHeader>
            <CardTitle>Entity Concentration</CardTitle>
            <CardDescription>Portfolio allocation by entity</CardDescription>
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

      {/* Biggest Movers */}
      {(data.biggestMovers || []).length > 0 && (
        <Card data-testid="card-biggest-movers">
          <CardHeader>
            <CardTitle>Biggest Movers</CardTitle>
            <CardDescription>Holdings with largest absolute gain/loss percentage</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4">
              {(data.biggestMovers || []).map((h: any, i: number) => (
                <div key={i} className="p-3 rounded-lg border border-border">
                  <p className="text-sm font-medium truncate">{h.companyName}</p>
                  <div className={`text-lg font-bold font-mono mt-1 ${(h.gainPct || 0) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                    {(h.gainPct || 0) >= 0 ? "+" : ""}{h.gainPct?.toFixed(1)}%
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">{formatINR(h.gainValue)}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
