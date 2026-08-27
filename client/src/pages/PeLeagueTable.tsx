import React, { useState, useMemo, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Trophy, ArrowUpDown, Search, TrendingUp, Shield, BarChart3, Activity,
  ChevronDown, ChevronRight, Info, GitCompareArrows, X, ArrowLeft, Crown,
  Briefcase, Target, DollarSign, Landmark,
} from "lucide-react";

interface PeIndustryFund {
  id: string;
  fundName: string;
  fundManager: string;
  category: string | null;
  strategy: string | null;
  vintageYear: number | null;
  fundSizeCr: number | null;
  deployedCr: number | null;
  realizedValueCr: number | null;
  unrealizedValueCr: number | null;
  tvpiGross: number | null;
  tvpiNet: number | null;
  dpiNet: number | null;
  rvpiNet: number | null;
  irrGross: number | null;
  irrNet: number | null;
  moic: number | null;
  pmeAlpha: number | null;
  benchmark: string | null;
  currency: string;
  status: string;
  sebiCategory: string | null;
  numPortfolioCompanies: number | null;
  numExits: number | null;
  inceptionDate: string | null;
  source: string | null;
  asOfDate: string | null;
}

type SortKey = "tvpiNet" | "dpiNet" | "rvpiNet" | "irrNet" | "irrGross" | "tvpiGross" | "moic" | "pmeAlpha" | "fundSizeCr" | "vintageYear" | "numExits";

const fmtMultiple = (v: number | null | undefined) => {
  if (v == null) return "—";
  return `${v.toFixed(2)}x`;
};

const fmtPct = (v: number | null | undefined) => {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
};

const fmtCr = (v: number | null | undefined) => {
  if (v == null) return "—";
  if (Math.abs(v) >= 100) return `₹${(v).toFixed(2)} Cr`;
  return `₹${v.toFixed(2)} Cr`;
};

function colorClass(v: number | null | undefined, threshold: number = 0) {
  if (v == null) return "text-muted-foreground";
  return v > threshold ? "text-emerald-700 font-semibold" : v < threshold ? "text-red-500" : "text-muted-foreground";
}

function tvpiColor(v: number | null | undefined) {
  if (v == null) return "text-muted-foreground";
  if (v >= 2.5) return "text-emerald-700 font-semibold";
  if (v >= 2.0) return "text-emerald-700";
  if (v >= 1.5) return "text-yellow-500";
  if (v >= 1.0) return "text-orange-400";
  return "text-red-500";
}

function rankBadge(rank: number) {
  if (rank === 1) return <Badge className="bg-yellow-500/20 text-yellow-500 border-yellow-500/30 text-[10px] px-1" data-testid={`badge-rank-${rank}`}>🥇 #{rank}</Badge>;
  if (rank === 2) return <Badge className="bg-gray-400/20 text-gray-400 border-gray-400/30 text-[10px] px-1" data-testid={`badge-rank-${rank}`}>🥈 #{rank}</Badge>;
  if (rank === 3) return <Badge className="bg-amber-600/20 text-amber-600 border-amber-600/30 text-[10px] px-1" data-testid={`badge-rank-${rank}`}>🥉 #{rank}</Badge>;
  return <span className="text-xs text-muted-foreground" data-testid={`badge-rank-${rank}`}>#{rank}</span>;
}

function JCurveIndicator({ tvpi, dpi, vintageYear }: { tvpi: number | null; dpi: number | null; vintageYear: number | null }) {
  if (tvpi == null) return null;
  const age = vintageYear ? new Date().getFullYear() - vintageYear : null;
  let phase = "Building";
  let phaseColor = "bg-blue-500";
  if (dpi && dpi >= 0.5 && tvpi >= 1.5) {
    phase = "Harvesting";
    phaseColor = "bg-green-500";
  } else if (tvpi >= 1.0 && (age == null || age >= 3)) {
    phase = "Value Creation";
    phaseColor = "bg-emerald-500";
  } else if (tvpi < 1.0) {
    phase = "J-Curve";
    phaseColor = "bg-amber-500";
  }
  return (
    <div className="flex items-center gap-1.5">
      <div className={`w-1.5 h-1.5 rounded-full ${phaseColor}`} />
      <span className="text-[10px] text-muted-foreground">{phase}</span>
    </div>
  );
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
  format: "multiple" | "pct" | "cr" | "text" | "number";
  higherIsBetter?: boolean;
}

const COMPARISON_SECTIONS: { title: string; metrics: ComparisonMetric[] }[] = [
  {
    title: "Performance Multiples",
    metrics: [
      { label: "TVPI (Net)", key: "tvpiNet", format: "multiple", higherIsBetter: true },
      { label: "TVPI (Gross)", key: "tvpiGross", format: "multiple", higherIsBetter: true },
      { label: "DPI (Net)", key: "dpiNet", format: "multiple", higherIsBetter: true },
      { label: "RVPI (Net)", key: "rvpiNet", format: "multiple", higherIsBetter: true },
      { label: "MOIC", key: "moic", format: "multiple", higherIsBetter: true },
    ],
  },
  {
    title: "Returns",
    metrics: [
      { label: "Net XIRR", key: "irrNet", format: "pct", higherIsBetter: true },
      { label: "Gross XIRR", key: "irrGross", format: "pct", higherIsBetter: true },
      { label: "PME Alpha", key: "pmeAlpha", format: "pct", higherIsBetter: true },
    ],
  },
  {
    title: "Fund Details",
    metrics: [
      { label: "Fund Size", key: "fundSizeCr", format: "cr" },
      { label: "Deployed", key: "deployedCr", format: "cr" },
      { label: "Realized Value", key: "realizedValueCr", format: "cr", higherIsBetter: true },
      { label: "Unrealized Value", key: "unrealizedValueCr", format: "cr" },
      { label: "Portfolio Companies", key: "numPortfolioCompanies", format: "number" },
      { label: "Exits", key: "numExits", format: "number", higherIsBetter: true },
    ],
  },
  {
    title: "Fund Info",
    metrics: [
      { label: "Category", key: "category", format: "text" },
      { label: "Strategy", key: "strategy", format: "text" },
      { label: "Vintage Year", key: "vintageYear", format: "number" },
      { label: "Status", key: "status", format: "text" },
      { label: "Benchmark", key: "benchmark", format: "text" },
    ],
  },
];

function getBestIdx(funds: PeIndustryFund[], key: string, higherIsBetter?: boolean): number {
  if (higherIsBetter == null) return -1;
  let bestIdx = -1;
  let bestVal: number | null = null;
  funds.forEach((f, i) => {
    const v = (f as any)[key];
    if (v == null) return;
    if (bestVal == null || (higherIsBetter ? v > bestVal : v < bestVal)) {
      bestVal = v;
      bestIdx = i;
    }
  });
  return bestIdx;
}

function formatComparisonValue(fund: PeIndustryFund, metric: ComparisonMetric): string {
  const v = (fund as any)[metric.key];
  if (v == null) return "—";
  switch (metric.format) {
    case "multiple": return fmtMultiple(v);
    case "pct": return fmtPct(v);
    case "cr": return fmtCr(v);
    case "number": return String(v);
    case "text": return String(v);
    default: return String(v);
  }
}

function ComparisonView({ funds, onClose, onRemove }: { funds: PeIndustryFund[]; onClose: () => void; onRemove: (id: string) => void }) {
  return (
    <div className="space-y-4" data-testid="pe-comparison-view">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onClose} data-testid="button-back-to-table">
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Table
          </Button>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <GitCompareArrows className="h-5 w-5 text-primary" />
            Compare {funds.length} PE Funds
          </h2>
        </div>
      </div>

      <div className="overflow-x-auto md:overflow-x-visible">
        <table className="w-full text-sm border-collapse">
          <thead className="sticky top-0 z-20 bg-card">
            <tr className="border-b">
              <th className="text-left p-2 min-w-[180px] bg-muted/30 sticky left-0 z-10"></th>
              {funds.map((f, i) => (
                <th key={f.id} className="p-2 min-w-[180px] text-center">
                  <div className="flex flex-col items-center gap-1">
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-sm">{f.fundName}</span>
                      <button onClick={() => onRemove(f.id)} className="text-muted-foreground hover:text-destructive ml-1" data-testid={`button-remove-compare-${i}`}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <span className="text-[11px] text-muted-foreground font-normal">{f.fundManager}</span>
                    {f.strategy && <Badge variant="secondary" className="text-[10px]">{f.strategy}</Badge>}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {COMPARISON_SECTIONS.map(section => (
              <React.Fragment key={section.title}>
                <tr>
                  <td colSpan={funds.length + 1} className="bg-muted/50 px-3 py-2">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{section.title}</span>
                  </td>
                </tr>
                {section.metrics.map(metric => {
                  const bestIdx = getBestIdx(funds, metric.key, metric.higherIsBetter);
                  return (
                    <tr key={metric.key} className="border-b border-border/50 hover:bg-muted/20">
                      <td className="p-2 text-xs text-muted-foreground font-medium bg-muted/10 sticky left-0 z-10">{metric.label}</td>
                      {funds.map((f, i) => {
                        const isBest = bestIdx === i && bestIdx >= 0;
                        return (
                          <td key={f.id} className={`p-3 text-center font-mono text-xs ${isBest ? "bg-green-500/5" : ""}`}>
                            <div className="flex items-center justify-center gap-1">
                              <span className={isBest ? "font-bold text-emerald-700 font-semibold" : ""}>
                                {formatComparisonValue(f, metric)}
                              </span>
                              {isBest && <Crown className="h-3 w-3 text-yellow-500" />}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Performance Verdict</CardTitle>
        </CardHeader>
        <CardContent>
          <VerdictSummary funds={funds} />
        </CardContent>
      </Card>
    </div>
  );
}

function VerdictSummary({ funds }: { funds: PeIndustryFund[] }) {
  const wins = useMemo(() => {
    const counts: Record<string, number> = {};
    funds.forEach(f => { counts[f.id] = 0; });
    const metrics = COMPARISON_SECTIONS.flatMap(sec => sec.metrics).filter(m => m.higherIsBetter != null);
    metrics.forEach(metric => {
      const bestIdx = getBestIdx(funds, metric.key, metric.higherIsBetter);
      if (bestIdx >= 0) counts[funds[bestIdx].id]++;
    });
    return counts;
  }, [funds]);

  const totalMetrics = COMPARISON_SECTIONS.flatMap(sec => sec.metrics).filter(m => m.higherIsBetter != null).length;

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3" data-testid="pe-verdict-summary">
      {funds.map(f => {
        const w = wins[f.id] || 0;
        const pct = totalMetrics > 0 ? (w / totalMetrics * 100) : 0;
        const isLeader = w === Math.max(...Object.values(wins));
        return (
          <div key={f.id} className={`rounded-lg p-3 text-center border ${isLeader ? "border-yellow-500/50 bg-yellow-500/5" : "border-border"}`}>
            <div className="flex items-center justify-center gap-1 mb-1">
              {isLeader && <Crown className="h-3.5 w-3.5 text-yellow-500" />}
              <span className="text-xs font-semibold truncate">{f.fundName}</span>
            </div>
            <div className="text-2xl font-bold">{w}<span className="text-sm text-muted-foreground font-normal">/{totalMetrics}</span></div>
            <div className="text-[10px] text-muted-foreground">metrics won ({pct.toFixed(0)}%)</div>
          </div>
        );
      })}
    </div>
  );
}

function ExpandedDetail({ fund: f }: { fund: PeIndustryFund }) {
  const deployPct = f.fundSizeCr && f.deployedCr ? (f.deployedCr / f.fundSizeCr * 100) : null;
  const totalValue = (f.realizedValueCr || 0) + (f.unrealizedValueCr || 0);

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4" data-testid="pe-expanded-detail">
      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Performance</h4>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <MetricItem label="TVPI (Net)" value={fmtMultiple(f.tvpiNet)} color={tvpiColor(f.tvpiNet)} />
          <MetricItem label="TVPI (Gross)" value={fmtMultiple(f.tvpiGross)} color={tvpiColor(f.tvpiGross)} />
          <MetricItem label="DPI (Net)" value={fmtMultiple(f.dpiNet)} color={tvpiColor(f.dpiNet)} />
          <MetricItem label="RVPI (Net)" value={fmtMultiple(f.rvpiNet)} color={tvpiColor(f.rvpiNet)} />
          <MetricItem label="MOIC" value={fmtMultiple(f.moic)} color={tvpiColor(f.moic)} />
          <MetricItem label="Net XIRR" value={fmtPct(f.irrNet)} color={colorClass(f.irrNet)} />
          <MetricItem label="Gross XIRR" value={fmtPct(f.irrGross)} color={colorClass(f.irrGross)} />
          <MetricItem label="PME Alpha" value={fmtPct(f.pmeAlpha)} color={colorClass(f.pmeAlpha)} />
        </div>
      </div>

      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Capital</h4>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <MetricItem label="Fund Size" value={fmtCr(f.fundSizeCr)} />
          <MetricItem label="Deployed" value={fmtCr(f.deployedCr)} />
          <MetricItem label="Deploy %" value={deployPct != null ? `${deployPct.toFixed(2)}%` : "—"} />
          <MetricItem label="Realized" value={fmtCr(f.realizedValueCr)} />
          <MetricItem label="Unrealized" value={fmtCr(f.unrealizedValueCr)} />
          <MetricItem label="Total Value" value={fmtCr(totalValue)} />
        </div>
      </div>

      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Fund Info</h4>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <MetricItem label="Manager" value={f.fundManager} />
          <MetricItem label="Category" value={f.category || "—"} />
          <MetricItem label="Strategy" value={f.strategy || "—"} />
          <MetricItem label="Vintage" value={f.vintageYear?.toString() || "—"} />
          <MetricItem label="SEBI Category" value={f.sebiCategory || "—"} />
          <MetricItem label="Benchmark" value={f.benchmark || "—"} />
          <MetricItem label="Portfolio Cos" value={f.numPortfolioCompanies?.toString() || "—"} />
          <MetricItem label="Exits" value={f.numExits?.toString() || "—"} />
          <MetricItem label="Status" value={f.status} />
          <MetricItem label="Source" value={f.source || "—"} />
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

export default function PeLeagueTable() {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [strategyFilter, setStrategyFilter] = useState("all");
  const [vintageFilter, setVintageFilter] = useState("all");
  const [sortKey, setSortKey] = useState<SortKey>("tvpiNet");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showComparison, setShowComparison] = useState(false);

  const { data: industryFunds = [], isLoading: loadingIndustry } = useQuery<PeIndustryFund[]>({
    queryKey: ["pe-industry-funds"],
    queryFn: api.getPeIndustryFunds,
  });

  const { data: userFunds = [] } = useQuery<any[]>({
    queryKey: ["private-equity"],
    queryFn: api.getPrivateEquityFunds,
  });

  const userFundNames = useMemo(() => {
    const names = new Set<string>();
    userFunds.forEach((f: any) => {
      if (f.fundName) names.add(f.fundName.toLowerCase().trim());
      if (f.fundManager) names.add(f.fundManager.toLowerCase().trim());
    });
    return names;
  }, [userFunds]);

  const isUserFund = (f: PeIndustryFund) => {
    const nameLower = f.fundName.toLowerCase().trim();
    const mgrLower = f.fundManager.toLowerCase().trim();
    return Array.from(userFundNames).some(name =>
      nameLower.includes(name) || mgrLower.includes(name) ||
      name.includes(nameLower) || name.includes(mgrLower)
    );
  };

  const categories = useMemo(() => {
    const set = new Set<string>();
    industryFunds.forEach(f => { if (f.category) set.add(f.category); });
    return Array.from(set).sort();
  }, [industryFunds]);

  const strategies = useMemo(() => {
    const set = new Set<string>();
    industryFunds.forEach(f => { if (f.strategy) set.add(f.strategy); });
    return Array.from(set).sort();
  }, [industryFunds]);

  const vintageYears = useMemo(() => {
    const set = new Set<number>();
    industryFunds.forEach(f => { if (f.vintageYear) set.add(f.vintageYear); });
    return Array.from(set).sort((a, b) => b - a);
  }, [industryFunds]);

  const filtered = useMemo(() => {
    let list = [...industryFunds];
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(f =>
        f.fundName.toLowerCase().includes(q) ||
        f.fundManager.toLowerCase().includes(q) ||
        (f.strategy || "").toLowerCase().includes(q)
      );
    }
    if (categoryFilter !== "all") list = list.filter(f => f.category === categoryFilter);
    if (strategyFilter !== "all") list = list.filter(f => f.strategy === strategyFilter);
    if (vintageFilter !== "all") list = list.filter(f => f.vintageYear?.toString() === vintageFilter);
    list.sort((a, b) => {
      const av = (a as any)[sortKey] ?? -Infinity;
      const bv = (b as any)[sortKey] ?? -Infinity;
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return list;
  }, [industryFunds, search, categoryFilter, strategyFilter, vintageFilter, sortKey, sortDir]);

  const summary = useMemo(() => {
    if (industryFunds.length === 0) return null;
    const totalFundSize = industryFunds.reduce((s, f) => s + (f.fundSizeCr || 0), 0);
    const totalDeployed = industryFunds.reduce((s, f) => s + (f.deployedCr || 0), 0);
    const totalRealized = industryFunds.reduce((s, f) => s + (f.realizedValueCr || 0), 0);
    const tvpis = industryFunds.map(f => f.tvpiNet).filter((v): v is number => v != null);
    const irrs = industryFunds.map(f => f.irrNet).filter((v): v is number => v != null);
    const avgTvpi = tvpis.length > 0 ? tvpis.reduce((a, b) => a + b, 0) / tvpis.length : null;
    const medianTvpi = (() => {
      const sorted = [...tvpis].sort((a, b) => a - b);
      if (!sorted.length) return null;
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    })();
    const avgIrr = irrs.length > 0 ? irrs.reduce((a, b) => a + b, 0) / irrs.length : null;
    const topQuartileTvpi = (() => {
      const sorted = [...tvpis].sort((a, b) => b - a);
      if (sorted.length < 4) return sorted[0] || null;
      return sorted[Math.floor(sorted.length * 0.25)];
    })();
    return {
      totalFunds: industryFunds.length,
      totalFundSize,
      totalDeployed,
      totalRealized,
      avgTvpi,
      medianTvpi,
      avgIrr,
      topQuartileTvpi,
    };
  }, [industryFunds]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(d => d === "desc" ? "asc" : "desc");
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < 5) next.add(id);
      return next;
    });
  }, []);

  const selectedFunds = useMemo(() => industryFunds.filter(f => selectedIds.has(f.id)), [industryFunds, selectedIds]);

  const handleRemoveFromComparison = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (selectedIds.size <= 2) setShowComparison(false);
  }, [selectedIds]);

  const SortHeader = ({ label, sortField, className }: { label: string; sortField: SortKey; className?: string }) => (
    <th
      className={`h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background cursor-pointer hover:bg-muted/50 select-none whitespace-nowrap ${className || ""}`}
      onClick={() => handleSort(sortField)}
      data-testid={`sort-${sortField}`}
    >
      <div className="flex items-center gap-1">
        {label}
        {sortKey === sortField && <ArrowUpDown className="h-3 w-3 text-primary" />}
      </div>
    </th>
  );

  if (loadingIndustry) {
    return (
      <div className="space-y-4" data-testid="pe-league-loading">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-4 lg:grid-cols-8 gap-3">
          {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
        </div>
        <Skeleton className="h-[500px]" />
      </div>
    );
  }

  if (showComparison && selectedFunds.length >= 2) {
    return (
      <ComparisonView
        funds={selectedFunds}
        onClose={() => setShowComparison(false)}
        onRemove={handleRemoveFromComparison}
      />
    );
  }

  return (
    <div className="space-y-4" data-testid="pe-league-table-page">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Trophy className="h-6 w-6 text-yellow-500" />
            PE League Table
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            India PE / AIF funds ranked by performance multiples and XIRR
            {industryFunds.length > 0 && industryFunds[0].asOfDate && (
              <span className="ml-2">· Data as of {industryFunds[0].asOfDate}</span>
            )}
          </p>
          <p className="text-xs text-muted-foreground mt-1 leading-relaxed max-w-2xl">
            <span className="font-medium text-foreground/70">Source:</span> Fund performance data (TVPI, DPI, RVPI, Net XIRR, fund size, vintage) is sourced from publicly disclosed reports, SEBI AIF disclosures, and industry compilations including Venture Intelligence and IVCA benchmarks. Figures are gross of management fees where noted, or net where stated by the fund. Data is indicative and may not reflect the latest NAV — verify with the fund manager before making investment decisions.
          </p>
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3" data-testid="pe-summary-tiles">
          <SummaryTile label="PE/AIF Funds" value={String(summary.totalFunds)} icon={Briefcase} />
          <SummaryTile label="Total Fund Size" value={fmtCr(summary.totalFundSize)} icon={Target} />
          <SummaryTile label="Total Deployed" value={fmtCr(summary.totalDeployed)} icon={DollarSign} />
          <SummaryTile label="Total Realized" value={fmtCr(summary.totalRealized)} icon={TrendingUp} className="text-emerald-700 font-semibold" />
          <SummaryTile label="Avg TVPI (Net)" value={fmtMultiple(summary.avgTvpi)} icon={Activity} className={tvpiColor(summary.avgTvpi)} />
          <SummaryTile label="Median TVPI" value={fmtMultiple(summary.medianTvpi)} icon={BarChart3} className={tvpiColor(summary.medianTvpi)} />
          <SummaryTile label="Avg Net XIRR" value={fmtPct(summary.avgIrr)} icon={Shield} className={colorClass(summary.avgIrr)} />
          <SummaryTile label="Top Quartile TVPI" value={fmtMultiple(summary.topQuartileTvpi)} icon={Trophy} className="text-emerald-700 font-semibold" />
        </div>
      )}

      {selectedIds.size > 0 && (
        <div className="flex items-center gap-3 bg-primary/5 border border-primary/20 rounded-lg px-4 py-2.5" data-testid="pe-compare-bar">
          <GitCompareArrows className="h-4 w-4 text-primary" />
          <span className="text-sm font-medium">{selectedIds.size} fund{selectedIds.size > 1 ? "s" : ""} selected</span>
          <div className="flex items-center gap-1.5 flex-1 flex-wrap">
            {selectedFunds.map(f => (
              <Badge key={f.id} variant="secondary" className="text-[11px] gap-1">
                {f.fundName}
                <button onClick={(e) => { e.stopPropagation(); toggleSelect(f.id); }} data-testid={`button-deselect-${f.id}`}>
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())} data-testid="button-clear-selection">Clear</Button>
            <Button size="sm" disabled={selectedIds.size < 2} onClick={() => setShowComparison(true)} data-testid="button-compare-selected">
              <GitCompareArrows className="h-3.5 w-3.5 mr-1.5" /> Compare ({selectedIds.size})
            </Button>
          </div>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row items-start md:items-center gap-3 justify-between">
            <CardTitle className="text-base">Fund Rankings</CardTitle>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search funds..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="pl-9 h-9 w-48"
                  data-testid="input-search-pe"
                />
              </div>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="h-9 w-40" data-testid="select-category-filter">
                  <SelectValue placeholder="All Categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {categories.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={strategyFilter} onValueChange={setStrategyFilter}>
                <SelectTrigger className="h-9 w-44" data-testid="select-strategy-filter">
                  <SelectValue placeholder="All Strategies" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Strategies</SelectItem>
                  {strategies.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={vintageFilter} onValueChange={setVintageFilter}>
                <SelectTrigger className="h-9 w-28" data-testid="select-vintage-filter">
                  <SelectValue placeholder="All Vintages" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Vintages</SelectItem>
                  {vintageYears.map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0 overflow-auto max-h-[calc(100vh-280px)]">
            <table className="w-full caption-bottom text-sm">
              <thead className="sticky top-0 z-20 [&_tr]:border-b">
                <tr className="border-b transition-colors text-xs">
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background w-10"><span className="sr-only">Select</span></th>
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background w-8">#</th>
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background min-w-[220px]">Fund / Manager</th>
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background whitespace-nowrap">Category</th>
                  <SortHeader label="Vintage" sortField="vintageYear" />
                  <SortHeader label="Fund Size" sortField="fundSizeCr" />
                  <SortHeader label="TVPI (Net)" sortField="tvpiNet" className="font-semibold" />
                  <SortHeader label="TVPI (Gross)" sortField="tvpiGross" />
                  <SortHeader label="DPI (Net)" sortField="dpiNet" />
                  <SortHeader label="RVPI (Net)" sortField="rvpiNet" />
                  <SortHeader label="Net XIRR" sortField="irrNet" className="font-semibold" />
                  <SortHeader label="Gross XIRR" sortField="irrGross" />
                  <SortHeader label="PME Alpha" sortField="pmeAlpha" />
                  <SortHeader label="MOIC" sortField="moic" />
                  <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground bg-background w-6"></th>
                </tr>
              </thead>
              <tbody className="[&_tr:last-child]:border-0">
                {filtered.length === 0 ? (
                  <tr className="border-b">
                    <td colSpan={15} className="text-center py-8 text-muted-foreground p-2">
                      {industryFunds.length === 0 ? (
                        <div className="flex flex-col items-center gap-2">
                          <Landmark className="h-8 w-8 text-muted-foreground/50" />
                          <p>No PE industry fund data available</p>
                        </div>
                      ) : "No funds match your filters"}
                    </td>
                  </tr>
                ) : (
                  filtered.map((f, idx) => {
                    const rank = idx + 1;
                    const isExpanded = expandedId === f.id;
                    const isSelected = selectedIds.has(f.id);
                    const owned = isUserFund(f);
                    return (
                      <React.Fragment key={f.id}>
                        <tr
                          className={`text-xs cursor-pointer border-b transition-colors hover:bg-muted/50 ${owned ? "bg-blue-500/5 border-l-2 border-l-blue-500" : ""} ${isSelected ? "bg-primary/5" : ""}`}
                          data-testid={`row-pe-${idx}`}
                        >
                          <td className="p-2 align-middle" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={isSelected}
                              onCheckedChange={() => toggleSelect(f.id)}
                              disabled={!isSelected && selectedIds.size >= 5}
                              data-testid={`checkbox-select-pe-${idx}`}
                            />
                          </td>
                          <td className="p-2 align-middle font-mono" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {rankBadge(rank)}
                          </td>
                          <td className="p-2 align-middle" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            <div>
                              <div className="font-medium text-sm flex items-center gap-1.5 flex-wrap">
                                {f.fundName}
                                {owned && <Badge variant="outline" className="text-[9px] px-1 border-blue-500 text-blue-500">In Portfolio</Badge>}
                                {f.vintageYear && (new Date().getFullYear() - f.vintageYear) < 3 && (
                                  <Badge
                                    variant="outline"
                                    className="text-[9px] px-1 border-amber-500 text-amber-600"
                                    title={`Vintage ${f.vintageYear} — PE fund early in J-curve; XIRR/TVPI not yet meaningful`}
                                    data-testid={`badge-young-pe-${f.id}`}
                                  >
                                    &lt;3yr
                                  </Badge>
                                )}
                              </div>
                              <div className="text-muted-foreground text-[11px]">{f.fundManager}</div>
                              <JCurveIndicator tvpi={f.tvpiNet} dpi={f.dpiNet} vintageYear={f.vintageYear} />
                            </div>
                          </td>
                          <td className="p-2 align-middle" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {f.category && <Badge variant="secondary" className="text-[10px] whitespace-nowrap">{f.category}</Badge>}
                          </td>
                          <td className="p-2 align-middle text-center font-mono" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {f.vintageYear || "—"}
                          </td>
                          <td className="p-2 align-middle text-right font-mono" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtCr(f.fundSizeCr)}
                          </td>
                          <td className={`p-2 align-middle text-right font-mono font-semibold ${tvpiColor(f.tvpiNet)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtMultiple(f.tvpiNet)}
                          </td>
                          <td className={`p-2 align-middle text-right font-mono ${tvpiColor(f.tvpiGross)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtMultiple(f.tvpiGross)}
                          </td>
                          <td className={`p-2 align-middle text-right font-mono ${tvpiColor(f.dpiNet)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtMultiple(f.dpiNet)}
                          </td>
                          <td className={`p-2 align-middle text-right font-mono ${tvpiColor(f.rvpiNet)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtMultiple(f.rvpiNet)}
                          </td>
                          <td className={`p-2 align-middle text-right font-mono font-semibold ${colorClass(f.irrNet)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtPct(f.irrNet)}
                          </td>
                          <td className={`p-2 align-middle text-right font-mono ${colorClass(f.irrGross)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtPct(f.irrGross)}
                          </td>
                          <td className={`p-2 align-middle text-right font-mono ${colorClass(f.pmeAlpha)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtPct(f.pmeAlpha)}
                          </td>
                          <td className={`p-2 align-middle text-right font-mono ${tvpiColor(f.moic)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtMultiple(f.moic)}
                          </td>
                          <td className="p-2 align-middle" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-muted/20 border-b">
                            <td colSpan={15} className="p-2">
                              <ExpandedDetail fund={f} />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
        </CardContent>
      </Card>

      <div className="text-xs text-muted-foreground flex items-center gap-1.5 px-1">
        <Info className="h-3.5 w-3.5" />
        <span>
          Select 2-5 funds using checkboxes to compare side-by-side. Data sourced from SEBI AIF disclosures and industry reports. Your portfolio funds are highlighted in blue.
        </span>
      </div>
    </div>
  );
}
