import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Search, TrendingUp, TrendingDown, BarChart3, Star, Users, Calendar, DollarSign, Percent, Activity, ChevronRight, RefreshCw } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";
import { cn } from "@/lib/utils";

// ─── types ──────────────────────────────────────────────────────────────────
interface SearchResult { schemeCode: string; schemeName: string; fundHouse: string }

interface FundResearch {
  schemeCode: string;
  schemeName: string | null;
  fundHouse: string | null;
  category: string | null;
  benchmark: string | null;
  inceptionDate: string | null;
  fundAge: string | null;
  navLatest: number | null;
  navDate: string | null;
  aum: number | null;
  expenseRatio: number | null;
  fundManager: string | null;
  managerSince: string | null;
  returns: { return6m: number | null; return1y: number | null; return3y: number | null; return5y: number | null; returnSinceInception: number | null };
  benchmarkReturns: { label: string; return6m: number | null; return1y: number | null; return3y: number | null; return5y: number | null } | null;
  risk: { sharpeRatio: number | null; sortinoRatio: number | null; stdDeviation: number | null; maxDrawdown: number | null };
  navHistory: { date: string; nav: number }[];
  holdings: { companyName: string; percentage: number | null; sector?: string; instrument?: string }[];
  portfolioDate: string | null;
  equityPct: number | null;
  debtPct: number | null;
  totalHoldings: number | null;
  topSectors: { sector: string; pct: number }[];
  score: {
    compositeScore: number;
    decision: "SELL" | "REDUCE" | "HOLD_WATCH" | "HOLD_ACCUMULATE" | "BUY";
    decisionLabel: string;
    decisionReason: string;
    scoreReturns: number;
    scoreSortino: number;
    scoreSharpe: number;
    scoreDrawdown: number;
    scoreDiversification: number;
    scoreCost: number;
    scoreAUM: number;
    scoreFundAge: number;
    scoreConcentration: number;
  } | null;
}

// ─── helpers ─────────────────────────────────────────────────────────────────
function fmt(v: number | null | undefined, dec = 1) {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(dec)}%`;
}

function fmtPlain(v: number | null | undefined, dec = 2) {
  if (v == null) return "—";
  return v.toFixed(dec);
}

function fmtAum(v: number | null | undefined) {
  if (v == null) return "—";
  if (v >= 1000) return `₹${(v / 1000).toFixed(1)}k Cr`;
  return `₹${v.toFixed(0)} Cr`;
}

const DECISION_CONFIG: Record<string, { color: string; bg: string }> = {
  BUY:            { color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/30" },
  HOLD_ACCUMULATE:{ color: "text-blue-400",    bg: "bg-blue-500/10 border-blue-500/30" },
  HOLD_WATCH:     { color: "text-amber-400",   bg: "bg-amber-500/10 border-amber-500/30" },
  REDUCE:         { color: "text-orange-400",  bg: "bg-orange-500/10 border-orange-500/30" },
  SELL:           { color: "text-red-400",     bg: "bg-red-500/10 border-red-500/30" },
};

function ReturnCell({ val, bm }: { val: number | null; bm: number | null }) {
  if (val == null) return <span className="text-muted-foreground">—</span>;
  const alpha = bm != null ? val - bm : null;
  return (
    <div>
      <span className={val >= 0 ? "text-emerald-400 font-medium" : "text-red-400 font-medium"}>
        {val >= 0 ? "+" : ""}{val.toFixed(1)}%
      </span>
      {alpha != null && (
        <span className={cn("ml-1.5 text-xs", alpha >= 0 ? "text-emerald-400/70" : "text-red-400/70")}>
          ({alpha >= 0 ? "+" : ""}{alpha.toFixed(1)}α)
        </span>
      )}
    </div>
  );
}

function ScoreBar({ label, value, max = 5 }: { label: string; value: number; max?: number }) {
  const pct = Math.min((value / max) * 100, 100);
  const color = pct >= 70 ? "bg-emerald-500" : pct >= 40 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono font-medium">{value.toFixed(1)}/{max}</span>
      </div>
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        <div className={cn("h-full rounded-full transition-all", color)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// ─── NAV chart ───────────────────────────────────────────────────────────────
const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// Dates from mfapi.in come as DD-MM-YYYY. Format to "Apr '26".
function formatNavDate(d: string): string {
  if (!d) return "";
  const parts = d.split("-");
  if (parts.length === 3 && parts[2].length === 4) {
    // DD-MM-YYYY
    const month = MONTHS_SHORT[parseInt(parts[1], 10) - 1] ?? parts[1];
    const yr = parts[2].slice(2);
    return `${month} '${yr}`;
  }
  // Fallback for YYYY-MM-DD
  if (d.length >= 7 && d[4] === "-") {
    const month = MONTHS_SHORT[parseInt(d.slice(5, 7), 10) - 1] ?? d.slice(5, 7);
    const yr = d.slice(2, 4);
    return `${month} '${yr}`;
  }
  return d.slice(0, 7);
}

function NavChart({ data }: { data: { date: string; nav: number }[] }) {
  const sampled = data.length > 200
    ? data.filter((_, i) => i % Math.floor(data.length / 200) === 0)
    : data;

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (!active || !payload?.length) return null;
    return (
      <div className="bg-background border border-border rounded-lg px-3 py-2 text-xs shadow-xl">
        <p className="text-muted-foreground">{label ? formatNavDate(label) : ""}</p>
        <p className="font-semibold text-foreground">₹{payload[0].value.toFixed(3)}</p>
      </div>
    );
  };

  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={sampled} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
          tickFormatter={formatNavDate}
          interval="preserveStartEnd"
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
          width={50}
          tickFormatter={v => `₹${v.toFixed(0)}`}
          domain={["auto", "auto"]}
        />
        <Tooltip content={<CustomTooltip />} />
        <Line type="monotone" dataKey="nav" stroke="hsl(var(--primary))" strokeWidth={1.5} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function MfResearch() {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SearchResult | null>(null);
  const [showDropdown, setShowDropdown] = useState(false);
  const [navRange, setNavRange] = useState<"1Y" | "3Y" | "5Y" | "ALL">("3Y");
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Search suggestions
  const searchQ = useQuery<SearchResult[]>({
    queryKey: ["mf-search", query],
    queryFn: () => fetch(`/api/mf/search?q=${encodeURIComponent(query)}`).then(r => r.json()),
    enabled: query.length >= 2 && !selected,
    staleTime: 30000,
  });

  // Research data for selected fund
  const researchQ = useQuery<FundResearch>({
    queryKey: ["mf-research", selected?.schemeCode],
    queryFn: () =>
      fetch(`/api/mf/research?schemeCode=${selected!.schemeCode}&fundName=${encodeURIComponent(selected!.schemeName)}`).then(r => r.json()),
    enabled: !!selected,
    staleTime: 300000,
  });

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
          inputRef.current && !inputRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleSelect = (r: SearchResult) => {
    setSelected(r);
    setQuery(r.schemeName);
    setShowDropdown(false);
    setNavRange("3Y");
  };

  const handleClear = () => {
    setSelected(null);
    setQuery("");
    setShowDropdown(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  // Nav chart range filter
  const filteredNav = (() => {
    const data = researchQ.data?.navHistory || [];
    if (!data.length || navRange === "ALL") return data;
    const now = new Date();
    const cutoff = new Date(now);
    if (navRange === "1Y") cutoff.setFullYear(now.getFullYear() - 1);
    else if (navRange === "3Y") cutoff.setFullYear(now.getFullYear() - 3);
    else if (navRange === "5Y") cutoff.setFullYear(now.getFullYear() - 5);
    return data.filter(d => new Date(d.date) >= cutoff);
  })();

  const d = researchQ.data;
  const score = d?.score;
  const decCfg = score ? DECISION_CONFIG[score.decision] : null;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div>
        <h2 className="text-3xl font-bold tracking-tight">MF Research</h2>
        <p className="text-muted-foreground">Search any mutual fund to view returns, risk metrics, holdings, and composite score.</p>
      </div>

      {/* ── Search bar ── */}
      <div className="relative max-w-2xl">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
        <Input
          ref={inputRef}
          value={query}
          placeholder="Type fund name, e.g. Parag Parikh Flexi Cap Direct Growth…"
          className="pl-9 pr-10 h-11 text-base"
          onChange={e => {
            setQuery(e.target.value);
            setSelected(null);
            setShowDropdown(true);
          }}
          onFocus={() => query.length >= 2 && setShowDropdown(true)}
        />
        {query && (
          <button
            onClick={handleClear}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-lg leading-none"
          >×</button>
        )}

        {/* Dropdown */}
        {showDropdown && searchQ.data && searchQ.data.length > 0 && (
          <div
            ref={dropdownRef}
            className="absolute z-50 top-full mt-1 w-full bg-background border border-border rounded-lg shadow-xl overflow-hidden"
          >
            <div className="max-h-96 overflow-y-auto">
              {searchQ.data.map(r => (
                <button
                  key={r.schemeCode}
                  className="w-full px-4 py-3 text-left hover:bg-muted/60 transition-colors border-b border-border/40 last:border-0"
                  onClick={() => handleSelect(r)}
                >
                  <p className="text-sm font-medium truncate">{r.schemeName}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{r.fundHouse ? `${r.fundHouse} · ` : ""}{r.schemeCode}</p>
                </button>
              ))}
            </div>
          </div>
        )}
        {showDropdown && searchQ.isLoading && query.length >= 2 && (
          <div className="absolute z-50 top-full mt-1 w-full bg-background border border-border rounded-lg shadow-xl p-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <div className="size-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
              Searching…
            </div>
          </div>
        )}
      </div>

      {/* ── Empty state ── */}
      {!selected && !researchQ.data && (
        <Card className="border-dashed">
          <CardContent className="py-20 text-center space-y-3">
            <BarChart3 className="size-12 mx-auto text-muted-foreground/20" />
            <p className="text-muted-foreground">Search for any mutual fund to view a full research profile.</p>
            <p className="text-xs text-muted-foreground/60">Covers returns, risk, portfolio holdings, and quality score.</p>
          </CardContent>
        </Card>
      )}

      {/* ── Loading skeleton ── */}
      {researchQ.isLoading && (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-20" />)}
          </div>
          <Skeleton className="h-56 w-full" />
        </div>
      )}

      {/* ── Error state ── */}
      {researchQ.isError && (
        <Card className="border-destructive/40">
          <CardContent className="py-8 text-center text-sm text-destructive">
            Failed to load fund data. Please try again.
          </CardContent>
        </Card>
      )}

      {/* ── Fund data ── */}
      {d && !researchQ.isLoading && (
        <div className="space-y-5">
          {/* Fund header */}
          <Card>
            <CardContent className="pt-5 pb-4">
              <div className="flex flex-wrap items-start gap-4 justify-between">
                <div className="flex-1 min-w-0">
                  <div className="flex items-start gap-2">
                    <h3 className="text-xl font-bold leading-tight flex-1">{d.schemeName}</h3>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0 mt-0.5 h-7 w-7 text-muted-foreground hover:text-foreground"
                      onClick={() => researchQ.refetch()}
                      disabled={researchQ.isFetching}
                      title="Refresh fund data"
                    >
                      <RefreshCw className={cn("size-4", researchQ.isFetching && "animate-spin")} />
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-2 mt-2">
                    {d.fundHouse && <Badge variant="outline" className="text-xs">{d.fundHouse}</Badge>}
                    {d.category && <Badge variant="secondary" className="text-xs">{d.category}</Badge>}
                    {d.fundAge && <Badge variant="outline" className="text-xs">{d.fundAge} old</Badge>}
                    {d.benchmark && <span className="text-xs text-muted-foreground self-center">vs {d.benchmark}</span>}
                  </div>
                </div>
                {score && decCfg && (
                  <div className={cn("rounded-xl border px-5 py-3 text-center min-w-[120px]", decCfg.bg)}>
                    <p className={cn("text-2xl font-bold", decCfg.color)}>{score.compositeScore.toFixed(2)}</p>
                    <p className={cn("text-xs font-medium mt-0.5", decCfg.color)}>{score.decisionLabel}</p>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-5 pt-4 border-t border-border">
                <div>
                  <p className="text-xs text-muted-foreground">Current NAV</p>
                  <p className="font-bold text-lg">₹{d.navLatest?.toFixed(2) ?? "—"}</p>
                  {d.navDate && <p className="text-xs text-muted-foreground">{d.navDate}</p>}
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">AUM</p>
                  <p className="font-semibold">{fmtAum(d.aum)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Expense Ratio</p>
                  <p className="font-semibold">{d.expenseRatio != null ? `${d.expenseRatio.toFixed(2)}%` : "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Fund Manager</p>
                  <p className="font-semibold text-sm">{d.fundManager || "—"}</p>
                  {d.managerSince && <p className="text-xs text-muted-foreground">Since {d.managerSince}</p>}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Returns + Risk — two column */}
          <div className="grid md:grid-cols-2 gap-5">
            {/* Returns table */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <TrendingUp className="size-4 text-muted-foreground" /> Returns
                </CardTitle>
              </CardHeader>
              <CardContent>
                {(() => {
                  // Show stale-fund notice when NAV hasn't updated in >365 days
                  if (!d.navDate) return null;
                  const parts = d.navDate.split("-");
                  const navMs = parts.length === 3 && parts[2].length === 4
                    ? new Date(`${parts[2]}-${parts[1]}-${parts[0]}`).getTime()
                    : new Date(d.navDate).getTime();
                  const stale = (Date.now() - navMs) > 365 * 24 * 60 * 60 * 1000;
                  if (!stale) return null;
                  return (
                    <p className="text-xs text-amber-500/80 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1 mb-3">
                      Discontinued / merged fund — returns shown are historical, computed to last available NAV ({d.navDate})
                    </p>
                  );
                })()}
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground border-b border-border">
                      <th className="text-left pb-2 font-normal">Period</th>
                      <th className="text-right pb-2 font-normal">Fund</th>
                      <th className="text-right pb-2 font-normal">Benchmark</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {[
                      ["6 Months", d.returns.return6m, d.benchmarkReturns?.return6m],
                      ["1 Year",   d.returns.return1y, d.benchmarkReturns?.return1y],
                      ["3 Years",  d.returns.return3y, d.benchmarkReturns?.return3y],
                      ["5 Years",  d.returns.return5y, d.benchmarkReturns?.return5y],
                      ["Inception",d.returns.returnSinceInception, null],
                    ].map(([label, val, bm]) => (
                      <tr key={label as string} className="py-1">
                        <td className="py-2.5 text-muted-foreground">{label as string}</td>
                        <td className="py-2.5 text-right"><ReturnCell val={val as number | null} bm={null} /></td>
                        <td className="py-2.5 text-right text-muted-foreground text-xs">
                          {bm != null ? `${(bm as number) >= 0 ? "+" : ""}${(bm as number).toFixed(1)}%` : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>

            {/* Risk metrics */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Activity className="size-4 text-muted-foreground" /> Risk Metrics
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4">
                  {[
                    { label: "Sharpe Ratio",   val: fmtPlain(d.risk.sharpeRatio),    tip: "Risk-adjusted return per unit of total risk" },
                    { label: "Sortino Ratio",  val: fmtPlain(d.risk.sortinoRatio),   tip: "Risk-adjusted return per unit of downside risk" },
                    { label: "Std Deviation",  val: d.risk.stdDeviation != null ? `${d.risk.stdDeviation.toFixed(1)}%` : "—", tip: "Annualized volatility" },
                    { label: "Max Drawdown",   val: d.risk.maxDrawdown != null ? `${d.risk.maxDrawdown.toFixed(1)}%` : "—", tip: "Worst peak-to-trough decline" },
                  ].map(m => (
                    <div key={m.label} className="rounded-lg bg-muted/30 p-3 border border-border/40">
                      <p className="text-xs text-muted-foreground">{m.label}</p>
                      <p className={cn("text-xl font-bold mt-0.5",
                        m.label === "Max Drawdown" && d.risk.maxDrawdown != null && d.risk.maxDrawdown < 0 ? "text-red-400" :
                        m.label !== "Max Drawdown" && m.val !== "—" && parseFloat(m.val) > 0 ? "text-foreground" : ""
                      )}>{m.val}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* NAV Chart */}
          {filteredNav.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">NAV History</CardTitle>
                  <div className="flex gap-1">
                    {(["1Y", "3Y", "5Y", "ALL"] as const).map(r => (
                      <button
                        key={r}
                        onClick={() => setNavRange(r)}
                        className={cn(
                          "px-2.5 py-1 text-xs rounded-md font-medium transition-colors",
                          navRange === r ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted"
                        )}
                      >{r}</button>
                    ))}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <NavChart data={filteredNav} />
              </CardContent>
            </Card>
          )}

          {/* Score breakdown — full row if no score, otherwise left column */}
          {score && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Star className="size-4 text-muted-foreground" /> Quality Score Breakdown
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
                  <ScoreBar label="Returns Quality"    value={score.scoreReturns} />
                  <ScoreBar label="Sortino (Downside)" value={score.scoreSortino} />
                  <ScoreBar label="Sharpe (Total Risk)"value={score.scoreSharpe} />
                  <ScoreBar label="Drawdown Resilience"value={score.scoreDrawdown} />
                  <ScoreBar label="Diversification"   value={score.scoreDiversification} />
                  <ScoreBar label="Cost Efficiency"   value={score.scoreCost} />
                  <ScoreBar label="Fund Scale (AUM)"  value={score.scoreAUM} />
                  <ScoreBar label="Fund Age / Track"  value={score.scoreFundAge} />
                  <ScoreBar label="Concentration Risk" value={score.scoreConcentration} />
                </div>
                <div className="pt-3 border-t border-border mt-3">
                  <div className="flex justify-between text-sm font-medium">
                    <span>Composite Score</span>
                    <span className={cn(decCfg?.color)}>{score.compositeScore.toFixed(2)} / 5.00</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2 leading-relaxed">{score.decisionReason}</p>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Portfolio Holdings — full-width, decision-engine style */}
          <Card>
            <CardContent className="pt-4 pb-4">
              <div className="flex items-center gap-4 mb-3">
                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                  <BarChart3 className="size-3.5" /> Portfolio Holdings
                </span>
                {d.portfolioDate && (
                  <span className="text-xs text-muted-foreground">as of {d.portfolioDate}</span>
                )}
                <div className="flex gap-3 text-xs text-muted-foreground ml-auto">
                  {d.equityPct != null && <span>Equity: {d.equityPct.toFixed(1)}%</span>}
                  {(d.debtPct ?? 0) > 0 && <span>Debt: {d.debtPct!.toFixed(1)}%</span>}
                  {d.totalHoldings != null && <span>{d.totalHoldings} stocks</span>}
                </div>
              </div>

              {d.holdings.length === 0 ? (
                <p className="text-sm text-muted-foreground py-4 text-center">Holdings data not available.</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-0 max-h-80 overflow-y-auto">
                    {d.holdings.map((h, i) => (
                      <div key={i} className="flex items-center justify-between text-xs py-0.5">
                        <span className="truncate mr-2 text-foreground" title={h.companyName}>{h.companyName}</span>
                        <span className="font-mono text-muted-foreground shrink-0">
                          {h.percentage != null ? `${h.percentage.toFixed(1)}%` : "—"}
                        </span>
                      </div>
                    ))}
                  </div>

                  {d.topSectors && d.topSectors.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-border/50">
                      <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Top Sectors</span>
                      <div className="flex flex-wrap gap-2 mt-1.5">
                        {d.topSectors.map((s, i) => (
                          <Badge key={i} variant="outline" className="text-xs font-mono">
                            {s.sector} {s.pct.toFixed(1)}%
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
