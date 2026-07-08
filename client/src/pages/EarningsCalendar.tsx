import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Calendar, Clock, TrendingUp, Search, AlertCircle } from "lucide-react";

interface EarningsItem {
  ticker: string;
  companyName: string;
  portfolioName: string;
  source: string;
  earningsDate: string | null;
  previousEps: number | null;
  estimateEps: number | null;
  revenue: number | null;
  currency: string | null;
  currentPrice: number | null;
  dataSource?: string | null;
  purpose?: string | null;
  industry?: string | null;
}

function getDaysDiff(dateStr: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(dateStr);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function formatRelativeDate(dateStr: string): string {
  const diff = getDaysDiff(dateStr);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff < 0) return `${Math.abs(diff)} days ago`;
  if (diff <= 7) return `${diff} days`;
  if (diff <= 30) return `${Math.ceil(diff / 7)} weeks`;
  return `${Math.ceil(diff / 30)} months`;
}

function isThisWeek(dateStr: string): boolean {
  const diff = getDaysDiff(dateStr);
  return diff >= 0 && diff <= 6;
}

function isThisMonth(dateStr: string): boolean {
  const today = new Date();
  const target = new Date(dateStr);
  return target.getMonth() === today.getMonth() && target.getFullYear() === today.getFullYear();
}

function isReported(dateStr: string): boolean {
  return getDaysDiff(dateStr) < 0;
}

function getStatusBadge(dateStr: string) {
  const diff = getDaysDiff(dateStr);
  if (diff < 0) return <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-700 border-emerald-500/20" data-testid="badge-reported">Reported</Badge>;
  if (diff === 0) return <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20 animate-pulse" data-testid="badge-today">Today</Badge>;
  if (diff <= 6) return <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20" data-testid="badge-this-week">This Week</Badge>;
  return <Badge variant="outline" className="bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20" data-testid="badge-upcoming">Upcoming</Badge>;
}

function formatDateHeader(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

function getDateGroupStyle(dateStr: string): string {
  const diff = getDaysDiff(dateStr);
  if (diff === 0) return "bg-amber-500/10 border-amber-500/30";
  if (diff > 0 && diff <= 6) return "bg-blue-500/5 border-blue-500/20";
  if (diff < 0) return "bg-muted/50 border-border";
  return "bg-background border-border";
}

export default function EarningsCalendar() {
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("all");

  const { data, isLoading, error } = useQuery({
    queryKey: ["earnings-calendar"],
    queryFn: api.getEarningsCalendar,
    staleTime: 10 * 60 * 1000,
  });

  const earnings: EarningsItem[] = data?.earnings || [];

  const filtered = useMemo(() => {
    let items = earnings;

    if (search.trim()) {
      const q = search.toLowerCase();
      items = items.filter(
        (e) =>
          e.companyName.toLowerCase().includes(q) ||
          e.ticker.toLowerCase().includes(q)
      );
    }

    if (tab === "with-dates") {
      items = items.filter((e) => e.earningsDate);
    } else if (tab === "this-week") {
      items = items.filter((e) => e.earningsDate && isThisWeek(e.earningsDate));
    } else if (tab === "this-month") {
      items = items.filter((e) => e.earningsDate && isThisMonth(e.earningsDate));
    } else if (tab === "upcoming") {
      items = items.filter((e) => e.earningsDate && getDaysDiff(e.earningsDate) >= 0);
    }

    return items;
  }, [earnings, search, tab]);

  const withDates = filtered.filter((e) => e.earningsDate);
  const withoutDates = filtered.filter((e) => !e.earningsDate);

  const grouped = useMemo(() => {
    const groups: Record<string, EarningsItem[]> = {};
    for (const item of withDates) {
      const date = item.earningsDate!;
      if (!groups[date]) groups[date] = [];
      groups[date].push(item);
    }
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  }, [withDates]);

  const withDateCount = earnings.filter((e) => e.earningsDate).length;
  const earningsThisWeek = earnings.filter((e) => e.earningsDate && isThisWeek(e.earningsDate)).length;
  const earningsThisMonth = earnings.filter((e) => e.earningsDate && isThisMonth(e.earningsDate) && getDaysDiff(e.earningsDate) >= 0).length;
  const reportedThisMonth = earnings.filter((e) => e.earningsDate && isThisMonth(e.earningsDate) && isReported(e.earningsDate)).length;
  const upcomingCount = earnings.filter((e) => e.earningsDate && getDaysDiff(e.earningsDate) >= 0).length;
  const totalHoldings = data?.totalTracked || earnings.length;

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <div>
          <Skeleton className="h-9 w-64 mb-2" />
          <Skeleton className="h-5 w-96" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-lg" />)}
        </div>
        <Skeleton className="h-[400px] w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-earnings-title">Earnings Calendar</h2>
        <p className="text-muted-foreground" data-testid="text-earnings-subtitle">Track results dates for your holdings</p>
        <p className="text-xs text-muted-foreground/60 mt-1">
          <span className="font-medium text-muted-foreground/80">Source:</span> Earnings dates and EPS estimates from <span className="font-medium">Yahoo Finance</span>. Dates are indicative and may change — verify with the exchange or company investor relations.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="card-earnings-this-week">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Earnings This Week</CardTitle>
            <Calendar className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-earnings-this-week">{earningsThisWeek}</div>
            <p className="text-xs text-muted-foreground mt-1">companies reporting</p>
          </CardContent>
        </Card>

        <Card data-testid="card-earnings-this-month">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Earnings This Month</CardTitle>
            <Clock className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-earnings-this-month">{earningsThisMonth}</div>
            <p className="text-xs text-muted-foreground mt-1">upcoming this month</p>
          </CardContent>
        </Card>

        <Card data-testid="card-reported-this-month">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Reported This Month</CardTitle>
            <TrendingUp className="h-4 w-4 text-emerald-700" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-reported-this-month">{reportedThisMonth}</div>
            <p className="text-xs text-muted-foreground mt-1">already reported</p>
          </CardContent>
        </Card>

        <Card data-testid="card-upcoming-count">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Holdings Tracked</CardTitle>
            <Calendar className="h-4 w-4 text-indigo-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-upcoming-count">{totalHoldings}</div>
            <p className="text-xs text-muted-foreground mt-1">{withDateCount} with dates available</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList data-testid="tabs-earnings-filter">
            <TabsTrigger value="all" data-testid="tab-all">All</TabsTrigger>
            <TabsTrigger value="with-dates" data-testid="tab-with-dates">With Dates ({withDateCount})</TabsTrigger>
            <TabsTrigger value="this-week" data-testid="tab-this-week">This Week</TabsTrigger>
            <TabsTrigger value="this-month" data-testid="tab-this-month">This Month</TabsTrigger>
            <TabsTrigger value="upcoming" data-testid="tab-upcoming">Upcoming</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search company or ticker..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
            data-testid="input-search-earnings"
          />
        </div>
      </div>

      {error && (
        <Card className="border-destructive/50 bg-destructive/5">
          <CardContent className="py-6 text-center">
            <AlertCircle className="mx-auto size-8 text-destructive mb-2" />
            <p className="text-sm text-destructive" data-testid="text-error">Failed to load earnings data. Please try again later.</p>
          </CardContent>
        </Card>
      )}

      {!error && totalHoldings > 0 && (
        <Card className="border-blue-500/20 bg-blue-500/5">
          <CardContent className="py-3 flex items-center gap-3">
            <AlertCircle className="size-4 text-blue-500 shrink-0" />
            <p className="text-xs text-muted-foreground" data-testid="text-data-note">
              Tracking {totalHoldings} stocks from your portfolios and watchlist. {withDateCount} have known results dates from NSE and Yahoo Finance.
              {" "}Smaller companies may not have dates available until they file board meeting intimations.
            </p>
          </CardContent>
        </Card>
      )}

      {!error && grouped.length === 0 && withoutDates.length === 0 && (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <Calendar className="mx-auto size-12 text-muted-foreground/50 mb-4" />
            <p data-testid="text-empty">
              {search.trim()
                ? "No earnings found matching your search."
                : "No earnings dates available for your holdings."}
            </p>
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {grouped.map(([date, items]) => (
          <div key={date} data-testid={`group-${date}`}>
            <div className={`sticky top-0 z-10 px-4 py-2.5 rounded-t-lg border ${getDateGroupStyle(date)} backdrop-blur-sm`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-muted-foreground" />
                  <span className="font-semibold text-sm" data-testid={`text-date-header-${date}`}>{formatDateHeader(date)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground font-mono">{formatRelativeDate(date)}</span>
                  {getStatusBadge(date)}
                </div>
              </div>
            </div>
            <Card className="rounded-t-none border-t-0">
              <CardContent className="p-0">
                <div className="divide-y">
                  {items.map((item) => (
                    <div key={item.ticker} className="flex items-center justify-between px-4 py-3 hover:bg-muted/50 transition-colors" data-testid={`row-earning-${item.ticker}`}>
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="min-w-0">
                          <p className="font-medium text-sm truncate" data-testid={`text-company-${item.ticker}`}>{item.companyName}</p>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            <span className="text-xs font-mono text-muted-foreground" data-testid={`text-ticker-${item.ticker}`}>{item.ticker}</span>
                            <span className="text-xs text-muted-foreground">•</span>
                            <span className="text-xs text-muted-foreground">{item.portfolioName}</span>
                            {item.source === "watchlist" && (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0">Watchlist</Badge>
                            )}
                            {item.dataSource === "NSE" && (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20">NSE</Badge>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-6 shrink-0">
                        {item.previousEps != null && (
                          <div className="text-right hidden md:block">
                            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Prev EPS</p>
                            <p className="text-sm font-mono font-medium" data-testid={`text-eps-${item.ticker}`}>
                              {item.currency === "INR" ? "₹" : item.currency === "USD" ? "$" : ""}{item.previousEps.toFixed(2)}
                            </p>
                          </div>
                        )}
                        {item.estimateEps != null && (
                          <div className="text-right hidden lg:block">
                            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Est EPS</p>
                            <p className="text-sm font-mono font-medium text-blue-600 dark:text-blue-400" data-testid={`text-est-eps-${item.ticker}`}>
                              {item.currency === "INR" ? "₹" : item.currency === "USD" ? "$" : ""}{item.estimateEps.toFixed(2)}
                            </p>
                          </div>
                        )}
                        <div className="text-right min-w-[80px]">
                          <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Days</p>
                          <p className="text-sm font-mono font-semibold" data-testid={`text-days-${item.ticker}`}>
                            {formatRelativeDate(item.earningsDate!)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        ))}

        {withoutDates.length > 0 && (
          <div data-testid="group-no-date">
            <div className="sticky top-0 z-10 px-4 py-2.5 rounded-t-lg border bg-muted/30 border-border backdrop-blur-sm">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-muted-foreground" />
                <span className="font-semibold text-sm text-muted-foreground">Date Not Available</span>
                <Badge variant="outline" className="text-xs">{withoutDates.length} stocks</Badge>
              </div>
            </div>
            <Card className="rounded-t-none border-t-0">
              <CardContent className="p-0">
                <div className="divide-y">
                  {withoutDates.map((item) => (
                    <div key={item.ticker} className="flex items-center justify-between px-4 py-3 hover:bg-muted/50 transition-colors" data-testid={`row-earning-${item.ticker}`}>
                      <div className="min-w-0">
                        <p className="font-medium text-sm truncate" data-testid={`text-company-${item.ticker}`}>{item.companyName}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-xs font-mono text-muted-foreground" data-testid={`text-ticker-${item.ticker}`}>{item.ticker}</span>
                          <span className="text-xs text-muted-foreground">•</span>
                          <span className="text-xs text-muted-foreground">{item.portfolioName}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-4">
                        {item.previousEps != null && (
                          <div className="text-right hidden md:block">
                            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Prev EPS</p>
                            <p className="text-sm font-mono font-medium" data-testid={`text-eps-${item.ticker}`}>
                              {item.currency === "INR" ? "₹" : item.currency === "USD" ? "$" : ""}{item.previousEps.toFixed(2)}
                            </p>
                          </div>
                        )}
                        <Badge variant="outline" className="text-xs text-muted-foreground">
                          No date
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
