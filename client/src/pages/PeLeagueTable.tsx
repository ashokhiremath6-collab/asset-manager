import React, { useState, useMemo, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Trophy, ArrowUpDown, Search, TrendingUp, Shield, BarChart3, Activity,
  ChevronDown, ChevronRight, Info, GitCompareArrows, X, ArrowLeft, Crown,
  Briefcase, Target, DollarSign, Calendar, Landmark,
} from "lucide-react";

interface PeFund {
  id: string;
  fundName: string;
  fundManager: string | null;
  strategy: string | null;
  vintageYear: number | null;
  committedCapital: number | null;
  calledCapital: number | null;
  distributions: number | null;
  nav: number | null;
  dpi: number | null;
  tvpi: number | null;
  rvpi: number | null;
  irr: number | null;
  currency: string;
  status: string;
  investmentDate: string | null;
  maturityDate: string | null;
  entityId: string | null;
  notes: string | null;
}

type SortKey = "tvpi" | "dpi" | "rvpi" | "irr" | "committedCapital" | "calledCapital" | "distributions" | "nav" | "vintageYear";

const fmtMultiple = (v: number | null | undefined) => {
  if (v == null || v === 0) return "—";
  return `${v.toFixed(2)}x`;
};

const fmtPct = (v: number | null | undefined) => {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
};

const fmtCr = (v: number | null | undefined, currency: string = "INR") => {
  if (v == null) return "—";
  if (currency === "INR") {
    if (Math.abs(v) >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
    if (Math.abs(v) >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
    return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  }
  return formatCurrency(v, currency as CurrencyCode);
};

function colorClass(v: number | null | undefined, threshold: number = 0) {
  if (v == null) return "text-muted-foreground";
  return v > threshold ? "text-green-500" : v < threshold ? "text-red-500" : "text-muted-foreground";
}

function tvpiColor(v: number | null | undefined) {
  if (v == null) return "text-muted-foreground";
  if (v >= 2.0) return "text-green-500";
  if (v >= 1.5) return "text-emerald-400";
  if (v >= 1.0) return "text-yellow-500";
  return "text-red-500";
}

function rankBadge(rank: number) {
  if (rank === 1) return <Badge className="bg-yellow-500/20 text-yellow-500 border-yellow-500/30 text-[10px] px-1" data-testid={`badge-rank-${rank}`}>🥇 #{rank}</Badge>;
  if (rank === 2) return <Badge className="bg-gray-400/20 text-gray-400 border-gray-400/30 text-[10px] px-1" data-testid={`badge-rank-${rank}`}>🥈 #{rank}</Badge>;
  if (rank === 3) return <Badge className="bg-amber-600/20 text-amber-600 border-amber-600/30 text-[10px] px-1" data-testid={`badge-rank-${rank}`}>🥉 #{rank}</Badge>;
  return <span className="text-xs text-muted-foreground">#{rank}</span>;
}

function statusBadge(status: string) {
  const colors: Record<string, string> = {
    Active: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
    Committed: "bg-blue-500/10 text-blue-600 border-blue-500/20",
    "Partially Realized": "bg-amber-500/10 text-amber-600 border-amber-500/20",
    "Fully Realized": "bg-violet-500/10 text-violet-600 border-violet-500/20",
  };
  return <Badge variant="outline" className={`text-[10px] ${colors[status] || ""}`}>{status}</Badge>;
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
  format: "multiple" | "pct" | "currency" | "text" | "number";
  higherIsBetter?: boolean;
}

const COMPARISON_SECTIONS: { title: string; metrics: ComparisonMetric[] }[] = [
  {
    title: "Performance Multiples",
    metrics: [
      { label: "TVPI", key: "tvpi", format: "multiple", higherIsBetter: true },
      { label: "DPI", key: "dpi", format: "multiple", higherIsBetter: true },
      { label: "RVPI", key: "rvpi", format: "multiple", higherIsBetter: true },
      { label: "Net IRR", key: "irr", format: "pct", higherIsBetter: true },
    ],
  },
  {
    title: "Capital Deployment",
    metrics: [
      { label: "Committed Capital", key: "committedCapital", format: "currency" },
      { label: "Called Capital", key: "calledCapital", format: "currency" },
      { label: "Call Ratio", key: "_callRatio", format: "pct", higherIsBetter: false },
      { label: "Distributions", key: "distributions", format: "currency", higherIsBetter: true },
      { label: "NAV", key: "nav", format: "currency" },
    ],
  },
  {
    title: "Fund Info",
    metrics: [
      { label: "Strategy", key: "strategy", format: "text" },
      { label: "Vintage Year", key: "vintageYear", format: "number" },
      { label: "Status", key: "status", format: "text" },
      { label: "Fund Manager", key: "fundManager", format: "text" },
    ],
  },
];

function getBestIdx(funds: PeFund[], key: string, higherIsBetter?: boolean): number {
  if (higherIsBetter == null) return -1;
  let bestIdx = -1;
  let bestVal: number | null = null;
  funds.forEach((f, i) => {
    let v: number | null;
    if (key === "_callRatio") {
      v = f.calledCapital && f.committedCapital ? (f.calledCapital / f.committedCapital) * 100 : null;
    } else {
      v = (f as any)[key];
    }
    if (v == null) return;
    if (bestVal == null || (higherIsBetter ? v > bestVal : v < bestVal)) {
      bestVal = v;
      bestIdx = i;
    }
  });
  return bestIdx;
}

function formatComparisonValue(fund: PeFund, metric: ComparisonMetric): string {
  if (metric.key === "_callRatio") {
    const v = fund.calledCapital && fund.committedCapital ? (fund.calledCapital / fund.committedCapital) * 100 : null;
    return v != null ? `${v.toFixed(1)}%` : "—";
  }
  const v = (fund as any)[metric.key];
  if (v == null) return "—";
  switch (metric.format) {
    case "multiple": return fmtMultiple(v);
    case "pct": return fmtPct(v);
    case "currency": return fmtCr(v, fund.currency);
    case "number": return String(v);
    case "text": return String(v);
    default: return String(v);
  }
}

function ComparisonView({ funds, onClose, onRemove }: { funds: PeFund[]; onClose: () => void; onRemove: (id: string) => void }) {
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

      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b">
              <th className="text-left p-3 min-w-[180px] bg-muted/30 sticky left-0 z-10"></th>
              {funds.map((f, i) => (
                <th key={f.id} className="p-3 min-w-[180px] text-center">
                  <div className="flex flex-col items-center gap-1">
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-sm">{f.fundName}</span>
                      <button onClick={() => onRemove(f.id)} className="text-muted-foreground hover:text-destructive ml-1" data-testid={`button-remove-compare-${i}`}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <span className="text-[11px] text-muted-foreground font-normal">{f.fundManager || "—"}</span>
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
                      <td className="p-3 text-xs text-muted-foreground font-medium bg-muted/10 sticky left-0 z-10">{metric.label}</td>
                      {funds.map((f, i) => {
                        const isBest = bestIdx === i && bestIdx >= 0;
                        return (
                          <td key={f.id} className={`p-3 text-center font-mono text-xs ${isBest ? "bg-green-500/5" : ""}`}>
                            <div className="flex items-center justify-center gap-1">
                              <span className={isBest ? "font-bold text-green-500" : ""}>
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

function VerdictSummary({ funds }: { funds: PeFund[] }) {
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

function ExpandedDetail({ fund: f }: { fund: PeFund }) {
  const callRatio = f.calledCapital && f.committedCapital ? (f.calledCapital / f.committedCapital * 100) : null;
  const uncalled = f.committedCapital && f.calledCapital ? f.committedCapital - f.calledCapital : null;
  const totalValue = (f.distributions || 0) + (f.nav || 0);

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4" data-testid="pe-expanded-detail">
      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Performance</h4>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <MetricItem label="TVPI" value={fmtMultiple(f.tvpi)} color={tvpiColor(f.tvpi)} />
          <MetricItem label="DPI" value={fmtMultiple(f.dpi)} color={tvpiColor(f.dpi)} />
          <MetricItem label="RVPI" value={fmtMultiple(f.rvpi)} color={tvpiColor(f.rvpi)} />
          <MetricItem label="Net IRR" value={fmtPct(f.irr)} color={colorClass(f.irr)} />
        </div>
      </div>

      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Capital</h4>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <MetricItem label="Committed" value={fmtCr(f.committedCapital, f.currency)} />
          <MetricItem label="Called" value={fmtCr(f.calledCapital, f.currency)} />
          <MetricItem label="Distributed" value={fmtCr(f.distributions, f.currency)} />
          <MetricItem label="NAV" value={fmtCr(f.nav, f.currency)} />
          <MetricItem label="Call Ratio" value={callRatio != null ? `${callRatio.toFixed(1)}%` : "—"} />
          <MetricItem label="Uncalled" value={fmtCr(uncalled, f.currency)} />
          <MetricItem label="Total Value" value={fmtCr(totalValue, f.currency)} />
        </div>
      </div>

      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Fund Info</h4>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <MetricItem label="Manager" value={f.fundManager || "—"} />
          <MetricItem label="Strategy" value={f.strategy || "—"} />
          <MetricItem label="Vintage" value={f.vintageYear?.toString() || "—"} />
          <MetricItem label="Status" value={f.status} />
          <MetricItem label="Invested" value={f.investmentDate || "—"} />
          <MetricItem label="Maturity" value={f.maturityDate || "—"} />
        </div>
        {f.notes && (
          <div className="mt-2 p-2 bg-muted/30 rounded text-xs text-muted-foreground">
            {f.notes}
          </div>
        )}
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

export default function PeLeagueTable() {
  const [search, setSearch] = useState("");
  const [strategyFilter, setStrategyFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [vintageFilter, setVintageFilter] = useState("all");
  const [sortKey, setSortKey] = useState<SortKey>("tvpi");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showComparison, setShowComparison] = useState(false);

  const { data: funds = [], isLoading } = useQuery<PeFund[]>({
    queryKey: ["private-equity"],
    queryFn: api.getPrivateEquityFunds,
  });

  const strategies = useMemo(() => {
    const set = new Set<string>();
    funds.forEach(f => { if (f.strategy) set.add(f.strategy); });
    return Array.from(set).sort();
  }, [funds]);

  const statuses = useMemo(() => {
    const set = new Set<string>();
    funds.forEach(f => { if (f.status) set.add(f.status); });
    return Array.from(set).sort();
  }, [funds]);

  const vintageYears = useMemo(() => {
    const set = new Set<number>();
    funds.forEach(f => { if (f.vintageYear) set.add(f.vintageYear); });
    return Array.from(set).sort((a, b) => b - a);
  }, [funds]);

  const filtered = useMemo(() => {
    let list = [...funds];
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(f =>
        f.fundName.toLowerCase().includes(q) ||
        (f.fundManager || "").toLowerCase().includes(q) ||
        (f.strategy || "").toLowerCase().includes(q)
      );
    }
    if (strategyFilter !== "all") list = list.filter(f => f.strategy === strategyFilter);
    if (statusFilter !== "all") list = list.filter(f => f.status === statusFilter);
    if (vintageFilter !== "all") list = list.filter(f => f.vintageYear?.toString() === vintageFilter);
    list.sort((a, b) => {
      const av = (a as any)[sortKey] ?? -Infinity;
      const bv = (b as any)[sortKey] ?? -Infinity;
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return list;
  }, [funds, search, strategyFilter, statusFilter, vintageFilter, sortKey, sortDir]);

  const summary = useMemo(() => {
    if (funds.length === 0) return null;
    const totalCommitted = funds.reduce((s, f) => s + (f.committedCapital || 0), 0);
    const totalCalled = funds.reduce((s, f) => s + (f.calledCapital || 0), 0);
    const totalDistributed = funds.reduce((s, f) => s + (f.distributions || 0), 0);
    const totalNav = funds.filter(f => f.status === "Active" || f.status === "Partially Realized").reduce((s, f) => s + (f.nav || 0), 0);
    const overallTvpi = totalCalled > 0 ? (totalDistributed + totalNav) / totalCalled : null;
    const overallDpi = totalCalled > 0 ? totalDistributed / totalCalled : null;
    const uncalled = totalCommitted - totalCalled;
    const irrs = funds.map(f => f.irr).filter((v): v is number => v != null);
    const avgIrr = irrs.length > 0 ? irrs.reduce((a, b) => a + b, 0) / irrs.length : null;
    const medianTvpi = (() => {
      const vals = funds.map(f => f.tvpi).filter((v): v is number => v != null).sort((a, b) => a - b);
      if (!vals.length) return null;
      const mid = Math.floor(vals.length / 2);
      return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    })();
    return {
      totalFunds: funds.length,
      activeFunds: funds.filter(f => f.status === "Active").length,
      totalCommitted,
      totalCalled,
      totalDistributed,
      totalNav,
      uncalled,
      overallTvpi,
      overallDpi,
      avgIrr,
      medianTvpi,
    };
  }, [funds]);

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

  const selectedFunds = useMemo(() => funds.filter(f => selectedIds.has(f.id)), [funds, selectedIds]);

  const handleRemoveFromComparison = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (selectedIds.size <= 2) setShowComparison(false);
  }, [selectedIds]);

  const SortHeader = ({ label, sortField, className }: { label: string; sortField: SortKey; className?: string }) => (
    <TableHead
      className={`cursor-pointer hover:bg-muted/50 select-none whitespace-nowrap ${className || ""}`}
      onClick={() => handleSort(sortField)}
    >
      <div className="flex items-center gap-1">
        {label}
        {sortKey === sortField && <ArrowUpDown className="h-3 w-3 text-primary" />}
      </div>
    </TableHead>
  );

  if (isLoading) {
    return (
      <div className="space-y-4" data-testid="pe-league-loading">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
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
            Private Equity funds ranked by performance multiples and IRR
          </p>
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3" data-testid="pe-summary-tiles">
          <SummaryTile label="Total Funds" value={String(summary.totalFunds)} sub={`${summary.activeFunds} active`} icon={Briefcase} />
          <SummaryTile label="Committed" value={fmtCr(summary.totalCommitted)} icon={Target} />
          <SummaryTile label="Called" value={fmtCr(summary.totalCalled)} icon={DollarSign} />
          <SummaryTile label="Distributed" value={fmtCr(summary.totalDistributed)} icon={TrendingUp} className="text-green-500" />
          <SummaryTile label="NAV" value={fmtCr(summary.totalNav)} icon={BarChart3} />
          <SummaryTile label="Overall TVPI" value={fmtMultiple(summary.overallTvpi)} icon={Activity} className={tvpiColor(summary.overallTvpi)} />
          <SummaryTile label="Overall DPI" value={fmtMultiple(summary.overallDpi)} icon={Shield} className={tvpiColor(summary.overallDpi)} />
          <SummaryTile label="Avg IRR" value={fmtPct(summary.avgIrr)} sub={`Median TVPI: ${fmtMultiple(summary.medianTvpi)}`} icon={TrendingUp} className={colorClass(summary.avgIrr)} />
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
                <button onClick={(e) => { e.stopPropagation(); toggleSelect(f.id); }}>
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
              <Select value={strategyFilter} onValueChange={setStrategyFilter}>
                <SelectTrigger className="h-9 w-36" data-testid="select-strategy-filter">
                  <SelectValue placeholder="All Strategies" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Strategies</SelectItem>
                  {strategies.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 w-36" data-testid="select-status-filter">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {statuses.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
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
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="text-xs">
                  <TableHead className="w-10"><span className="sr-only">Select</span></TableHead>
                  <TableHead className="w-8">#</TableHead>
                  <TableHead className="min-w-[200px]">Fund / Manager</TableHead>
                  <TableHead className="whitespace-nowrap">Strategy</TableHead>
                  <SortHeader label="Vintage" sortField="vintageYear" />
                  <TableHead className="whitespace-nowrap">Status</TableHead>
                  <SortHeader label="Committed" sortField="committedCapital" />
                  <SortHeader label="Called" sortField="calledCapital" />
                  <SortHeader label="Distributed" sortField="distributions" />
                  <SortHeader label="NAV" sortField="nav" />
                  <SortHeader label="TVPI" sortField="tvpi" className="font-semibold" />
                  <SortHeader label="DPI" sortField="dpi" />
                  <SortHeader label="RVPI" sortField="rvpi" />
                  <SortHeader label="Net IRR" sortField="irr" />
                  <TableHead className="w-6"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={15} className="text-center py-8 text-muted-foreground">
                      {funds.length === 0 ? (
                        <div className="flex flex-col items-center gap-2">
                          <Landmark className="h-8 w-8 text-muted-foreground/50" />
                          <p>No PE funds yet. Add funds from the Private Equity page.</p>
                        </div>
                      ) : "No funds match your filters"}
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((f, idx) => {
                    const rank = idx + 1;
                    const isExpanded = expandedId === f.id;
                    const isSelected = selectedIds.has(f.id);
                    return (
                      <React.Fragment key={f.id}>
                        <TableRow
                          className={`text-xs cursor-pointer hover:bg-muted/50 ${isSelected ? "bg-primary/5" : ""}`}
                          data-testid={`row-pe-${idx}`}
                        >
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={isSelected}
                              onCheckedChange={() => toggleSelect(f.id)}
                              disabled={!isSelected && selectedIds.size >= 5}
                              data-testid={`checkbox-select-pe-${idx}`}
                            />
                          </TableCell>
                          <TableCell className="font-mono" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {rankBadge(rank)}
                          </TableCell>
                          <TableCell onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            <div>
                              <div className="font-medium text-sm">{f.fundName}</div>
                              <div className="text-muted-foreground text-[11px]">{f.fundManager || "—"}</div>
                              <JCurveIndicator tvpi={f.tvpi} dpi={f.dpi} vintageYear={f.vintageYear} />
                            </div>
                          </TableCell>
                          <TableCell onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {f.strategy && <Badge variant="secondary" className="text-[10px] whitespace-nowrap">{f.strategy}</Badge>}
                          </TableCell>
                          <TableCell className="text-center font-mono" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {f.vintageYear || "—"}
                          </TableCell>
                          <TableCell onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {statusBadge(f.status)}
                          </TableCell>
                          <TableCell className="text-right font-mono" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtCr(f.committedCapital, f.currency)}
                          </TableCell>
                          <TableCell className="text-right font-mono" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtCr(f.calledCapital, f.currency)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${colorClass(f.distributions, 0)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtCr(f.distributions, f.currency)}
                          </TableCell>
                          <TableCell className="text-right font-mono" onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtCr(f.nav, f.currency)}
                          </TableCell>
                          <TableCell className={`text-right font-mono font-semibold ${tvpiColor(f.tvpi)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtMultiple(f.tvpi)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${tvpiColor(f.dpi)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtMultiple(f.dpi)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${tvpiColor(f.rvpi)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtMultiple(f.rvpi)}
                          </TableCell>
                          <TableCell className={`text-right font-mono font-semibold ${colorClass(f.irr)}`} onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {fmtPct(f.irr)}
                          </TableCell>
                          <TableCell onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </TableCell>
                        </TableRow>
                        {isExpanded && (
                          <TableRow className="bg-muted/20">
                            <TableCell colSpan={15} className="p-4">
                              <ExpandedDetail fund={f} />
                            </TableCell>
                          </TableRow>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <div className="text-xs text-muted-foreground flex items-center gap-1.5 px-1">
        <Info className="h-3.5 w-3.5" />
        <span>
          Select 2-5 funds using checkboxes to compare side-by-side. TVPI = (Distributions + NAV) / Called Capital. DPI = Distributions / Called Capital. RVPI = NAV / Called Capital.
        </span>
      </div>
    </div>
  );
}
