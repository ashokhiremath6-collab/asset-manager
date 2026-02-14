import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
} from "lucide-react";

interface PmsScheme {
  id: string;
  strategyName: string;
  managerName: string;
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
  source: string | null;
  asOfDate: string | null;
}

type SortKey = "infoRatioSI" | "sharpe1y" | "alpha1y" | "alphaSI" | "aumCr" | "return1y" | "return3y" | "return5y" | "returnSI" | "consistencyRatio" | "sd1y" | "beta1y" | "pctPositiveMonths" | "relativeAlpha1y";

const fmtPct = (v: number | null | undefined) => {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
};

const fmtNum = (v: number | null | undefined, decimals = 2) => {
  if (v == null) return "—";
  return v.toFixed(decimals);
};

const fmtAum = (v: number | null | undefined) => {
  if (v == null) return "—";
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })} Cr`;
};

function colorClass(v: number | null | undefined, invert = false) {
  if (v == null) return "text-muted-foreground";
  if (invert) return v > 0 ? "text-red-500" : "text-green-500";
  return v > 0 ? "text-green-500" : v < 0 ? "text-red-500" : "text-muted-foreground";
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

export default function PmsLeagueTable() {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [sortKey, setSortKey] = useState<SortKey>("infoRatioSI");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [expandedId, setExpandedId] = useState<string | null>(null);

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
    list.sort((a, b) => {
      const av = (a as any)[sortKey] ?? -Infinity;
      const bv = (b as any)[sortKey] ?? -Infinity;
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return list;
  }, [schemes, search, categoryFilter, sortKey, sortDir]);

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

  const isUserPms = (s: PmsScheme) => {
    const stratLower = s.strategyName.toLowerCase().trim();
    const mgrLower = s.managerName.toLowerCase().trim();
    return Array.from(userPmsNames).some(name =>
      stratLower.includes(name) || mgrLower.includes(name) ||
      name.includes(stratLower) || name.includes(mgrLower)
    );
  };

  const SortHeader = ({ label, sortField, className }: { label: string; sortField: SortKey; className?: string }) => (
    <TableHead
      className={`cursor-pointer hover:bg-muted/50 select-none whitespace-nowrap ${className || ""}`}
      onClick={() => handleSort(sortField)}
    >
      <div className="flex items-center gap-1">
        {label}
        {sortKey === sortField && (
          <ArrowUpDown className="h-3 w-3 text-primary" />
        )}
      </div>
    </TableHead>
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

  return (
    <div className="space-y-4" data-testid="pms-league-table-page">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Trophy className="h-6 w-6 text-yellow-500" />
            PMS League Table
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Top Portfolio Management Services ranked by QRC metrics
            {schemes.length > 0 && schemes[0].asOfDate && (
              <span className="ml-2">· Data as of {schemes[0].asOfDate}</span>
            )}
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

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row items-start md:items-center gap-3 justify-between">
            <CardTitle className="text-base">Scheme Comparison</CardTitle>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search PMS..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="pl-9 h-9 w-56"
                  data-testid="input-search-pms"
                />
              </div>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="h-9 w-44" data-testid="select-category-filter">
                  <SelectValue placeholder="All Categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {categories.map(c => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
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
                  <TableHead className="w-8">#</TableHead>
                  <TableHead className="min-w-[220px]">Strategy / Manager</TableHead>
                  <TableHead className="whitespace-nowrap">Category</TableHead>
                  <SortHeader label="AUM" sortField="aumCr" />
                  <SortHeader label="Info Ratio (SI)" sortField="infoRatioSI" />
                  <SortHeader label="Sharpe (1Y)" sortField="sharpe1y" />
                  <SortHeader label="Alpha (1Y)" sortField="alpha1y" />
                  <SortHeader label="Alpha (SI)" sortField="alphaSI" />
                  <SortHeader label="Beta (1Y)" sortField="beta1y" />
                  <SortHeader label="SD (1Y)" sortField="sd1y" />
                  <SortHeader label="Consistency" sortField="consistencyRatio" />
                  <SortHeader label="+ve Months" sortField="pctPositiveMonths" />
                  <TableHead className="w-6"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={13} className="text-center py-8 text-muted-foreground">
                      No PMS schemes found
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((s, idx) => {
                    const rank = idx + 1;
                    const isOwned = isUserPms(s);
                    const isExpanded = expandedId === s.id;
                    return (
                      <>
                        <TableRow
                          key={s.id}
                          className={`text-xs cursor-pointer hover:bg-muted/50 ${isOwned ? "bg-blue-500/5 border-l-2 border-l-blue-500" : ""}`}
                          onClick={() => setExpandedId(isExpanded ? null : s.id)}
                          data-testid={`row-pms-${idx}`}
                        >
                          <TableCell className="font-mono">{rankBadge(rank)}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <div>
                                <div className="font-medium text-sm flex items-center gap-1.5">
                                  {s.strategyName}
                                  {isOwned && <Badge variant="outline" className="text-[9px] px-1 border-blue-500 text-blue-500">In Portfolio</Badge>}
                                </div>
                                <div className="text-muted-foreground text-[11px]">{s.managerName}</div>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            {s.category && <Badge variant="secondary" className="text-[10px] whitespace-nowrap">{s.category}</Badge>}
                          </TableCell>
                          <TableCell className="text-right font-mono">{fmtAum(s.aumCr)}</TableCell>
                          <TableCell className={`text-right font-mono font-semibold ${colorClass(s.infoRatioSI)}`}>
                            {fmtNum(s.infoRatioSI)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${colorClass(s.sharpe1y)}`}>
                            {fmtNum(s.sharpe1y)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${colorClass(s.alpha1y)}`}>
                            {fmtPct(s.alpha1y)}
                          </TableCell>
                          <TableCell className={`text-right font-mono ${colorClass(s.alphaSI)}`}>
                            {fmtPct(s.alphaSI)}
                          </TableCell>
                          <TableCell className="text-right font-mono">{fmtNum(s.beta1y)}</TableCell>
                          <TableCell className="text-right font-mono">{fmtPct(s.sd1y)}</TableCell>
                          <TableCell className="text-right font-mono">{fmtNum(s.consistencyRatio, 1)}</TableCell>
                          <TableCell className="text-right font-mono">{fmtNum(s.pctPositiveMonths, 1)}%</TableCell>
                          <TableCell>
                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </TableCell>
                        </TableRow>
                        {isExpanded && (
                          <TableRow key={`${s.id}-detail`} className="bg-muted/20">
                            <TableCell colSpan={13} className="p-4">
                              <ExpandedDetail scheme={s} />
                            </TableCell>
                          </TableRow>
                        )}
                      </>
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
          Data sourced from PMS AIF World QRC rankings. Returns above 1 year are CAGR. Alpha and risk metrics are calculated against respective benchmarks. Information Ratio measures risk-adjusted excess returns since inception.
        </span>
      </div>
    </div>
  );
}

function ExpandedDetail({ scheme: s }: { scheme: PmsScheme }) {
  const hasReturns = s.return1y != null || s.return3y != null || s.return5y != null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="expanded-detail">
      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Returns</h4>
        <div className="grid grid-cols-4 gap-2 text-xs">
          <MetricItem label="1M" value={fmtPct(s.return1m)} color={colorClass(s.return1m)} />
          <MetricItem label="3M" value={fmtPct(s.return3m)} color={colorClass(s.return3m)} />
          <MetricItem label="6M" value={fmtPct(s.return6m)} color={colorClass(s.return6m)} />
          <MetricItem label="1Y" value={fmtPct(s.return1y)} color={colorClass(s.return1y)} />
          <MetricItem label="2Y" value={fmtPct(s.return2y)} color={colorClass(s.return2y)} />
          <MetricItem label="3Y" value={fmtPct(s.return3y)} color={colorClass(s.return3y)} />
          <MetricItem label="5Y" value={fmtPct(s.return5y)} color={colorClass(s.return5y)} />
          <MetricItem label="SI" value={fmtPct(s.returnSI)} color={colorClass(s.returnSI)} />
        </div>
      </div>

      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Risk Metrics</h4>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <MetricItem label="Alpha (1Y)" value={fmtPct(s.alpha1y)} color={colorClass(s.alpha1y)} />
          <MetricItem label="Alpha (SI)" value={fmtPct(s.alphaSI)} color={colorClass(s.alphaSI)} />
          <MetricItem label="Rel. Alpha" value={fmtPct(s.relativeAlpha1y)} color={colorClass(s.relativeAlpha1y)} />
          <MetricItem label="Beta (1Y)" value={fmtNum(s.beta1y)} />
          <MetricItem label="SD (1Y)" value={fmtPct(s.sd1y)} />
          <MetricItem label="Sharpe (1Y)" value={fmtNum(s.sharpe1y)} color={colorClass(s.sharpe1y)} />
        </div>
      </div>

      <div>
        <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Quality & Consistency</h4>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <MetricItem label="Info Ratio (SI)" value={fmtNum(s.infoRatioSI)} color={colorClass(s.infoRatioSI)} />
          <MetricItem label="+ve Months" value={s.pctPositiveMonths != null ? `${s.pctPositiveMonths.toFixed(1)}%` : "—"} />
          <MetricItem label="Consistency" value={s.consistencyRatio != null ? `${s.consistencyRatio.toFixed(1)}` : "—"} />
          <MetricItem label="AUM" value={fmtAum(s.aumCr)} />
          <MetricItem label="Source" value={s.source || "—"} />
          <MetricItem label="As Of" value={s.asOfDate || "—"} />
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
