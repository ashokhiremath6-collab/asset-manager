import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertTriangle, TrendingDown, Shield, Activity, Play, X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

interface Scenario {
  id: string;
  name: string;
  period: string;
  description: string;
  equityDrawdown: number;
  sectorDrawdowns?: Record<string, number>;
  mcapDrawdowns?: Record<string, number>;
  recoveryMonths: number;
  isCustom?: boolean;
}

const SCENARIOS: Scenario[] = [
  {
    id: "covid",
    name: "COVID-19 Crash",
    period: "Mar 2020",
    description: "Pandemic-driven global market selloff with sharp declines across all asset classes",
    equityDrawdown: -38,
    mcapDrawdowns: { "Mid Cap": -25, "Small Cap": -25 },
    recoveryMonths: 5,
  },
  {
    id: "gfc",
    name: "Global Financial Crisis",
    period: "2008",
    description: "Subprime mortgage crisis triggered global recession and banking collapse",
    equityDrawdown: -60,
    mcapDrawdowns: { "Mid Cap": -70, "Small Cap": -70 },
    recoveryMonths: 24,
  },
  {
    id: "demonetization",
    name: "Demonetization",
    period: "Nov 2016",
    description: "India's sudden demonetization of high-value currency notes",
    equityDrawdown: -15,
    recoveryMonths: 3,
  },
  {
    id: "ilfs",
    name: "IL&FS/NBFC Crisis",
    period: "Sep 2018",
    description: "IL&FS default triggered liquidity crisis across Indian financial sector",
    equityDrawdown: -20,
    sectorDrawdowns: { "Financial Services": -35, "Banking": -35, "Finance": -35, "NBFC": -35 },
    recoveryMonths: 12,
  },
  {
    id: "dotcom",
    name: "Dot-com Bust",
    period: "2000",
    description: "Technology bubble burst with massive declines in IT stocks",
    equityDrawdown: -30,
    sectorDrawdowns: { "IT": -50, "Technology": -50, "Software": -50, "Information Technology": -50 },
    recoveryMonths: 36,
  },
];

// How an asset class behaves in a crisis / black-swan event.
type AssetBehavior = "equity" | "debt" | "cash" | "commodity" | "private" | "insurance";

const BEHAVIOR_LABELS: Record<AssetBehavior, string> = {
  equity: "Equity",
  debt: "Debt / Fixed income",
  cash: "Cash",
  commodity: "Commodity",
  private: "Private equity",
  insurance: "Insurance",
};

// Classify a portfolio line into a crisis behaviour bucket. Server-synthesised entries
// carry an authoritative `type`; user-created manual portfolios (e.g. "LRS – Bank Cash",
// "LRS – Bonds and Debentures") only carry a generic equity-style type, so fall back to
// keyword detection on the portfolio name.
function classifyAsset(type: string, name: string): AssetBehavior {
  const t = (type || "").toUpperCase();
  if (t === "DEBT_FUND" || t === "FIXED_INCOME") return "debt";
  if (t === "INSURANCE") return "insurance";
  if (t === "PRIVATE_INVESTMENT" || t === "PRIVATE_EQUITY") return "private";

  const n = (name || "").toLowerCase();
  if (/\b(cash|savings?|liquid|money\s?market|current account|bank balance|overnight)\b/.test(n)) return "cash";
  // Commodities (incl. gold-linked SGBs) rise in a flight to safety — check before debt
  // so "Sovereign Gold Bond" isn't mis-classified as a plain bond.
  if (/(gold|silver|bullion|commodit|\bsgb\b|sovereign gold|precious metal|platinum)/.test(n)) return "commodity";
  if (/(bond|debenture|\bncd\b|debt|gilt|g-?sec|treasury|fixed deposit|\bfd\b|\bppf\b|\bepf\b|provident|gov(ernment)? securit)/.test(n)) return "debt";
  if (/(insurance|ulip|endowment|term plan|\blic\b|polic(y|ies))/.test(n)) return "insurance";
  return "equity";
}

// In a crash, commodities (gold) typically rally as a flight to safety. Scale the upside
// to ~a quarter of the crash magnitude, capped at +20%.
function commodityMove(equityDrawdown: number): number {
  return Math.min(20, Math.abs(equityDrawdown) * 0.25) / 100;
}

interface StressResult {
  currentValue: number;
  stressedValue: number;
  impact: number;
  impactPct: number;
  recoveryMonths: number;
  portfolioBreakdown: Array<{
    name: string;
    type: string;
    behavior: AssetBehavior;
    currentValue: number;
    stressedValue: number;
    impact: number;
    impactPct: number;
  }>;
  mostVulnerable: string;
  mostVulnerableImpactPct: number;
}

export default function StressTest() {
  const [customDrawdown, setCustomDrawdown] = useState<string>("-20");
  const [activeScenario, setActiveScenario] = useState<Scenario | null>(null);
  const [result, setResult] = useState<StressResult | null>(null);
  const [showResults, setShowResults] = useState(false);

  const { data: dashboardData, isLoading: dashLoading } = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.getDashboard,
  });

  const { data: portfolios, isLoading: portLoading } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
  });

  const { data: classData } = useQuery({
    queryKey: ["dashboard-classification"],
    queryFn: api.getDashboardClassification,
    staleTime: 5 * 60 * 1000,
  });

  const isLoading = dashLoading || portLoading;

  const totalValue = dashboardData?.totalValue || 0;

  const runScenario = (scenario: Scenario) => {
    if (!dashboardData || !portfolios) return;

    const portfolioBreakdown = (dashboardData.portfolioBreakdown || []).map((p: any) => {
      const val = p.valueInr || p.value || 0;
      const behavior = classifyAsset(p.type, p.name);
      if (val <= 0) return { name: p.name, type: p.type, behavior, currentValue: 0, stressedValue: 0, impact: 0, impactPct: 0 };

      let drawdown: number;

      if (behavior === "cash" || behavior === "debt" || behavior === "insurance") {
        // Capital-preserving / fixed-value assets hold steady in a crisis.
        drawdown = 0;
      } else if (behavior === "commodity") {
        // Commodities (gold) rally in a flight to safety.
        drawdown = commodityMove(scenario.equityDrawdown);
      } else if (behavior === "private") {
        // Private equity is marked down less and more slowly — roughly half the public drop.
        drawdown = (scenario.equityDrawdown / 100) * 0.5;
      } else {
        // Equities (direct, MF, PMS, foreign): full drawdown, refined by sector / market-cap shocks.
        drawdown = scenario.equityDrawdown / 100;

        if (scenario.sectorDrawdowns && classData?.sectorBreakdown) {
          const sectorTotal = Object.values(classData.sectorBreakdown as Record<string, number>).reduce((s: number, v: number) => s + v, 0);
          if (sectorTotal > 0) {
            let weightedDrawdown = 0;
            for (const [sector, sectorValue] of Object.entries(classData.sectorBreakdown as Record<string, number>)) {
              const weight = sectorValue / sectorTotal;
              const sectorDd = Object.entries(scenario.sectorDrawdowns).find(([key]) =>
                sector.toLowerCase().includes(key.toLowerCase())
              );
              if (sectorDd) {
                weightedDrawdown += weight * (sectorDd[1] / 100);
              } else {
                weightedDrawdown += weight * (scenario.equityDrawdown / 100);
              }
            }
            drawdown = weightedDrawdown;
          }
        }

        if (scenario.mcapDrawdowns && p.type !== "MUTUAL_FUND") {
          const mcapBreakdown = classData?.mcapBreakdown as Record<string, number> | undefined;
          if (mcapBreakdown) {
            const mcapTotal = Object.values(mcapBreakdown).reduce((s: number, v: number) => s + v, 0);
            if (mcapTotal > 0) {
              let weightedDrawdown = 0;
              for (const [cap, capValue] of Object.entries(mcapBreakdown)) {
                const weight = capValue / mcapTotal;
                const capDd = scenario.mcapDrawdowns[cap];
                if (capDd !== undefined) {
                  weightedDrawdown += weight * (capDd / 100);
                } else {
                  weightedDrawdown += weight * (scenario.equityDrawdown / 100);
                }
              }
              drawdown = weightedDrawdown;
            }
          }
        }
      }

      const stressedValue = val * (1 + drawdown);
      const impact = val - stressedValue;

      return {
        name: p.name,
        type: p.type,
        behavior,
        currentValue: val,
        stressedValue: Math.max(0, stressedValue),
        impact,
        impactPct: val > 0 ? (impact / val) * 100 : 0,
      };
    });

    const totalCurrent = portfolioBreakdown.reduce((s: number, p: any) => s + p.currentValue, 0);
    const totalStressed = portfolioBreakdown.reduce((s: number, p: any) => s + p.stressedValue, 0);
    const totalImpact = totalCurrent - totalStressed;

    const mostVulnerable = portfolioBreakdown.length > 0
      ? portfolioBreakdown.reduce((max: any, p: any) => p.impactPct > max.impactPct ? p : max, portfolioBreakdown[0])
      : null;

    setResult({
      currentValue: totalCurrent,
      stressedValue: totalStressed,
      impact: totalImpact,
      impactPct: totalCurrent > 0 ? (totalImpact / totalCurrent) * 100 : 0,
      recoveryMonths: scenario.recoveryMonths,
      portfolioBreakdown,
      mostVulnerable: mostVulnerable?.name || "N/A",
      mostVulnerableImpactPct: mostVulnerable?.impactPct || 0,
    });
    setActiveScenario(scenario);
    setShowResults(true);
  };

  const handleCustomRun = () => {
    const dd = parseFloat(customDrawdown);
    if (isNaN(dd)) return;
    const customScenario: Scenario = {
      id: "custom",
      name: "Custom Scenario",
      period: "User Defined",
      description: `Custom drawdown of ${dd}%`,
      equityDrawdown: dd < 0 ? dd : -dd,
      recoveryMonths: Math.round(Math.abs(dd) * 0.5),
    };
    runScenario(customScenario);
  };

  const worstCase = SCENARIOS.reduce((worst, s) =>
    s.equityDrawdown < worst.equityDrawdown ? s : worst, SCENARIOS[0]);
  const worstImpact = totalValue * (Math.abs(worstCase.equityDrawdown) / 100);

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-lg" />)}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-48 w-full rounded-lg" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500" data-testid="page-stress-test">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-stress-test-title">Stress Testing</h2>
        <p className="text-muted-foreground">Model portfolio impact under historical crash scenarios</p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card data-testid="card-total-current-value" className="border-primary/20 bg-primary/5">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Current Value</CardTitle>
            <Shield className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-current-value">{formatCurrency(totalValue)}</div>
            <p className="text-xs text-muted-foreground mt-1">Across all portfolios</p>
          </CardContent>
        </Card>

        <Card data-testid="card-worst-case" className="border-red-500/20 bg-red-500/5">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Worst Case Impact</CardTitle>
            <TrendingDown className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono text-red-600 dark:text-red-400" data-testid="text-worst-impact">
              -{formatCurrency(worstImpact)}
            </div>
            <p className="text-xs text-muted-foreground mt-1">{worstCase.name} ({worstCase.equityDrawdown}%)</p>
          </CardContent>
        </Card>

        <Card data-testid="card-most-vulnerable">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Most Vulnerable</CardTitle>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-most-vulnerable">
              {result?.mostVulnerable || "Run a scenario"}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {result ? `${result.mostVulnerableImpactPct.toFixed(1)}% potential loss` : "Click Run Scenario to analyze"}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {SCENARIOS.map((scenario) => (
          <Card key={scenario.id} data-testid={`card-scenario-${scenario.id}`} className="relative overflow-hidden hover:shadow-md transition-shadow">
            <CardHeader>
              <div className="flex items-center justify-between">
                <Badge variant="outline" className="text-xs" data-testid={`badge-period-${scenario.id}`}>{scenario.period}</Badge>
                <Badge variant="destructive" className="text-xs font-mono" data-testid={`badge-drawdown-${scenario.id}`}>
                  {scenario.equityDrawdown}%
                </Badge>
              </div>
              <CardTitle className="text-lg mt-2" data-testid={`text-scenario-name-${scenario.id}`}>{scenario.name}</CardTitle>
              <CardDescription className="text-xs">{scenario.description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Equity Drawdown</span>
                  <span className="font-mono">{scenario.equityDrawdown}%</span>
                </div>
                <Progress value={Math.abs(scenario.equityDrawdown)} className="h-2" />
              </div>
              {scenario.mcapDrawdowns && (
                <div className="text-xs text-muted-foreground">
                  {Object.entries(scenario.mcapDrawdowns).map(([cap, dd]) => (
                    <span key={cap} className="mr-2">{cap}: {dd}%</span>
                  ))}
                </div>
              )}
              {scenario.sectorDrawdowns && (
                <div className="text-xs text-muted-foreground">
                  {Object.entries(scenario.sectorDrawdowns).slice(0, 2).map(([sector, dd]) => (
                    <span key={sector} className="mr-2">{sector}: {dd}%</span>
                  ))}
                </div>
              )}
              <div className="text-xs text-muted-foreground flex items-center gap-1">
                <Activity className="size-3" />
                Recovery: ~{scenario.recoveryMonths} months
              </div>
              <Button
                size="sm"
                className="w-full"
                onClick={() => runScenario(scenario)}
                data-testid={`button-run-${scenario.id}`}
              >
                <Play className="size-3 mr-1" /> Run Scenario
              </Button>
            </CardContent>
          </Card>
        ))}

        <Card data-testid="card-scenario-custom" className="relative overflow-hidden hover:shadow-md transition-shadow border-dashed">
          <CardHeader>
            <div className="flex items-center justify-between">
              <Badge variant="outline" className="text-xs">Custom</Badge>
            </div>
            <CardTitle className="text-lg mt-2">Custom Scenario</CardTitle>
            <CardDescription className="text-xs">Define your own drawdown percentage</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <label className="text-xs font-medium">Drawdown %</label>
              <Input
                type="number"
                value={customDrawdown}
                onChange={(e) => setCustomDrawdown(e.target.value)}
                placeholder="-20"
                className="font-mono"
                data-testid="input-custom-drawdown"
              />
            </div>
            <div className="text-xs text-muted-foreground flex items-center gap-1">
              <Activity className="size-3" />
              Recovery: ~{Math.round(Math.abs(parseFloat(customDrawdown) || 0) * 0.5)} months (est.)
            </div>
            <Button
              size="sm"
              className="w-full"
              onClick={handleCustomRun}
              data-testid="button-run-custom"
            >
              <Play className="size-3 mr-1" /> Run Scenario
            </Button>
          </CardContent>
        </Card>
      </div>

      <Dialog open={showResults} onOpenChange={setShowResults}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2" data-testid="text-result-title">
              <AlertTriangle className="size-5 text-amber-500" />
              {activeScenario?.name} — Stress Test Results
            </DialogTitle>
          </DialogHeader>

          {result && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div className="rounded-lg border p-4" data-testid="result-current-value">
                  <p className="text-xs text-muted-foreground">Current Portfolio Value</p>
                  <p className="text-xl font-bold font-mono">{formatCurrency(result.currentValue)}</p>
                </div>
                <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900 p-4" data-testid="result-stressed-value">
                  <p className="text-xs text-muted-foreground">Stressed Value</p>
                  <p className="text-xl font-bold font-mono text-red-600 dark:text-red-400">{formatCurrency(result.stressedValue)}</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div className="text-center p-3 rounded-lg bg-muted/50" data-testid="result-total-impact">
                  <p className="text-xs text-muted-foreground">Total Impact</p>
                  <p className={`text-lg font-bold font-mono ${result.impact > 0.5 ? "text-red-600 dark:text-red-400" : result.impact < -0.5 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}>
                    {result.impact > 0.5 ? "-" : result.impact < -0.5 ? "+" : ""}{formatCurrency(Math.abs(result.impact))}
                  </p>
                </div>
                <div className="text-center p-3 rounded-lg bg-muted/50" data-testid="result-impact-pct">
                  <p className="text-xs text-muted-foreground">Impact %</p>
                  <p className={`text-lg font-bold font-mono ${result.impactPct > 0.05 ? "text-red-600 dark:text-red-400" : result.impactPct < -0.05 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}>
                    {result.impactPct > 0.05 ? "-" : result.impactPct < -0.05 ? "+" : ""}{Math.abs(result.impactPct).toFixed(1)}%
                  </p>
                </div>
                <div className="text-center p-3 rounded-lg bg-muted/50" data-testid="result-recovery">
                  <p className="text-xs text-muted-foreground">Est. Recovery</p>
                  <p className="text-lg font-bold font-mono">{result.recoveryMonths} months</p>
                </div>
              </div>

              <div>
                <h4 className="text-sm font-semibold mb-3">Per-Portfolio Breakdown</h4>
                <div className="space-y-2">
                  {result.portfolioBreakdown
                    .sort((a, b) => b.impactPct - a.impactPct)
                    .map((p, i) => {
                      const isGain = p.impact < -0.5;
                      const isFlat = !isGain && Math.abs(p.impactPct) < 0.05;
                      const color = isGain
                        ? "text-emerald-600 dark:text-emerald-400"
                        : isFlat
                        ? "text-muted-foreground"
                        : "text-red-600 dark:text-red-400";
                      const sign = isGain ? "+" : isFlat ? "" : "-";
                      return (
                        <div key={i} className="flex items-center justify-between py-2 px-3 rounded-lg border" data-testid={`result-portfolio-${i}`}>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <p className="text-sm font-medium truncate">{p.name}</p>
                              <Badge variant="outline" className="text-[10px] shrink-0">{BEHAVIOR_LABELS[p.behavior]}</Badge>
                            </div>
                            <div className="flex items-center gap-2 mt-1">
                              <Progress value={Math.min(Math.abs(p.impactPct), 100)} className="h-1.5 flex-1 max-w-[120px]" />
                              <span className={`text-xs font-mono ${color}`}>{sign}{Math.abs(p.impactPct).toFixed(1)}%</span>
                            </div>
                          </div>
                          <div className="text-right ml-4">
                            <p className="text-xs text-muted-foreground font-mono">{formatCurrency(p.currentValue)} → {formatCurrency(p.stressedValue)}</p>
                            <p className={`text-xs font-mono ${color}`}>{sign}{formatCurrency(Math.abs(p.impact))}</p>
                          </div>
                        </div>
                      );
                    })}
                </div>
                <div className="mt-3 text-[11px] text-muted-foreground leading-relaxed">
                  <span className="font-medium">Asset-class assumptions:</span> equities take the full
                  scenario drawdown (refined by sector / market-cap shocks); private equity is marked down
                  ~half as much; debt &amp; fixed income, insurance and cash hold their value; commodities
                  rise in a flight to safety.
                </div>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-900 p-4" data-testid="result-recovery-note">
                <div className="flex items-center gap-2 mb-2">
                  <Activity className="size-4 text-amber-600" />
                  <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">Recovery Timeline</p>
                </div>
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Based on historical data from the {activeScenario?.name} ({activeScenario?.period}), markets took approximately {result.recoveryMonths} months to recover to pre-crash levels. Individual portfolio recovery may vary based on sector composition and market cap allocation.
                </p>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}