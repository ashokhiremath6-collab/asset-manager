import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Users, TrendingUp, TrendingDown, Search, Eye, UserCheck } from "lucide-react";

interface InsiderData {
  ticker: string;
  name: string;
  promoterPct: number | null;
  institutionalPct: number | null;
  floatPct: number | null;
  insiderCount: number | null;
  institutionCount: number | null;
  currentPrice: number | null;
  dayChange: number | null;
}

function getNetActivity(item: InsiderData): "buying" | "selling" | "neutral" {
  if (item.promoterPct !== null && item.promoterPct > 50) return "buying";
  if (item.institutionalPct !== null && item.institutionalPct > 60) return "buying";
  if (item.promoterPct !== null && item.promoterPct < 20) return "selling";
  return "neutral";
}

function getSignal(item: InsiderData): "bullish" | "watch" | null {
  if (item.promoterPct !== null && item.promoterPct > 55 && item.insiderCount !== null && item.insiderCount > 0) return "bullish";
  if (item.promoterPct !== null && item.promoterPct < 25) return "watch";
  if (item.institutionalPct !== null && item.institutionalPct > 70) return "bullish";
  return null;
}

export default function InsiderActivity() {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState("all");

  const { data, isLoading } = useQuery<InsiderData[]>({
    queryKey: ["insider-activity"],
    queryFn: api.getInsiderActivity,
    staleTime: 5 * 60 * 1000,
  });

  const filteredData = useMemo(() => {
    if (!data) return [];
    let items = data;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      items = items.filter(
        (d) => d.name.toLowerCase().includes(q) || d.ticker.toLowerCase().includes(q)
      );
    }

    switch (activeTab) {
      case "high-activity":
        items = items.filter(
          (d) => (d.insiderCount !== null && d.insiderCount > 0) || (d.institutionCount !== null && d.institutionCount > 50)
        );
        break;
      case "increasing-promoter":
        items = items.filter((d) => d.promoterPct !== null && d.promoterPct > 40);
        break;
      case "decreasing-promoter":
        items = items.filter((d) => d.promoterPct !== null && d.promoterPct < 30);
        break;
    }

    return items;
  }, [data, searchQuery, activeTab]);

  const stats = useMemo(() => {
    if (!data) return { total: 0, withActivity: 0, avgInstitutional: 0, avgPromoter: 0 };
    const withActivity = data.filter((d) => d.insiderCount !== null && d.insiderCount > 0).length;
    const instValues = data.filter((d) => d.institutionalPct !== null).map((d) => d.institutionalPct!);
    const promoValues = data.filter((d) => d.promoterPct !== null).map((d) => d.promoterPct!);
    return {
      total: data.length,
      withActivity,
      avgInstitutional: instValues.length > 0 ? instValues.reduce((a, b) => a + b, 0) / instValues.length : 0,
      avgPromoter: promoValues.length > 0 ? promoValues.reduce((a, b) => a + b, 0) / promoValues.length : 0,
    };
  }, [data]);

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-[400px] w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-insider-title">
          Insider Activity Tracker
        </h2>
        <p className="text-muted-foreground">
          Track insider & institutional ownership patterns across your holdings
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="card-total-tracked">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Stocks Tracked</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-tracked">{stats.total}</div>
            <p className="text-xs text-muted-foreground mt-1">From equity portfolios</p>
          </CardContent>
        </Card>

        <Card data-testid="card-insider-activity">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Stocks with Insider Activity</CardTitle>
            <UserCheck className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-insider-count">{stats.withActivity}</div>
            <p className="text-xs text-muted-foreground mt-1">Active insider transactions</p>
          </CardContent>
        </Card>

        <Card data-testid="card-institutional">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Avg Institutional %</CardTitle>
            <Eye className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-avg-institutional">
              {stats.avgInstitutional.toFixed(2)}%
            </div>
            <p className="text-xs text-muted-foreground mt-1">Institutional holdings</p>
          </CardContent>
        </Card>

        <Card data-testid="card-promoter">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Avg Promoter %</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-avg-promoter">
              {stats.avgPromoter.toFixed(2)}%
            </div>
            <p className="text-xs text-muted-foreground mt-1">Promoter holdings</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList data-testid="tabs-filter">
            <TabsTrigger value="all" data-testid="tab-all">All Holdings</TabsTrigger>
            <TabsTrigger value="high-activity" data-testid="tab-high-activity">High Insider Activity</TabsTrigger>
            <TabsTrigger value="increasing-promoter" data-testid="tab-increasing">Increasing Promoter</TabsTrigger>
            <TabsTrigger value="decreasing-promoter" data-testid="tab-decreasing">Decreasing Promoter</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search company..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
            data-testid="input-search"
          />
        </div>
      </div>

      <Card data-testid="card-insider-table">
        <CardContent className="p-0 overflow-auto max-h-[calc(100vh-280px)]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Company Name</TableHead>
                <TableHead>Ticker</TableHead>
                <TableHead className="text-right">Promoter %</TableHead>
                <TableHead className="text-right">Institutional %</TableHead>
                <TableHead className="text-right">Float %</TableHead>
                <TableHead className="text-right">Insider Count</TableHead>
                <TableHead className="text-right">Institution Count</TableHead>
                <TableHead className="text-center">Net Activity</TableHead>
                <TableHead className="text-center">Signal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredData.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                    {data && data.length === 0
                      ? "No equity holdings found. Import portfolio data to track insider activity."
                      : "No results match your filters."}
                  </TableCell>
                </TableRow>
              ) : (
                filteredData.map((item) => {
                  const activity = getNetActivity(item);
                  const signal = getSignal(item);
                  return (
                    <TableRow key={item.ticker} data-testid={`row-insider-${item.ticker}`}>
                      <TableCell className="font-medium">{item.name}</TableCell>
                      <TableCell className="font-mono text-sm">{item.ticker}</TableCell>
                      <TableCell className="text-right font-mono">
                        {item.promoterPct !== null ? (
                          <span className={item.promoterPct > 50 ? "text-emerald-700 dark:text-emerald-700 font-semibold" : item.promoterPct < 25 ? "text-red-600 dark:text-red-400" : ""}>
                            {item.promoterPct.toFixed(2)}%
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {item.institutionalPct !== null ? `${item.institutionalPct.toFixed(2)}%` : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {item.floatPct !== null ? `${item.floatPct.toFixed(2)}%` : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {item.insiderCount !== null ? item.insiderCount : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {item.institutionCount !== null ? item.institutionCount.toLocaleString() : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-center">
                        {activity === "buying" ? (
                          <div className="flex items-center justify-center gap-1 text-emerald-700 dark:text-emerald-700 font-semibold">
                            <TrendingUp className="h-3.5 w-3.5" />
                            <span className="text-xs font-medium">Buying</span>
                          </div>
                        ) : activity === "selling" ? (
                          <div className="flex items-center justify-center gap-1 text-red-600 dark:text-red-400">
                            <TrendingDown className="h-3.5 w-3.5" />
                            <span className="text-xs font-medium">Selling</span>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">Neutral</span>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        {signal === "bullish" ? (
                          <Badge variant="default" className="bg-emerald-600 hover:bg-emerald-700 text-xs" data-testid={`badge-bullish-${item.ticker}`}>
                            Bullish Signal
                          </Badge>
                        ) : signal === "watch" ? (
                          <Badge variant="destructive" className="text-xs" data-testid={`badge-watch-${item.ticker}`}>
                            Watch
                          </Badge>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}