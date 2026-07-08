import { useState, useMemo, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Trophy,
  ArrowUpDown,
  Search,
  TrendingUp,
  Shield,
  BarChart3,
  Activity,
  Star,
  ChevronDown,
  ChevronRight,
  Info,
  GitCompareArrows,
  X,
  ArrowLeft,
  Crown,
  Calendar,
  IndianRupee,
  Target,
  Gauge,
  TrendingDown,
  CheckCircle2,
} from "lucide-react";

interface PmsScheme {
  id: string;
  strategyName: string;
  managerName: string;
  fundManagerPerson: string | null;
  category: string | null;
  aumCr: number | null;
  return1m: number | null;
  return3m: number | null;
  return6m: number | null;
  return1y: number | null;
  return2y: number | null;
  return3y: number | null;
  return5y: number | null;
  returnSI: number | null;
  alpha1y: number | null;
  alphaSI: number | null;
  beta1y: number | null;
  sd1y: number | null;
  sharpe1y: number | null;
  infoRatioSI: number | null;
  relativeAlpha1y: number | null;
  pctPositiveMonths: number | null;
  consistencyRatio: number | null;
  benchmark: string | null;
  inceptionDate: string | null;
  minInvestmentLacs: number | null;
  feeStructure: string | null;
  source: string | null;
  asOfDate: string | null;
}

type SortKey = "compositeScore" | "infoRatioSI" | "sharpe1y" | "alpha1y" | "alphaSI" | "aumCr" | "return1y" | "return3y" | "return5y" | "returnSI" | "consistencyRatio" | "sd1y" | "beta1y" | "pctPositiveMonths" | "relativeAlpha1y";

type RiskFilter = "all" | "low" | "moderate" | "high";

// ===== Fund age helpers =====
// Returns/risk metrics for periods longer than fund age must be hidden (rule from replit.md).
// Shared across PMS / MF / ETF / SIF / PE league tables and detail views.
import { getFundAgeYears, isOldEnoughFor, isYoungFund, fmtPctForPeriod } from "@/lib/fundAge";

function computeCompositeScore(s: PmsScheme): number {
  // Age-aware composite: renormalize ONLY the weights that are excluded because
  // the fund is too young for that period. Generic missing-data (feed gaps for
  // funds old enough) still contributes 0 and keeps its weight in the denominator —
  // preserving the original penalty semantics for data quality.
  const ok1Y = isOldEnoughFor(s.inceptionDate, 1);
  const ok3Y = isOldEnoughFor(s.inceptionDate, 3);
  type Comp = { weight: number; contrib: number; ageExcluded: boolean };
  const components: Comp[] = [
    { weight: 0.20, contrib: s.alphaSI != null ? Math.min(s.alphaSI, 30) * 0.20 : 0, ageExcluded: false },
    { weight: 0.15, contrib: (s.alpha1y != null && ok1Y) ? Math.min(s.alpha1y, 30) * 0.15 : 0, ageExcluded: !ok1Y },
    { weight: 0.15, contrib: (s.return3y != null && ok3Y) ? Math.min(s.return3y, 40) * 0.15 : 0, ageExcluded: !ok3Y },
    { weight: 0.12, contrib: (s.sharpe1y != null && ok1Y) ? s.sharpe1y * 8 * 0.12 : 0, ageExcluded: !ok1Y },
    { weight: 0.12, contrib: s.infoRatioSI != null ? s.infoRatioSI * 8 * 0.12 : 0, ageExcluded: false },
    { weight: 0.10, contrib: s.consistencyRatio != null ? (s.consistencyRatio / 100) * 10 * 0.10 : 0, ageExcluded: false },
    { weight: 0.10, contrib: (s.return1y != null && ok1Y) ? Math.min(s.return1y, 50) * 0.10 : 0, ageExcluded: !ok1Y },
    { weight: 0.06, contrib: (s.sd1y != null && ok1Y) ? Math.max(0, (25 - s.sd1y)) * 0.06 : 0, ageExcluded: !ok1Y },
  ];
  const rawScore = components.reduce((acc, c) => acc + c.contrib, 0);
  const ageExcludedWeight = components.reduce((acc, c) => acc + (c.ageExcluded ? c.weight : 0), 0);
  const eligibleWeight = 1.0 - ageExcludedWeight;
  if (eligibleWeight <= 0) return 0;
  // Scale ONLY for age-excluded weight; data-missing-with-eligible-age still penalizes.
  return rawScore / eligibleWeight;
}

interface ScoreComponent { label: string; weight: number; contrib: number; maxContrib: number; hasData: boolean; ageRestricted?: boolean; }
function computeScoreBreakdown(s: PmsScheme): ScoreComponent[] {
  const ok1Y = isOldEnoughFor(s.inceptionDate, 1);
  const ok3Y = isOldEnoughFor(s.inceptionDate, 3);
  return [
    { label: "Alpha (Since Inception)", weight: 20, contrib: s.alphaSI != null ? Math.min(s.alphaSI, 30) * 0.20 : 0, maxContrib: 30 * 0.20, hasData: s.alphaSI != null },
    { label: "Alpha (1Y)", weight: 15, contrib: (s.alpha1y != null && ok1Y) ? Math.min(s.alpha1y, 30) * 0.15 : 0, maxContrib: 30 * 0.15, hasData: s.alpha1y != null && ok1Y, ageRestricted: !ok1Y },
    { label: "Return 3Y CAGR", weight: 15, contrib: (s.return3y != null && ok3Y) ? Math.min(s.return3y, 40) * 0.15 : 0, maxContrib: 40 * 0.15, hasData: s.return3y != null && ok3Y, ageRestricted: !ok3Y },
    { label: "Sharpe Ratio (1Y)", weight: 12, contrib: (s.sharpe1y != null && ok1Y) ? Math.max(0, s.sharpe1y) * 8 * 0.12 : 0, maxContrib: 3 * 8 * 0.12, hasData: s.sharpe1y != null && ok1Y, ageRestricted: !ok1Y },
    { label: "Info Ratio (Since Inc.)", weight: 12, contrib: s.infoRatioSI != null ? Math.max(0, s.infoRatioSI) * 8 * 0.12 : 0, maxContrib: 2 * 8 * 0.12, hasData: s.infoRatioSI != null },
    { label: "Consistency", weight: 10, contrib: s.consistencyRatio != null ? (s.consistencyRatio / 100) * 10 * 0.10 : 0, maxContrib: 10 * 0.10, hasData: s.consistencyRatio != null },
    { label: "Return 1Y", weight: 10, contrib: (s.return1y != null && ok1Y) ? Math.min(s.return1y, 50) * 0.10 : 0, maxContrib: 50 * 0.10, hasData: s.return1y != null && ok1Y, ageRestricted: !ok1Y },
    { label: "Low Volatility (SD)", weight: 6, contrib: (s.sd1y != null && ok1Y) ? Math.max(0, (25 - s.sd1y)) * 0.06 : 0, maxContrib: 25 * 0.06, hasData: s.sd1y != null && ok1Y, ageRestricted: !ok1Y },
  ];
}

function getRiskLevel(s: PmsScheme): "low" | "moderate" | "high" | "unknown" {
  if (s.sd1y == null && s.beta1y == null) return "unknown";
  const sd = s.sd1y ?? 15;
  const beta = s.beta1y ?? 1;
  if (sd > 20 || beta > 1.1) return "high";
  if (sd > 14 || beta > 0.9) return "moderate";
  return "low";
}

function computeDownsideScore(s: PmsScheme): number | null {
  let score = 0; let pts = 0;
  if (s.sd1y != null) { score += Math.max(0, Math.min(10, (25 - s.sd1y) / 1.5)); pts++; }
  if (s.beta1y != null) { score += Math.max(0, Math.min(10, (1.2 - s.beta1y) / 0.12)); pts++; }
  if (s.pctPositiveMonths != null) { score += Math.max(0, Math.min(10, (s.pctPositiveMonths - 40) / 6)); pts++; }
  if (s.consistencyRatio != null) { score += Math.max(0, Math.min(10, s.consistencyRatio / 10)); pts++; }
  if (pts === 0) return null;
  return Math.round((score / pts) * 10) / 10;
}

function computeSignal(s: PmsScheme, allSchemes: PmsScheme[]): { label: string; color: string; bg: string; quartile: number; pctile: number } {
  const peers = allSchemes.filter(p => p.category === s.category && p.category != null);
  const pool = peers.length >= 4 ? peers : allSchemes;
  const scores = pool.map(p => computeCompositeScore(p)).sort((a, b) => a - b);
  const myScore = computeCompositeScore(s);
  const rank = scores.filter(v => v <= myScore).length;
  const pctile = Math.round((rank / scores.length) * 100);
  if (pctile >= 75) return { label: "Top Tier", color: "text-emerald-500", bg: "bg-emerald-500/15 border-emerald-500/30", quartile: 1, pctile };
  if (pctile >= 50) return { label: "Competitive", color: "text-blue-400", bg: "bg-blue-400/15 border-blue-400/30", quartile: 2, pctile };
  if (pctile >= 25) return { label: "Watch", color: "text-yellow-500", bg: "bg-yellow-500/15 border-yellow-500/30", quartile: 3, pctile };
  return { label: "Underperform", color: "text-red-400", bg: "bg-red-400/15 border-red-400/30", quartile: 4, pctile };
}

const fmtPct = (v: number | null | undefined) => {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
};

const fmtNum = (v: number | null | undefined, decimals = 2) => {
  if (v == null) return "—";
  return v.toFixed(decimals);
};

const fmtAum = (v: number | null | undefined) => {
  if (v == null) return "—";
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;
};

function colorClass(v: number | null | undefined, invert = false) {
  if (v == null) return "text-muted-foreground";
  if (invert) return v > 0 ? "text-red-500" : "text-emerald-700 font-semibold";
  return v > 0 ? "text-emerald-700 font-semibold" : v < 0 ? "text-red-500" : "text-muted-foreground";
}

function rankBadge(rank: number) {
  if (rank === 1) return <Badge className="bg-yellow-500/20 text-yellow-500 border-yellow-500/30 text-[10px] px-1">🥇 #{rank}</Badge>;
  if (rank === 2) return <Badge className="bg-gray-400/20 text-gray-400 border-gray-400/30 text-[10px] px-1">🥈 #{rank}</Badge>;
  if (rank === 3) return <Badge className="bg-amber-600/20 text-amber-600 border-amber-600/30 text-[10px] px-1">🥉 #{rank}</Badge>;
  return <span className="text-xs text-muted-foreground">#{rank}</span>;
}

function SummaryTile({ label, value, sub, icon: Icon, className }: { label: string; value: string; sub?: string; icon?: any; className?: string }) {
  return (
    <div className="bg-muted/30 rounded-lg p-3 text-center" data-testid={`tile-${label.replace(/\s+/g, '-').toLowerCase()}`}>
      <div className="flex items-center justify-center gap-1 mb-1">
        {Icon && <Icon className="h-3.5 w-3.5 text-muted-foreground" />}
        <span className="text-[11px] text-muted-foreground font-medium uppercase tracking-wide">{label}</span>
      </div>
      <div className={`text-lg font-bold ${className || ""}`}>{value}</div>
      {sub && <div className="text-[10px] text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}

interface ComparisonMetric {
  label: string;
  key: string;
  format: "pct" | "num" | "aum" | "text";
  decimals?: number;
  higherIsBetter?: boolean;
  // Minimum fund age (in years) required for this metric to be shown.
  // When fund age < minYears, the metric is rendered as "—".
  minYears?: number;
}

const COMPARISON_SECTIONS: { title: string; metrics: ComparisonMetric[] }[] = [
  {
    title: "Returns",
    metrics: [
      { label: "1 Month", key: "return1m", format: "pct", higherIsBetter: true, minYears: 1/12 },
      { label: "3 Months", key: "return3m", format: "pct", higherIsBetter: true, minYears: 0.25 },
      { label: "6 Months", key: "return6m", format: "pct", higherIsBetter: true, minYears: 0.5 },
      { label: "1 Year", key: "return1y", format: "pct", higherIsBetter: true, minYears: 1 },
      { label: "2 Years", key: "return2y", format: "pct", higherIsBetter: true, minYears: 2 },
      { label: "3 Years", key: "return3y", format: "pct", higherIsBetter: true, minYears: 3 },
      { label: "5 Years", key: "return5y", format: "pct", higherIsBetter: true, minYears: 5 },
      { label: "Since Inception", key: "returnSI", format: "pct", higherIsBetter: true },
    ],
  },
  {
    title: "Risk-Adjusted Performance",
    metrics: [
      { label: "Sharpe Ratio (1Y)", key: "sharpe1y", format: "num", higherIsBetter: true, minYears: 1 },
      { label: "Info Ratio (SI)", key: "infoRatioSI", format: "num", higherIsBetter: true },
      { label: "Alpha (1Y)", key: "alpha1y", format: "pct", higherIsBetter: true, minYears: 1 },
      { label: "Alpha (SI)", key: "alphaSI", format: "pct", higherIsBetter: true },
      { label: "Relative Alpha (1Y)", key: "relativeAlpha1y", format: "pct", higherIsBetter: true, minYears: 1 },
    ],
  },
  {
    title: "Risk Metrics",
    metrics: [
      { label: "Beta (1Y)", key: "beta1y", format: "num", decimals: 2, minYears: 1 },
      { label: "Std Deviation (1Y)", key: "sd1y", format: "pct", higherIsBetter: false, minYears: 1 },
    ],
  },
  {
    title: "Consistency & Quality",
    metrics: [
      { label: "Consistency Ratio", key: "consistencyRatio", format: "num", decimals: 1, higherIsBetter: true },
      { label: "Positive Months %", key: "pctPositiveMonths", format: "num", decimals: 1, higherIsBetter: true },
    ],
  },
  {
    title: "Fund Info",
    metrics: [
      { label: "AUM", key: "aumCr", format: "aum" },
      { label: "Inception", key: "inceptionDate", format: "text" },
      { label: "Category", key: "category", format: "text" },
      { label: "Benchmark", key: "benchmark", format: "text" },
    ],
  },
];

function getBestIdx(schemes: PmsScheme[], metric: ComparisonMetric): number {
  if (metric.higherIsBetter == null) return -1;
  let bestIdx = -1;
  let bestVal: number | null = null;
  schemes.forEach((s, i) => {
    // Exclude age-restricted values from "best" highlighting
    if (metric.minYears != null && !isOldEnoughFor(s.inceptionDate, metric.minYears)) return;
    const v = (s as any)[metric.key];
    if (v == null) return;
    if (bestVal == null || (metric.higherIsBetter ? v > bestVal : v < bestVal)) {
      bestVal = v;
      bestIdx = i;
    }
  });
  return bestIdx;
}

function formatMetricValue(scheme: PmsScheme, metric: ComparisonMetric): string {
  // Age-gate period-dependent metrics
  if (metric.minYears != null && !isOldEnoughFor(scheme.inceptionDate, metric.minYears)) return "—";
  const v = (scheme as any)[metric.key];
  if (v == null) return "—";
  switch (metric.format) {
    case "pct": return fmtPct(v);
    case "num": return fmtNum(v, metric.decimals ?? 2);
    case "aum": return fmtAum(v);
    case "text": return String(v);
    default: return String(v);
  }
}

function ComparisonView({ schemes, onClose, onRemove }: { schemes: PmsScheme[]; onClose: () => void; onRemove: (id: string) => void }) {
  return (
    <div className="space-y-4" data-testid="comparison-view">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onClose} data-testid="button-back-to-table">
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Table
          </Button>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <GitCompareArrows className="h-5 w-5 text-primary" />
            Compare {schemes.length} PMS Schemes
          </h2>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b">
              <th className="text-left p-3 min-w-[180px] bg-muted/30 sticky left-0 z-10"></th>
              {schemes.map((s, i) => (
                <th key={s.id} className="p-3 min-w-[180px] text-center">
                  <div className="flex flex-col items-center gap-1">
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-sm">{s.strategyName}</span>
                      <button
                        onClick={() => onRemove(s.id)}
                        className="text-muted-foreground hover:text-destructive ml-1"
                        data-testid={`button-remove-compare-${i}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <span className="text-[11px] text-muted-foreground font-normal">
                      {s.managerName}
                      {s.fundManagerPerson && <span className="opacity-70"> · {s.fundManagerPerson}</span>}
                    </span>
                    {s.category && <Badge variant="secondary" className="text-[10px]">{s.category}</Badge>}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {COMPARISON_SECTIONS.map(section => (
              <>
                <tr key={`section-${section.title}`}>
                  <td colSpan={schemes.length + 1} className="bg-muted/50 px-3 py-2">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{section.title}</span>
                  </td>
                </tr>
                {section.metrics.map(metric => {
                  const bestIdx = getBestIdx(schemes, metric);
                  return (
                    <tr key={metric.key} className="border-b border-border/50 hover:bg-muted/20">
                      <td className="p-3 text-xs text-muted-foreground font-medium bg-muted/10 sticky left-0 z-10">
                        {metric.label}
                      </td>
                      {schemes.map((s, i) => {
                        const v = (s as any)[metric.key];
                        const isBest = bestIdx === i && bestIdx >= 0;
                        const valColor = metric.format === "pct" || (metric.format === "num" && metric.higherIsBetter != null)
                          ? colorClass(v, metric.higherIsBetter === false)
                          : "";
                        return (
                          <td key={s.id} className={`p-3 text-center font-mono text-xs ${isBest ? "bg-green-500/5" : ""}`}>
                            <div className="flex items-center justify-center gap-1">
                              <span className={`${valColor} ${isBest ? "font-bold" : ""}`}>
                                {formatMetricValue(s, metric)}
                              </span>
                              {isBest && <Crown className="h-3 w-3 text-yellow-500" />}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </>
            ))}
          </tbody>
        </table>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Verdict Summary</CardTitle>
        </CardHeader>
        <CardContent>
          <VerdictSummary schemes={schemes} />
        </CardContent>
      </Card>
    </div>
  );
}

function VerdictSummary({ schemes }: { schemes: PmsScheme[] }) {
  const wins = useMemo(() => {
    const counts: Record<string, number> = {};
    schemes.forEach(s => { counts[s.id] = 0; });
    const metrics = COMPARISON_SECTIONS.flatMap(sec => sec.metrics).filter(m => m.higherIsBetter != null);
    metrics.forEach(metric => {
      const bestIdx = getBestIdx(schemes, metric);
      if (bestIdx >= 0) counts[schemes[bestIdx].id]++;
    });
    return counts;
  }, [schemes]);

  const totalMetrics = COMPARISON_SECTIONS.flatMap(sec => sec.metrics).filter(m => m.higherIsBetter != null).length;

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3" data-testid="verdict-summary">
      {schemes.map(s => {
        const w = wins[s.id] || 0;
        const pct = totalMetrics > 0 ? (w / totalMetrics * 100) : 0;
        const isLeader = w === Math.max(...Object.values(wins));
        return (
          <div key={s.id} className={`rounded-lg p-3 text-center border ${isLeader ? "border-yellow-500/50 bg-yellow-500/5" : "border-border"}`}>
            <div className="flex items-center justify-center gap-1 mb-1">
              {isLeader && <Crown className="h-3.5 w-3.5 text-yellow-500" />}
              <span className="text-xs font-semibold truncate">{s.strategyName}</span>
            </div>
            <div className="text-2xl font-bold">{w}<span className="text-sm text-muted-foreground font-normal">/{totalMetrics}</span></div>
            <div className="text-[10px] text-muted-foreground">metrics won ({pct.toFixed(0)}%)</div>
          </div>
        );
      })}
    </div>
  );
}

export default function PmsLeagueTable() {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [riskFilter, setRiskFilter] = useState<RiskFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("compositeScore");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showComparison, setShowComparison] = useState(false);

  const { data: schemes = [], isLoading } = useQuery<PmsScheme[]>({
    queryKey: ["pms-industry-schemes"],
    queryFn: () => api.getPmsIndustrySchemes(),
  });

  const { data: portfolios = [] } = useQuery<any[]>({
    queryKey: ["/api/portfolios"],
    queryFn: () => api.getPortfolios(),
  });

  const userPmsNames = useMemo(() => {
    const names = new Set<string>();
    portfolios
      .filter((p: any) => p.type === "PMS")
      .forEach((p: any) => {
        if (p.name) names.add(p.name.toLowerCase().trim());
        if (p.manager) names.add(p.manager.toLowerCase().trim());
      });
    return names;
  }, [portfolios]);

  const categories = useMemo(() => {
    const cats = new Set<string>();
    schemes.forEach(s => { if (s.category) cats.add(s.category); });
    return Array.from(cats).sort();
  }, [schemes]);

  const filtered = useMemo(() => {
    let list = [...schemes];
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(s =>
        s.strategyName.toLowerCase().includes(q) ||
        s.managerName.toLowerCase().includes(q)
      );
    }
    if (categoryFilter !== "all") {
      list = list.filter(s => s.category === categoryFilter);
    }
    if (riskFilter !== "all") {
      list = list.filter(s => getRiskLevel(s) === riskFilter);
    }
    list.sort((a, b) => {
      const av = sortKey === "compositeScore" ? computeCompositeScore(a) : ((a as any)[sortKey] ?? -Infinity);
      const bv = sortKey === "compositeScore" ? computeCompositeScore(b) : ((b as any)[sortKey] ?? -Infinity);
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return list;
  }, [schemes, search, categoryFilter, riskFilter, sortKey, sortDir]);

  const summary = useMemo(() => {
    if (filtered.length === 0) return null;
    const avg = (arr: (number | null)[]) => {
      const valid = arr.filter((v): v is number => v != null);
      return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
    };
    const median = (arr: (number | null)[]) => {
      const valid = arr.filter((v): v is number => v != null).sort((a, b) => a - b);
      if (!valid.length) return null;
      const mid = Math.floor(valid.length / 2);
      return valid.length % 2 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
    };
    const totalAum = filtered.reduce((s, v) => s + (v.aumCr || 0), 0);
    return {
      count: filtered.length,
      totalAum,
      avgSharpe: avg(filtered.map(s => s.sharpe1y)),
      medianInfoRatio: median(filtered.map(s => s.infoRatioSI)),
      avgAlphaSI: avg(filtered.map(s => s.alphaSI)),
      avgConsistency: avg(filtered.map(s => s.consistencyRatio)),
    };
  }, [filtered]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(d => d === "desc" ? "asc" : "desc");
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const normalize = (s: string) => s.replace(/(.)\1+/g, "$1");
  const isUserPms = (s: PmsScheme) => {
    const stratLower = s.strategyName.toLowerCase().trim();
    const mgrLower = s.managerName.toLowerCase().trim();
    const stratNorm = normalize(stratLower);
    const mgrNorm = normalize(mgrLower);
    return Array.from(userPmsNames).some(name => {
      const nameNorm = normalize(name);
      return stratLower.includes(name) || mgrLower.includes(name) ||
        name.includes(stratLower) || name.includes(mgrLower) ||
        stratNorm.includes(nameNorm) || mgrNorm.includes(nameNorm) ||
        nameNorm.includes(stratNorm) || nameNorm.includes(mgrNorm);
    });
  };

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < 5) next.add(id);
      return next;
    });
  }, []);

  const selectedSchemes = useMemo(() => {
    return schemes.filter(s => selectedIds.has(s.id));
  }, [schemes, selectedIds]);

  const handleRemoveFromComparison = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (selectedIds.size <= 2) {
      setShowComparison(false);
    }
  }, [selectedIds]);

  const SortHeader = ({ label, sortField, className }: { label: string; sortField: SortKey; className?: string }) => (
    <th
      className={`h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background cursor-pointer hover:bg-muted/50 select-none whitespace-nowrap ${className || ""}`}
      onClick={() => handleSort(sortField)}
    >
      <div className="flex items-center gap-1">
        {label}
        {sortKey === sortField && (
          <ArrowUpDown className="h-3 w-3 text-primary" />
        )}
      </div>
    </th>
  );

  if (isLoading) {
    return (
      <div className="space-y-4" data-testid="pms-league-loading">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
        </div>
        <Skeleton className="h-[500px]" />
      </div>
    );
  }

  if (showComparison && selectedSchemes.length >= 2) {
    return (
      <ComparisonView
        schemes={selectedSchemes}
        onClose={() => setShowComparison(false)}
        onRemove={handleRemoveFromComparison}
      />
    );
  }

  return (
    <div className="space-y-4" data-testid="pms-league-table-page">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Trophy className="h-6 w-6 text-yellow-500" />
            PMS League Table
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Top Portfolio Management Services ranked by composite QRC metrics
            {schemes.length > 0 && schemes[0].asOfDate && (
              <span className="ml-2">· Data as of {schemes[0].asOfDate}</span>
            )}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Scheme returns &amp; risk metrics: <span className="font-medium text-muted-foreground">SEBI-mandated quarterly PMS disclosures</span>.
            Industry AUM &amp; flow data: <span className="font-medium text-muted-foreground">APMI (apmiindia.org)</span>.
            Returns, Alpha, Sharpe, and Info Ratio figures are gross of fees unless noted.
            This is a reference catalog — not your portfolio.
          </p>
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3" data-testid="summary-tiles">
          <SummaryTile label="PMS Schemes" value={String(summary.count)} icon={BarChart3} />
          <SummaryTile label="Total AUM" value={fmtAum(summary.totalAum)} icon={TrendingUp} />
          <SummaryTile label="Avg Sharpe (1Y)" value={fmtNum(summary.avgSharpe)} icon={Shield} className={colorClass(summary.avgSharpe)} />
          <SummaryTile label="Median Info Ratio" value={fmtNum(summary.medianInfoRatio)} icon={Activity} className={colorClass(summary.medianInfoRatio)} />
          <SummaryTile label="Avg Alpha (SI)" value={fmtPct(summary.avgAlphaSI)} icon={TrendingUp} className={colorClass(summary.avgAlphaSI)} />
          <SummaryTile label="Avg Consistency" value={summary.avgConsistency != null ? `${summary.avgConsistency.toFixed(1)}%` : "—"} icon={Star} />
        </div>
      )}

      {selectedIds.size > 0 && (
        <div className="flex items-center gap-3 bg-primary/5 border border-primary/20 rounded-lg px-4 py-2.5" data-testid="compare-bar">
          <GitCompareArrows className="h-4 w-4 text-primary" />
          <span className="text-sm font-medium">{selectedIds.size} scheme{selectedIds.size > 1 ? "s" : ""} selected</span>
          <div className="flex items-center gap-1.5 flex-1 flex-wrap">
            {selectedSchemes.map(s => (
              <Badge key={s.id} variant="secondary" className="text-[11px] gap-1">
                {s.strategyName}
                <button onClick={(e) => { e.stopPropagation(); toggleSelect(s.id); }}>
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelectedIds(new Set())}
              data-testid="button-clear-selection"
            >
              Clear
            </Button>
            <Button
              size="sm"
              disabled={selectedIds.size < 2}
              onClick={() => setShowComparison(true)}
              data-testid="button-compare-selected"
            >
              <GitCompareArrows className="h-3.5 w-3.5 mr-1.5" />
              Compare ({selectedIds.size})
            </Button>
          </div>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row items-start md:items-center gap-3 justify-between">
            <CardTitle className="text-base">Scheme Comparison</CardTitle>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search PMS..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="pl-9 h-9 w-48"
                  data-testid="input-search-pms"
                />
              </div>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="h-9 w-40" data-testid="select-category-filter">
                  <SelectValue placeholder="All Categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {categories.map(c => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={riskFilter} onValueChange={v => setRiskFilter(v as RiskFilter)}>
                <SelectTrigger className="h-9 w-36" data-testid="select-risk-filter">
                  <Shield className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
                  <SelectValue placeholder="Risk Level" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Risk Levels</SelectItem>
                  <SelectItem value="low">🟢 Low Risk</SelectItem>
                  <SelectItem value="moderate">🟡 Moderate Risk</SelectItem>
                  <SelectItem value="high">🔴 High Risk</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0 overflow-auto max-h-[calc(100vh-280px)]">
            <table className="w-full caption-bottom text-sm">
              <thead className="sticky top-0 z-20 [&_tr]:border-b">
                <tr className="text-xs">
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background w-10">
                    <span className="sr-only">Select</span>
                  </th>
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background w-8">#</th>
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background min-w-[220px]">Strategy / Manager</th>
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background whitespace-nowrap">Signal</th>
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background whitespace-nowrap">Category</th>
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background whitespace-nowrap">Inception</th>
                  <SortHeader label="Score" sortField="compositeScore" />
                  <SortHeader label="AUM" sortField="aumCr" />
                  <SortHeader label="Return (1Y)" sortField="return1y" />
                  <SortHeader label="Return (3Y)" sortField="return3y" />
                  <SortHeader label="Return (5Y)" sortField="return5y" />
                  <SortHeader label="Return (SI)" sortField="returnSI" />
                  <SortHeader label="Info Ratio (SI)" sortField="infoRatioSI" />
                  <SortHeader label="Sharpe (1Y)" sortField="sharpe1y" />
                  <SortHeader label="Alpha (1Y)" sortField="alpha1y" />
                  <SortHeader label="Alpha (SI)" sortField="alphaSI" />
                  <SortHeader label="Beta (1Y)" sortField="beta1y" />
                  <SortHeader label="SD (1Y)" sortField="sd1y" />
                  <SortHeader label="Consistency" sortField="consistencyRatio" />
                  <SortHeader label="+ve Months" sortField="pctPositiveMonths" />
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background w-6"></th>
                </tr>
              </thead>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={21} className="text-center py-8 text-muted-foreground">
                      No PMS schemes found
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((s, idx) => {
                    const rank = idx + 1;
                    const isOwned = isUserPms(s);
                    const isExpanded = expandedId === s.id;
                    const isSelected = selectedIds.has(s.id);
                    return (
                      <>
                        <TableRow
                          key={s.id}
                          className={`text-xs cursor-pointer hover:bg-muted/50 ${isOwned ? "bg-blue-500/5 border-l-2 border-l-blue-500" : ""} ${isSelected ? "bg-primary/5" : ""}`}
                          data-testid={`row-pms-${idx}`}
                        >
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={isSelected}
                              onCheckedChange={() => toggleSelect(s.id)}
                              disabled={!isSelected && selectedIds.size >= 5}
                              data-testid={`checkbox-select-${idx}`}
                            />
                          </TableCell>
                          <TableCell className="font-mono" onClick={() => setExpandedId(isExpanded ? null : s.id)}>{rankBadge(rank)}</TableCell>
                          <TableCell onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            <div className="flex items-center gap-2">
                              <div>
                                <div className="font-medium text-sm flex items-center gap-1.5">
                                  {s.strategyName}
                                  {isOwned && <Badge variant="outline" className="text-[9px] px-1 border-blue-500 text-blue-500">In Portfolio</Badge>}
                                  {isYoungFund(s.inceptionDate) && (
                                    <Badge
                                      variant="outline"
                                      className="text-[9px] px-1 border-amber-500 text-amber-600"
                                      title="Fund less than 3 years old — long-period returns shown as N/A; composite score weighted on available data only"
                                      data-testid={`badge-young-${s.id}`}
                                    >
                                      &lt;3yr
                                    </Badge>
                                  )}
                                </div>
                                <div className="text-muted-foreground text-[11px]">
                                  {s.managerName}
                                  {s.fundManagerPerson && <span className="text-muted-foreground/70"> · {s.fundManagerPerson}</span>}
                                </div>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            {(() => {
                              const sig = computeSignal(s, schemes);
                              return (
                                <Badge className={`text-[10px] px-1.5 border whitespace-nowrap font-medium ${sig.bg} ${sig.color}`}>
                                  {sig.label}
                                </Badge>
                              );
                            })()}
                          </TableCell>
                          <TableCell onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            {s.category && <Badge variant="secondary" className="text-[10px] whitespace-nowrap">{s.category}</Badge>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs text-muted-foreground" onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            {s.inceptionDate ? new Date(s.inceptionDate + "T00:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono font-semibold" onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            <span className={computeCompositeScore(s) >= 10 ? "text-green-500" : computeCompositeScore(s) >= 5 ? "text-foreground" : "text-red-500"}>
                              {computeCompositeScore(s).toFixed(1)}
                            </span>
                          </TableCell>
                          <TableCell className="text-right font-mono" onClick={() => setExpandedId(isExpanded ? null : s.id)}>{fmtAum(s.aumCr)}</TableCell>
                          <TableCell className={`text-right font-mono ${isOldEnoughFor(s.inceptionDate, 1) ? colorClass(s.return1y) : "text-muted-foreground/50"}`} onClick={() => setExpandedId(isExpanded ? null : s.id)} title={!isOldEnoughFor(s.inceptionDate, 1) ? "Fund younger than 1 year" : undefined}>
                            {fmtPctForPeriod(s.return1y, s.inceptionDate, 1)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${isOldEnoughFor(s.inceptionDate, 3) ? colorClass(s.return3y) : "text-muted-foreground/50"}`} onClick={() => setExpandedId(isExpanded ? null : s.id)} title={!isOldEnoughFor(s.inceptionDate, 3) ? "Fund younger than 3 years" : undefined}>
                            {fmtPctForPeriod(s.return3y, s.inceptionDate, 3)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${isOldEnoughFor(s.inceptionDate, 5) ? colorClass(s.return5y) : "text-muted-foreground/50"}`} onClick={() => setExpandedId(isExpanded ? null : s.id)} title={!isOldEnoughFor(s.inceptionDate, 5) ? "Fund younger than 5 years" : undefined}>
                            {fmtPctForPeriod(s.return5y, s.inceptionDate, 5)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${colorClass(s.returnSI)}`} onClick={() => setExpandedId(isExpanded ? null : s.id)} data-testid={`cell-return-si-${s.id}`}>
                            {fmtPct(s.returnSI)}
                          </TableCell>
                          <TableCell className={`text-right font-mono font-semibold ${colorClass(s.infoRatioSI)}`} onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            {fmtNum(s.infoRatioSI)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${colorClass(s.sharpe1y)}`} onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            {fmtNum(s.sharpe1y)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${colorClass(s.alpha1y)}`} onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            {fmtPct(s.alpha1y)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${colorClass(s.alphaSI)}`} onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            {fmtPct(s.alphaSI)}
                          </TableCell>
                          <TableCell className="text-right font-mono" onClick={() => setExpandedId(isExpanded ? null : s.id)}>{fmtNum(s.beta1y)}</TableCell>
                          <TableCell className="text-right font-mono" onClick={() => setExpandedId(isExpanded ? null : s.id)}>{fmtPct(s.sd1y)}</TableCell>
                          <TableCell className="text-right font-mono" onClick={() => setExpandedId(isExpanded ? null : s.id)}>{fmtNum(s.consistencyRatio, 1)}</TableCell>
                          <TableCell className="text-right font-mono" onClick={() => setExpandedId(isExpanded ? null : s.id)}>{fmtNum(s.pctPositiveMonths, 1)}%</TableCell>
                          <TableCell onClick={() => setExpandedId(isExpanded ? null : s.id)}>
                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </TableCell>
                        </TableRow>
                        {isExpanded && (
                          <TableRow key={`${s.id}-detail`} className="bg-muted/20">
                            <TableCell colSpan={21} className="p-4">
                              <ExpandedDetail scheme={s} allSchemes={schemes} />
                            </TableCell>
                          </TableRow>
                        )}
                      </>
                    );
                  })
                )}
              </TableBody>
            </table>
        </CardContent>
      </Card>

      <div className="text-xs text-muted-foreground flex items-start gap-1.5 px-1">
        <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
        <div className="space-y-1">
          <p>
            Signal = peer percentile within category (Top Tier ≥75th, Competitive ≥50th, Watch ≥25th, Underperform &lt;25th).
            Composite Score blends Alpha SI (20%), Alpha 1Y (15%), Return 3Y (15%), Sharpe 1Y (12%), Info Ratio SI (12%), Consistency (10%), Return 1Y (10%), Low Volatility (6%) — weights renormalize when a period metric is unavailable due to fund age (no penalty for young funds).
            Funds tagged <span className="inline-flex items-center text-[10px] px-1 border border-amber-500 text-amber-600 rounded mx-0.5 align-middle">&lt;3yr</span> show "—" for periods longer than their track record; use the Since Inception (SI) column to compare them.
            Downside Protection Score (0–10) based on SD, Beta, +ve Months, Consistency. Click any row to see Score Breakdown.
          </p>
          <p className="border-t border-border/40 pt-1 text-muted-foreground">
            <span className="font-medium text-foreground/70">Data source:</span> PMS AIF World QRC — published report of Indian PMS &amp; AIF strategies.
            All return, risk, and AUM figures are sourced from this catalog and are gross of fees unless otherwise stated.
            Data is <em>not</em> computed by Equity Decision Desk from underlying NAVs; it is reproduced from the QRC report
            {schemes.length > 0 && schemes[0].asOfDate ? ` as of ${schemes[0].asOfDate}` : ""}.
            For fee-adjusted (net) returns, see the PMS Universe row on the Performance Scorecard.
          </p>
        </div>
      </div>
    </div>
  );
}

function ExpandedDetail({ scheme: s, allSchemes }: { scheme: PmsScheme; allSchemes: PmsScheme[] }) {
  const fundAge = s.inceptionDate
    ? (() => {
        const inc = new Date(s.inceptionDate + "T00:00:00");
        const now = new Date();
        const years = Math.floor((now.getTime() - inc.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
        const months = Math.floor(((now.getTime() - inc.getTime()) / (30.44 * 24 * 60 * 60 * 1000)) % 12);
        return years > 0 ? `${years}y ${months}m` : `${months}m`;
      })()
    : null;

  const riskLevel = (() => {
    if (s.sd1y == null && s.beta1y == null) return { label: "Unknown", color: "text-muted-foreground", bg: "bg-muted/50" };
    const sd = s.sd1y ?? 15;
    const beta = s.beta1y ?? 1;
    if (sd > 20 || beta > 1.1) return { label: "High", color: "text-red-500", bg: "bg-red-500/10" };
    if (sd > 14 || beta > 0.9) return { label: "Moderate", color: "text-yellow-500", bg: "bg-yellow-500/10" };
    return { label: "Low", color: "text-green-500", bg: "bg-green-500/10" };
  })();

  const alphaVerdict = (() => {
    if (s.alphaSI == null) return null;
    const a = s.alphaSI;
    if (a > 10) return { label: "Strong Alpha Generator", Icon: CheckCircle2, color: "text-green-500" };
    if (a > 5) return { label: "Consistent Alpha", Icon: TrendingUp, color: "text-green-500" };
    if (a > 0) return { label: "Marginal Alpha", Icon: Target, color: "text-yellow-500" };
    return { label: "Underperforming Benchmark", Icon: TrendingDown, color: "text-red-500" };
  })();

  const consistencyScore = s.pctPositiveMonths ?? 50;
  const signal = computeSignal(s, allSchemes);
  const breakdown = computeScoreBreakdown(s);
  const downsideScore = computeDownsideScore(s);
  const peerCount = allSchemes.filter(p => p.category === s.category && p.category != null).length;

  return (
    <div className="space-y-4" data-testid="expanded-detail">

      {/* Signal + Peer Context Strip */}
      <div className="flex flex-wrap items-center gap-3 border border-border/50 rounded-lg px-3 py-2 bg-background/50">
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground font-medium">Signal</span>
          <Badge className={`text-xs px-2 py-0.5 border font-semibold ${signal.bg} ${signal.color}`}>
            {signal.label}
          </Badge>
        </div>
        <div className="h-4 w-px bg-border" />
        <div className="flex items-center gap-1.5 text-[11px]">
          <span className="text-muted-foreground">Peer Percentile:</span>
          <span className="font-semibold">{signal.pctile}th</span>
          {peerCount >= 4 && <span className="text-muted-foreground">among {peerCount} {s.category} funds</span>}
        </div>
        <div className="h-4 w-px bg-border" />
        <div className="flex items-center gap-1.5 text-[11px]">
          <span className="text-muted-foreground">Composite Score:</span>
          <span className="font-semibold font-mono">{computeCompositeScore(s).toFixed(1)}</span>
        </div>
        {downsideScore != null && (
          <>
            <div className="h-4 w-px bg-border" />
            <div className="flex items-center gap-1.5 text-[11px]">
              <Shield className={`h-3.5 w-3.5 ${downsideScore >= 7 ? "text-emerald-500" : downsideScore >= 4 ? "text-yellow-500" : "text-red-400"}`} />
              <span className="text-muted-foreground">Downside Protection:</span>
              <span className={`font-semibold ${downsideScore >= 7 ? "text-emerald-500" : downsideScore >= 4 ? "text-yellow-500" : "text-red-400"}`}>
                {downsideScore.toFixed(1)}/10
              </span>
            </div>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <div className="flex items-center gap-1.5">
          <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-muted-foreground">Inception:</span>
          <span className="font-medium">
            {s.inceptionDate ? new Date(s.inceptionDate + "T00:00:00").toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" }) : "—"}
          </span>
          {fundAge && <Badge variant="outline" className="text-[10px] px-1.5">{fundAge} track record</Badge>}
        </div>
        {s.benchmark && (
          <div className="flex items-center gap-1.5">
            <Target className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">Benchmark:</span>
            <span className="font-medium">{s.benchmark}</span>
          </div>
        )}
        {s.aumCr != null && (
          <div className="flex items-center gap-1.5">
            <IndianRupee className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">AUM:</span>
            <span className="font-medium">{fmtAum(s.aumCr)}</span>
          </div>
        )}
        <div className={`flex items-center gap-1 px-2 py-0.5 rounded-full ${riskLevel.bg}`}>
          <Shield className={`h-3 w-3 ${riskLevel.color}`} />
          <span className={`font-medium ${riskLevel.color}`}>{riskLevel.label} Risk</span>
        </div>
        {alphaVerdict && (() => {
          const AlphaIcon = alphaVerdict.Icon;
          return (
            <div className="flex items-center gap-1">
              <AlphaIcon className={`h-3.5 w-3.5 ${alphaVerdict.color}`} />
              <span className={`font-medium ${alphaVerdict.color}`}>{alphaVerdict.label}</span>
            </div>
          );
        })()}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide flex items-center gap-1.5">
            <TrendingUp className="h-3.5 w-3.5" /> Returns (CAGR)
          </h4>
          <div className="grid grid-cols-4 gap-1.5 text-xs">
            <MetricItem label="1M" value={fmtPctForPeriod(s.return1m, s.inceptionDate, 1/12)} color={isOldEnoughFor(s.inceptionDate, 1/12) ? colorClass(s.return1m) : "text-muted-foreground/50"} />
            <MetricItem label="3M" value={fmtPctForPeriod(s.return3m, s.inceptionDate, 0.25)} color={isOldEnoughFor(s.inceptionDate, 0.25) ? colorClass(s.return3m) : "text-muted-foreground/50"} />
            <MetricItem label="6M" value={fmtPctForPeriod(s.return6m, s.inceptionDate, 0.5)} color={isOldEnoughFor(s.inceptionDate, 0.5) ? colorClass(s.return6m) : "text-muted-foreground/50"} />
            <MetricItem label="1Y" value={fmtPctForPeriod(s.return1y, s.inceptionDate, 1)} color={isOldEnoughFor(s.inceptionDate, 1) ? colorClass(s.return1y) : "text-muted-foreground/50"} />
            <MetricItem label="2Y" value={fmtPctForPeriod(s.return2y, s.inceptionDate, 2)} color={isOldEnoughFor(s.inceptionDate, 2) ? colorClass(s.return2y) : "text-muted-foreground/50"} />
            <MetricItem label="3Y" value={fmtPctForPeriod(s.return3y, s.inceptionDate, 3)} color={isOldEnoughFor(s.inceptionDate, 3) ? colorClass(s.return3y) : "text-muted-foreground/50"} />
            <MetricItem label="5Y" value={fmtPctForPeriod(s.return5y, s.inceptionDate, 5)} color={isOldEnoughFor(s.inceptionDate, 5) ? colorClass(s.return5y) : "text-muted-foreground/50"} />
            <MetricItem label="Since Inception" value={fmtPct(s.returnSI)} color={colorClass(s.returnSI)} />
          </div>
        </div>

        <div>
          <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5" /> Risk Metrics
          </h4>
          <div className="grid grid-cols-3 gap-1.5 text-xs">
            <MetricItem label="Alpha (1Y)" value={fmtPct(s.alpha1y)} color={colorClass(s.alpha1y)} />
            <MetricItem label="Alpha (SI)" value={fmtPct(s.alphaSI)} color={colorClass(s.alphaSI)} />
            <MetricItem label="Rel. Alpha (1Y)" value={fmtPct(s.relativeAlpha1y)} color={colorClass(s.relativeAlpha1y)} />
            <MetricItem label="Beta (1Y)" value={fmtNum(s.beta1y)} color={s.beta1y != null ? (s.beta1y > 1.1 ? "text-red-500" : s.beta1y < 0.8 ? "text-blue-500" : "") : ""} />
            <MetricItem label="Std Dev (1Y)" value={fmtPct(s.sd1y)} color={s.sd1y != null ? (s.sd1y > 20 ? "text-red-500" : s.sd1y < 12 ? "text-green-500" : "") : ""} />
            <MetricItem label="Sharpe (1Y)" value={fmtNum(s.sharpe1y)} color={colorClass(s.sharpe1y)} />
          </div>
        </div>

        <div>
          <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide flex items-center gap-1.5">
            <Gauge className="h-3.5 w-3.5" /> Quality & Consistency
          </h4>
          <div className="space-y-2 text-xs">
            <div className="grid grid-cols-2 gap-1.5">
              <MetricItem label="Info Ratio (SI)" value={fmtNum(s.infoRatioSI)} color={colorClass(s.infoRatioSI)} />
              <MetricItem label="Consistency" value={s.consistencyRatio != null ? `${s.consistencyRatio.toFixed(1)}%` : "—"} />
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span className="text-[10px] text-muted-foreground">Positive Months</span>
                <span className="text-[10px] font-mono font-medium">{s.pctPositiveMonths != null ? `${s.pctPositiveMonths.toFixed(1)}%` : "—"}</span>
              </div>
              <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${Math.min(100, Math.max(0, consistencyScore))}%` }} />
              </div>
            </div>
          </div>
        </div>

        <div>
          <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide flex items-center gap-1.5">
            <IndianRupee className="h-3.5 w-3.5" /> Fund Details
          </h4>
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Manager</span>
              <span className="font-medium text-right max-w-[180px] truncate">{s.managerName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Category</span>
              <span className="font-medium">{s.category || "—"}</span>
            </div>
            {s.minInvestmentLacs != null && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Min. Investment</span>
                <span className="font-medium">₹{s.minInvestmentLacs} Lacs</span>
              </div>
            )}
            {s.feeStructure && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Fee Structure</span>
                <span className="font-medium text-right max-w-[180px]">{s.feeStructure}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-muted-foreground">Data Source</span>
              <span className="font-medium">{s.source || "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">As Of</span>
              <span className="font-medium">{s.asOfDate || "—"}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Score Breakdown */}
      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2.5 uppercase tracking-wide flex items-center gap-1.5">
          <Star className="h-3.5 w-3.5" /> Score Breakdown
          <span className="text-[10px] font-normal normal-case ml-1 text-muted-foreground">— how each factor contributes to the composite score</span>
        </h4>
        <div className="space-y-1.5">
          {breakdown.map((comp) => {
            const pct = comp.maxContrib > 0 ? Math.min(100, Math.max(0, (comp.contrib / comp.maxContrib) * 100)) : 0;
            const isGood = pct >= 60;
            const isMid = pct >= 30 && pct < 60;
            return (
              <div key={comp.label} className="flex items-center gap-3 text-[11px]">
                <div className="w-40 shrink-0 text-muted-foreground truncate">{comp.label}</div>
                <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${!comp.hasData ? "bg-muted-foreground/30" : isGood ? "bg-emerald-500" : isMid ? "bg-yellow-400" : "bg-red-400"}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="w-20 text-right font-mono shrink-0">
                  {comp.hasData ? (
                    <span className={isGood ? "text-emerald-500" : isMid ? "text-yellow-500" : "text-red-400"}>
                      {comp.contrib.toFixed(2)} <span className="text-muted-foreground">/ {comp.maxContrib.toFixed(2)}</span>
                    </span>
                  ) : comp.ageRestricted ? (
                    <span className="text-amber-600/80 text-[10px]" title="Fund too young for this period — weight renormalized">N/A (age)</span>
                  ) : (
                    <span className="text-muted-foreground/50">No data</span>
                  )}
                </div>
                <div className="w-8 text-right shrink-0 text-muted-foreground">{comp.weight}%</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function MetricItem({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="bg-background/50 rounded px-2 py-1.5">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className={`font-mono font-medium ${color || ""}`}>{value}</div>
    </div>
  );
}
