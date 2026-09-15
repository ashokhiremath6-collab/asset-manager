import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { TrendingUp, TrendingDown, AlertCircle, BarChart3, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { ValuationStatus } from "@/components/ValuationStatus";

interface SectorData {
  name: string;
  ticker: string;
  index: string;
  dayChange: number | null;
  weekChange: number | null;
  price: number | null;
  quoteObservedAt?: string | null;
  quoteSource?: string | null;
}

const STATIC_SECTORS: SectorData[] = [
  { name: "Banking", ticker: "BANKBEES.NS", index: "BANKNIFTY", dayChange: null, weekChange: null, price: null },
  { name: "IT", ticker: "ITBEES.NS", index: "NIFTYIT", dayChange: null, weekChange: null, price: null },
  { name: "Pharma", ticker: "CIPLA.NS", index: "NIFTYPHARMA", dayChange: null, weekChange: null, price: null },
  { name: "Auto", ticker: "MARUTI.NS", index: "NIFTYAUTO", dayChange: null, weekChange: null, price: null },
  { name: "FMCG", ticker: "ITC.NS", index: "NIFTYFMCG", dayChange: null, weekChange: null, price: null },
  { name: "Energy", ticker: "RELIANCE.NS", index: "NIFTYENERGY", dayChange: null, weekChange: null, price: null },
  { name: "Metals", ticker: "TATASTEEL.NS", index: "NIFTYMETAL", dayChange: null, weekChange: null, price: null },
  { name: "Realty", ticker: "DLF.NS", index: "NIFTYREALTY", dayChange: null, weekChange: null, price: null },
  { name: "Infrastructure", ticker: "INFRABEES.NS", index: "INFRABEES", dayChange: null, weekChange: null, price: null },
  { name: "Financial Services", ticker: "ICICIBANK.NS", index: "FINNIFTY", dayChange: null, weekChange: null, price: null },
  { name: "Media", ticker: "ZEEL.NS", index: "NIFTYMEDIA", dayChange: null, weekChange: null, price: null },
  { name: "Telecom", ticker: "BHARTIARTL.NS", index: "NIFTYTEL", dayChange: null, weekChange: null, price: null },
  { name: "Healthcare", ticker: "SUNPHARMA.NS", index: "NIFTYHEALTHCARE", dayChange: null, weekChange: null, price: null },
  { name: "Chemicals", ticker: "PIDILITIND.NS", index: "CHEMICALS", dayChange: null, weekChange: null, price: null },
  { name: "Consumer Durables", ticker: "TITAN.NS", index: "NIFTYCD", dayChange: null, weekChange: null, price: null },
  { name: "Capital Goods", ticker: "LT.NS", index: "NIFTYCG", dayChange: null, weekChange: null, price: null },
];

function getChangeColor(change: number | null): string {
  if (change === null) return "bg-muted";
  if (change >= 3) return "bg-green-700";
  if (change >= 1) return "bg-green-600";
  if (change > 0) return "bg-green-500";
  if (change <= -3) return "bg-red-700";
  if (change <= -1) return "bg-red-600";
  if (change < 0) return "bg-red-500";
  return "bg-muted";
}

function getChangeTextColor(change: number | null): string {
  if (change === null) return "text-muted-foreground";
  if (change > 0) return "text-emerald-100";
  if (change < 0) return "text-red-100";
  return "text-muted-foreground";
}

function formatChange(change: number | null): string {
  if (change === null) return "N/A";
  const sign = change > 0 ? "+" : "";
  return `${sign}${change.toFixed(2)}%`;
}

function normalizeSectorDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? value : null;
}

export default function SectorHeatmap() {
  const [view, setView] = useState<"day" | "week">("day");
  const [selectedSector, setSelectedSector] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ["sector-heatmap"],
    queryFn: api.getSectorHeatmap,
    staleTime: 2 * 60 * 1000,
    retry: 1,
  });

  const sectors: SectorData[] = data?.sectors || (isError ? STATIC_SECTORS : []);
  const holdingsBySector: Record<string, any[]> = data?.holdingsBySector || {};
  const isStaticReference = isError && !data;
  const hasDatedMarketData = !isStaticReference && sectors.some((s) => s.dayChange !== null && !!s.quoteObservedAt);

  const sectorsUp = sectors.filter((s) => {
    const val = view === "day" ? s.dayChange : s.weekChange;
    return val !== null && val > 0;
  }).length;

  const sectorsDown = sectors.filter((s) => {
    const val = view === "day" ? s.dayChange : s.weekChange;
    return val !== null && val < 0;
  }).length;

  const sortedByChange = [...sectors]
    .filter((s) => (view === "day" ? s.dayChange : s.weekChange) !== null)
    .sort((a, b) => {
      const aVal = view === "day" ? a.dayChange! : a.weekChange!;
      const bVal = view === "day" ? b.dayChange! : b.weekChange!;
      return bVal - aVal;
    });

  const bestSector = sortedByChange[0] || null;
  const worstSector = sortedByChange[sortedByChange.length - 1] || null;

  const matchingHoldings = selectedSector
    ? Object.entries(holdingsBySector)
        .filter(([key]) => key.toLowerCase().includes(selectedSector.toLowerCase()) || selectedSector.toLowerCase().includes(key.toLowerCase()))
        .flatMap(([_, holdings]) => holdings)
    : [];

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300" data-testid="sector-heatmap-loading">
        <div>
          <Skeleton className="h-9 w-64 mb-2" />
          <Skeleton className="h-5 w-80" />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24 w-full rounded-lg" />)}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 gap-3">
          {[...Array(16)].map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-lg" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500" data-testid="sector-heatmap-page">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-sector-heatmap-title">Sector Heatmap</h2>
          <p className="text-muted-foreground">Market sector performance overview</p>
          <p className="text-xs text-muted-foreground mt-1">
             {isStaticReference ? (
               <><span className="font-medium text-foreground/70">Reference only:</span> sector names and representative tickers are shown, but no market observations are available.</>
             ) : hasDatedMarketData ? (
               <><span className="font-medium text-foreground/70">Source:</span> Sector % changes from representative NSE sector ETF prices via <span className="font-medium">Yahoo Finance</span>. Prices are cached for 5 minutes; intraday data may lag by 15–20 minutes.</>
             ) : (
               <><span className="font-medium text-foreground/70">Unavailable:</span> provider observation dates are missing, so sector changes are not treated as current.</>
             )}
          </p>
        </div>
        <div className="flex items-center gap-3">
           {!hasDatedMarketData && (
            <Badge variant="outline" className="gap-1 text-yellow-600 border-yellow-600/30" data-testid="badge-data-unavailable">
              <AlertCircle className="size-3" />
               {isStaticReference ? "Reference only" : "Data unavailable"}
            </Badge>
          )}
          <Tabs value={view} onValueChange={(v) => setView(v as "day" | "week")} data-testid="tabs-view-toggle">
            <TabsList>
              <TabsTrigger value="day" data-testid="tab-day-change">Day Change</TabsTrigger>
              <TabsTrigger value="week" data-testid="tab-week-change">Week Change</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>

      <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
        <Card data-testid="card-sectors-up">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Sectors Up</CardTitle>
            <TrendingUp className="h-4 w-4 text-emerald-700 font-semibold" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-700 font-semibold" data-testid="text-sectors-up">{sectorsUp}</div>
          </CardContent>
        </Card>

        <Card data-testid="card-sectors-down">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Sectors Down</CardTitle>
            <TrendingDown className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600 dark:text-red-400" data-testid="text-sectors-down">{sectorsDown}</div>
          </CardContent>
        </Card>

        <Card data-testid="card-best-performing">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Best Performing</CardTitle>
            <ArrowUpRight className="h-4 w-4 text-emerald-700 font-semibold" />
          </CardHeader>
          <CardContent>
            {bestSector ? (
              <>
                <div className="text-lg font-bold" data-testid="text-best-sector-name">{bestSector.name}</div>
                <p className="text-sm font-mono text-emerald-700 dark:text-emerald-700 font-semibold" data-testid="text-best-sector-change">
                  {formatChange(view === "day" ? bestSector.dayChange : bestSector.weekChange)}
                </p>
              </>
            ) : (
              <div className="text-sm text-muted-foreground">—</div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="card-worst-performing">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Worst Performing</CardTitle>
            <ArrowDownRight className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            {worstSector ? (
              <>
                <div className="text-lg font-bold" data-testid="text-worst-sector-name">{worstSector.name}</div>
                <p className="text-sm font-mono text-red-600 dark:text-red-400" data-testid="text-worst-sector-change">
                  {formatChange(view === "day" ? worstSector.dayChange : worstSector.weekChange)}
                </p>
              </>
            ) : (
              <div className="text-sm text-muted-foreground">—</div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3" data-testid="sector-heatmap-grid">
        {sectors.map((sector) => {
          const change = view === "day" ? sector.dayChange : sector.weekChange;
          const otherChange = view === "day" ? sector.weekChange : sector.dayChange;
          const bgColor = getChangeColor(change);
          const textColor = getChangeTextColor(change);

          return (
            <div
              key={sector.name}
              data-testid={`sector-tile-${sector.name.toLowerCase().replace(/\s+/g, "-")}`}
              className={`${bgColor} rounded-lg p-4 cursor-pointer transition-all hover:scale-[1.02] hover:shadow-lg border border-white/10`}
              onClick={() => setSelectedSector(sector.name)}
            >
              <div className="flex flex-col h-full min-h-[100px] justify-between">
                <div>
                  <h3 className={`text-sm font-bold ${change !== null ? "text-white" : "text-foreground"}`} data-testid={`text-sector-name-${sector.name.toLowerCase().replace(/\s+/g, "-")}`}>
                    {sector.name}
                  </h3>
                  <p className={`text-xs mt-0.5 ${change !== null ? "text-white/70" : "text-muted-foreground"}`}>
                    {sector.index}
                  </p>
                </div>
                <div className="mt-3">
                  <div className={`text-xl font-bold font-mono ${textColor}`} data-testid={`text-sector-change-${sector.name.toLowerCase().replace(/\s+/g, "-")}`}>
                    {formatChange(change)}
                  </div>
                  {otherChange !== null && (
                    <p className={`text-xs font-mono mt-0.5 ${change !== null ? "text-white/60" : "text-muted-foreground"}`} data-testid={`text-sector-other-change-${sector.name.toLowerCase().replace(/\s+/g, "-")}`}>
                      {view === "day" ? "1W" : "1D"}: {formatChange(otherChange)}
                    </p>
                  )}
                  {!isStaticReference && (change !== null || sector.price !== null) && (
                    <ValuationStatus
                      source="market-close"
                      asOfDate={normalizeSectorDate(sector.quoteObservedAt)}
                      stale={normalizeSectorDate(sector.quoteObservedAt)
                        ? Date.now() - Date.parse(normalizeSectorDate(sector.quoteObservedAt)!) > 3 * 24 * 60 * 60 * 1000
                        : false}
                      compact
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Dialog open={selectedSector !== null} onOpenChange={(open) => { if (!open) setSelectedSector(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle data-testid="text-sector-dialog-title">
              <div className="flex items-center gap-2">
                <BarChart3 className="size-5" />
                {selectedSector} — Your Holdings
              </div>
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3" data-testid="sector-holdings-list">
            {matchingHoldings.length > 0 ? (
              matchingHoldings.map((h, i) => (
                <div key={i} className="flex items-center justify-between py-2 border-b border-border last:border-0" data-testid={`sector-holding-${i}`}>
                  <div>
                    <p className="text-sm font-medium">{h.companyName}</p>
                    {h.ticker && <p className="text-xs text-muted-foreground font-mono">{h.ticker}</p>}
                  </div>
                  <div className="text-right">
                    {h.currentValue != null && (
                      <p className="text-sm font-mono font-medium">₹{Number(h.currentValue).toLocaleString("en-IN")}</p>
                    )}
                    {h.quantity != null && (
                      <p className="text-xs text-muted-foreground">{h.quantity} shares</p>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-8">
                <p className="text-sm text-muted-foreground">No holdings found in this sector</p>
                <p className="text-xs text-muted-foreground mt-1">Holdings are matched based on sector classification from your portfolio snapshots</p>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
