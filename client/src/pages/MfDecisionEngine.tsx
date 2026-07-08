import { useState, useMemo, Fragment } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Brain,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  MinusCircle,
  ArrowDownCircle,
  ArrowUpCircle,
  Eye,
  Loader2,
  BarChart3,
  Shield,
  Zap,
  Activity,
  Globe,
  ArrowRightLeft,
  Camera,
  Trash2,
  GitCompareArrows,
  Calendar,
  ChevronDown,
  ChevronRight,
  LineChart,
  Play,
  Plus,
  PieChart,
  History,
  UserCheck,
  Users,
} from "lucide-react";

interface FundScore {
  companyId: string;
  fundName: string;
  schemeCode: string;
  portfolioName: string;
  entityName: string | null;
  category: string | null;
  benchmark: string | null;
  currentValue: number | null;
  investedValue: number | null;
  unrealisedGain: number | null;
  unrealisedGainPct: number | null;
  return1y: number | null;
  return3y: number | null;
  return5y: number | null;
  alpha3y: number | null;
  alpha5y: number | null;
  consistency: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  maxDrawdown: number | null;
  stdDeviation: number | null;
  expenseRatio: number | null;
  aum: number | null;
  fundAge: string | null;
  correlationWithPortfolio: number | null;
  scoreReturns: number;
  scoreSortino: number;
  scoreSharpe: number;
  scoreDrawdown: number;
  scoreDiversification: number;
  scoreCost: number;
  scoreAUM: number;
  scoreFundAge: number;
  scoreConcentration: number;
  scoreSectorConcentration: number;
  scoreCapConcentration: number;
  compositeScore: number;
  decision: "SELL" | "REDUCE" | "HOLD_WATCH" | "HOLD_ACCUMULATE" | "BUY";
  decisionLabel: string;
  decisionReason: string;
  fundManager: string | null;
  managerSince: string | null;
  managerHistory: { id: string; managerName: string; startDate: string | null; endDate: string | null; isCurrent: boolean; source: string }[];
}

interface MarketRegime {
  regime: string;
  label: string;
  description: string;
  niftyReturn1m: number | null;
  niftyReturn3m: number | null;
  niftyReturn6m: number | null;
  niftyReturn1y: number | null;
  volatilityRegime: string;
}

interface PortfolioAnalytics {
  marketCapDistribution: { category: string; pct: number; value: number; count: number }[];
  sectorAllocation: { sector: string; pct: number }[];
  expenseRatioSummary: {
    weightedAvg: number | null;
    min: number | null;
    max: number | null;
    fundExpenseRatios: { fundName: string; expenseRatio: number | null; weight: number }[];
  };
}

interface EngineResult {
  marketRegime: MarketRegime;
  funds: FundScore[];
  sellFunds: FundScore[];
  reduceFunds: FundScore[];
  holdWatchFunds: FundScore[];
  holdAccumulateFunds: FundScore[];
  buyFunds: FundScore[];
  portfolioSummary: {
    totalCurrentValue: number;
    totalInvestedValue: number;
    totalUnrealisedGain: number;
    avgCompositeScore: number;
    avgSharpe: number | null;
    avgSortino: number | null;
    fundCount: number;
    weightedReturn1y: number | null;
    weightedReturn3y: number | null;
    weightedReturn5y: number | null;
  };
  portfolioAnalytics?: PortfolioAnalytics;
  benchmarkReturns: { return1y: number | null; return3y: number | null; return5y: number | null; label: string };
  skippedFunds: number;
  skippedFundNames: string[];
  deduplicatedFundNames: string[];
  generatedAt: string;
}

interface TopMarketResult {
  funds: FundScore[];
  benchmarkReturns: { return1y: number | null; return3y: number | null; return5y: number | null; label: string };
  marketRegime: MarketRegime;
  skippedFunds: number;
  skippedFundNames: string[];
  generatedAt: string;
}

const fmtINR = (v: number | null) => {
  if (v == null) return "--";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(v);
};

const fmtPct = (v: number | null, decimals = 2) => {
  if (v == null) return "--";
  if (v > 9999) return ">9999%";
  if (v < -9999) return "<-9999%";
  return `${v >= 0 ? "+" : ""}${v.toFixed(decimals)}%`;
};

const fmtNum = (v: number | null, decimals = 2) => {
  if (v == null) return "--";
  return v.toFixed(decimals);
};

const fmtLacs = (v: number | null) => {
  if (v == null) return "--";
  return (v / 100000).toFixed(2) + "L";
};
const fmtLakhs = fmtLacs;

const fmtAum = (v: number | null) => {
  if (v == null) return null;
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;
};

const decisionColors: Record<string, string> = {
  SELL: "bg-red-600/25 text-red-500 border-red-500/60 font-bold",
  REDUCE: "bg-red-100/90 text-red-800 border-red-300 font-bold",
  HOLD_WATCH: "bg-yellow-400/90 text-black border-yellow-500 font-bold",
  HOLD_ACCUMULATE: "bg-blue-600/25 text-blue-400 border-blue-500/60 font-bold",
  BUY: "bg-emerald-600/25 text-emerald-700 border-emerald-500/60 font-bold",
};

const regimeColors: Record<string, string> = {
  BULL_EARLY: "bg-green-500/15 text-emerald-700 font-semibold border-green-500/30",
  BULL_MID: "bg-green-500/15 text-emerald-700 font-semibold border-green-500/30",
  LATE_CYCLE: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  RANGE_BOUND: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  CORRECTING: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  BEAR: "bg-red-500/15 text-red-400 border-red-500/30",
};

const regimeIcons: Record<string, typeof TrendingUp> = {
  BULL_EARLY: TrendingUp,
  BULL_MID: TrendingUp,
  LATE_CYCLE: AlertTriangle,
  RANGE_BOUND: Activity,
  CORRECTING: TrendingDown,
  BEAR: TrendingDown,
};

function ScoreBar({ score, label }: { score: number; label: string }) {
  const pct = (score / 5) * 100;
  const color = score >= 4.0 ? "bg-green-500" : score >= 3.4 ? "bg-blue-500" : score >= 3.0 ? "bg-yellow-500" : score >= 2.6 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono font-medium">{score.toFixed(1)}</span>
      </div>
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

type ManagerRecord = { id: string; managerName: string; startDate: string | null; endDate: string | null; isCurrent: boolean; source: string };

function FundManagerHistoryDialog({ fund, open, onClose }: {
  fund: { fundName: string; fundManager: string | null; managerSince: string | null; managerHistory?: ManagerRecord[] };
  open: boolean;
  onClose: () => void;
}) {
  const history = fund.managerHistory ?? [];
  const hasHistory = history.length > 0;

  const formatYear = (d: string | null) => d ? d.substring(0, 4) : "?";
  const tenure = (start: string | null, end: string | null, isCurrent: boolean) => {
    const s = start ? parseInt(start.substring(0, 4)) : null;
    const e = isCurrent ? new Date().getFullYear() : (end ? parseInt(end.substring(0, 4)) : null);
    if (s && e) return `${e - s} yr${e - s !== 1 ? "s" : ""}`;
    return null;
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Users className="size-4 text-blue-400" />
            Fund Manager History
          </DialogTitle>
          <p className="text-xs text-muted-foreground truncate" title={fund.fundName}>{fund.fundName}</p>
        </DialogHeader>

        {!hasHistory && fund.fundManager && (
          <div className="space-y-3">
            <div className="flex items-start gap-3 p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10">
              <UserCheck className="size-4 text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-emerald-400">{fund.fundManager}</p>
                {fund.managerSince && <p className="text-xs text-muted-foreground">Managing since {fund.managerSince}</p>}
                <Badge variant="outline" className="text-[10px] mt-1 border-emerald-500/40 text-emerald-400">Current Manager</Badge>
              </div>
            </div>
            <div className="rounded-md bg-muted/30 border border-border/50 p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground/70 mb-1">No historical records stored yet</p>
              <p>To populate full manager history, open this fund's dossier and click "Fetch Fund Details". Historical data is sourced from Groww.</p>
            </div>
          </div>
        )}

        {!hasHistory && !fund.fundManager && (
          <div className="rounded-md bg-muted/30 border border-border/50 p-4 text-xs text-muted-foreground text-center">
            No manager data available. Run "Fetch Fund Details" from the fund dossier.
          </div>
        )}

        {hasHistory && (
          <div className="space-y-2">
            {[...history].sort((a, b) => {
              if (a.isCurrent) return -1;
              if (b.isCurrent) return 1;
              const aY = a.endDate ? parseInt(a.endDate.substring(0, 4)) : 0;
              const bY = b.endDate ? parseInt(b.endDate.substring(0, 4)) : 0;
              return bY - aY;
            }).map((m) => {
              const t = tenure(m.startDate, m.endDate, m.isCurrent);
              return (
                <div key={m.id} className={`flex items-start gap-3 p-3 rounded-lg border ${m.isCurrent ? "border-emerald-500/40 bg-emerald-500/10" : "border-border/50 bg-muted/20"}`}>
                  <div className={`mt-1 size-2 rounded-full shrink-0 ${m.isCurrent ? "bg-emerald-400" : "bg-muted-foreground/40"}`} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-sm font-medium ${m.isCurrent ? "text-emerald-400" : "text-foreground/80"}`}>{m.managerName}</span>
                      {m.isCurrent && <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-400">Current</Badge>}
                      {m.source === "groww" && <Badge variant="outline" className="text-[10px]">Groww</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {formatYear(m.startDate)} – {m.isCurrent ? "Present" : formatYear(m.endDate)}
                      {t && <span className="ml-2 opacity-60">({t})</span>}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function FundHoldingsPanel({ schemeCode, fundName, managerHistory }: { schemeCode: string; fundName: string; managerHistory?: ManagerRecord[] }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["/api/mf-decision-engine/holdings", schemeCode, fundName],
    queryFn: () => api.getMfDecisionHoldings(schemeCode, fundName),
    staleTime: 6 * 60 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-4 px-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading underlying holdings...
      </div>
    );
  }

  if (error || !data || data.error) {
    return (
      <div className="py-3 px-6 text-xs text-muted-foreground">
        Holdings data not available for this fund
      </div>
    );
  }

  const allHoldings = data.holdings || [];

  return (
    <div className="px-6 py-3 bg-muted/20 border-t" data-testid={`holdings-panel-${schemeCode}`}>
      <div className="flex items-center gap-4 mb-2">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Underlying Holdings</span>
        {data.portfolioDate && (
          <span className="text-xs text-muted-foreground">as of {data.portfolioDate}</span>
        )}
        <div className="flex gap-3 text-xs text-muted-foreground ml-auto">
          <span>Equity: {data.equityPct?.toFixed(2)}%</span>
          {data.debtPct > 0 && <span>Debt: {data.debtPct?.toFixed(2)}%</span>}
          <span>{data.totalHoldings} stocks</span>
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-1">
        {allHoldings.map((h: any, i: number) => (
          <div key={i} className="flex items-center justify-between text-xs py-0.5" data-testid={`holding-stock-${i}`}>
            <span className="truncate mr-2 text-foreground" title={h.companyName} data-testid={`text-stock-name-${i}`}>{h.companyName}</span>
            <span className="font-mono text-muted-foreground shrink-0" data-testid={`text-stock-pct-${i}`}>{h.corpusPct.toFixed(2)}%</span>
          </div>
        ))}
      </div>
      {data.topSectors && data.topSectors.length > 0 && (
        <div className="mt-2 pt-2 border-t border-border/50">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Top Sectors</span>
          <div className="flex flex-wrap gap-2 mt-1">
            {data.topSectors.slice(0, 6).map((s: any, i: number) => (
              <Badge key={i} variant="outline" className="text-xs font-mono">{s.sector} {s.pct.toFixed(2)}%</Badge>
            ))}
          </div>
        </div>
      )}
      {managerHistory && managerHistory.length > 0 && (
        <div className="mt-2 pt-2 border-t border-border/50">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Fund Manager History</span>
          <div className="flex flex-wrap gap-2 mt-1.5">
            {managerHistory.map((m) => (
              <div key={m.id} className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded-md border ${m.isCurrent ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400" : "border-border/50 bg-muted/30 text-muted-foreground"}`}>
                <span className="font-medium">{m.managerName}</span>
                <span className="opacity-60">
                  {m.startDate ? m.startDate.substring(0, 4) : "?"}
                  {" – "}
                  {m.isCurrent ? "present" : (m.endDate ? m.endDate.substring(0, 4) : "?")}
                </span>
                {m.isCurrent && <span className="text-[10px] bg-emerald-500/20 text-emerald-400 px-1 rounded">Current</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FundTable({ funds, decision, label }: { funds: FundScore[]; decision: string; label: string }) {
  const [expandedFund, setExpandedFund] = useState<string | null>(null);
  const [historyFund, setHistoryFund] = useState<FundScore | null>(null);

  if (funds.length === 0) return null;

  const DecisionIcon = decision === "BUY" ? ArrowUpCircle : decision === "SELL" ? ArrowDownCircle : decision === "HOLD_ACCUMULATE" ? CheckCircle2 : decision === "HOLD_WATCH" ? Eye : decision === "REDUCE" ? MinusCircle : MinusCircle;
  const badgeClass = decisionColors[decision] || "";

  return (
    <Card data-testid={`decision-table-${decision.toLowerCase()}`}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <DecisionIcon className="size-5" />
          <Badge variant="outline" className={badgeClass}>{label}</Badge>
          <span className="text-muted-foreground text-sm font-normal">({funds.length} fund{funds.length !== 1 ? "s" : ""})</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="relative w-full overflow-auto max-h-[75vh]">
          <table className="w-full caption-bottom text-sm">
            <thead className="sticky top-0 z-10 bg-background [&_tr]:border-b shadow-[0_1px_3px_rgba(0,0,0,0.1)]">
              <TableRow>
                <TableHead className="w-6 bg-background"></TableHead>
                <TableHead className="min-w-[200px] bg-background">Fund</TableHead>
                <TableHead className="text-right bg-background">Value</TableHead>
                <TableHead className="text-right bg-background">Gain (Inv.)</TableHead>
                <TableHead className="text-right bg-background">3Y α</TableHead>
                <TableHead className="text-right bg-background">5Y α</TableHead>
                <TableHead className="text-right bg-background">1Y</TableHead>
                <TableHead className="text-right bg-background">3Y</TableHead>
                <TableHead className="text-right bg-background">Sortino</TableHead>
                <TableHead className="text-right bg-background">Sharpe</TableHead>
                <TableHead className="text-right bg-background">Max DD</TableHead>
                <TableHead className="text-right bg-background">ER</TableHead>
                <TableHead className="text-right text-xs bg-background">AUM<br/>Score</TableHead>
                <TableHead className="text-right text-xs bg-background">Age<br/>Score</TableHead>
                <TableHead className="text-right text-xs bg-background">Pos.<br/>Score</TableHead>
                <TableHead className="text-right text-xs bg-background">Sector<br/>Score</TableHead>
                <TableHead className="text-right text-xs bg-background">Cap<br/>Score</TableHead>
                <TableHead className="text-right bg-background">Score</TableHead>
              </TableRow>
            </thead>
            <TableBody>
              {funds.map((fund) => {
                const isExpanded = expandedFund === fund.schemeCode;
                return (
                  <Fragment key={fund.schemeCode}>
                    <TableRow
                      data-testid={`fund-row-${fund.schemeCode}`}
                      className="cursor-pointer hover:bg-muted/40 transition-colors"
                      onClick={() => setExpandedFund(isExpanded ? null : fund.schemeCode)}
                    >
                      <TableCell className="px-2">
                        {isExpanded ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
                      </TableCell>
                      <TableCell>
                        <div>
                          <p className="font-medium text-sm truncate max-w-[250px]" title={fund.fundName}>{fund.fundName}</p>
                          <p className="text-xs text-muted-foreground">
                            {fund.portfolioName}{fund.entityName ? ` · ${fund.entityName}` : ""}
                            {fund.category ? ` · ${fund.category}` : ""}
                            {fund.aum ? ` · AUM ${fmtAum(fund.aum)}` : ""}
                          </p>
                          {fund.fundManager && (
                            <div className="flex items-center gap-1 mt-0.5">
                              <p className="text-[11px] text-blue-400/80 truncate max-w-[210px]">
                                {fund.fundManager}{fund.managerSince ? ` · since ${fund.managerSince}` : ""}
                              </p>
                              <button
                                onClick={(e) => { e.stopPropagation(); setHistoryFund(fund); }}
                                title="Fund Manager History"
                                className="shrink-0 text-blue-400/60 hover:text-blue-400 transition-colors"
                                data-testid={`btn-manager-history-${fund.schemeCode}`}
                              >
                                <History className="size-3" />
                              </button>
                            </div>
                          )}
                          {!fund.fundManager && (
                            <button
                              onClick={(e) => { e.stopPropagation(); setHistoryFund(fund); }}
                              title="Fund Manager History"
                              className="mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground/50 hover:text-muted-foreground transition-colors"
                              data-testid={`btn-manager-history-${fund.schemeCode}`}
                            >
                              <History className="size-3" /> Manager History
                            </button>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">{fmtINR(fund.currentValue)}</TableCell>
                      <TableCell className={`text-right font-mono text-sm ${(fund.unrealisedGainPct ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                        {fmtPct(fund.unrealisedGainPct)}
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm ${(fund.alpha3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                        {fmtPct(fund.alpha3y)}
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm ${(fund.alpha5y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                        {fmtPct(fund.alpha5y)}
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm ${(fund.return1y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                        {fmtPct(fund.return1y)}
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm ${(fund.return3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                        {fmtPct(fund.return3y)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sortinoRatio)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sharpeRatio)}</TableCell>
                      <TableCell className="text-right font-mono text-sm text-red-400">{fmtPct(fund.maxDrawdown)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        <span className={`${(fund.expenseRatio ?? 0) <= 0.5 ? "text-emerald-700 font-semibold" : (fund.expenseRatio ?? 0) <= 1.0 ? "" : "text-red-400"}`}>
                          {fund.expenseRatio != null ? `${fund.expenseRatio.toFixed(2)}%` : "--"}
                        </span>
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm ${fund.scoreAUM >= 4 ? "text-emerald-700 font-semibold" : fund.scoreAUM <= 2 ? "text-red-400" : ""}`}>
                        {fund.scoreAUM.toFixed(1)}
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm ${fund.scoreFundAge >= 4 ? "text-emerald-700 font-semibold" : fund.scoreFundAge <= 2 ? "text-red-400" : ""}`}>
                        {fund.scoreFundAge.toFixed(1)}
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm ${fund.scoreConcentration >= 4 ? "text-emerald-700 font-semibold" : fund.scoreConcentration <= 2 ? "text-red-400" : ""}`}>
                        {fund.scoreConcentration.toFixed(1)}
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm ${fund.scoreSectorConcentration >= 4 ? "text-emerald-700 font-semibold" : fund.scoreSectorConcentration <= 2.5 ? "text-red-400" : ""}`}>
                        {fund.scoreSectorConcentration.toFixed(1)}
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm ${fund.scoreCapConcentration >= 4 ? "text-emerald-700 font-semibold" : fund.scoreCapConcentration <= 2.5 ? "text-red-400" : ""}`}>
                        {fund.scoreCapConcentration.toFixed(1)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge variant="outline" className={`font-mono ${decisionColors[fund.decision]}`}>
                          {fund.compositeScore.toFixed(2)}
                        </Badge>
                      </TableCell>
                    </TableRow>
                    {isExpanded && (
                      <TableRow key={`${fund.schemeCode}-holdings`}>
                        <TableCell colSpan={18} className="p-0">
                          <FundHoldingsPanel schemeCode={fund.schemeCode} fundName={fund.fundName} managerHistory={fund.managerHistory} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
              <TableRow className="bg-muted/30 border-t-2 font-semibold">
                <TableCell />
                <TableCell className="text-sm">Total ({funds.length} funds)</TableCell>
                <TableCell className="text-right font-mono text-sm">{fmtINR(funds.reduce((s, f) => s + (f.currentValue ?? 0), 0))}</TableCell>
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell className="text-right font-mono text-sm">
                  Avg {(funds.reduce((s, f) => s + f.compositeScore, 0) / funds.length).toFixed(2)}
                </TableCell>
              </TableRow>
            </TableBody>
          </table>
        </div>
        <div className="p-4 border-t space-y-2">
          {funds.map((fund) => (
            <div key={fund.schemeCode} className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{fund.fundName.split(" ").slice(0, 4).join(" ")}:</span>{" "}
              {fund.decisionReason}
            </div>
          ))}
        </div>
      </CardContent>
      {historyFund && (
        <FundManagerHistoryDialog fund={historyFund} open={!!historyFund} onClose={() => setHistoryFund(null)} />
      )}
    </Card>
  );
}

interface MergedFund extends FundScore {
  source: "portfolio" | "market";
}

function CompareTable({ portfolioFunds, marketFunds, benchmarkReturns, portfolioReturns }: {
  portfolioFunds: FundScore[];
  marketFunds: FundScore[];
  benchmarkReturns: { return1y: number | null; return3y: number | null; return5y: number | null; label: string } | null;
  portfolioReturns?: { return1y: number | null; return3y: number | null; return5y: number | null } | null;
}) {
  const [expandedCompareFund, setExpandedCompareFund] = useState<string | null>(null);
  const [historyCompareFund, setHistoryCompareFund] = useState<MergedFund | null>(null);
  const computedPortfolioReturns = useMemo(() => {
    if (portfolioReturns?.return1y != null) return portfolioReturns;
    const calc = (key: 'return1y' | 'return3y' | 'return5y') => {
      let wSum = 0, wTotal = 0;
      for (const f of portfolioFunds) {
        const r = f[key], v = f.currentValue ?? 0;
        if (r != null && v > 0) { wSum += r * v; wTotal += v; }
      }
      return wTotal > 0 ? Math.round((wSum / wTotal) * 100) / 100 : null;
    };
    return { return1y: calc('return1y'), return3y: calc('return3y'), return5y: calc('return5y') };
  }, [portfolioFunds, portfolioReturns]);
  const merged = useMemo(() => {
    const portfolioSchemes = new Set(portfolioFunds.map(f => f.schemeCode));
    const tagged: MergedFund[] = [
      ...portfolioFunds.map(f => ({ ...f, source: "portfolio" as const })),
      ...marketFunds
        .filter(f => !portfolioSchemes.has(f.schemeCode))
        .map(f => ({ ...f, source: "market" as const })),
    ];
    tagged.sort((a, b) => b.compositeScore - a.compositeScore);
    return tagged;
  }, [portfolioFunds, marketFunds]);

  const portfolioCount = merged.filter(f => f.source === "portfolio").length;
  const marketCount = merged.filter(f => f.source === "market").length;
  const portfolioAvg = portfolioFunds.length > 0
    ? portfolioFunds.reduce((sum, f) => sum + f.compositeScore, 0) / portfolioFunds.length
    : 0;
  const marketAvg = marketFunds.length > 0
    ? marketFunds.reduce((sum, f) => sum + f.compositeScore, 0) / marketFunds.length
    : 0;

  const switchCandidates = portfolioFunds.filter(f => f.decision === "SELL" || f.decision === "REDUCE");
  const upgradeCandidates = merged.filter(f => f.source === "market" && (f.decision === "BUY" || f.decision === "HOLD_ACCUMULATE"));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-4 text-center">
            <p className="text-xs text-muted-foreground">Your Funds</p>
            <p className="text-xl font-bold">{portfolioCount}</p>
            <p className="text-xs font-mono text-muted-foreground">Avg {portfolioAvg.toFixed(2)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <p className="text-xs text-muted-foreground">Market Alternatives</p>
            <p className="text-xl font-bold">{marketCount}</p>
            <p className="text-xs font-mono text-muted-foreground">Avg {marketAvg.toFixed(2)}</p>
          </CardContent>
        </Card>
        <Card className={switchCandidates.length > 0 ? "border-red-500/30" : ""}>
          <CardContent className="p-4 text-center">
            <p className="text-xs text-muted-foreground">Sell/Reduce Candidates</p>
            <p className={`text-xl font-bold ${switchCandidates.length > 0 ? "text-red-400" : ""}`}>{switchCandidates.length}</p>
            {switchCandidates.length > 0 && (
              <p className="text-[10px] text-red-400 mt-0.5">{fmtINR(switchCandidates.reduce((s, f) => s + (f.currentValue ?? 0), 0))} deployed</p>
            )}
          </CardContent>
        </Card>
        <Card className={upgradeCandidates.length > 0 ? "border-green-500/30" : ""}>
          <CardContent className="p-4 text-center">
            <p className="text-xs text-muted-foreground">Upgrade Options</p>
            <p className={`text-xl font-bold ${upgradeCandidates.length > 0 ? "text-emerald-700 font-semibold" : ""}`}>{upgradeCandidates.length}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5">BUY/ADD rated market funds</p>
          </CardContent>
        </Card>
      </div>

      {benchmarkReturns && (
        <Card>
          <CardContent className="py-3 px-4">
            <div className="flex flex-col gap-2 text-xs">
              <div className="flex items-center gap-4">
                <span className="text-muted-foreground font-medium w-[140px]">Your Portfolio</span>
                <span className="text-muted-foreground">1Y: <span className={`font-mono font-semibold ${(computedPortfolioReturns.return1y ?? 0) >= 0 ? "text-emerald-700" : "text-red-500"}`}>{fmtPct(computedPortfolioReturns.return1y)}</span></span>
                <span className="text-muted-foreground">3Y CAGR: <span className={`font-mono font-semibold ${(computedPortfolioReturns.return3y ?? 0) >= 0 ? "text-emerald-700" : "text-red-500"}`}>{fmtPct(computedPortfolioReturns.return3y)}</span></span>
                <span className="text-muted-foreground">5Y CAGR: <span className={`font-mono font-semibold ${(computedPortfolioReturns.return5y ?? 0) >= 0 ? "text-emerald-700" : "text-red-500"}`}>{fmtPct(computedPortfolioReturns.return5y)}</span></span>
              </div>
              <div className="flex items-center gap-4">
                <span className="text-muted-foreground font-medium w-[140px]">Benchmark: {benchmarkReturns.label}</span>
                <span className="text-muted-foreground">1Y: <span className={`font-mono ${(benchmarkReturns.return1y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(benchmarkReturns.return1y)}</span></span>
                <span className="text-muted-foreground">3Y CAGR: <span className={`font-mono ${(benchmarkReturns.return3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(benchmarkReturns.return3y)}</span></span>
                <span className="text-muted-foreground">5Y CAGR: <span className={`font-mono ${(benchmarkReturns.return5y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(benchmarkReturns.return5y)}</span></span>
              </div>
              <div className="flex items-center gap-4 border-t border-muted/50 pt-2">
                <span className="text-muted-foreground font-medium w-[140px]">Alpha (Portfolio − BM)</span>
                {(() => {
                  const a1 = computedPortfolioReturns.return1y != null && benchmarkReturns.return1y != null ? Math.round((computedPortfolioReturns.return1y - benchmarkReturns.return1y) * 100) / 100 : null;
                  const a3 = computedPortfolioReturns.return3y != null && benchmarkReturns.return3y != null ? Math.round((computedPortfolioReturns.return3y - benchmarkReturns.return3y) * 100) / 100 : null;
                  const a5 = computedPortfolioReturns.return5y != null && benchmarkReturns.return5y != null ? Math.round((computedPortfolioReturns.return5y - benchmarkReturns.return5y) * 100) / 100 : null;
                  return (
                    <>
                      <span className="text-muted-foreground">1Y: <span className={`font-mono font-semibold ${(a1 ?? 0) >= 0 ? "text-emerald-700" : "text-red-500"}`}>{a1 != null ? (a1 >= 0 ? "+" : "") + a1.toFixed(2) + "%" : "—"}</span></span>
                      <span className="text-muted-foreground">3Y: <span className={`font-mono font-semibold ${(a3 ?? 0) >= 0 ? "text-emerald-700" : "text-red-500"}`}>{a3 != null ? (a3 >= 0 ? "+" : "") + a3.toFixed(2) + "%" : "—"}</span></span>
                      <span className="text-muted-foreground">5Y: <span className={`font-mono font-semibold ${(a5 ?? 0) >= 0 ? "text-emerald-700" : "text-red-500"}`}>{a5 != null ? (a5 >= 0 ? "+" : "") + a5.toFixed(2) + "%" : "—"}</span></span>
                    </>
                  );
                })()}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0">
          <div className="relative w-full overflow-auto max-h-[75vh]">
            <table className="w-full caption-bottom text-sm">
              <thead className="sticky top-0 z-10 bg-background [&_tr]:border-b shadow-[0_1px_3px_rgba(0,0,0,0.1)]">
                <TableRow>
                  <TableHead className="w-8 text-center bg-background">#</TableHead>
                  <TableHead className="w-12 bg-background"></TableHead>
                  <TableHead className="min-w-[200px] bg-background">Fund</TableHead>
                  <TableHead className="text-right bg-background">Value (₹L)</TableHead>
                  <TableHead className="text-right bg-background">3Y α</TableHead>
                  <TableHead className="text-right bg-background">5Y α</TableHead>
                  <TableHead className="text-right bg-background">1Y</TableHead>
                  <TableHead className="text-right bg-background">3Y</TableHead>
                  <TableHead className="text-right bg-background">5Y</TableHead>
                  <TableHead className="text-right bg-background">Sortino</TableHead>
                  <TableHead className="text-right bg-background">Sharpe</TableHead>
                  <TableHead className="text-right bg-background">Max DD</TableHead>
                  <TableHead className="text-right text-xs bg-background">AUM<br/>Score</TableHead>
                  <TableHead className="text-right text-xs bg-background">Age<br/>Score</TableHead>
                  <TableHead className="text-right text-xs bg-background">Pos.<br/>Score</TableHead>
                  <TableHead className="text-right text-xs bg-background">Sector<br/>Score</TableHead>
                  <TableHead className="text-right text-xs bg-background">Cap<br/>Score</TableHead>
                  <TableHead className="text-right bg-background">Score</TableHead>
                  <TableHead className="text-right bg-background">Decision</TableHead>
                </TableRow>
              </thead>
              <TableBody>
                {merged.map((fund, idx) => {
                  const isPortfolio = fund.source === "portfolio";
                  const isWeak = isPortfolio && (fund.decision === "SELL" || fund.decision === "REDUCE");
                  const isUpgrade = !isPortfolio && (fund.decision === "BUY" || fund.decision === "HOLD_ACCUMULATE");
                  const compareKey = `${fund.source}-${fund.schemeCode}`;
                  const isExpanded = expandedCompareFund === compareKey;
                  return (
                    <Fragment key={compareKey}>
                      <TableRow
                        className={`cursor-pointer hover:bg-muted/40 transition-colors ${isPortfolio ? "bg-primary/[0.03]" : ""} ${isWeak ? "bg-red-500/[0.04]" : ""} ${isUpgrade ? "bg-green-500/[0.03]" : ""}`}
                        data-testid={`compare-row-${fund.source}-${fund.schemeCode}`}
                        onClick={() => setExpandedCompareFund(isExpanded ? null : compareKey)}
                      >
                        <TableCell className="text-center text-muted-foreground font-mono text-sm">{idx + 1}</TableCell>
                        <TableCell className="text-center px-1">
                          {isPortfolio ? (
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0.5 bg-primary/15 text-primary border-primary/40 font-semibold">YOURS</Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0.5 bg-muted/60 text-muted-foreground border-muted-foreground/30 font-medium">MKT</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            {isExpanded ? <ChevronDown className="size-3.5 text-muted-foreground shrink-0" /> : <ChevronRight className="size-3.5 text-muted-foreground shrink-0" />}
                            <div>
                              <p className={`font-semibold text-[13px] truncate max-w-[240px] ${isWeak ? "text-red-400" : "text-foreground"}`} title={fund.fundName}>{fund.fundName}</p>
                              <p className="text-[11px] text-muted-foreground">
                                {isPortfolio && fund.entityName ? <span className="font-medium">{fund.entityName}</span> : null}
                                {isPortfolio && fund.entityName && (fund.category || fund.aum) ? " · " : ""}
                                {fund.category || ""}{fund.aum ? ` · AUM ${fmtAum(fund.aum)}` : ""}
                              </p>
                              {fund.fundManager && (
                                <div className="flex items-center gap-1">
                                  <p className="text-[10px] text-blue-400/80 truncate max-w-[210px]">
                                    {fund.fundManager}{fund.managerSince ? ` · since ${fund.managerSince}` : ""}
                                  </p>
                                  <button onClick={(e) => { e.stopPropagation(); setHistoryCompareFund(fund); }} title="Fund Manager History" className="shrink-0 text-blue-400/60 hover:text-blue-400 transition-colors">
                                    <History className="size-3" />
                                  </button>
                                </div>
                              )}
                              {!fund.fundManager && (
                                <button onClick={(e) => { e.stopPropagation(); setHistoryCompareFund(fund); }} title="Fund Manager History" className="flex items-center gap-1 text-[10px] text-muted-foreground/50 hover:text-muted-foreground transition-colors">
                                  <History className="size-3" /> Manager History
                                </button>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-[13px] text-foreground">
                          {isPortfolio ? fmtLacs(fund.currentValue) : ""}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-[13px] font-medium ${(fund.alpha3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"}`}>
                          {fmtPct(fund.alpha3y)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-[13px] font-medium ${(fund.alpha5y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"}`}>
                          {fmtPct(fund.alpha5y)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-[13px] ${(fund.return1y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"}`}>
                          {fmtPct(fund.return1y)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-[13px] ${(fund.return3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"}`}>
                          {fmtPct(fund.return3y)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-[13px] ${(fund.return5y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"}`}>
                          {fmtPct(fund.return5y)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-[13px] text-foreground">{fmtNum(fund.sortinoRatio)}</TableCell>
                        <TableCell className="text-right font-mono text-[13px] text-foreground">{fmtNum(fund.sharpeRatio)}</TableCell>
                        <TableCell className="text-right font-mono text-[13px] text-red-400 font-medium">{fmtPct(fund.maxDrawdown)}</TableCell>
                        <TableCell className={`text-right font-mono text-[13px] ${fund.scoreAUM >= 4 ? "text-emerald-700 font-semibold" : fund.scoreAUM <= 2 ? "text-red-400" : ""}`}>
                          {fund.scoreAUM.toFixed(1)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-[13px] ${fund.scoreFundAge >= 4 ? "text-emerald-700 font-semibold" : fund.scoreFundAge <= 2 ? "text-red-400" : ""}`}>
                          {fund.scoreFundAge.toFixed(1)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-[13px] ${fund.scoreConcentration >= 4 ? "text-emerald-700 font-semibold" : fund.scoreConcentration <= 2 ? "text-red-400" : ""}`}>
                          {fund.scoreConcentration.toFixed(1)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-[13px] ${fund.scoreSectorConcentration >= 4 ? "text-emerald-700 font-semibold" : fund.scoreSectorConcentration <= 2.5 ? "text-red-400" : ""}`}>
                          {fund.scoreSectorConcentration.toFixed(1)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-[13px] ${fund.scoreCapConcentration >= 4 ? "text-emerald-700 font-semibold" : fund.scoreCapConcentration <= 2.5 ? "text-red-400" : ""}`}>
                          {fund.scoreCapConcentration.toFixed(1)}
                        </TableCell>
                        <TableCell className="text-right">
                          <span className={`font-mono text-[14px] font-bold ${fund.compositeScore >= 4.0 ? "text-emerald-700 font-semibold" : fund.compositeScore >= 3.4 ? "text-blue-400" : fund.compositeScore >= 3.0 ? "text-yellow-400" : fund.compositeScore >= 2.6 ? "text-amber-400" : "text-red-400"}`}>
                            {fund.compositeScore.toFixed(2)}
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge variant="outline" className={`text-xs px-2 py-0.5 font-semibold ${decisionColors[fund.decision]}`}>
                            {fund.decisionLabel}
                          </Badge>
                        </TableCell>
                      </TableRow>
                      {isExpanded && (
                        <TableRow>
                          <TableCell colSpan={19} className="p-0">
                            <FundHoldingsPanel schemeCode={fund.schemeCode} fundName={fund.fundName} managerHistory={fund.managerHistory} />
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              {(() => {
                const portfolioTotal = merged.filter(f => f.source === "portfolio").reduce((s, f) => s + (f.currentValue ?? 0), 0);
                return (
                  <TableRow className="bg-muted/40 border-t-2 font-semibold">
                    <TableCell />
                    <TableCell />
                    <TableCell className="text-sm">Total (Your Funds)</TableCell>
                    <TableCell className="text-right font-mono text-[13px] font-bold">{fmtLacs(portfolioTotal)}</TableCell>
                    <TableCell colSpan={14} />
                  </TableRow>
                );
              })()}
              </TableBody>
            </table>
          </div>
        </CardContent>
      </Card>

      {(switchCandidates.length > 0 || upgradeCandidates.length > 0) && (
        <Card className="border-primary/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <ArrowRightLeft className="size-4 text-primary" />
              Switch Recommendations
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {switchCandidates.length > 0 && (
              <div>
                <p className="text-xs font-medium text-red-400 mb-1.5">Consider Exiting ({switchCandidates.length} fund{switchCandidates.length !== 1 ? "s" : ""})</p>
                {switchCandidates.map(fund => (
                  <div key={fund.schemeCode} className="text-xs text-muted-foreground mb-1 pl-3 border-l-2 border-red-500/30">
                    <span className="font-medium text-foreground">{fund.fundName.split(" ").slice(0, 5).join(" ")}</span>{" "}
                    — Score {fund.compositeScore.toFixed(2)}, {fund.currentValue ? `${fmtINR(fund.currentValue)} deployed` : ""}.{" "}
                    {fund.decisionReason}
                  </div>
                ))}
              </div>
            )}
            {upgradeCandidates.length > 0 && (
              <div>
                <p className="text-xs font-medium text-emerald-700 font-semibold mb-1.5">Consider Switching To ({upgradeCandidates.length} fund{upgradeCandidates.length !== 1 ? "s" : ""})</p>
                {upgradeCandidates.slice(0, 8).map(fund => (
                  <div key={fund.schemeCode} className="text-xs text-muted-foreground mb-1 pl-3 border-l-2 border-green-500/30">
                    <span className="font-medium text-foreground">{fund.fundName.split(" ").slice(0, 5).join(" ")}</span>{" "}
                    — Score {fund.compositeScore.toFixed(2)}.{" "}
                    {fund.decisionReason}
                  </div>
                ))}
                {upgradeCandidates.length > 8 && (
                  <p className="text-[10px] text-muted-foreground pl-3">+ {upgradeCandidates.length - 8} more upgrade options in table above</p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {historyCompareFund && (
        <FundManagerHistoryDialog fund={historyCompareFund} open={!!historyCompareFund} onClose={() => setHistoryCompareFund(null)} />
      )}
    </div>
  );
}

export default function MfDecisionEngine() {
  const [result, setResult] = useState<EngineResult | null>(null);
  const [topMarketResult, setTopMarketResult] = useState<TopMarketResult | null>(null);
  const [activeTab, setActiveTab] = useState("compare");
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [snapshotName, setSnapshotName] = useState(
    `Portfolio Review — ${new Date().toLocaleDateString("en-IN", { month: "short", year: "numeric" })}`
  );
  const [snapshotNotes, setSnapshotNotes] = useState("");
  const [compareIds, setCompareIds] = useState<[string, string] | null>(null);
  const [expandedSnapshotId, setExpandedSnapshotId] = useState<string | null>(null);
  const [expandedTopMarketFund, setExpandedTopMarketFund] = useState<string | null>(null);
  const [historyPageFund, setHistoryPageFund] = useState<FundScore | null>(null);
  const [methodologyOpen, setMethodologyOpen] = useState(false);
  const queryClient = useQueryClient();

  const runEngine = useMutation({
    mutationFn: () => api.runMfDecisionEngine(),
    onSuccess: (data: EngineResult) => setResult(data),
  });

  const runTopMarket = useMutation({
    mutationFn: () => api.runMfDecisionEngineTopMarket(),
    onSuccess: (data: TopMarketResult) => setTopMarketResult(data),
  });

  const runBoth = useMutation({
    mutationFn: async () => {
      const [portfolioRes, marketRes] = await Promise.allSettled([
        api.runMfDecisionEngine(),
        api.runMfDecisionEngineTopMarket(),
      ]);
      const portfolio = portfolioRes.status === "fulfilled" ? portfolioRes.value : null;
      const market = marketRes.status === "fulfilled" ? marketRes.value : null;
      if (!portfolio && !market) {
        const portfolioErr = portfolioRes.status === "rejected" ? (portfolioRes.reason as Error)?.message : null;
        const marketErr = marketRes.status === "rejected" ? (marketRes.reason as Error)?.message : null;
        const parts: string[] = [];
        if (portfolioErr) parts.push(`Portfolio: ${portfolioErr}`);
        if (marketErr) parts.push(`Market: ${marketErr}`);
        throw new Error(parts.length > 0 ? parts.join(" | ") : "Both portfolio and market analysis failed.");
      }
      return { portfolio, market };
    },
    onSuccess: ({ portfolio, market }) => {
      if (portfolio) setResult(portfolio as EngineResult);
      if (market) setTopMarketResult(market as TopMarketResult);
    },
  });

  const snapshotsQuery = useQuery({
    queryKey: ["mf-snapshots"],
    queryFn: () => api.getMfSnapshots(),
    enabled: activeTab === "snapshots",
  });

  const saveSnapshot = useMutation({
    mutationFn: (data: { name: string; snapshotDate: string; notes: string; funds: any[] }) =>
      api.createMfSnapshot(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mf-snapshots"] });
      setShowSaveForm(false);
      setSnapshotName(`Portfolio Review — ${new Date().toLocaleDateString("en-IN", { month: "short", year: "numeric" })}`);
      setSnapshotNotes("");
    },
  });

  const deleteSnapshot = useMutation({
    mutationFn: (id: string) => api.deleteMfSnapshot(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["mf-snapshots"] }),
  });

  const compareQuery = useQuery({
    queryKey: ["mf-snapshots-compare", compareIds],
    queryFn: () => compareIds ? api.compareMfSnapshots(compareIds[0], compareIds[1]) : null,
    enabled: !!compareIds && !!compareIds[0] && !!compareIds[1] && compareIds[0] !== compareIds[1],
  });

  const snapshotDetailQuery = useQuery({
    queryKey: ["mf-snapshot-detail", expandedSnapshotId],
    queryFn: () => expandedSnapshotId ? api.getMfSnapshot(expandedSnapshotId) : null,
    enabled: !!expandedSnapshotId,
  });

  const handleSaveSnapshot = () => {
    if (!result || !snapshotName.trim()) return;
    const funds = result.funds.map(f => ({
      fundName: f.fundName,
      schemeCode: f.schemeCode,
      category: f.category,
      entityName: f.entityName,
      currentValue: f.currentValue,
      investedValue: f.investedValue,
      return1y: f.return1y,
      return3y: f.return3y,
      return5y: f.return5y,
      alpha3y: f.alpha3y,
      alpha5y: f.alpha5y,
      sortinoRatio: f.sortinoRatio,
      sharpeRatio: f.sharpeRatio,
      maxDrawdown: f.maxDrawdown,
      compositeScore: f.compositeScore,
      decision: f.decision,
      decisionLabel: f.decisionLabel,
      decisionReason: f.decisionReason,
    }));
    saveSnapshot.mutate({
      name: snapshotName.trim(),
      snapshotDate: new Date().toISOString().split("T")[0],
      notes: snapshotNotes.trim(),
      funds,
    });
  };

  const isAnyPending = runEngine.isPending || runTopMarket.isPending || runBoth.isPending;

  return (
    <div className="space-y-4 animate-in fade-in duration-300" data-testid="mf-decision-engine-page">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Brain className="size-6 text-primary" />
            MF Decision Engine
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Benchmark-relative alpha scoring with risk-adjusted composite model. Compare your portfolio vs top market funds.
          </p>
          <p className="text-xs text-muted-foreground/60 mt-1">
            <span className="font-medium text-muted-foreground/80">Source:</span> NAV history and fund returns from <span className="font-medium">AMFI / mfapi.in</span>; fund details and category rankings from <span className="font-medium">Groww API</span>; benchmark index returns from <span className="font-medium">Yahoo Finance</span> (Nifty 500 TRI). Data is refreshed periodically and may lag by 1–2 business days.
          </p>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <div className="flex items-center justify-between gap-4">
          <TabsList>
            <TabsTrigger value="compare" className="gap-1.5" data-testid="tab-compare">
              <ArrowRightLeft className="size-3.5" />
              Compare & Switch
            </TabsTrigger>
            <TabsTrigger value="portfolio" className="gap-1.5" data-testid="tab-portfolio">
              <Zap className="size-3.5" />
              Portfolio Analysis
            </TabsTrigger>
            <TabsTrigger value="market" className="gap-1.5" data-testid="tab-market">
              <Globe className="size-3.5" />
              Top 20 Market
            </TabsTrigger>
            <TabsTrigger value="snapshots" className="gap-1.5" data-testid="tab-snapshots">
              <Camera className="size-3.5" />
              Snapshots
            </TabsTrigger>
            <TabsTrigger value="tracker" className="gap-1.5" data-testid="tab-tracker">
              <LineChart className="size-3.5" />
              Performance Tracker
            </TabsTrigger>
          </TabsList>
          <div className="flex items-center gap-2">
            {activeTab === "compare" && (
              <Button
                onClick={() => runBoth.mutate()}
                disabled={isAnyPending}
                size="lg"
                data-testid="button-run-compare"
              >
                {runBoth.isPending ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Analysing Both...
                  </>
                ) : (
                  <>
                    <ArrowRightLeft className="mr-2 size-4" />
                    Run Compare & Switch
                  </>
                )}
              </Button>
            )}
            {activeTab === "portfolio" && (
              <Button
                onClick={() => runEngine.mutate()}
                disabled={isAnyPending}
                data-testid="button-run-engine"
              >
                {runEngine.isPending ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Analysing...
                  </>
                ) : (
                  <>
                    <Zap className="mr-2 size-4" />
                    Run Portfolio Analysis
                  </>
                )}
              </Button>
            )}
            {activeTab === "market" && (
              <Button
                onClick={() => runTopMarket.mutate()}
                disabled={isAnyPending}
                variant="outline"
                data-testid="button-run-top-market"
              >
                {runTopMarket.isPending ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Analysing...
                  </>
                ) : (
                  <>
                    <Globe className="mr-2 size-4" />
                    Discover Top Funds
                  </>
                )}
              </Button>
            )}
            {activeTab === "portfolio" && result && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setActiveTab("snapshots");
                  setShowSaveForm(true);
                }}
                data-testid="button-save-snapshot"
              >
                <Camera className="mr-1.5 size-3.5" />
                Save Snapshot
              </Button>
            )}
          </div>
        </div>

        <TabsContent value="compare" className="mt-4 space-y-4">
          {runBoth.isPending && (
            <Card>
              <CardContent className="py-16 text-center space-y-4">
                <Loader2 className="size-10 mx-auto text-primary animate-spin" />
                <div>
                  <p className="font-medium">Running Compare & Switch Analysis</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    Scoring your portfolio funds and fetching top 20 market funds simultaneously.
                    Fetching NAV data from mfapi.in — this may take 2–5 minutes on slow days.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {runBoth.isError && (
            <Card className="border-red-500/30">
              <CardContent className="py-8 text-center space-y-2">
                <AlertTriangle className="size-8 mx-auto text-red-400" />
                <p className="text-sm text-red-400">{(runBoth.error as any)?.message || "Compare analysis failed."}</p>
              </CardContent>
            </Card>
          )}

          {result && topMarketResult && !runBoth.isPending && (
            <CompareTable
              portfolioFunds={result.funds}
              marketFunds={topMarketResult.funds}
              benchmarkReturns={result.benchmarkReturns || topMarketResult.benchmarkReturns}
              portfolioReturns={result.portfolioSummary ? { return1y: result.portfolioSummary.weightedReturn1y, return3y: result.portfolioSummary.weightedReturn3y, return5y: result.portfolioSummary.weightedReturn5y } : null}
            />
          )}

          {result && !topMarketResult && !runBoth.isPending && (
            <Card className="border-amber-500/30">
              <CardContent className="py-6 text-center space-y-2">
                <AlertTriangle className="size-6 mx-auto text-amber-400" />
                <p className="text-sm text-amber-400">Portfolio analysis succeeded but market fund fetch failed. Click "Run Compare & Switch" to retry.</p>
              </CardContent>
            </Card>
          )}

          {!result && topMarketResult && !runBoth.isPending && (
            <Card className="border-amber-500/30">
              <CardContent className="py-6 text-center space-y-2">
                <AlertTriangle className="size-6 mx-auto text-amber-400" />
                <p className="text-sm text-amber-400">Market analysis succeeded but portfolio analysis failed. Click "Run Compare & Switch" to retry.</p>
              </CardContent>
            </Card>
          )}

          {(!result || !topMarketResult) && !runBoth.isPending && !runBoth.isError && (
            <Card>
              <CardContent className="py-20 text-center space-y-4">
                <ArrowRightLeft className="size-12 mx-auto text-muted-foreground/30" />
                <div>
                  <p className="font-medium text-lg">Compare Your Portfolio vs Market's Best</p>
                  <p className="text-sm text-muted-foreground mt-2 max-w-lg mx-auto">
                    Runs both your portfolio analysis and top 20 market fund discovery simultaneously.
                    See all funds ranked in one table — identify underperformers to sell and top market
                    alternatives to switch into.
                  </p>
                </div>
                <Button
                  onClick={() => runBoth.mutate()}
                  size="lg"
                  className="mt-4"
                  data-testid="button-run-compare-cta"
                >
                  <ArrowRightLeft className="mr-2 size-4" />
                  Run Compare & Switch
                </Button>
              </CardContent>
            </Card>
          )}

          {result && topMarketResult && (
            <p className="text-[10px] text-muted-foreground text-center">
              Analysis generated at {new Date(result.generatedAt).toLocaleString()}. Not investment advice.
            </p>
          )}
        </TabsContent>

        <TabsContent value="portfolio" className="mt-4 space-y-4">
          {runEngine.isPending && (
            <Card>
              <CardContent className="py-16 text-center space-y-4">
                <Loader2 className="size-10 mx-auto text-primary animate-spin" />
                <div>
                  <p className="font-medium">Running Decision Engine</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    Fetching NAV histories, computing benchmark-relative alpha, rolling consistency, risk metrics, correlations, and scoring each fund.
                    This may take 30-60 seconds.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {runEngine.isError && (
            <Card className="border-red-500/30">
              <CardContent className="py-8 text-center space-y-2">
                <AlertTriangle className="size-8 mx-auto text-red-400" />
                <p className="text-sm text-red-400">{(runEngine.error as any)?.message || "Analysis failed. Please try again."}</p>
              </CardContent>
            </Card>
          )}

          {result && !runEngine.isPending && (
            <>
              <Card data-testid="market-regime-card">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Activity className="size-4" />
                    Market Regime
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex flex-wrap items-center gap-4">
                    <Badge variant="outline" className={`text-sm px-3 py-1 ${regimeColors[result.marketRegime.regime] || ""}`}>
                      {(() => { const Icon = regimeIcons[result.marketRegime.regime] || Activity; return <Icon className="size-4 mr-1.5 inline" />; })()}
                      {result.marketRegime.label}
                    </Badge>
                    <p className="text-sm text-muted-foreground flex-1">{result.marketRegime.description}</p>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-4">
                    <div className="text-center p-2 bg-muted/30 rounded">
                      <p className="text-xs text-muted-foreground">1M Return</p>
                      <p className={`text-sm font-mono font-medium ${(result.marketRegime.niftyReturn1m ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                        {fmtPct(result.marketRegime.niftyReturn1m)}
                      </p>
                    </div>
                    <div className="text-center p-2 bg-muted/30 rounded">
                      <p className="text-xs text-muted-foreground">3M Return</p>
                      <p className={`text-sm font-mono font-medium ${(result.marketRegime.niftyReturn3m ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                        {fmtPct(result.marketRegime.niftyReturn3m)}
                      </p>
                    </div>
                    <div className="text-center p-2 bg-muted/30 rounded">
                      <p className="text-xs text-muted-foreground">6M Return</p>
                      <p className={`text-sm font-mono font-medium ${(result.marketRegime.niftyReturn6m ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                        {fmtPct(result.marketRegime.niftyReturn6m)}
                      </p>
                    </div>
                    <div className="text-center p-2 bg-muted/30 rounded">
                      <p className="text-xs text-muted-foreground">1Y Return</p>
                      <p className={`text-sm font-mono font-medium ${(result.marketRegime.niftyReturn1y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                        {fmtPct(result.marketRegime.niftyReturn1y)}
                      </p>
                    </div>
                    <div className="text-center p-2 bg-muted/30 rounded">
                      <p className="text-xs text-muted-foreground">Volatility</p>
                      <p className="text-sm font-mono font-medium">{result.marketRegime.volatilityRegime}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3" data-testid="portfolio-summary">
                <Card>
                  <CardContent className="p-4 text-center">
                    <p className="text-xs text-muted-foreground">Funds Analysed</p>
                    <p className="text-xl font-bold">{result.portfolioSummary.fundCount}</p>
                    {((result.deduplicatedFundNames?.length ?? 0) > 0 || (result.skippedFundNames?.length ?? 0) > 0) && (
                      <div className="text-[10px] mt-1 space-y-0.5">
                        {(result.deduplicatedFundNames?.length ?? 0) > 0 && (
                          <p className="text-muted-foreground" title={result.deduplicatedFundNames.join(", ")}>
                            {result.deduplicatedFundNames.length} merged (cross-entity)
                          </p>
                        )}
                        {(result.skippedFundNames?.length ?? 0) > 0 && (
                          <p className="text-amber-400 cursor-help" title={result.skippedFundNames.join("\n")}>
                            {result.skippedFundNames.length} skipped (no scheme)
                          </p>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4 text-center">
                    <p className="text-xs text-muted-foreground">Current Value</p>
                    <p className="text-lg font-bold font-mono">{fmtINR(result.portfolioSummary.totalCurrentValue)}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4 text-center">
                    <p className="text-xs text-muted-foreground">Unrealised Gain</p>
                    <p className={`text-lg font-bold font-mono ${result.portfolioSummary.totalUnrealisedGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                      {fmtINR(result.portfolioSummary.totalUnrealisedGain)}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4 text-center">
                    <p className="text-xs text-muted-foreground">Avg Score</p>
                    <p className="text-xl font-bold font-mono">{result.portfolioSummary.avgCompositeScore.toFixed(2)}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4 text-center">
                    <p className="text-xs text-muted-foreground">Avg Sharpe</p>
                    <p className="text-xl font-bold font-mono">{fmtNum(result.portfolioSummary.avgSharpe)}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4 text-center">
                    <p className="text-xs text-muted-foreground">Avg Sortino</p>
                    <p className="text-xl font-bold font-mono">{fmtNum(result.portfolioSummary.avgSortino)}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4 text-center">
                    <p className="text-xs text-muted-foreground mb-2">Decision Split</p>
                    <div className="flex items-center justify-center gap-1.5 flex-wrap">
                      {result.buyFunds.length > 0 && <Badge variant="outline" className={`text-xs px-2 py-0.5 ${decisionColors.BUY}`}>{result.buyFunds.length} Buy</Badge>}
                      {result.holdAccumulateFunds.length > 0 && <Badge variant="outline" className={`text-xs px-2 py-0.5 ${decisionColors.HOLD_ACCUMULATE}`}>{result.holdAccumulateFunds.length} Acc</Badge>}
                      {result.holdWatchFunds.length > 0 && <Badge variant="outline" className={`text-xs px-2 py-0.5 ${decisionColors.HOLD_WATCH}`}>{result.holdWatchFunds.length} Watch</Badge>}
                      {result.reduceFunds.length > 0 && <Badge variant="outline" className={`text-xs px-2 py-0.5 ${decisionColors.REDUCE}`}>{result.reduceFunds.length} Reduce</Badge>}
                      {result.sellFunds.length > 0 && <Badge variant="outline" className={`text-xs px-2 py-0.5 ${decisionColors.SELL}`}>{result.sellFunds.length} Sell</Badge>}
                    </div>
                  </CardContent>
                </Card>
              </div>

              {result.benchmarkReturns && result.portfolioSummary && (() => {
                const pr = result.portfolioSummary;
                const bm = result.benchmarkReturns;
                const calcWeighted = (key: 'return1y' | 'return3y' | 'return5y') => {
                  let wSum = 0, wTotal = 0;
                  for (const f of result.funds) {
                    const r = f[key], v = f.currentValue ?? 0;
                    if (r != null && v > 0) { wSum += r * v; wTotal += v; }
                  }
                  return wTotal > 0 ? Math.round((wSum / wTotal) * 100) / 100 : null;
                };
                const w1y = pr.weightedReturn1y ?? calcWeighted('return1y');
                const w3y = pr.weightedReturn3y ?? calcWeighted('return3y');
                const w5y = pr.weightedReturn5y ?? calcWeighted('return5y');
                const periods = [
                  { label: "1Y Return", pVal: w1y, bVal: bm.return1y },
                  { label: "3Y CAGR", pVal: w3y, bVal: bm.return3y },
                  { label: "5Y CAGR", pVal: w5y, bVal: bm.return5y },
                ];
                return (
                  <Card data-testid="portfolio-vs-benchmark">
                    <CardContent className="py-4 px-5">
                      <div className="flex items-center justify-between mb-4">
                        <h3 className="text-sm font-semibold flex items-center gap-2">
                          <TrendingUp className="size-4" />
                          Portfolio vs Benchmark
                        </h3>
                        <span className="text-xs text-muted-foreground">{bm.label}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-4">
                        {periods.map(({ label, pVal, bVal }) => {
                          const alpha = pVal != null && bVal != null ? Math.round((pVal - bVal) * 100) / 100 : null;
                          const beating = alpha != null && alpha >= 0;
                          return (
                            <div key={label} className="text-center">
                              <p className="text-xs text-muted-foreground mb-3 font-medium">{label}</p>
                              <div className="flex items-end justify-center gap-3 mb-2">
                                <div className="flex flex-col items-center">
                                  <span className={`text-lg font-bold font-mono ${(pVal ?? 0) >= 0 ? "text-emerald-700" : "text-red-500"}`}>
                                    {fmtPct(pVal)}
                                  </span>
                                  <span className="text-[10px] text-muted-foreground mt-1">Portfolio</span>
                                </div>
                                <div className="text-muted-foreground/40 text-xs mb-1">vs</div>
                                <div className="flex flex-col items-center">
                                  <span className={`text-lg font-bold font-mono ${(bVal ?? 0) >= 0 ? "text-blue-400" : "text-red-400"}`}>
                                    {fmtPct(bVal)}
                                  </span>
                                  <span className="text-[10px] text-muted-foreground mt-1">{bm.label}</span>
                                </div>
                              </div>
                              {alpha != null && (
                                <div className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-mono font-semibold ${beating ? "bg-emerald-500/10 text-emerald-700" : "bg-red-500/10 text-red-500"}`}>
                                  {beating ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
                                  {alpha >= 0 ? "+" : ""}{alpha.toFixed(2)}% alpha
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </CardContent>
                  </Card>
                );
              })()}
              {((result.skippedFundNames?.length ?? 0) > 0 || (result.deduplicatedFundNames?.length ?? 0) > 0) && (
                <Card>
                  <CardContent className="py-3 px-4">
                    <div className="flex items-start gap-4 text-[11px]">
                      {(result.deduplicatedFundNames?.length ?? 0) > 0 && (
                        <span className="text-muted-foreground">
                          <span className="font-medium">Merged (same scheme across entities):</span>{" "}
                          {result.deduplicatedFundNames.join(", ")}
                        </span>
                      )}
                      {(result.skippedFundNames?.length ?? 0) > 0 && (
                        <span className="text-amber-400/80">
                          <span className="font-medium">Not analysed (no AMFI scheme):</span>{" "}
                          {result.skippedFundNames.join(", ")}
                        </span>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )}

              {result.portfolioAnalytics && (
                <Card data-testid="portfolio-analytics">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base flex items-center gap-2">
                      <PieChart className="size-4" />
                      Portfolio Analytics
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                      <div>
                        <h4 className="text-sm font-semibold mb-3 text-muted-foreground uppercase tracking-wide">Market Cap Distribution</h4>
                        <div className="space-y-2">
                          {result.portfolioAnalytics.marketCapDistribution.map((mc) => (
                            <div key={mc.category} data-testid={`mcap-${mc.category}`}>
                              <div className="flex items-center justify-between text-xs mb-0.5">
                                <span className="font-medium">{mc.category} <span className="text-muted-foreground">({mc.count})</span></span>
                                <span className="font-mono">{mc.pct.toFixed(1)}%</span>
                              </div>
                              <div className="h-2 bg-muted/40 rounded-full overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-primary/70 transition-all"
                                  style={{ width: `${Math.min(mc.pct, 100)}%` }}
                                />
                              </div>
                              <p className="text-[10px] text-muted-foreground mt-0.5">{fmtLacs(mc.value)}</p>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div>
                        <h4 className="text-sm font-semibold mb-3 text-muted-foreground uppercase tracking-wide">Sector Allocation</h4>
                        {result.portfolioAnalytics.sectorAllocation.length > 0 ? (
                          <div className="space-y-1.5">
                            {result.portfolioAnalytics.sectorAllocation.map((s) => (
                              <div key={s.sector} className="flex items-center gap-2" data-testid={`sector-${s.sector}`}>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between text-xs mb-0.5">
                                    <span className="font-medium truncate max-w-[160px]" title={s.sector}>{s.sector}</span>
                                    <span className="font-mono ml-2 shrink-0">{s.pct.toFixed(1)}%</span>
                                  </div>
                                  <div className="h-1.5 bg-muted/40 rounded-full overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-blue-500/60 transition-all"
                                      style={{ width: `${Math.min(s.pct, 100)}%` }}
                                    />
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground italic">Sector data unavailable. Run the engine to fetch fund holdings.</p>
                        )}
                      </div>

                      <div>
                        <h4 className="text-sm font-semibold mb-3 text-muted-foreground uppercase tracking-wide">Expense Ratios</h4>
                        <div className="grid grid-cols-3 gap-2 mb-4">
                          <div className="text-center p-2 bg-muted/30 rounded">
                            <p className="text-[10px] text-muted-foreground">Wtd Avg</p>
                            <p className="text-sm font-bold font-mono">{result.portfolioAnalytics.expenseRatioSummary.weightedAvg != null ? `${result.portfolioAnalytics.expenseRatioSummary.weightedAvg.toFixed(2)}%` : "--"}</p>
                          </div>
                          <div className="text-center p-2 bg-muted/30 rounded">
                            <p className="text-[10px] text-muted-foreground">Min</p>
                            <p className="text-sm font-bold font-mono text-emerald-700 font-semibold">{result.portfolioAnalytics.expenseRatioSummary.min != null ? `${result.portfolioAnalytics.expenseRatioSummary.min.toFixed(2)}%` : "--"}</p>
                          </div>
                          <div className="text-center p-2 bg-muted/30 rounded">
                            <p className="text-[10px] text-muted-foreground">Max</p>
                            <p className="text-sm font-bold font-mono text-red-500">{result.portfolioAnalytics.expenseRatioSummary.max != null ? `${result.portfolioAnalytics.expenseRatioSummary.max.toFixed(2)}%` : "--"}</p>
                          </div>
                        </div>
                        <div className="space-y-1">
                          {result.portfolioAnalytics.expenseRatioSummary.fundExpenseRatios.map((f) => (
                            <div key={f.fundName} className="flex items-center justify-between text-xs" data-testid={`expense-${f.fundName}`}>
                              <span className="truncate max-w-[140px] text-muted-foreground" title={f.fundName}>{f.fundName}</span>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[10px] text-muted-foreground/70">{f.weight.toFixed(2)}%</span>
                                <span className={`font-mono font-medium ${(f.expenseRatio ?? 0) <= 0.5 ? "text-emerald-700 font-semibold" : (f.expenseRatio ?? 0) <= 1.0 ? "text-foreground" : "text-red-500"}`}>
                                  {f.expenseRatio != null ? `${f.expenseRatio.toFixed(2)}%` : "--"}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              <Card data-testid="score-distribution">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <BarChart3 className="size-4" />
                    Score Breakdown by Fund
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {result.funds.map((fund) => (
                      <div key={fund.schemeCode} className="flex items-start gap-4 p-3 rounded-lg bg-muted/20 hover:bg-muted/30 transition-colors" data-testid={`score-breakdown-${fund.schemeCode}`}>
                        <div className="min-w-[180px] max-w-[220px]">
                          <p className="text-sm font-medium truncate" title={fund.fundName}>{fund.fundName}</p>
                          <div className="flex items-center gap-1.5 mt-1">
                            <Badge variant="outline" className={`text-[10px] px-1.5 ${decisionColors[fund.decision]}`}>{fund.decisionLabel}</Badge>
                            <span className="text-xs font-mono text-muted-foreground">{fund.compositeScore.toFixed(2)}</span>
                          </div>
                          {fund.fundManager && (
                            <div className="flex items-center gap-1 mt-0.5">
                              <p className="text-[10px] text-blue-400/80 truncate max-w-[160px]">{fund.fundManager}{fund.managerSince ? ` · since ${fund.managerSince}` : ""}</p>
                              <button onClick={() => setHistoryPageFund(fund)} title="Fund Manager History" className="shrink-0 text-blue-400/60 hover:text-blue-400 transition-colors">
                                <History className="size-3" />
                              </button>
                            </div>
                          )}
                          {!fund.fundManager && (
                            <button onClick={() => setHistoryPageFund(fund)} title="Fund Manager History" className="mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground/50 hover:text-muted-foreground transition-colors">
                              <History className="size-3" /> Manager History
                            </button>
                          )}
                          {(fund.alpha3y !== null || fund.alpha5y !== null) && (
                            <p className="text-[10px] text-muted-foreground mt-0.5">
                              {fund.alpha3y !== null && <span className={fund.alpha3y >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}>{`3Yα ${fmtPct(fund.alpha3y)}`}</span>}
                              {fund.alpha3y !== null && fund.alpha5y !== null && " "}
                              {fund.alpha5y !== null && <span className={fund.alpha5y >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}>{`5Yα ${fmtPct(fund.alpha5y)}`}</span>}
                            </p>
                          )}
                        </div>
                        <div className="flex-1 grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-11 gap-2">
                          <ScoreBar score={fund.scoreReturns} label="Returns (22%)" />
                          <ScoreBar score={fund.scoreSortino} label="Sortino (18%)" />
                          <ScoreBar score={fund.scoreDrawdown} label="Drawdown (10%)" />
                          <ScoreBar score={fund.scoreSharpe} label="Sharpe (8%)" />
                          <ScoreBar score={fund.scoreDiversification} label="Diversif. (7%)" />
                          <ScoreBar score={fund.scoreCost} label="Cost (7%)" />
                          <ScoreBar score={fund.scoreConcentration} label="Position (6%)" />
                          <ScoreBar score={fund.scoreSectorConcentration} label="Sector (7%)" />
                          <ScoreBar score={fund.scoreCapConcentration} label="Cap (7%)" />
                          <ScoreBar score={fund.scoreAUM} label="AUM (4%)" />
                          <ScoreBar score={fund.scoreFundAge} label="Age (4%)" />
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card data-testid="methodology-panel">
                <CardHeader className="pb-2 cursor-pointer" onClick={() => setMethodologyOpen(!methodologyOpen)}>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Shield className="size-4" />
                    Scoring Methodology & Decision Framework
                    {methodologyOpen ? <ChevronDown className="size-4 ml-auto" /> : <ChevronRight className="size-4 ml-auto" />}
                  </CardTitle>
                </CardHeader>
                {methodologyOpen && (
                  <CardContent>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
                      <div>
                        <h4 className="text-sm font-semibold mb-2 text-primary">Composite Score (0–5)</h4>
                        <p className="text-muted-foreground mb-3">Each fund is scored across 11 factors, weighted to balance alpha generation, risk management, cost efficiency, and portfolio construction.</p>
                        <div className="space-y-1.5">
                          {[
                            { factor: "Returns", weight: "22%", desc: "5Y & 3Y alpha vs NIFTY 500 TRI, rolling consistency, absolute CAGR" },
                            { factor: "Sortino Ratio", weight: "18%", desc: "Downside risk-adjusted return (penalises only bad volatility)" },
                            { factor: "Max Drawdown", weight: "10%", desc: "Worst peak-to-trough decline — capital preservation" },
                            { factor: "Sharpe Ratio", weight: "8%", desc: "Total risk-adjusted return efficiency" },
                            { factor: "Sector Concentration", weight: "7%", desc: "Penalises funds adding to sector overexposure (top sector > 25% of portfolio)" },
                            { factor: "Cap Size Concentration", weight: "7%", desc: "Penalises cap-size tilt — rewards flexi/multi-cap, penalises >45% in one cap" },
                            { factor: "Diversification", weight: "7%", desc: "Avg correlation with other portfolio funds (lower = better)" },
                            { factor: "Cost Efficiency", weight: "7%", desc: "Expense ratio — ongoing fee drag on returns" },
                            { factor: "Position Size", weight: "6%", desc: "Fund weight vs ideal equal-weight — concentration penalty" },
                            { factor: "AUM Size", weight: "4%", desc: "Larger AUM = better liquidity, lower impact cost" },
                            { factor: "Fund Age", weight: "4%", desc: "Longer track record = more reliable assessment" },
                          ].map(({ factor, weight, desc }) => (
                            <div key={factor} className="flex items-start gap-2 py-1 border-b border-muted/30">
                              <span className="font-mono font-semibold text-primary w-10 shrink-0">{weight}</span>
                              <div>
                                <span className="font-medium">{factor}</span>
                                <span className="text-muted-foreground ml-1">— {desc}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold mb-2 text-primary">Decision Thresholds</h4>
                        <div className="space-y-2 mb-4">
                          {[
                            { decision: "BUY / ADD", threshold: "≥ 4.0", color: "text-emerald-700 font-semibold", desc: "Top-tier fund. Add to portfolio or increase allocation." },
                            { decision: "HOLD / ACCUMULATE", threshold: "3.4 – 3.99", color: "text-blue-500", desc: "Strong fund. Maintain position, consider SIP increases." },
                            { decision: "HOLD / WATCH", threshold: "3.0 – 3.39", color: "text-amber-500", desc: "Acceptable but not compelling. Monitor for improvement." },
                            { decision: "REDUCE", threshold: "2.6 – 2.99", color: "text-orange-500", desc: "Below-par. Trim position, redeploy to stronger funds." },
                            { decision: "SELL / REPLACE", threshold: "< 2.6", color: "text-red-500", desc: "Weak across factors. Exit and replace." },
                          ].map(({ decision, threshold, color, desc }) => (
                            <div key={decision} className="flex items-start gap-2 py-1">
                              <span className={`font-mono font-semibold w-20 shrink-0 ${color}`}>{threshold}</span>
                              <div>
                                <span className={`font-medium ${color}`}>{decision}</span>
                                <span className="text-muted-foreground ml-1">— {desc}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                        <h4 className="text-sm font-semibold mb-2 text-primary">Guardrails & Adjustments</h4>
                        <div className="space-y-1 text-muted-foreground">
                          <p>• <span className="text-foreground">Return floor:</span> Score capped at 3.0 if return score ≤ 2.0</p>
                          <p>• <span className="text-foreground">Risk-return:</span> Capped at 2.8 if Sortino &lt; 0.7 and weak returns</p>
                          <p>• <span className="text-foreground">Cost ceiling:</span> Capped at 3.2 if expense ratio &gt; 2.0%</p>
                          <p>• <span className="text-foreground">Concentration:</span> Capped at 3.4 if severely overweight</p>
                          <p>• <span className="text-foreground">Market regime:</span> Score adjusted ±0.15–0.25 based on NIFTY 500 trend, volatility, and fund category (aggressive funds penalised in bear/late-cycle)</p>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                )}
              </Card>

              <div className="space-y-4">
                <FundTable funds={result.buyFunds} decision="BUY" label="Buy / Add" />
                <FundTable funds={result.holdAccumulateFunds} decision="HOLD_ACCUMULATE" label="Hold / Accumulate" />
                <FundTable funds={result.holdWatchFunds} decision="HOLD_WATCH" label="Hold / Watch" />
                <FundTable funds={result.reduceFunds} decision="REDUCE" label="Reduce" />
                <FundTable funds={result.sellFunds} decision="SELL" label="Sell / Replace" />
              </div>

              <Card className="border-primary/30 bg-primary/[0.03]" data-testid="grand-total-card">
                <CardContent className="py-4 px-6">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-semibold">Grand Total</span>
                      <span className="text-xs text-muted-foreground">{result.funds.length} funds across all categories</span>
                    </div>
                    <div className="flex items-center gap-6">
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground">Total Value</p>
                        <p className="text-lg font-bold font-mono">{fmtINR(result.portfolioSummary.totalCurrentValue)}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground">Invested</p>
                        <p className="text-lg font-bold font-mono">{fmtINR(result.portfolioSummary.totalInvestedValue)}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground">Unrealised Gain</p>
                        <p className={`text-lg font-bold font-mono ${result.portfolioSummary.totalUnrealisedGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                          {fmtINR(result.portfolioSummary.totalUnrealisedGain)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground">Avg Score</p>
                        <p className="text-lg font-bold font-mono">{result.portfolioSummary.avgCompositeScore.toFixed(2)}</p>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Shield className="size-4" />
                    Scoring Methodology
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground space-y-2">
                  <p>
                    Each fund is scored on 6 dimensions: <strong>Returns (30%)</strong> — benchmark-relative alpha (40% 5Y + 30% 3Y + 20% consistency + 10% absolute CAGR),{" "}
                    <strong>Sortino (25%)</strong> for downside-adjusted returns, <strong>Sharpe (15%)</strong> for return efficiency,{" "}
                    <strong>Drawdown & Recovery (15%)</strong> for risk resilience, <strong>Diversification (10%)</strong> for portfolio correlation benefit,{" "}
                    and <strong>Cost (5%)</strong> for expense drag.
                  </p>
                  <p>
                    <strong>Guardrails:</strong> If Return Score {"\u2264"} 2.0, final score capped at 3.0 (prevents low-return funds from ranking high).
                    If Sortino {"<"} 0.7 AND Return Score {"<"} 3.0, capped at 2.8 (penalises weak risk-return).
                  </p>
                  <p>
                    Decisions: <strong>BUY / ADD</strong> (score {"\u2265"} 4.0), <strong>HOLD / ACCUMULATE</strong> (3.4–3.99),{" "}
                    <strong>HOLD / WATCH</strong> (3.0–3.39), <strong>REDUCE</strong> (2.6–2.99), <strong>SELL / REPLACE</strong> ({"<"} 2.6).
                  </p>
                  <p>
                    Alpha is computed vs <strong>Nifty 500 TRI</strong> (Motilal Oswal Nifty 500 Index Fund).
                    Consistency = rolling 12-month hit-rate vs benchmark. This model maximises <em>risk-adjusted returns</em>, not risk minimisation.
                  </p>
                  <p className="text-[10px] opacity-60 mt-3">
                    Analysis generated at {new Date(result.generatedAt).toLocaleString()}. Based on trailing daily NAV data.
                    Market regime based on Nifty 500 TRI. Not investment advice.
                  </p>
                </CardContent>
              </Card>
            </>
          )}

          {!result && !runEngine.isPending && !runEngine.isError && (
            <Card>
              <CardContent className="py-20 text-center space-y-4">
                <Brain className="size-12 mx-auto text-muted-foreground/30" />
                <div>
                  <p className="font-medium text-lg">Ready to Analyse Your MF Portfolio</p>
                  <p className="text-sm text-muted-foreground mt-2 max-w-md mx-auto">
                    Score each mutual fund on benchmark-relative alpha, risk-adjusted efficiency (Sortino, Sharpe),
                    drawdown resilience, portfolio diversification, and cost to generate buy/hold/reduce/sell decisions.
                  </p>
                </div>
                <Button
                  onClick={() => runEngine.mutate()}
                  size="lg"
                  className="mt-4"
                  data-testid="button-run-engine-cta"
                >
                  <Zap className="mr-2 size-4" />
                  Run Portfolio Analysis
                </Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="market" className="mt-4 space-y-4">
          {runTopMarket.isPending && (
            <Card>
              <CardContent className="py-12 text-center space-y-3">
                <Loader2 className="size-8 mx-auto text-primary animate-spin" />
                <div>
                  <p className="font-medium">Analysing Top Market Funds</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    Fetching NAV data for ~45 top-performing funds, computing alpha, risk metrics, and scoring.
                    This may take 1-2 minutes.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {runTopMarket.isError && (
            <Card className="border-red-500/30">
              <CardContent className="py-6 text-center space-y-2">
                <AlertTriangle className="size-6 mx-auto text-red-400" />
                <p className="text-sm text-red-400">{(runTopMarket.error as any)?.message || "Top market analysis failed."}</p>
              </CardContent>
            </Card>
          )}

          {topMarketResult && !runTopMarket.isPending && (
            <>
              {topMarketResult.benchmarkReturns && (
                <Card>
                  <CardContent className="py-3 px-4">
                    <div className="flex items-center gap-4 text-xs">
                      <span className="text-muted-foreground font-medium">Benchmark: {topMarketResult.benchmarkReturns.label}</span>
                      <span className="text-muted-foreground">1Y: <span className={`font-mono ${(topMarketResult.benchmarkReturns.return1y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(topMarketResult.benchmarkReturns.return1y)}</span></span>
                      <span className="text-muted-foreground">3Y CAGR: <span className={`font-mono ${(topMarketResult.benchmarkReturns.return3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(topMarketResult.benchmarkReturns.return3y)}</span></span>
                      <span className="text-muted-foreground">5Y CAGR: <span className={`font-mono ${(topMarketResult.benchmarkReturns.return5y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(topMarketResult.benchmarkReturns.return5y)}</span></span>
                      <span className="text-muted-foreground ml-auto">{topMarketResult.funds.length} funds scored</span>
                    </div>
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardContent className="p-0">
                  <div className="relative w-full overflow-auto max-h-[75vh]">
                    <table className="w-full caption-bottom text-sm">
                      <thead className="sticky top-0 z-10 bg-background [&_tr]:border-b shadow-[0_1px_3px_rgba(0,0,0,0.1)]">
                        <TableRow>
                          <TableHead className="w-8 text-center bg-background">#</TableHead>
                          <TableHead className="min-w-[220px] bg-background">Fund</TableHead>
                          <TableHead className="text-right bg-background">3Y α</TableHead>
                          <TableHead className="text-right bg-background">5Y α</TableHead>
                          <TableHead className="text-right bg-background">1Y</TableHead>
                          <TableHead className="text-right bg-background">3Y</TableHead>
                          <TableHead className="text-right bg-background">5Y</TableHead>
                          <TableHead className="text-right bg-background">Sortino</TableHead>
                          <TableHead className="text-right bg-background">Sharpe</TableHead>
                          <TableHead className="text-right bg-background">Max DD</TableHead>
                          <TableHead className="text-right text-xs bg-background">AUM<br/>Score</TableHead>
                          <TableHead className="text-right text-xs bg-background">Age<br/>Score</TableHead>
                          <TableHead className="text-right text-xs bg-background">Pos.<br/>Score</TableHead>
                          <TableHead className="text-right text-xs bg-background">Sector<br/>Score</TableHead>
                          <TableHead className="text-right text-xs bg-background">Cap<br/>Score</TableHead>
                          <TableHead className="text-right bg-background">Score</TableHead>
                          <TableHead className="text-right bg-background">Decision</TableHead>
                        </TableRow>
                      </thead>
                      <TableBody>
                        {topMarketResult.funds.map((fund, idx) => {
                          const isExpanded = expandedTopMarketFund === fund.schemeCode;
                          return (
                            <Fragment key={fund.schemeCode}>
                              <TableRow
                                data-testid={`top-fund-row-${fund.schemeCode}`}
                                className="cursor-pointer hover:bg-muted/40 transition-colors"
                                onClick={() => setExpandedTopMarketFund(isExpanded ? null : fund.schemeCode)}
                              >
                                <TableCell className="text-center text-muted-foreground font-mono text-sm">{idx + 1}</TableCell>
                                <TableCell>
                                  <div className="flex items-center gap-1.5">
                                    {isExpanded ? <ChevronDown className="size-3.5 text-muted-foreground shrink-0" /> : <ChevronRight className="size-3.5 text-muted-foreground shrink-0" />}
                                    <div>
                                      <p className="font-medium text-sm truncate max-w-[260px]" title={fund.fundName}>{fund.fundName}</p>
                                      <p className="text-xs text-muted-foreground">
                                        {fund.entityName || ""}
                                        {fund.category ? `${fund.entityName ? " · " : ""}${fund.category}` : ""}
                                        {fund.aum ? ` · AUM ${fmtAum(fund.aum)}` : ""}
                                      </p>
                                      {fund.fundManager && (
                                        <div className="flex items-center gap-1">
                                          <p className="text-[11px] text-blue-400/80 truncate max-w-[225px]">
                                            {fund.fundManager}{fund.managerSince ? ` · since ${fund.managerSince}` : ""}
                                          </p>
                                          <button onClick={(e) => { e.stopPropagation(); setHistoryPageFund(fund); }} title="Fund Manager History" className="shrink-0 text-blue-400/60 hover:text-blue-400 transition-colors">
                                            <History className="size-3" />
                                          </button>
                                        </div>
                                      )}
                                      {!fund.fundManager && (
                                        <button onClick={(e) => { e.stopPropagation(); setHistoryPageFund(fund); }} title="Fund Manager History" className="flex items-center gap-1 text-[10px] text-muted-foreground/50 hover:text-muted-foreground transition-colors">
                                          <History className="size-3" /> Manager History
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </TableCell>
                                <TableCell className={`text-right font-mono text-sm ${(fund.alpha3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                                  {fmtPct(fund.alpha3y)}
                                </TableCell>
                                <TableCell className={`text-right font-mono text-sm ${(fund.alpha5y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                                  {fmtPct(fund.alpha5y)}
                                </TableCell>
                                <TableCell className={`text-right font-mono text-sm ${(fund.return1y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                                  {fmtPct(fund.return1y)}
                                </TableCell>
                                <TableCell className={`text-right font-mono text-sm ${(fund.return3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                                  {fmtPct(fund.return3y)}
                                </TableCell>
                                <TableCell className={`text-right font-mono text-sm ${(fund.return5y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                                  {fmtPct(fund.return5y)}
                                </TableCell>
                                <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sortinoRatio)}</TableCell>
                                <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sharpeRatio)}</TableCell>
                                <TableCell className="text-right font-mono text-sm text-red-400">{fmtPct(fund.maxDrawdown)}</TableCell>
                                <TableCell className={`text-right font-mono text-sm ${fund.scoreAUM >= 4 ? "text-emerald-700 font-semibold" : fund.scoreAUM <= 2 ? "text-red-400" : ""}`}>
                                  {fund.scoreAUM.toFixed(1)}
                                </TableCell>
                                <TableCell className={`text-right font-mono text-sm ${fund.scoreFundAge >= 4 ? "text-emerald-700 font-semibold" : fund.scoreFundAge <= 2 ? "text-red-400" : ""}`}>
                                  {fund.scoreFundAge.toFixed(1)}
                                </TableCell>
                                <TableCell className={`text-right font-mono text-sm ${fund.scoreConcentration >= 4 ? "text-emerald-700 font-semibold" : fund.scoreConcentration <= 2 ? "text-red-400" : ""}`}>
                                  {fund.scoreConcentration.toFixed(1)}
                                </TableCell>
                                <TableCell className={`text-right font-mono text-sm ${fund.scoreSectorConcentration >= 4 ? "text-emerald-700 font-semibold" : fund.scoreSectorConcentration <= 2.5 ? "text-red-400" : ""}`}>
                                  {fund.scoreSectorConcentration.toFixed(1)}
                                </TableCell>
                                <TableCell className={`text-right font-mono text-sm ${fund.scoreCapConcentration >= 4 ? "text-emerald-700 font-semibold" : fund.scoreCapConcentration <= 2.5 ? "text-red-400" : ""}`}>
                                  {fund.scoreCapConcentration.toFixed(1)}
                                </TableCell>
                                <TableCell className="text-right">
                                  <span className="font-mono font-medium">{fund.compositeScore.toFixed(2)}</span>
                                </TableCell>
                                <TableCell className="text-right">
                                  <Badge variant="outline" className={`text-[10px] px-1.5 ${decisionColors[fund.decision]}`}>
                                    {fund.decisionLabel}
                                  </Badge>
                                </TableCell>
                              </TableRow>
                              {isExpanded && (
                                <TableRow>
                                  <TableCell colSpan={17} className="p-0">
                                    <FundHoldingsPanel schemeCode={fund.schemeCode} fundName={fund.fundName} managerHistory={fund.managerHistory} />
                                  </TableCell>
                                </TableRow>
                              )}
                            </Fragment>
                          );
                        })}
                      </TableBody>
                    </table>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4 space-y-2">
                  {topMarketResult.funds.map((fund) => (
                    <div key={fund.schemeCode} className="text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{fund.fundName.split(" ").slice(0, 4).join(" ")}:</span>{" "}
                      {fund.decisionReason}
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="space-y-4">
                    {topMarketResult.funds.slice(0, 10).map((fund) => (
                      <div key={fund.schemeCode} className="flex items-start gap-4 p-3 rounded-lg bg-muted/20 hover:bg-muted/30 transition-colors">
                        <div className="min-w-[180px] max-w-[220px]">
                          <p className="text-sm font-medium truncate" title={fund.fundName}>{fund.fundName}</p>
                          <div className="flex items-center gap-1.5 mt-1">
                            <Badge variant="outline" className={`text-[10px] px-1.5 ${decisionColors[fund.decision]}`}>{fund.decisionLabel}</Badge>
                            <span className="text-xs font-mono text-muted-foreground">{fund.compositeScore.toFixed(2)}</span>
                          </div>
                          {(fund.alpha3y !== null || fund.alpha5y !== null) && (
                            <p className="text-[10px] text-muted-foreground mt-0.5">
                              {fund.alpha3y !== null && <span className={fund.alpha3y >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}>{`3Yα ${fmtPct(fund.alpha3y)}`}</span>}
                              {fund.alpha3y !== null && fund.alpha5y !== null && " "}
                              {fund.alpha5y !== null && <span className={fund.alpha5y >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}>{`5Yα ${fmtPct(fund.alpha5y)}`}</span>}
                            </p>
                          )}
                        </div>
                        <div className="flex-1 grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-11 gap-2">
                          <ScoreBar score={fund.scoreReturns} label="Returns (22%)" />
                          <ScoreBar score={fund.scoreSortino} label="Sortino (18%)" />
                          <ScoreBar score={fund.scoreDrawdown} label="Drawdown (10%)" />
                          <ScoreBar score={fund.scoreSharpe} label="Sharpe (8%)" />
                          <ScoreBar score={fund.scoreDiversification} label="Diversif. (7%)" />
                          <ScoreBar score={fund.scoreCost} label="Cost (7%)" />
                          <ScoreBar score={fund.scoreConcentration} label="Position (6%)" />
                          <ScoreBar score={fund.scoreSectorConcentration} label="Sector (7%)" />
                          <ScoreBar score={fund.scoreCapConcentration} label="Cap (7%)" />
                          <ScoreBar score={fund.scoreAUM} label="AUM (4%)" />
                          <ScoreBar score={fund.scoreFundAge} label="Age (4%)" />
                        </div>
                      </div>
                    ))}
                  </div>
                  {topMarketResult.funds.length > 10 && (
                    <p className="text-[10px] text-muted-foreground text-center mt-3">Showing score breakdown for top 10. Full scores in table above.</p>
                  )}
                </CardContent>
              </Card>

              <p className="text-[10px] text-muted-foreground text-center">
                Generated at {new Date(topMarketResult.generatedAt).toLocaleString()}. Not investment advice.
              </p>
            </>
          )}

          {!topMarketResult && !runTopMarket.isPending && !runTopMarket.isError && (
            <Card>
              <CardContent className="py-12 text-center space-y-3">
                <Globe className="size-10 mx-auto text-muted-foreground/30" />
                <div>
                  <p className="font-medium">Discover Top-Performing Funds</p>
                  <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">
                    Analyse ~45 top-performing mutual funds across all categories using the same
                    benchmark-relative alpha scoring model. Find the best risk-adjusted opportunities in the market.
                  </p>
                </div>
                <Button
                  onClick={() => runTopMarket.mutate()}
                  variant="outline"
                  data-testid="button-run-top-market-cta"
                >
                  <Globe className="mr-2 size-4" />
                  Discover Top Funds
                </Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="snapshots" className="mt-4 space-y-4">
          {showSaveForm && result && (
            <Card data-testid="snapshot-save-form">
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Camera className="size-4 text-primary" />
                  Save Portfolio Snapshot
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">Snapshot Name</label>
                    <Input
                      value={snapshotName}
                      onChange={e => setSnapshotName(e.target.value)}
                      placeholder={`Portfolio Review — ${new Date().toLocaleDateString("en-IN", { month: "short", year: "numeric" })}`}
                      data-testid="input-snapshot-name"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">Notes (optional)</label>
                    <Input
                      value={snapshotNotes}
                      onChange={e => setSnapshotNotes(e.target.value)}
                      placeholder="e.g., Post budget review, market correction"
                      data-testid="input-snapshot-notes"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <span>{result.funds.length} funds</span>
                  <span>Value: {fmtINR(result.portfolioSummary.totalCurrentValue)}</span>
                  <span>Avg Score: {result.portfolioSummary.avgCompositeScore.toFixed(2)}</span>
                </div>
                <div className="flex gap-2">
                  <Button
                    onClick={handleSaveSnapshot}
                    disabled={!snapshotName.trim() || saveSnapshot.isPending}
                    size="sm"
                    data-testid="button-confirm-save-snapshot"
                  >
                    {saveSnapshot.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Camera className="mr-1.5 size-3.5" />}
                    Save Snapshot
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setShowSaveForm(false)}>Cancel</Button>
                </div>
                {saveSnapshot.isError && (
                  <p className="text-xs text-red-500">Failed to save snapshot. Please try again.</p>
                )}
              </CardContent>
            </Card>
          )}

          {!showSaveForm && result && (
            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowSaveForm(true)}
                data-testid="button-new-snapshot"
              >
                <Camera className="mr-1.5 size-3.5" />
                Save Current Analysis
              </Button>
            </div>
          )}

          {snapshotsQuery.isLoading && (
            <Card>
              <CardContent className="py-8 text-center">
                <Loader2 className="size-6 mx-auto animate-spin text-muted-foreground" />
                <p className="text-sm text-muted-foreground mt-2">Loading snapshots...</p>
              </CardContent>
            </Card>
          )}

          {snapshotsQuery.data && snapshotsQuery.data.length === 0 && !showSaveForm && (
            <Card>
              <CardContent className="py-12 text-center space-y-3">
                <Camera className="size-10 mx-auto text-muted-foreground/50" />
                <div>
                  <p className="font-medium">No Snapshots Saved</p>
                  <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">
                    Run a Portfolio Analysis first, then save a snapshot to track your MF portfolio state over time.
                    Compare snapshots to see how your portfolio decisions evolve.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {snapshotsQuery.data && snapshotsQuery.data.length > 0 && (
            <div className="space-y-3">
              {snapshotsQuery.data.length >= 2 && (
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <GitCompareArrows className="size-4" />
                      Compare Two Snapshots
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-wrap items-end gap-3">
                      <div>
                        <label className="text-xs text-muted-foreground mb-1 block">Earlier Snapshot</label>
                        <select
                          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                          value={compareIds?.[0] || ""}
                          onChange={e => {
                            const v = e.target.value;
                            setCompareIds(prev => v ? [v, prev?.[1] || ""] : null);
                          }}
                          data-testid="select-compare-snapshot-1"
                        >
                          <option value="">Select...</option>
                          {snapshotsQuery.data.map((s: any) => (
                            <option key={s.id} value={s.id}>{s.name} ({s.snapshotDate})</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs text-muted-foreground mb-1 block">Later Snapshot</label>
                        <select
                          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                          value={compareIds?.[1] || ""}
                          onChange={e => {
                            const v = e.target.value;
                            setCompareIds(prev => v ? [prev?.[0] || "", v] : null);
                          }}
                          data-testid="select-compare-snapshot-2"
                        >
                          <option value="">Select...</option>
                          {snapshotsQuery.data.map((s: any) => (
                            <option key={s.id} value={s.id}>{s.name} ({s.snapshotDate})</option>
                          ))}
                        </select>
                      </div>
                      {compareIds && compareIds[0] && compareIds[1] && compareIds[0] !== compareIds[1] && compareQuery.isLoading && (
                        <Loader2 className="size-4 animate-spin text-muted-foreground" />
                      )}
                    </div>

                    {compareQuery.data && (
                      <div className="mt-4 space-y-4">
                        <div className="grid grid-cols-2 gap-4">
                          {[compareQuery.data.snapshot1, compareQuery.data.snapshot2].map((snap: any, idx: number) => (
                            <Card key={snap.id} className={idx === 0 ? "border-blue-500/30" : "border-green-500/30"}>
                              <CardContent className="py-3 px-4 space-y-1">
                                <div className="flex items-center gap-2">
                                  <Badge variant="outline" className={idx === 0 ? "text-blue-400 border-blue-400/40" : "text-emerald-700 font-semibold border-green-400/40"}>
                                    {idx === 0 ? "Earlier" : "Later"}
                                  </Badge>
                                  <span className="font-medium text-sm">{snap.name}</span>
                                </div>
                                <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
                                  <span className="text-muted-foreground">Date</span><span>{snap.snapshotDate}</span>
                                  <span className="text-muted-foreground">Funds</span><span>{snap.fundCount}</span>
                                  <span className="text-muted-foreground">Value</span><span>{fmtINR(snap.totalValue)}</span>
                                  <span className="text-muted-foreground">Invested</span><span>{fmtINR(snap.totalInvested)}</span>
                                  <span className="text-muted-foreground">Avg Score</span><span>{fmtNum(snap.avgScore)}</span>
                                </div>
                              </CardContent>
                            </Card>
                          ))}
                        </div>

                        <ComparisonTable
                          funds1={compareQuery.data.snapshot1.funds}
                          funds2={compareQuery.data.snapshot2.funds}
                          label1={compareQuery.data.snapshot1.name}
                          label2={compareQuery.data.snapshot2.name}
                        />
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              <div className="space-y-2">
                <h3 className="text-sm font-medium text-muted-foreground">
                  Saved Snapshots ({snapshotsQuery.data.length})
                </h3>
                {snapshotsQuery.data.map((snap: any) => (
                  <Card key={snap.id} data-testid={`snapshot-card-${snap.id}`}>
                    <CardContent className="py-3 px-4">
                      <div className="flex items-center justify-between">
                        <div
                          className="flex items-center gap-3 cursor-pointer flex-1"
                          onClick={() => setExpandedSnapshotId(expandedSnapshotId === snap.id ? null : snap.id)}
                          data-testid={`snapshot-toggle-${snap.id}`}
                        >
                          {expandedSnapshotId === snap.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                          <div>
                            <p className="font-medium text-sm">{snap.name}</p>
                            <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                              <span className="flex items-center gap-1"><Calendar className="size-3" />{snap.snapshotDate}</span>
                              <span>{snap.fundCount} funds</span>
                              <span>Value: {fmtINR(snap.totalValue)}</span>
                              <span>Avg: {fmtNum(snap.avgScore)}</span>
                              {snap.notes && <span className="italic">"{snap.notes}"</span>}
                            </div>
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-muted-foreground hover:text-red-500"
                          onClick={() => deleteSnapshot.mutate(snap.id)}
                          data-testid={`button-delete-snapshot-${snap.id}`}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>

                      {expandedSnapshotId === snap.id && snapshotDetailQuery.data && (
                        <div className="mt-3 border-t pt-3">
                          {snapshotDetailQuery.isLoading && <Loader2 className="size-4 animate-spin" />}
                          {snapshotDetailQuery.data.funds && (
                            <div className="overflow-auto max-h-[calc(100vh-280px)]">
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead className="min-w-[180px]">Fund</TableHead>
                                    <TableHead className="text-right">Value</TableHead>
                                    <TableHead className="text-right">1Y</TableHead>
                                    <TableHead className="text-right">3Y</TableHead>
                                    <TableHead className="text-right">3Y α</TableHead>
                                    <TableHead className="text-right">Sortino</TableHead>
                                    <TableHead className="text-right">Score</TableHead>
                                    <TableHead className="text-right">Decision</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {snapshotDetailQuery.data.funds.map((f: any) => (
                                    <TableRow key={f.id}>
                                      <TableCell>
                                        <p className="text-sm font-medium truncate max-w-[220px]" title={f.fundName}>{f.fundName}</p>
                                        <p className="text-xs text-muted-foreground">{f.category || ""}{f.entityName ? ` · ${f.entityName}` : ""}</p>
                                      </TableCell>
                                      <TableCell className="text-right font-mono text-sm">{fmtINR(f.currentValue)}</TableCell>
                                      <TableCell className={`text-right font-mono text-sm ${(f.return1y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(f.return1y)}</TableCell>
                                      <TableCell className={`text-right font-mono text-sm ${(f.return3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(f.return3y)}</TableCell>
                                      <TableCell className={`text-right font-mono text-sm ${(f.alpha3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(f.alpha3y)}</TableCell>
                                      <TableCell className="text-right font-mono text-sm">{fmtNum(f.sortinoRatio)}</TableCell>
                                      <TableCell className="text-right">
                                        <Badge variant="outline" className={`font-mono text-xs ${decisionColors[f.decision] || ""}`}>
                                          {fmtNum(f.compositeScore)}
                                        </Badge>
                                      </TableCell>
                                      <TableCell className="text-right">
                                        <Badge variant="outline" className={`text-xs ${decisionColors[f.decision] || ""}`}>
                                          {f.decisionLabel || f.decision}
                                        </Badge>
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                  {(() => {
                                    const totalVal = snapshotDetailQuery.data.funds.reduce((s: number, f: any) => s + (f.currentValue ?? 0), 0);
                                    const avgScore = snapshotDetailQuery.data.funds.length > 0
                                      ? snapshotDetailQuery.data.funds.reduce((s: number, f: any) => s + (f.compositeScore ?? 0), 0) / snapshotDetailQuery.data.funds.length
                                      : 0;
                                    return (
                                      <TableRow className="bg-muted/40 border-t-2 font-semibold">
                                        <TableCell className="text-sm">{snapshotDetailQuery.data.funds.length} funds — Total</TableCell>
                                        <TableCell className="text-right font-mono text-sm font-bold">{fmtINR(totalVal)}</TableCell>
                                        <TableCell colSpan={4} />
                                        <TableCell className="text-right">
                                          <Badge variant="outline" className="font-mono text-xs">{avgScore.toFixed(2)}</Badge>
                                        </TableCell>
                                        <TableCell />
                                      </TableRow>
                                    );
                                  })()}
                                </TableBody>
                              </Table>
                            </div>
                          )}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>
          )}
        </TabsContent>

        <TabsContent value="tracker" className="mt-4 space-y-4">
          <PerformanceTracker />
        </TabsContent>
      </Tabs>
      {historyPageFund && (
        <FundManagerHistoryDialog fund={historyPageFund} open={!!historyPageFund} onClose={() => setHistoryPageFund(null)} />
      )}
    </div>
  );
}

function PerformanceTracker() {
  const queryClient = useQueryClient();
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [trackerName, setTrackerName] = useState("");
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string>("");
  const [expandedTrackerId, setExpandedTrackerId] = useState<string | null>(null);

  const trackersQuery = useQuery({
    queryKey: ["mf-performance-trackers"],
    queryFn: () => api.getMfPerformanceTrackers(),
  });

  const snapshotsQuery = useQuery({
    queryKey: ["mf-snapshots"],
    queryFn: () => api.getMfSnapshots(),
  });

  const trackerDetailQuery = useQuery({
    queryKey: ["mf-performance-tracker-detail", expandedTrackerId],
    queryFn: () => expandedTrackerId ? api.getMfPerformanceTracker(expandedTrackerId) : null,
    enabled: !!expandedTrackerId,
  });

  const createTracker = useMutation({
    mutationFn: (data: { name: string; baselineSnapshotId: string }) =>
      api.createMfPerformanceTracker(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mf-performance-trackers"] });
      setShowCreateForm(false);
      setTrackerName("");
      setSelectedSnapshotId("");
    },
  });

  const deleteTracker = useMutation({
    mutationFn: (id: string) => api.deleteMfPerformanceTracker(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mf-performance-trackers"] });
      if (expandedTrackerId) setExpandedTrackerId(null);
    },
  });

  const deleteCheckpoint = useMutation({
    mutationFn: (id: string) => fetch(`/api/mf-performance-checkpoints/${id}`, { method: "DELETE" }).then(r => r.json()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mf-performance-trackers"] });
      if (expandedTrackerId) queryClient.invalidateQueries({ queryKey: ["mf-tracker-detail", expandedTrackerId] });
    },
  });

  const runCheckpoint = useMutation({
    mutationFn: (trackerId: string) => api.runMfPerformanceCheckpoint(trackerId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mf-performance-trackers"] });
      if (expandedTrackerId) queryClient.invalidateQueries({ queryKey: ["mf-performance-tracker-detail", expandedTrackerId] });
    },
  });

  const trackers = trackersQuery.data || [];
  const snapshots = snapshotsQuery.data || [];
  const detail = trackerDetailQuery.data;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold" data-testid="text-tracker-title">Performance Tracker</h3>
          <p className="text-sm text-muted-foreground">Compare your original portfolio against reconfigured portfolio over time</p>
        </div>
        <Button onClick={() => setShowCreateForm(!showCreateForm)} size="sm" data-testid="button-create-tracker">
          <Plus className="mr-1.5 size-3.5" />
          New Tracker
        </Button>
      </div>

      {showCreateForm && (
        <Card>
          <CardContent className="pt-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1 block">Tracker Name</label>
                <Input
                  value={trackerName}
                  onChange={(e) => setTrackerName(e.target.value)}
                  placeholder="e.g., Feb 2026 Rebalance"
                  data-testid="input-tracker-name"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1 block">Baseline Snapshot (Original Portfolio)</label>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                  value={selectedSnapshotId}
                  onChange={(e) => setSelectedSnapshotId(e.target.value)}
                  data-testid="select-baseline-snapshot"
                >
                  <option value="">Select a snapshot...</option>
                  {snapshots.map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.snapshotDate}) — {s.fundCount} funds
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() => trackerName.trim() && selectedSnapshotId && createTracker.mutate({ name: trackerName.trim(), baselineSnapshotId: selectedSnapshotId })}
                disabled={!trackerName.trim() || !selectedSnapshotId || createTracker.isPending}
                data-testid="button-save-tracker"
              >
                {createTracker.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                Create Tracker
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setShowCreateForm(false)}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {trackers.length === 0 && !showCreateForm && (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <LineChart className="mx-auto size-10 mb-3 opacity-40" />
            <p className="text-sm">No performance trackers yet.</p>
            <p className="text-xs mt-1">Save a portfolio snapshot first, then create a tracker to monitor how changes perform over time.</p>
          </CardContent>
        </Card>
      )}

      {trackers.map((tracker: any) => (
        <Card key={tracker.id} className={expandedTrackerId === tracker.id ? "ring-1 ring-primary/30" : ""}>
          <CardHeader className="pb-2 cursor-pointer" onClick={() => setExpandedTrackerId(expandedTrackerId === tracker.id ? null : tracker.id)}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {expandedTrackerId === tracker.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                <div>
                  <CardTitle className="text-sm">{tracker.name}</CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Baseline: {tracker.baselineSnapshot?.name || "Unknown"} ({tracker.baselineDate}) — {tracker.checkpointCount} checkpoint{tracker.checkpointCount !== 1 ? "s" : ""}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => runCheckpoint.mutate(tracker.id)}
                  disabled={runCheckpoint.isPending}
                  data-testid={`button-run-checkpoint-${tracker.id}`}
                >
                  {runCheckpoint.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Play className="mr-1.5 size-3.5" />}
                  Run Checkpoint
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => { if (confirm("Delete this tracker and all its checkpoints?")) deleteTracker.mutate(tracker.id); }}
                  data-testid={`button-delete-tracker-${tracker.id}`}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>

            {tracker.latestCheckpoint && (() => {
              const cp = tracker.latestCheckpoint;
              const valueDiff = (cp.currentTotalValue || 0) - (cp.baselineTotalValue || 0);
              const returnDiff = (cp.currentReturnPct || 0) - (cp.baselineReturnPct || 0);
              const sameFunds = cp.baselineFundCount === cp.currentFundCount;
              return (
                <div className="mt-3 space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <MetricCard
                      label="Original Portfolio"
                      value={fmtLakhs(cp.baselineTotalValue)}
                      sub={`${cp.baselineFundCount} funds · Return: ${fmtPct(cp.baselineReturnPct)}`}
                      color={cp.baselineReturnPct >= 0 ? "green" : "red"}
                    />
                    <MetricCard
                      label="Current Portfolio"
                      value={fmtLakhs(cp.currentTotalValue)}
                      sub={`${cp.currentFundCount} funds · Return: ${fmtPct(cp.currentReturnPct)}`}
                      color={cp.currentReturnPct >= 0 ? "green" : "red"}
                    />
                    <MetricCard
                      label="Value Difference"
                      value={fmtLakhs(valueDiff)}
                      sub={`Return diff: ${returnDiff >= 0 ? "+" : ""}${returnDiff.toFixed(2)}%`}
                      color={valueDiff >= 0 ? "green" : "red"}
                    />
                    <MetricCard
                      label="Return Since Baseline"
                      value={`${fmtPct(cp.baselineIrr)} → ${fmtPct(cp.currentIrr)}`}
                      sub="Orig → Current"
                      color={(cp.currentIrr || 0) >= (cp.baselineIrr || 0) ? "green" : "red"}
                    />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <MetricCard
                      label="Avg Score"
                      value={`${fmtNum(cp.baselineAvgScore)} → ${fmtNum(cp.currentAvgScore)}`}
                      sub={sameFunds ? "Orig → Current" : "Different fund compositions"}
                      color={(cp.currentAvgScore || 0) >= (cp.baselineAvgScore || 0) ? "green" : "red"}
                    />
                    <MetricCard
                      label="Avg Sortino"
                      value={`${fmtNum(cp.baselineAvgSortino)} → ${fmtNum(cp.currentAvgSortino)}`}
                      sub={sameFunds ? "Orig → Current" : "Different fund compositions"}
                      color={(cp.currentAvgSortino || 0) >= (cp.baselineAvgSortino || 0) ? "green" : "red"}
                    />
                    <MetricCard
                      label="Fund Count"
                      value={sameFunds ? `${cp.baselineFundCount} funds (same)` : `${cp.baselineFundCount} → ${cp.currentFundCount}`}
                      sub={sameFunds ? "Portfolio unchanged" : "Portfolio reconfigured"}
                      color={sameFunds ? "green" : "red"}
                    />
                  </div>
                </div>
              );
            })()}

            {tracker.latestCheckpoint?.baselineFundsJson && tracker.latestCheckpoint?.currentFundsJson && (() => {
              const cp = tracker.latestCheckpoint;
              let baseFunds: any[] = [];
              let currFunds: any[] = [];
              try { baseFunds = JSON.parse(cp.baselineFundsJson); } catch {}
              try { currFunds = JSON.parse(cp.currentFundsJson); } catch {}
              if (!baseFunds.length && !currFunds.length) return null;

              const fundMap = new Map<string, { name: string; baseline: any | null; current: any | null }>();
              for (const f of baseFunds) {
                const key = (f.entityName ? f.entityName + "|" : "") + (f.fundName || f.schemeCode || "");
                fundMap.set(key, { name: f.fundName, baseline: f, current: null });
              }
              for (const f of currFunds) {
                const key = (f.entityName ? f.entityName + "|" : "") + (f.fundName || f.schemeCode || "");
                const existing = fundMap.get(key);
                if (existing) { existing.current = f; } else { fundMap.set(key, { name: f.fundName, baseline: null, current: f }); }
              }
              const fundRows = Array.from(fundMap.values()).sort((a, b) => {
                const va = a.current?.currentValue ?? a.baseline?.liveValue ?? 0;
                const vb = b.current?.currentValue ?? b.baseline?.liveValue ?? 0;
                return vb - va;
              });
              const retained = fundRows.filter(f => f.baseline && f.current).length;
              const added = fundRows.filter(f => !f.baseline && f.current).length;
              const removed = fundRows.filter(f => f.baseline && !f.current).length;

              return (
                <div className="mt-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-medium text-muted-foreground">Fund-wise Performance</p>
                    <div className="flex gap-3 text-[10px] text-muted-foreground">
                      <span>{retained} retained</span>
                      {added > 0 && <span className="text-emerald-700 font-semibold">+{added} added</span>}
                      {removed > 0 && <span className="text-red-500">-{removed} removed</span>}
                    </div>
                  </div>
                  <div className="overflow-auto max-h-[calc(100vh-280px)] border rounded-md">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-xs min-w-[140px] sticky top-0 bg-background">Fund</TableHead>
                          <TableHead className="text-right text-xs sticky top-0 bg-background">Status</TableHead>
                          <TableHead className="text-right text-xs text-blue-400 sticky top-0 bg-background">Orig Value</TableHead>
                          <TableHead className="text-right text-xs text-blue-400 sticky top-0 bg-background">Live Value</TableHead>
                          <TableHead className="text-right text-xs text-blue-400 sticky top-0 bg-background">Return</TableHead>
                          <TableHead className="text-right text-xs text-emerald-700 font-semibold sticky top-0 bg-background">Curr Value</TableHead>
                          <TableHead className="text-right text-xs text-emerald-700 font-semibold sticky top-0 bg-background">Score</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {fundRows.map((row, idx) => {
                          const isAdded = !row.baseline;
                          const isRemoved = !row.current;
                          return (
                            <TableRow key={idx} className={isAdded ? "bg-green-500/5" : isRemoved ? "bg-red-500/5" : ""}>
                              <TableCell>
                                <span className="text-xs truncate block max-w-[180px]" title={row.name}>{row.name}</span>
                              </TableCell>
                              <TableCell className="text-right">
                                {isAdded && <Badge variant="outline" className="text-[9px] text-emerald-700 font-semibold border-green-500/40">NEW</Badge>}
                                {isRemoved && <Badge variant="outline" className="text-[9px] text-red-500 border-red-500/40">REMOVED</Badge>}
                                {!isAdded && !isRemoved && <Badge variant="outline" className="text-[9px] text-muted-foreground">RETAINED</Badge>}
                              </TableCell>
                              <TableCell className="text-right text-xs font-mono">{row.baseline ? fmtLakhs(row.baseline.originalValue || row.baseline.currentValue) : "--"}</TableCell>
                              <TableCell className="text-right text-xs font-mono">{row.baseline ? fmtLakhs(row.baseline.liveValue) : "--"}</TableCell>
                              <TableCell className={`text-right text-xs font-mono ${(row.baseline?.returnPct || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                                {row.baseline?.returnPct != null ? fmtPct(row.baseline.returnPct) : "--"}
                              </TableCell>
                              <TableCell className="text-right text-xs font-mono">{row.current ? fmtLakhs(row.current.currentValue) : "--"}</TableCell>
                              <TableCell className="text-right text-xs font-mono">{row.current ? fmtNum(row.current.compositeScore) : "--"}</TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              );
            })()}
          </CardHeader>

          {expandedTrackerId === tracker.id && detail && (
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Card className="border-blue-500/20 bg-blue-500/5">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm text-blue-400">Original Portfolio (Baseline)</CardTitle>
                    <p className="text-xs text-muted-foreground">{detail.baselineSnapshot?.name} — {detail.baselineDate}</p>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {detail.checkpoints?.[0] && (
                      <div className="grid grid-cols-2 gap-2">
                        <div className="text-xs">
                          <span className="text-muted-foreground">Total Value:</span>
                          <span className="ml-1 font-mono font-medium">{fmtLakhs(detail.checkpoints[0].baselineTotalValue)}</span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Return:</span>
                          <span className={`ml-1 font-mono font-medium ${(detail.checkpoints[0].baselineReturnPct || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                            {fmtPct(detail.checkpoints[0].baselineReturnPct)}
                          </span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Avg Score:</span>
                          <span className="ml-1 font-mono font-medium">{fmtNum(detail.checkpoints[0].baselineAvgScore)}</span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Funds:</span>
                          <span className="ml-1 font-mono">{detail.checkpoints[0].baselineFundCount}</span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Avg Sortino:</span>
                          <span className="ml-1 font-mono font-medium">{fmtNum(detail.checkpoints[0].baselineAvgSortino)}</span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Avg Sharpe:</span>
                          <span className="ml-1 font-mono font-medium">{fmtNum(detail.checkpoints[0].baselineAvgSharpe)}</span>
                        </div>
                      </div>
                    )}
                    {detail.baselineFunds?.length > 0 && (
                      <div className="mt-3">
                        <p className="text-xs font-medium mb-1.5">Fund Holdings ({detail.baselineFunds.length})</p>
                        <div className="overflow-auto max-h-[calc(100vh-280px)]">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="text-xs">Fund</TableHead>
                                <TableHead className="text-right text-xs">Value</TableHead>
                                <TableHead className="text-right text-xs">Score</TableHead>
                                <TableHead className="text-right text-xs">Decision</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {detail.baselineFunds.map((f: any, i: number) => (
                                <TableRow key={i}>
                                  <TableCell className="text-xs truncate max-w-[150px]" title={f.fundName}>{f.fundName}</TableCell>
                                  <TableCell className="text-right text-xs font-mono">{fmtLakhs(f.currentValue)}</TableCell>
                                  <TableCell className="text-right text-xs font-mono">{fmtNum(f.compositeScore)}</TableCell>
                                  <TableCell className="text-right">
                                    <Badge variant="outline" className={`text-[9px] ${decisionColors[f.decision] || ""}`}>{f.decisionLabel || f.decision}</Badge>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card className="border-green-500/20 bg-green-500/5">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm text-emerald-700 font-semibold">Current Portfolio (Reconfigured)</CardTitle>
                    <p className="text-xs text-muted-foreground">As of latest checkpoint</p>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {detail.checkpoints?.[0] && (
                      <div className="grid grid-cols-2 gap-2">
                        <div className="text-xs">
                          <span className="text-muted-foreground">Total Value:</span>
                          <span className="ml-1 font-mono font-medium">{fmtLakhs(detail.checkpoints[0].currentTotalValue)}</span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Return:</span>
                          <span className={`ml-1 font-mono font-medium ${(detail.checkpoints[0].currentReturnPct || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                            {fmtPct(detail.checkpoints[0].currentReturnPct)}
                          </span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Avg Score:</span>
                          <span className="ml-1 font-mono font-medium">{fmtNum(detail.checkpoints[0].currentAvgScore)}</span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Funds:</span>
                          <span className="ml-1 font-mono">{detail.checkpoints[0].currentFundCount}</span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Avg Sortino:</span>
                          <span className="ml-1 font-mono font-medium">{fmtNum(detail.checkpoints[0].currentAvgSortino)}</span>
                        </div>
                        <div className="text-xs">
                          <span className="text-muted-foreground">Avg Sharpe:</span>
                          <span className="ml-1 font-mono font-medium">{fmtNum(detail.checkpoints[0].currentAvgSharpe)}</span>
                        </div>
                      </div>
                    )}
                    {detail.checkpoints?.[0]?.currentFundsJson && (() => {
                      const currentFunds = JSON.parse(detail.checkpoints[0].currentFundsJson);
                      return currentFunds.length > 0 ? (
                        <div className="mt-3">
                          <p className="text-xs font-medium mb-1.5">Fund Holdings ({currentFunds.length})</p>
                          <div className="overflow-auto max-h-[calc(100vh-280px)]">
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead className="text-xs">Fund</TableHead>
                                  <TableHead className="text-right text-xs">Value</TableHead>
                                  <TableHead className="text-right text-xs">Score</TableHead>
                                  <TableHead className="text-right text-xs">Decision</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {currentFunds.map((f: any, i: number) => (
                                  <TableRow key={i}>
                                    <TableCell className="text-xs truncate max-w-[150px]" title={f.fundName}>{f.fundName}</TableCell>
                                    <TableCell className="text-right text-xs font-mono">{fmtLakhs(f.currentValue)}</TableCell>
                                    <TableCell className="text-right text-xs font-mono">{fmtNum(f.compositeScore)}</TableCell>
                                    <TableCell className="text-right">
                                      <Badge variant="outline" className={`text-[9px] ${decisionColors[f.decision] || ""}`}>{f.decision}</Badge>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        </div>
                      ) : null;
                    })()}
                  </CardContent>
                </Card>
              </div>

              {detail.checkpoints?.[0]?.baselineFundsJson && detail.checkpoints?.[0]?.currentFundsJson && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Side-by-Side Comparison</CardTitle>
                    <p className="text-xs text-muted-foreground">How original funds perform today vs your reconfigured portfolio</p>
                  </CardHeader>
                  <CardContent>
                    <PerformanceComparisonDetail
                      baselineFundsJson={detail.checkpoints[0].baselineFundsJson}
                      currentFundsJson={detail.checkpoints[0].currentFundsJson}
                    />
                  </CardContent>
                </Card>
              )}

              {detail.checkpoints?.length > 1 && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Checkpoint History</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="overflow-auto max-h-[calc(100vh-280px)]">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs">Date</TableHead>
                            <TableHead className="text-right text-xs">Orig Value</TableHead>
                            <TableHead className="text-right text-xs">Curr Value</TableHead>
                            <TableHead className="text-right text-xs">Orig Return</TableHead>
                            <TableHead className="text-right text-xs">Curr Return</TableHead>
                            <TableHead className="text-right text-xs">Orig Score</TableHead>
                            <TableHead className="text-right text-xs">Curr Score</TableHead>
                            <TableHead className="text-right text-xs">Orig Sortino</TableHead>
                            <TableHead className="text-right text-xs">Curr Sortino</TableHead>
                            <TableHead className="text-right text-xs">Orig Sharpe</TableHead>
                            <TableHead className="text-right text-xs">Curr Sharpe</TableHead>
                            <TableHead className="text-right text-xs">Orig Return</TableHead>
                            <TableHead className="text-right text-xs">Curr Return</TableHead>
                            <TableHead className="text-right text-xs">Winner</TableHead>
                            <TableHead className="text-right text-xs"></TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {detail.checkpoints.map((cp: any, i: number) => {
                            const winner = (cp.currentReturnPct || 0) > (cp.baselineReturnPct || 0) ? "current" : (cp.currentReturnPct || 0) < (cp.baselineReturnPct || 0) ? "baseline" : "tie";
                            return (
                              <TableRow key={i}>
                                <TableCell className="text-xs">{cp.checkpointDate}</TableCell>
                                <TableCell className="text-right text-xs font-mono">{fmtLakhs(cp.baselineTotalValue)}</TableCell>
                                <TableCell className="text-right text-xs font-mono">{fmtLakhs(cp.currentTotalValue)}</TableCell>
                                <TableCell className={`text-right text-xs font-mono ${(cp.baselineReturnPct || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(cp.baselineReturnPct)}</TableCell>
                                <TableCell className={`text-right text-xs font-mono ${(cp.currentReturnPct || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(cp.currentReturnPct)}</TableCell>
                                <TableCell className="text-right text-xs font-mono">{fmtNum(cp.baselineAvgScore)}</TableCell>
                                <TableCell className="text-right text-xs font-mono">{fmtNum(cp.currentAvgScore)}</TableCell>
                                <TableCell className="text-right text-xs font-mono">{fmtNum(cp.baselineAvgSortino)}</TableCell>
                                <TableCell className="text-right text-xs font-mono">{fmtNum(cp.currentAvgSortino)}</TableCell>
                                <TableCell className="text-right text-xs font-mono">{fmtNum(cp.baselineAvgSharpe)}</TableCell>
                                <TableCell className="text-right text-xs font-mono">{fmtNum(cp.currentAvgSharpe)}</TableCell>
                                <TableCell className={`text-right text-xs font-mono ${(cp.baselineIrr || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(cp.baselineIrr)}</TableCell>
                                <TableCell className={`text-right text-xs font-mono ${(cp.currentIrr || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{fmtPct(cp.currentIrr)}</TableCell>
                                <TableCell className="text-right">
                                  <Badge variant="outline" className={`text-[9px] ${winner === "current" ? "text-emerald-700 font-semibold border-green-500/40" : winner === "baseline" ? "text-blue-500 border-blue-500/40" : "text-muted-foreground"}`}>
                                    {winner === "current" ? "Reconfigured" : winner === "baseline" ? "Original" : "Tie"}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-right">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                                    onClick={() => { if (confirm("Delete this checkpoint?")) deleteCheckpoint.mutate(cp.id); }}
                                    data-testid={`button-delete-checkpoint-${cp.id}`}
                                  >
                                    <Trash2 className="size-3" />
                                  </Button>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>
              )}
            </CardContent>
          )}
        </Card>
      ))}
    </div>
  );
}

function MetricCard({ label, value, sub, color }: { label: string; value: string; sub: string; color: "green" | "red" }) {
  return (
    <div className="rounded-lg border p-2.5" data-testid={`metric-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className={`text-sm font-bold font-mono ${color === "green" ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{value}</p>
      <p className="text-[10px] text-muted-foreground mt-0.5">{sub}</p>
    </div>
  );
}

function PerformanceComparisonDetail({ baselineFundsJson, currentFundsJson }: { baselineFundsJson: string; currentFundsJson: string }) {
  const baselineFunds = useMemo(() => {
    try { return JSON.parse(baselineFundsJson); } catch { return []; }
  }, [baselineFundsJson]);
  const currentFunds = useMemo(() => {
    try { return JSON.parse(currentFundsJson); } catch { return []; }
  }, [currentFundsJson]);

  const allFunds = useMemo(() => {
    const map = new Map<string, { name: string; baseline: any | null; current: any | null }>();
    for (const f of baselineFunds) {
      const key = (f.entityName ? f.entityName + "|" : "") + (f.fundName || f.schemeCode || "");
      map.set(key, { name: f.fundName, baseline: f, current: null });
    }
    for (const f of currentFunds) {
      const key = (f.entityName ? f.entityName + "|" : "") + (f.fundName || f.schemeCode || "");
      const existing = map.get(key);
      if (existing) {
        existing.current = f;
      } else {
        map.set(key, { name: f.fundName, baseline: null, current: f });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const va = (a.current?.currentValue ?? a.baseline?.liveValue ?? 0);
      const vb = (b.current?.currentValue ?? b.baseline?.liveValue ?? 0);
      return vb - va;
    });
  }, [baselineFunds, currentFunds]);

  const retained = allFunds.filter(f => f.baseline && f.current);
  const removed = allFunds.filter(f => f.baseline && !f.current);
  const added = allFunds.filter(f => !f.baseline && f.current);

  return (
    <div className="space-y-3">
      <div className="flex gap-4 text-xs text-muted-foreground">
        <span>{retained.length} retained</span>
        {added.length > 0 && <span className="text-emerald-700 font-semibold">+{added.length} added</span>}
        {removed.length > 0 && <span className="text-red-500">-{removed.length} removed</span>}
      </div>
      <div className="overflow-auto max-h-[calc(100vh-280px)]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-[160px] text-xs">Fund</TableHead>
              <TableHead className="text-right text-xs">Status</TableHead>
              <TableHead className="text-right text-xs text-blue-400">Orig Value</TableHead>
              <TableHead className="text-right text-xs text-blue-400">Orig Live</TableHead>
              <TableHead className="text-right text-xs text-blue-400">Orig Return</TableHead>
              <TableHead className="text-right text-xs text-emerald-700 font-semibold">Curr Value</TableHead>
              <TableHead className="text-right text-xs text-emerald-700 font-semibold">Curr Score</TableHead>
              <TableHead className="text-right text-xs text-emerald-700 font-semibold">Curr Decision</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {allFunds.map((row, idx) => {
              const isAdded = !row.baseline;
              const isRemoved = !row.current;
              return (
                <TableRow key={idx} className={isAdded ? "bg-green-500/5" : isRemoved ? "bg-red-500/5" : ""}>
                  <TableCell>
                    <span className="text-xs font-medium truncate block max-w-[200px]" title={row.name}>{row.name}</span>
                  </TableCell>
                  <TableCell className="text-right">
                    {isAdded && <Badge variant="outline" className="text-[9px] text-emerald-700 font-semibold border-green-500/40">NEW</Badge>}
                    {isRemoved && <Badge variant="outline" className="text-[9px] text-red-500 border-red-500/40">REMOVED</Badge>}
                    {!isAdded && !isRemoved && <Badge variant="outline" className="text-[9px] text-muted-foreground">RETAINED</Badge>}
                  </TableCell>
                  <TableCell className="text-right text-xs font-mono">{row.baseline ? fmtLakhs(row.baseline.originalValue || row.baseline.currentValue) : "--"}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{row.baseline ? fmtLakhs(row.baseline.liveValue) : "--"}</TableCell>
                  <TableCell className={`text-right text-xs font-mono ${(row.baseline?.returnPct || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                    {row.baseline?.returnPct != null ? fmtPct(row.baseline.returnPct) : "--"}
                  </TableCell>
                  <TableCell className="text-right text-xs font-mono">{row.current ? fmtLakhs(row.current.currentValue) : "--"}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{row.current ? fmtNum(row.current.compositeScore) : "--"}</TableCell>
                  <TableCell className="text-right">
                    {row.current ? <Badge variant="outline" className={`text-[9px] ${decisionColors[row.current.decision] || ""}`}>{row.current.decision}</Badge> : "--"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function ComparisonTable({ funds1, funds2, label1, label2 }: {
  funds1: any[];
  funds2: any[];
  label1: string;
  label2: string;
}) {
  const allSchemes = useMemo(() => {
    const map = new Map<string, { name: string; f1: any | null; f2: any | null }>();
    const nameIndex = new Map<string, string>();
    for (const f of funds1) {
      const key = f.schemeCode || f.fundName;
      map.set(key, { name: f.fundName, f1: f, f2: null });
      if (f.fundName) nameIndex.set(f.fundName.toLowerCase().trim(), key);
    }
    for (const f of funds2) {
      const key = f.schemeCode || f.fundName;
      let existing = map.get(key);
      if (!existing && f.fundName) {
        const nameKey = nameIndex.get(f.fundName.toLowerCase().trim());
        if (nameKey) existing = map.get(nameKey);
      }
      if (existing) {
        existing.f2 = f;
      } else {
        map.set(key, { name: f.fundName, f1: null, f2: f });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const s1 = (a.f2?.compositeScore ?? a.f1?.compositeScore ?? 0);
      const s2 = (b.f2?.compositeScore ?? b.f1?.compositeScore ?? 0);
      return s2 - s1;
    });
  }, [funds1, funds2]);

  const added = allSchemes.filter(s => !s.f1 && s.f2);
  const removed = allSchemes.filter(s => s.f1 && !s.f2);
  const common = allSchemes.filter(s => s.f1 && s.f2);

  return (
    <div className="space-y-3">
      <div className="flex gap-4 text-xs text-muted-foreground">
        <span>{common.length} common</span>
        {added.length > 0 && <span className="text-emerald-700 font-semibold">+{added.length} added</span>}
        {removed.length > 0 && <span className="text-red-500">-{removed.length} removed</span>}
      </div>

      <div className="overflow-auto max-h-[calc(100vh-280px)]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-[180px]">Fund</TableHead>
              <TableHead className="text-center" colSpan={2}>Score</TableHead>
              <TableHead className="text-center" colSpan={2}>3Y α</TableHead>
              <TableHead className="text-center" colSpan={2}>Decision</TableHead>
              <TableHead className="text-right">Δ Score</TableHead>
            </TableRow>
            <TableRow>
              <TableHead />
              <TableHead className="text-right text-xs text-blue-400">{label1}</TableHead>
              <TableHead className="text-right text-xs text-emerald-700 font-semibold">{label2}</TableHead>
              <TableHead className="text-right text-xs text-blue-400">{label1}</TableHead>
              <TableHead className="text-right text-xs text-emerald-700 font-semibold">{label2}</TableHead>
              <TableHead className="text-right text-xs text-blue-400">{label1}</TableHead>
              <TableHead className="text-right text-xs text-emerald-700 font-semibold">{label2}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {allSchemes.map((row, idx) => {
              const scoreDelta = (row.f2?.compositeScore ?? 0) - (row.f1?.compositeScore ?? 0);
              const isAdded = !row.f1;
              const isRemoved = !row.f2;
              return (
                <TableRow key={idx} className={isAdded ? "bg-green-500/5" : isRemoved ? "bg-red-500/5" : ""}>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-medium truncate max-w-[200px]" title={row.name}>{row.name}</span>
                      {isAdded && <Badge variant="outline" className="text-[10px] text-emerald-700 font-semibold border-green-500/40">NEW</Badge>}
                      {isRemoved && <Badge variant="outline" className="text-[10px] text-red-500 border-red-500/40">REMOVED</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono text-sm">{row.f1 ? fmtNum(row.f1.compositeScore) : "--"}</TableCell>
                  <TableCell className="text-right font-mono text-sm">{row.f2 ? fmtNum(row.f2.compositeScore) : "--"}</TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(row.f1?.alpha3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{row.f1 ? fmtPct(row.f1.alpha3y) : "--"}</TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(row.f2?.alpha3y ?? 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>{row.f2 ? fmtPct(row.f2.alpha3y) : "--"}</TableCell>
                  <TableCell className="text-right">
                    {row.f1 ? <Badge variant="outline" className={`text-[10px] ${decisionColors[row.f1.decision] || ""}`}>{row.f1.decisionLabel || row.f1.decision}</Badge> : "--"}
                  </TableCell>
                  <TableCell className="text-right">
                    {row.f2 ? <Badge variant="outline" className={`text-[10px] ${decisionColors[row.f2.decision] || ""}`}>{row.f2.decisionLabel || row.f2.decision}</Badge> : "--"}
                  </TableCell>
                  <TableCell className={`text-right font-mono text-sm font-medium ${scoreDelta > 0 ? "text-emerald-700 font-semibold" : scoreDelta < 0 ? "text-red-500" : "text-muted-foreground"}`}>
                    {!isAdded && !isRemoved ? (scoreDelta > 0 ? "+" : "") + scoreDelta.toFixed(2) : "--"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
