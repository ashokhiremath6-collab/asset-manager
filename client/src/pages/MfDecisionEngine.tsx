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
  Loader2,
  BarChart3,
  Shield,
  Zap,
  Activity,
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
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  maxDrawdown: number | null;
  stdDeviation: number | null;
  expenseRatio: number | null;
  aum: number | null;
  fundAge: string | null;
  correlationWithPortfolio: number | null;
  scoreSortino: number;
  scoreSharpe: number;
  scoreDrawdown: number;
  scoreReturns: number;
  scoreCost: number;
  scoreStrategicFit: number;
  compositeScore: number;
  decision: "SELL" | "REDUCE" | "HOLD" | "BUY";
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
  holdFunds: FundScore[];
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
  HOLD: "bg-yellow-500/15 text-yellow-400 border-yellow-500/30",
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
  const color = score >= 3.8 ? "bg-green-500" : score >= 3.3 ? "bg-yellow-500" : score >= 2.8 ? "bg-amber-500" : "bg-red-500";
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

function FundTable({ funds, decision }: { funds: FundScore[]; decision: string }) {
  if (funds.length === 0) return null;

  const DecisionIcon = decision === "BUY" ? ArrowUpCircle : decision === "SELL" ? ArrowDownCircle : decision === "HOLD" ? CheckCircle2 : MinusCircle;
  const title = decision === "BUY" ? "Buy / Add" : decision === "SELL" ? "Sell / Exit" : decision;
  const badgeClass = decisionColors[decision] || "";

  return (
    <Card data-testid={`decision-table-${decision.toLowerCase()}`}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <DecisionIcon className="size-5" />
          <Badge variant="outline" className={badgeClass}>{title}</Badge>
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
                <TableHead className="text-right">Gain</TableHead>
                <TableHead className="text-right">1Y</TableHead>
                <TableHead className="text-right">3Y</TableHead>
                <TableHead className="text-right">Sharpe</TableHead>
                <TableHead className="text-right">Sortino</TableHead>
                <TableHead className="text-right">Max DD</TableHead>
                <TableHead className="text-right">Expense</TableHead>
                <TableHead className="text-right">Corr.</TableHead>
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
                        {fund.portfolioName}{fund.entityName ? ` · ${fund.entityName}` : ""}
                        {fund.category ? ` · ${fund.category}` : ""}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono text-sm">{fmtINR(fund.currentValue)}</TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(fund.unrealisedGainPct ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(fund.unrealisedGainPct)}
                  </TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(fund.return1y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(fund.return1y)}
                  </TableCell>
                  <TableCell className={`text-right font-mono text-sm ${(fund.return3y ?? 0) >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {fmtPct(fund.return3y)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sharpeRatio)}</TableCell>
                  <TableCell className="text-right font-mono text-sm">{fmtNum(fund.sortinoRatio)}</TableCell>
                  <TableCell className="text-right font-mono text-sm text-red-400">{fmtPct(fund.maxDrawdown)}</TableCell>
                  <TableCell className="text-right font-mono text-sm">{fund.expenseRatio != null ? `${fund.expenseRatio.toFixed(2)}%` : "--"}</TableCell>
                  <TableCell className="text-right font-mono text-sm">{fmtNum(fund.correlationWithPortfolio)}</TableCell>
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

  const runEngine = useMutation({
    mutationFn: () => api.runMfDecisionEngine(),
    onSuccess: (data: EngineResult) => setResult(data),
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
            Analyse your mutual fund portfolio using risk-adjusted return scoring to identify buy, hold, reduce, and sell decisions.
          </p>
        </div>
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
              Run Analysis
            </>
          )}
        </Button>
      </div>

      {runEngine.isPending && (
        <Card>
          <CardContent className="py-16 text-center space-y-4">
            <Loader2 className="size-10 mx-auto text-primary animate-spin" />
            <div>
              <p className="font-medium">Running Decision Engine</p>
              <p className="text-sm text-muted-foreground mt-1">
                Fetching NAV histories, computing risk metrics, analysing correlations, and scoring each fund.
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
          {/* Market Regime */}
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

          {/* Portfolio Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3" data-testid="portfolio-summary">
            <Card>
              <CardContent className="p-4 text-center">
                <p className="text-xs text-muted-foreground">Funds Analysed</p>
                <p className="text-xl font-bold">{result.portfolioSummary.fundCount}</p>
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
                <p className="text-xs text-muted-foreground">Total Gain</p>
                <p className={`text-lg font-bold font-mono ${result.portfolioSummary.totalUnrealisedGain >= 0 ? "text-green-500" : "text-red-500"}`}>
                  {fmtINR(result.portfolioSummary.totalUnrealisedGain)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 text-center">
                <p className="text-xs text-muted-foreground">Avg Composite</p>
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
                <p className="text-xs text-muted-foreground">Decision Split</p>
                <div className="flex items-center justify-center gap-1 mt-1">
                  {result.buyFunds.length > 0 && <Badge variant="outline" className={`text-[10px] px-1.5 ${decisionColors.BUY}`}>{result.buyFunds.length}B</Badge>}
                  {result.holdFunds.length > 0 && <Badge variant="outline" className={`text-[10px] px-1.5 ${decisionColors.HOLD}`}>{result.holdFunds.length}H</Badge>}
                  {result.reduceFunds.length > 0 && <Badge variant="outline" className={`text-[10px] px-1.5 ${decisionColors.REDUCE}`}>{result.reduceFunds.length}R</Badge>}
                  {result.sellFunds.length > 0 && <Badge variant="outline" className={`text-[10px] px-1.5 ${decisionColors.SELL}`}>{result.sellFunds.length}S</Badge>}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Score Distribution */}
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
                        <Badge variant="outline" className={`text-[10px] px-1.5 ${decisionColors[fund.decision]}`}>{fund.decision}</Badge>
                        <span className="text-xs font-mono text-muted-foreground">{fund.compositeScore.toFixed(2)}</span>
                      </div>
                    </div>
                    <div className="flex-1 grid grid-cols-6 gap-3">
                      <ScoreBar score={fund.scoreSortino} label="Sortino (30%)" />
                      <ScoreBar score={fund.scoreSharpe} label="Sharpe (15%)" />
                      <ScoreBar score={fund.scoreDrawdown} label="Drawdown (20%)" />
                      <ScoreBar score={fund.scoreReturns} label="Returns (15%)" />
                      <ScoreBar score={fund.correlationWithPortfolio != null ? (5 - fund.correlationWithPortfolio * 5) : 2.5} label="Diversif. (10%)" />
                      <ScoreBar score={fund.scoreCost} label="Cost (10%)" />
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Decision Tables */}
          <div className="space-y-4">
            <FundTable funds={result.buyFunds} decision="BUY" />
            <FundTable funds={result.holdFunds} decision="HOLD" />
            <FundTable funds={result.reduceFunds} decision="REDUCE" />
            <FundTable funds={result.sellFunds} decision="SELL" />
          </div>

          {/* Methodology */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Shield className="size-4" />
                Scoring Methodology
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground space-y-2">
              <p>
                Each fund is scored on 6 dimensions: <strong>Sortino Ratio (30%)</strong> for downside-adjusted returns,{" "}
                <strong>Sharpe Ratio (15%)</strong> for return efficiency, <strong>Max Drawdown (20%)</strong> for risk resilience,{" "}
                <strong>Raw Returns (15%)</strong> blending 1Y (40%) and 3Y CAGR (60%) for absolute performance,{" "}
                <strong>Portfolio Correlation (10%)</strong> for diversification benefit, and <strong>Cost Efficiency (10%)</strong> for expense drag.
              </p>
              <p>
                Composite scores are adjusted for market regime. Decisions: <strong>BUY</strong> (score {"\u2265"} 3.8),{" "}
                <strong>HOLD</strong> (3.3–3.8), <strong>REDUCE</strong> (2.8–3.3), <strong>SELL</strong> ({"<"} 2.8).
              </p>
              <p>
                Risk is acceptable when returns justify it. High volatility is not penalised if Sortino ratio is strong.
                The engine prioritises <em>efficient compounding</em>, not comfort.
              </p>
              <p className="text-[10px] opacity-60 mt-3">
                Analysis generated at {new Date(result.generatedAt).toLocaleString()}. Based on trailing 1-year daily NAV data.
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
                The Decision Engine evaluates each mutual fund on raw returns, risk-adjusted efficiency (Sharpe, Sortino),
                drawdown protection, portfolio correlation, and cost efficiency to generate buy/hold/reduce/sell recommendations.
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
    </div>
  );
}
