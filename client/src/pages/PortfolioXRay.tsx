import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from "recharts";
import { AlertTriangle, BarChart3, Layers, Target, TrendingUp } from "lucide-react";

const TYPE_LABELS: Record<string, string> = {
  DIRECT_EQUITY: "Direct Equity",
  PMS: "PMS",
  FOREIGN_STOCKS: "Foreign Stocks",
  MUTUAL_FUND: "Mutual Funds",
};

const TYPE_COLORS: Record<string, string> = {
  DIRECT_EQUITY: "#6366f1",
  PMS: "#06b6d4",
  FOREIGN_STOCKS: "#8b5cf6",
  MUTUAL_FUND: "#f59e0b",
};

const SECTOR_COLORS = [
  "#6366f1", "#06b6d4", "#f59e0b", "#10b981", "#ef4444",
  "#8b5cf6", "#ec4899", "#14b8a6", "#f97316", "#84cc16",
  "#a855f7", "#0ea5e9", "#d946ef", "#22c55e", "#eab308",
];

interface AggregatedStock {
  key: string;
  companyName: string;
  ticker: string | null;
  sector: string;
  totalValue: number;
  totalQuantity: number;
  pctOfTotal: number;
  portfolios: { name: string; type: string; value: number }[];
}

interface SectorAgg {
  sector: string;
  totalValue: number;
  pctOfTotal: number;
  stockCount: number;
  fill: string;
}

export default function PortfolioXRay() {
  const [activeTab, setActiveTab] = useState("by-stock");

  const { data: portfolios, isLoading: loadingPortfolios } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
  });

  const { data: allSnapshots, isLoading: loadingSnapshots } = useQuery({
    queryKey: ["/api/snapshots"],
    queryFn: api.getSnapshots,
  });

  const latestSnapshotPerPortfolio = useMemo(() => {
    if (!portfolios || !allSnapshots) return [];
    const map = new Map<string, any>();
    for (const snap of allSnapshots) {
      if (!snap.portfolioId) continue;
      const existing = map.get(snap.portfolioId);
      if (!existing || new Date(snap.createdAt) > new Date(existing.createdAt)) {
        map.set(snap.portfolioId, snap);
      }
    }
    return Array.from(map.entries()).map(([portfolioId, snapshot]) => {
      const portfolio = (portfolios as any[]).find((p: any) => p.id === portfolioId);
      return { portfolioId, snapshot, portfolio };
    }).filter((x) => x.portfolio);
  }, [portfolios, allSnapshots]);

  const snapshotIds = latestSnapshotPerPortfolio.map((x) => x.snapshot.id);

  const holdingsQueries = useQuery({
    queryKey: ["xray-holdings", snapshotIds],
    queryFn: async () => {
      const results = await Promise.all(
        latestSnapshotPerPortfolio.map(async (item) => {
          const holdings = await api.getSnapshotHoldings(item.snapshot.id);
          return { ...item, holdings };
        })
      );
      return results;
    },
    enabled: snapshotIds.length > 0,
  });

  const { aggregatedStocks, totalMarketValue, sectorData, assetClassData } = useMemo(() => {
    if (!holdingsQueries.data) {
      return { aggregatedStocks: [], totalMarketValue: 0, sectorData: [], assetClassData: [] };
    }

    const stockMap = new Map<string, AggregatedStock>();
    let total = 0;

    for (const item of holdingsQueries.data) {
      const portfolioName = item.portfolio?.name || "Unknown";
      const portfolioType = item.portfolio?.type || "DIRECT_EQUITY";

      for (const h of item.holdings as any[]) {
        const key = (h.companyName || "").toLowerCase().trim();
        if (!key) continue;

        const value = h.currentValue || 0;
        total += value;

        if (stockMap.has(key)) {
          const existing = stockMap.get(key)!;
          existing.totalValue += value;
          existing.totalQuantity += h.quantity || 0;
          existing.portfolios.push({ name: portfolioName, type: portfolioType, value });
          if (!existing.sector || existing.sector === "Unknown") {
            existing.sector = h.sector || existing.sector;
          }
          if (!existing.ticker && h.ticker) {
            existing.ticker = h.ticker;
          }
        } else {
          stockMap.set(key, {
            key,
            companyName: h.companyName,
            ticker: h.ticker || null,
            sector: h.sector || "Unknown",
            totalValue: value,
            totalQuantity: h.quantity || 0,
            pctOfTotal: 0,
            portfolios: [{ name: portfolioName, type: portfolioType, value }],
          });
        }
      }
    }

    const stocks = Array.from(stockMap.values())
      .map((s) => ({ ...s, pctOfTotal: total > 0 ? (s.totalValue / total) * 100 : 0 }))
      .sort((a, b) => b.totalValue - a.totalValue);

    const sectorMap = new Map<string, { totalValue: number; stockCount: number }>();
    for (const s of stocks) {
      const sec = s.sector || "Unknown";
      const existing = sectorMap.get(sec);
      if (existing) {
        existing.totalValue += s.totalValue;
        existing.stockCount += 1;
      } else {
        sectorMap.set(sec, { totalValue: s.totalValue, stockCount: 1 });
      }
    }

    const sectors: SectorAgg[] = Array.from(sectorMap.entries())
      .map(([sector, data], i) => ({
        sector,
        totalValue: data.totalValue,
        pctOfTotal: total > 0 ? (data.totalValue / total) * 100 : 0,
        stockCount: data.stockCount,
        fill: SECTOR_COLORS[i % SECTOR_COLORS.length],
      }))
      .sort((a, b) => b.totalValue - a.totalValue);

    const typeMap = new Map<string, number>();
    for (const item of holdingsQueries.data) {
      const portfolioType = item.portfolio?.type || "DIRECT_EQUITY";
      const typeTotal = (item.holdings as any[]).reduce((sum: number, h: any) => sum + (h.currentValue || 0), 0);
      typeMap.set(portfolioType, (typeMap.get(portfolioType) || 0) + typeTotal);
    }

    const assetClasses = Array.from(typeMap.entries())
      .map(([type, value]) => ({
        type,
        label: TYPE_LABELS[type] || type,
        totalValue: value,
        pctOfTotal: total > 0 ? (value / total) * 100 : 0,
        fill: TYPE_COLORS[type] || "#94a3b8",
      }))
      .sort((a, b) => b.totalValue - a.totalValue);

    return { aggregatedStocks: stocks, totalMarketValue: total, sectorData: sectors, assetClassData: assetClasses };
  }, [holdingsQueries.data]);

  const uniqueStocks = aggregatedStocks.length;
  const topConcentration = aggregatedStocks.length > 0 ? aggregatedStocks[0].pctOfTotal : 0;
  const multiPortfolioStocks = aggregatedStocks.filter((s) => s.portfolios.length > 1);

  const isLoading = loadingPortfolios || loadingSnapshots || holdingsQueries.isLoading;

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Portfolio X-Ray</h2>
          <p className="text-muted-foreground">Aggregate exposure across all portfolios</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-lg" />)}
        </div>
        <Skeleton className="h-[500px] w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-xray-title">Portfolio X-Ray</h2>
        <p className="text-muted-foreground">Aggregate exposure across all portfolios</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="card-total-positions">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Positions</CardTitle>
            <Layers className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-total-positions">{aggregatedStocks.length}</div>
            <p className="text-xs text-muted-foreground mt-1">
              {multiPortfolioStocks.length} held in multiple portfolios
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-total-market-value">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Market Value</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-total-market-value">{formatCurrency(totalMarketValue)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              Across {latestSnapshotPerPortfolio.length} portfolios
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-top-concentration">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Top Concentration</CardTitle>
            <Target className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold font-mono ${topConcentration > 10 ? "text-amber-500" : "text-emerald-700 dark:text-emerald-700 font-semibold"}`} data-testid="text-top-concentration">
              {topConcentration.toFixed(1)}%
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {aggregatedStocks.length > 0 ? aggregatedStocks[0].companyName : "—"}
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-unique-stocks">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Unique Stocks</CardTitle>
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-unique-stocks">{uniqueStocks}</div>
            <p className="text-xs text-muted-foreground mt-1">
              {sectorData.length} sectors
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList data-testid="tabs-xray">
          <TabsTrigger value="by-stock" data-testid="tab-by-stock">By Stock</TabsTrigger>
          <TabsTrigger value="by-sector" data-testid="tab-by-sector">By Sector</TabsTrigger>
          <TabsTrigger value="by-asset-class" data-testid="tab-by-asset-class">By Asset Class</TabsTrigger>
        </TabsList>

        <TabsContent value="by-stock" className="space-y-4">
          {aggregatedStocks.length > 0 ? (
            <Card>
              <CardContent className="p-0">
                <div className="overflow-auto max-h-[calc(100vh-280px)]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8">#</TableHead>
                        <TableHead className="min-w-[200px]">Company</TableHead>
                        <TableHead>Sector</TableHead>
                        <TableHead className="text-right">Total Value</TableHead>
                        <TableHead className="text-right">% of Total</TableHead>
                        <TableHead>Portfolios</TableHead>
                        <TableHead className="text-right">Concentration</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {aggregatedStocks.map((stock, i) => (
                        <TableRow key={stock.key} data-testid={`row-stock-${i}`}>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {(i + 1).toString().padStart(2, "0")}
                          </TableCell>
                          <TableCell>
                            <div>
                              <span className="font-medium">{stock.companyName}</span>
                              {stock.ticker && (
                                <span className="text-xs text-muted-foreground ml-2 font-mono">{stock.ticker}</span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <span className="text-xs text-muted-foreground">{stock.sector}</span>
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm">
                            {formatCurrency(stock.totalValue)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-2">
                              <Progress value={Math.min(stock.pctOfTotal, 100)} className="w-16 h-1.5" />
                              <span className="font-mono text-sm w-14 text-right">{stock.pctOfTotal.toFixed(1)}%</span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {stock.portfolios.map((p, j) => (
                                <Badge key={j} variant="outline" className="text-[10px] py-0 px-1.5" style={{ borderColor: TYPE_COLORS[p.type] || "#94a3b8" }}>
                                  {p.name}
                                </Badge>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            {stock.pctOfTotal > 10 ? (
                              <Badge variant="destructive" className="text-[10px]" data-testid={`badge-concentration-${i}`}>
                                <AlertTriangle className="size-3 mr-1" />
                                {stock.pctOfTotal.toFixed(1)}%
                              </Badge>
                            ) : stock.pctOfTotal > 5 ? (
                              <Badge variant="secondary" className="text-[10px] bg-amber-500/10 text-amber-600 border-amber-500/20">
                                {stock.pctOfTotal.toFixed(1)}%
                              </Badge>
                            ) : (
                              <span className="font-mono text-xs text-muted-foreground">{stock.pctOfTotal.toFixed(1)}%</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                No holdings data available. Import portfolio snapshots to see your X-Ray analysis.
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="by-sector" className="space-y-4">
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Sector Allocation</CardTitle>
              </CardHeader>
              <CardContent>
                {sectorData.length > 0 ? (
                  <div className="flex flex-col items-center">
                    <div className="h-[280px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={sectorData.slice(0, 10)}
                            cx="50%"
                            cy="50%"
                            innerRadius={60}
                            outerRadius={100}
                            paddingAngle={2}
                            dataKey="totalValue"
                            nameKey="sector"
                          >
                            {sectorData.slice(0, 10).map((entry, index) => (
                              <Cell key={index} fill={entry.fill} />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(value: number) => formatCurrency(value)}
                            contentStyle={{ backgroundColor: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "8px" }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-2 mt-4 justify-center">
                      {sectorData.slice(0, 10).map((s, i) => (
                        <div key={i} className="flex items-center gap-2 text-xs">
                          <div className="size-2.5 rounded-full" style={{ backgroundColor: s.fill }} />
                          <span className="font-medium">{s.sector}</span>
                          <span className="font-mono text-muted-foreground">{s.pctOfTotal.toFixed(1)}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-8">No sector data available</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Sector Details</CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-auto max-h-[calc(100vh-280px)]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Sector</TableHead>
                      <TableHead className="text-right">Value</TableHead>
                      <TableHead className="text-right">%</TableHead>
                      <TableHead className="text-right">Stocks</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sectorData.map((s, i) => (
                      <TableRow key={s.sector} data-testid={`row-sector-${i}`}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <div className="size-2.5 rounded-full" style={{ backgroundColor: s.fill }} />
                            <span className="font-medium text-sm">{s.sector}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatCurrency(s.totalValue)}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{s.pctOfTotal.toFixed(1)}%</TableCell>
                        <TableCell className="text-right font-mono text-sm">{s.stockCount}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="by-asset-class" className="space-y-4">
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Asset Class Allocation</CardTitle>
              </CardHeader>
              <CardContent>
                {assetClassData.length > 0 ? (
                  <div className="flex flex-col items-center">
                    <div className="h-[280px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={assetClassData}
                            cx="50%"
                            cy="50%"
                            innerRadius={60}
                            outerRadius={100}
                            paddingAngle={2}
                            dataKey="totalValue"
                            nameKey="label"
                          >
                            {assetClassData.map((entry, index) => (
                              <Cell key={index} fill={entry.fill} />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(value: number) => formatCurrency(value)}
                            contentStyle={{ backgroundColor: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "8px" }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-2 mt-4 justify-center">
                      {assetClassData.map((a, i) => (
                        <div key={i} className="flex items-center gap-2 text-xs">
                          <div className="size-2.5 rounded-full" style={{ backgroundColor: a.fill }} />
                          <span className="font-medium">{a.label}</span>
                          <span className="font-mono text-muted-foreground">{a.pctOfTotal.toFixed(1)}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-8">No asset class data available</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Asset Class Details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {assetClassData.map((a, i) => (
                  <div key={a.type} className="space-y-2" data-testid={`row-asset-class-${i}`}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="size-3 rounded-sm" style={{ backgroundColor: a.fill }} />
                        <span className="font-medium text-sm">{a.label}</span>
                      </div>
                      <div className="text-right">
                        <span className="font-mono text-sm font-medium">{formatCurrency(a.totalValue)}</span>
                        <span className="text-xs text-muted-foreground ml-2">({a.pctOfTotal.toFixed(1)}%)</span>
                      </div>
                    </div>
                    <Progress value={a.pctOfTotal} className="h-2" />
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
