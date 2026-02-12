import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  compositeScore: number;
  decision: "SELL" | "REDUCE" | "HOLD_WATCH" | "HOLD_ACCUMULATE" | "BUY";
  decisionLabel: string;
  decisionReason: string;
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
  };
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

const fmtPct = (v: number | null, decimals = 1) => {
  if (v == null) return "--";
  return `${v >= 0 ? "+" : ""}${v.toFixed(decimals)}%`;
};

const fmtNum = (v: number | null, decimals = 2) => {
  if (v == null) return "--";
  return v.toFixed(decimals);
};

const decisionColors: Record<string, string> = {
  SELL: "bg-red-500/15 text-red-400 border-red-500/30",
  REDUCE: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  HOLD_WATCH: "bg-yellow-500/15 text-yellow-400 border-yellow-500/30",
  HOLD_ACCUMULATE: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  BUY: "bg-green-500/15 text-green-400 border-green-500/30",
};

const regimeColors: Record<string, string> = {
  BULL_EARLY: "bg-green-500/15 text-green-400 border-green-500/30",
  BULL_MID: "bg-green-500/15 text-green-400 border-green-500/30",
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

function FundTable({ funds, decision, label }: { funds: FundScore[]; decision: string; label: string }) {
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
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[200px]">Fund</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead className="text-right">Gain (Inv.)</TableHead>
                <TableHead className="text-right">3Y α</TableHead>
                <TableHead className="text-right">5Y α</TableHead>
                <TableHead className="text-right">1Y</TableHead>
                <TableHead className="text-right">3Y</TableHead>
                <TableHead className="text-right">Sortino</TableHead>
                <TableHead className="text-right">Sharpe</TableHead>
                <TableHead className="text-right">Max DD</TableHead>
                <TableHead className="text-right">Score</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {funds.map((fund) => (
                <TableRow key={fund.schemeCode} data-testid={`fund-row-${fund.schemeCode}`}>
                  <TableCell>
                    <div>
                      <p className="font-medium text-sm truncate max-w-[250px]" title={fund.fundName}>{fund.fundName}</p>
                      <p className="text-xs text-muted-foreground">
                        {fund.portfolioName}{fund.entityName ? ` \u00b7 ${fund.entityName}` : ""}
                        {fund.category ? ` \u00b7 ${fund.category}` : ""}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono text-sm">{fmtINR(fund.currentValue)}</TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(fund.unrealisedGainPct ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(fund.unrealisedGainPct)}
                  </TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(fund.alpha3y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(fund.alpha3y)}
                  </TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(fund.alpha5y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(fund.alpha5y)}
                  </TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(fund.return1y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(fund.return1y)}
                  </TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(fund.return3y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(fund.return3y)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sortinoRatio)}</TableCell>
                  <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sharpeRatio)}</TableCell>
                  <TableCell className="text-right font-mono text-sm text-red-400">{fmtPct(fund.maxDrawdown)}</TableCell>
                  <TableCell className="text-right">
                    <Badge variant="outline" className={`font-mono ${decisionColors[fund.decision]}`}>
                      {fund.compositeScore.toFixed(2)}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
    </Card>
  );
}

export default function MfDecisionEngine() {
  const [result, setResult] = useState<EngineResult | null>(null);
  const [topMarketResult, setTopMarketResult] = useState<TopMarketResult | null>(null);

  const runEngine = useMutation({
    mutationFn: () => api.runMfDecisionEngine(),
    onSuccess: (data: EngineResult) => setResult(data),
  });

  const runTopMarket = useMutation({
    mutationFn: () => api.runMfDecisionEngineTopMarket(),
    onSuccess: (data: TopMarketResult) => setTopMarketResult(data),
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-300" data-testid="mf-decision-engine-page">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Brain className="size-6 text-primary" />
            MF Decision Engine
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Maximise risk-adjusted returns. Score each fund on benchmark-relative alpha, risk efficiency, drawdown resilience, diversification, and cost.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={() => runTopMarket.mutate()}
            disabled={runTopMarket.isPending}
            variant="outline"
            data-testid="button-run-top-market-header"
          >
            {runTopMarket.isPending ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                Analysing...
              </>
            ) : (
              <>
                <Globe className="mr-2 size-4" />
                Top 20 Market Funds
              </>
            )}
          </Button>
          <Button
            onClick={() => runEngine.mutate()}
            disabled={runEngine.isPending}
            size="lg"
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
        </div>
      </div>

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
                  <p className={`text-sm font-mono font-medium ${(result.marketRegime.niftyReturn1m ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(result.marketRegime.niftyReturn1m)}
                  </p>
                </div>
                <div className="text-center p-2 bg-muted/30 rounded">
                  <p className="text-xs text-muted-foreground">3M Return</p>
                  <p className={`text-sm font-mono font-medium ${(result.marketRegime.niftyReturn3m ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(result.marketRegime.niftyReturn3m)}
                  </p>
                </div>
                <div className="text-center p-2 bg-muted/30 rounded">
                  <p className="text-xs text-muted-foreground">6M Return</p>
                  <p className={`text-sm font-mono font-medium ${(result.marketRegime.niftyReturn6m ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(result.marketRegime.niftyReturn6m)}
                  </p>
                </div>
                <div className="text-center p-2 bg-muted/30 rounded">
                  <p className="text-xs text-muted-foreground">1Y Return</p>
                  <p className={`text-sm font-mono font-medium ${(result.marketRegime.niftyReturn1y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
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
                <p className={`text-lg font-bold font-mono ${result.portfolioSummary.totalUnrealisedGain >= 0 ? "text-green-500" : "text-red-500"}`}>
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

          {result.benchmarkReturns && (
            <Card>
              <CardContent className="py-3 px-4">
                <div className="flex items-center gap-4 text-xs">
                  <span className="text-muted-foreground font-medium">Benchmark: {result.benchmarkReturns.label}</span>
                  <span className="text-muted-foreground">1Y: <span className={`font-mono ${(result.benchmarkReturns.return1y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>{fmtPct(result.benchmarkReturns.return1y)}</span></span>
                  <span className="text-muted-foreground">3Y CAGR: <span className={`font-mono ${(result.benchmarkReturns.return3y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>{fmtPct(result.benchmarkReturns.return3y)}</span></span>
                  <span className="text-muted-foreground">5Y CAGR: <span className={`font-mono ${(result.benchmarkReturns.return5y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>{fmtPct(result.benchmarkReturns.return5y)}</span></span>
                  <span className="text-muted-foreground ml-auto italic">Alpha = Fund CAGR - Benchmark CAGR</span>
                </div>
                {((result.skippedFundNames?.length ?? 0) > 0 || (result.deduplicatedFundNames?.length ?? 0) > 0) && (
                  <div className="flex items-start gap-4 text-[11px] mt-2 pt-2 border-t border-muted/50">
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
                )}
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
                      {(fund.alpha3y !== null || fund.alpha5y !== null) && (
                        <p className="text-[10px] text-muted-foreground mt-0.5">
                          {fund.alpha3y !== null && <span className={fund.alpha3y >= 0 ? "text-green-500" : "text-red-500"}>{`3Yα ${fmtPct(fund.alpha3y)}`}</span>}
                          {fund.alpha3y !== null && fund.alpha5y !== null && " "}
                          {fund.alpha5y !== null && <span className={fund.alpha5y >= 0 ? "text-green-500" : "text-red-500"}>{`5Yα ${fmtPct(fund.alpha5y)}`}</span>}
                        </p>
                      )}
                    </div>
                    <div className="flex-1 grid grid-cols-6 gap-3">
                      <ScoreBar score={fund.scoreReturns} label="Returns (30%)" />
                      <ScoreBar score={fund.scoreSortino} label="Sortino (25%)" />
                      <ScoreBar score={fund.scoreSharpe} label="Sharpe (15%)" />
                      <ScoreBar score={fund.scoreDrawdown} label="Drawdown (15%)" />
                      <ScoreBar score={fund.scoreDiversification} label="Diversif. (10%)" />
                      <ScoreBar score={fund.scoreCost} label="Cost (5%)" />
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="space-y-4">
            <FundTable funds={result.buyFunds} decision="BUY" label="Buy / Add" />
            <FundTable funds={result.holdAccumulateFunds} decision="HOLD_ACCUMULATE" label="Hold / Accumulate" />
            <FundTable funds={result.holdWatchFunds} decision="HOLD_WATCH" label="Hold / Watch" />
            <FundTable funds={result.reduceFunds} decision="REDUCE" label="Reduce" />
            <FundTable funds={result.sellFunds} decision="SELL" label="Sell / Replace" />
          </div>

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
                The Decision Engine scores each mutual fund on benchmark-relative alpha, risk-adjusted efficiency (Sortino, Sharpe),
                drawdown resilience, portfolio diversification, and cost to generate buy/hold/reduce/sell decisions.
                Designed to maximise risk-adjusted returns.
              </p>
            </div>
            <Button
              onClick={() => runEngine.mutate()}
              size="lg"
              className="mt-4"
              data-testid="button-run-engine-cta"
            >
              <Zap className="mr-2 size-4" />
              Run Analysis
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="border-t pt-6 mt-2" data-testid="top-market-section">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight flex items-center gap-2">
              <Globe className="size-5 text-primary" />
              Top 20 Market-Wide Funds
            </h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Best-performing funds across all categories, scored using the same decision engine model.
            </p>
          </div>
          <Button
            onClick={() => runTopMarket.mutate()}
            disabled={runTopMarket.isPending}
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
        </div>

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
              <Card className="mb-4">
                <CardContent className="py-3 px-4">
                  <div className="flex items-center gap-4 text-xs">
                    <span className="text-muted-foreground font-medium">Benchmark: {topMarketResult.benchmarkReturns.label}</span>
                    <span className="text-muted-foreground">1Y: <span className={`font-mono ${(topMarketResult.benchmarkReturns.return1y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>{fmtPct(topMarketResult.benchmarkReturns.return1y)}</span></span>
                    <span className="text-muted-foreground">3Y CAGR: <span className={`font-mono ${(topMarketResult.benchmarkReturns.return3y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>{fmtPct(topMarketResult.benchmarkReturns.return3y)}</span></span>
                    <span className="text-muted-foreground">5Y CAGR: <span className={`font-mono ${(topMarketResult.benchmarkReturns.return5y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>{fmtPct(topMarketResult.benchmarkReturns.return5y)}</span></span>
                    <span className="text-muted-foreground ml-auto">{topMarketResult.funds.length} funds scored</span>
                  </div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8 text-center">#</TableHead>
                        <TableHead className="min-w-[220px]">Fund</TableHead>
                        <TableHead className="text-right">3Y α</TableHead>
                        <TableHead className="text-right">5Y α</TableHead>
                        <TableHead className="text-right">1Y</TableHead>
                        <TableHead className="text-right">3Y</TableHead>
                        <TableHead className="text-right">5Y</TableHead>
                        <TableHead className="text-right">Sortino</TableHead>
                        <TableHead className="text-right">Sharpe</TableHead>
                        <TableHead className="text-right">Max DD</TableHead>
                        <TableHead className="text-right">Score</TableHead>
                        <TableHead className="text-right">Decision</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {topMarketResult.funds.map((fund, idx) => (
                        <TableRow key={fund.schemeCode} data-testid={`top-fund-row-${fund.schemeCode}`}>
                          <TableCell className="text-center text-muted-foreground font-mono text-sm">{idx + 1}</TableCell>
                          <TableCell>
                            <div>
                              <p className="font-medium text-sm truncate max-w-[280px]" title={fund.fundName}>{fund.fundName}</p>
                              <p className="text-xs text-muted-foreground">
                                {fund.entityName || ""}
                                {fund.category ? `${fund.entityName ? " · " : ""}${fund.category}` : ""}
                              </p>
                            </div>
                          </TableCell>
                          <TableCell className={`text-right font-mono text-sm ${(fund.alpha3y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                            {fmtPct(fund.alpha3y)}
                          </TableCell>
                          <TableCell className={`text-right font-mono text-sm ${(fund.alpha5y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                            {fmtPct(fund.alpha5y)}
                          </TableCell>
                          <TableCell className={`text-right font-mono text-sm ${(fund.return1y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                            {fmtPct(fund.return1y)}
                          </TableCell>
                          <TableCell className={`text-right font-mono text-sm ${(fund.return3y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                            {fmtPct(fund.return3y)}
                          </TableCell>
                          <TableCell className={`text-right font-mono text-sm ${(fund.return5y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                            {fmtPct(fund.return5y)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sortinoRatio)}</TableCell>
                          <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sharpeRatio)}</TableCell>
                          <TableCell className="text-right font-mono text-sm text-red-400">{fmtPct(fund.maxDrawdown)}</TableCell>
                          <TableCell className="text-right">
                            <span className="font-mono font-medium">{fund.compositeScore.toFixed(2)}</span>
                          </TableCell>
                          <TableCell className="text-right">
                            <Badge variant="outline" className={`text-[10px] px-1.5 ${decisionColors[fund.decision]}`}>
                              {fund.decisionLabel}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>

            <Card className="mt-4">
              <CardContent className="p-4 space-y-2">
                {topMarketResult.funds.map((fund) => (
                  <div key={fund.schemeCode} className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{fund.fundName.split(" ").slice(0, 4).join(" ")}:</span>{" "}
                    {fund.decisionReason}
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="mt-4">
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
                            {fund.alpha3y !== null && <span className={fund.alpha3y >= 0 ? "text-green-500" : "text-red-500"}>{`3Yα ${fmtPct(fund.alpha3y)}`}</span>}
                            {fund.alpha3y !== null && fund.alpha5y !== null && " "}
                            {fund.alpha5y !== null && <span className={fund.alpha5y >= 0 ? "text-green-500" : "text-red-500"}>{`5Yα ${fmtPct(fund.alpha5y)}`}</span>}
                          </p>
                        )}
                      </div>
                      <div className="flex-1 grid grid-cols-6 gap-3">
                        <ScoreBar score={fund.scoreReturns} label="Returns (30%)" />
                        <ScoreBar score={fund.scoreSortino} label="Sortino (25%)" />
                        <ScoreBar score={fund.scoreSharpe} label="Sharpe (15%)" />
                        <ScoreBar score={fund.scoreDrawdown} label="Drawdown (15%)" />
                        <ScoreBar score={fund.scoreDiversification} label="Diversif. (10%)" />
                        <ScoreBar score={fund.scoreCost} label="Cost (5%)" />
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
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
