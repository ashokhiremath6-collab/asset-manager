import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Search, TrendingUp, BarChart3, Star, Activity,
  ChevronUp, ChevronDown, ChevronsUpDown, Filter, Layers, Maximize2,
} from "lucide-react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { cn } from "@/lib/utils";
import { isOldEnoughFor, isYoungFund, parseFundAgeString, ageYearsOldEnoughFor, isYoungFundAge } from "@/lib/fundAge";
import { ValuationStatus } from "@/components/ValuationStatus";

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
  navObservationDate?: string | null;
  navSource?: string | null;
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

interface ScreenerFund {
  schemeCode: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  fundAge: string | null;
  navDate: string | null;
  aum: number | null;
  expenseRatio: number | null;
  return6m: number | null;
  return1y: number | null;
  return3y: number | null;
  return5y: number | null;
  returnSinceInception: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  stdDeviation: number | null;
  maxDrawdown: number | null;
}

interface ScreenerResult {
  query: string;
  funds: ScreenerFund[];
  total: number;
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
  if (v >= 1000) return `₹${(v / 1000).toFixed(2)}k Cr`;
  return `₹${v.toFixed(2)} Cr`;
}

function parseResearchDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const text = String(value).trim();
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  const time = dmy
    ? Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))
    : Date.parse(text);
  return Number.isFinite(time) ? time : null;
}

function isNavOlderThanYear(value: string | null | undefined): boolean {
  const time = parseResearchDate(value);
  return time != null && Date.now() - time > 365 * 24 * 60 * 60 * 1000;
}

function getResearchNavDate(value: string | null | undefined): string | null {
  return parseResearchDate(value) == null ? null : value || null;
}

const DECISION_CONFIG: Record<string, { color: string; bg: string }> = {
  BUY:            { color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/30" },
  HOLD_ACCUMULATE:{ color: "text-blue-400",    bg: "bg-blue-500/10 border-blue-500/30" },
  HOLD_WATCH:     { color: "text-amber-400",   bg: "bg-amber-500/10 border-amber-500/30" },
  REDUCE:         { color: "text-orange-400",  bg: "bg-orange-500/10 border-orange-500/30" },
  SELL:           { color: "text-red-400",     bg: "bg-red-500/10 border-red-500/30" },
};

function ReturnCell({ val, bm, tooYoung }: { val: number | null; bm: number | null; tooYoung?: boolean }) {
  if (tooYoung) return <span className="text-amber-600/80 text-xs" title="Fund younger than this period">— <span className="text-[10px]">(age)</span></span>;
  if (val == null) return <span className="text-muted-foreground">—</span>;
  const alpha = bm != null ? val - bm : null;
  return (
    <div>
      <span className={val >= 0 ? "text-emerald-400 font-medium" : "text-red-400 font-medium"}>
        {val >= 0 ? "+" : ""}{val.toFixed(2)}%
      </span>
      {alpha != null && (
        <span className={cn("ml-1.5 text-xs", alpha >= 0 ? "text-emerald-400/70" : "text-red-400/70")}>
          ({alpha >= 0 ? "+" : ""}{alpha.toFixed(2)}α)
        </span>
      )}
    </div>
  );
}

function RCell({ v, tooYoung }: { v: number | null; tooYoung?: boolean }) {
  if (tooYoung) return <span className="text-amber-600/80 font-mono text-xs tabular-nums" title="Fund younger than this period">—</span>;
  if (v == null) return <span className="text-muted-foreground text-xs">—</span>;
  return <span className={cn("font-mono text-xs tabular-nums", v >= 0 ? "text-emerald-400" : "text-red-400")}>
    {v >= 0 ? "+" : ""}{v.toFixed(2)}%
  </span>;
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

function formatNavDate(d: string): string {
  if (!d) return "";
  const parts = d.split("-");
  if (parts.length === 3 && parts[2].length === 4) {
    const month = MONTHS_SHORT[parseInt(parts[1], 10) - 1] ?? parts[1];
    const yr = parts[2].slice(2);
    return `${month} '${yr}`;
  }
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

// ─── Sortable column header ───────────────────────────────────────────────────
type SortKey = "return1y" | "return3y" | "return5y" | "sharpeRatio" | "sortinoRatio" | "maxDrawdown" | "aum";

function SortHeader({ label, col, sortBy, sortDir, onSort }: {
  label: string; col: SortKey; sortBy: SortKey; sortDir: "asc" | "desc";
  onSort: (c: SortKey) => void;
}) {
  const active = sortBy === col;
  return (
    <th
      className="text-right pb-2 pr-2 font-normal text-xs text-muted-foreground cursor-pointer hover:text-foreground select-none whitespace-nowrap"
      onClick={() => onSort(col)}
    >
      <span className="inline-flex items-center gap-0.5">
        {label}
        {active
          ? sortDir === "desc" ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />
          : <ChevronsUpDown className="size-3 opacity-30" />}
      </span>
    </th>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function MfResearch() {
  // Tabs
  const [activeTab, setActiveTab] = useState<"research" | "screener">("research");

  // Research tab state
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SearchResult | null>(null);
  const [showDropdown, setShowDropdown] = useState(false);
  const [navRange, setNavRange] = useState<"1Y" | "3Y" | "5Y" | "ALL">("3Y");
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Screener tab state
  const [screenerInput, setScreenerInput] = useState("");
  const [screenerQuery, setScreenerQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("return1y");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  // Holdings modal state
  const [holdingsOpen, setHoldingsOpen] = useState(false);

  // Search suggestions (research tab)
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

  // Screener data
  const screenerQ = useQuery<ScreenerResult>({
    queryKey: ["mf-screener", screenerQuery],
    queryFn: () => fetch(`/api/mf/screener?q=${encodeURIComponent(screenerQuery)}`).then(r => r.json()),
    enabled: screenerQuery.length >= 2,
    staleTime: 1800000,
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

  // Navigate from screener row → research tab
  const openInResearch = (f: ScreenerFund) => {
    setActiveTab("research");
    setSelected({ schemeCode: f.schemeCode, schemeName: f.schemeName, fundHouse: f.fundHouse || "" });
    setQuery(f.schemeName);
    setNavRange("3Y");
  };

  const runScreener = () => {
    const q = screenerInput.trim();
    if (q.length >= 2) setScreenerQuery(q);
  };

  const handleSort = (col: SortKey) => {
    if (sortBy === col) setSortDir(d => d === "desc" ? "asc" : "desc");
    else { setSortBy(col); setSortDir("desc"); }
  };

  // Sorted screener results
  const sortedFunds = screenerQ.data?.funds
    ? [...screenerQ.data.funds].sort((a, b) => {
        const av = (a as any)[sortBy] ?? (sortDir === "desc" ? -999 : 999);
        const bv = (b as any)[sortBy] ?? (sortDir === "desc" ? -999 : 999);
        return sortDir === "desc" ? bv - av : av - bv;
      })
    : [];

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
        <p className="text-muted-foreground">Deep-dive any mutual fund, or screen a theme to compare all funds side by side.</p>
        <p className="text-xs text-muted-foreground mt-1">
          <span className="font-medium text-foreground/70">Source:</span> NAV history, trailing returns, and risk metrics from <span className="font-medium">AMFI / mfapi.in</span>; fund details and AUM from <span className="font-medium">Groww API</span>. Composite quality score (0–5) is computed by this application using returns, risk, and cost factors.
        </p>
      </div>

      {/* ── Tabs ── */}
      <div className="flex gap-1 border-b border-border">
        {([
          { key: "research", label: "Fund Research", icon: <Search className="size-3.5" /> },
          { key: "screener", label: "Thematic Screener", icon: <Filter className="size-3.5" /> },
        ] as const).map(t => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key)}
            className={cn(
              "flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors",
              activeTab === t.key
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
            )}
          >
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      {/* ══════════════════════════════════════════════════════ RESEARCH TAB */}
      {activeTab === "research" && (
        <div className="space-y-5">
          {/* Search bar */}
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

          {/* Empty state */}
          {!selected && !researchQ.data && (
            <Card className="border-dashed">
              <CardContent className="py-20 text-center space-y-3">
                <BarChart3 className="size-12 mx-auto text-muted-foreground/20" />
                <p className="text-muted-foreground">Search for any mutual fund to view a full research profile.</p>
                <p className="text-xs text-muted-foreground">Covers returns, risk, portfolio holdings, and quality score.</p>
                <p className="text-xs text-muted-foreground/50 pt-2">
                  Want to compare funds in a theme?{" "}
                  <button className="underline underline-offset-2 hover:text-foreground" onClick={() => setActiveTab("screener")}>
                    Try the Thematic Screener →
                  </button>
                </p>
              </CardContent>
            </Card>
          )}

          {/* Loading skeleton */}
          {researchQ.isLoading && (
            <div className="space-y-4">
              <Skeleton className="h-28 w-full" />
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-16" />)}
              </div>
              <div className="grid md:grid-cols-2 gap-5">
                <Skeleton className="h-60" /><Skeleton className="h-60" />
              </div>
            </div>
          )}

          {/* Error */}
          {researchQ.isError && (
            <Card className="border-destructive/30">
              <CardContent className="py-8 text-center text-destructive text-sm">
                Failed to load fund data. Please try again.
              </CardContent>
            </Card>
          )}

          {/* ── Fund data ── */}
          {d && (
            <>
              {/* Fund header */}
              <Card>
                <CardContent className="pt-5 pb-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <h3 className="text-lg font-bold leading-snug">{d.schemeName || selected?.schemeName}</h3>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {d.fundHouse && <Badge variant="outline" className="text-xs">{d.fundHouse}</Badge>}
                        {d.category && <Badge variant="secondary" className="text-xs">{d.category}</Badge>}
                        {d.fundAge && <Badge variant="outline" className="text-xs text-muted-foreground">{d.fundAge} old</Badge>}
                      </div>
                    </div>
                    {score && decCfg && (
                      <div className={cn("rounded-xl border px-4 py-3 text-center shrink-0 min-w-[90px]", decCfg.bg)}>
                        <p className={cn("text-3xl font-bold tabular-nums", decCfg.color)}>{score.compositeScore.toFixed(2)}</p>
                        <p className={cn("text-xs font-semibold mt-0.5", decCfg.color)}>{score.decisionLabel}</p>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3 mt-4 pt-4 border-t border-border/40">
                    <div>
                      {(() => {
                        const navDate = getResearchNavDate(d.navObservationDate || d.navDate);
                        const navIsStale = isNavOlderThanYear(navDate);
                        return (
                          <>
                      <p className="text-xs text-muted-foreground">Reported NAV</p>
                      <p className="font-semibold">{d.navLatest != null ? `₹${d.navLatest.toFixed(2)}` : "—"}</p>
                      <ValuationStatus
                        valuation={{
                          value: d.navLatest,
                          currency: "INR",
                          asOfDate: navDate,
                          source: "nav",
                          status: d.navLatest == null
                            ? "unavailable"
                            : !navDate
                              ? "undated"
                              : navIsStale
                                ? "stale"
                                : "reported",
                          reason: d.navLatest == null
                            ? "No NAV value was returned"
                            : !navDate
                              ? "Provider observation date unavailable"
                              : navIsStale
                                ? "Latest NAV is more than one year old; returns are historical evidence"
                                : "Reported NAV evidence; not a current portfolio valuation",
                        }}
                        compact
                      />
                      {d.navSource && <p className="text-[10px] text-muted-foreground">{d.navSource}</p>}
                          </>
                        );
                      })()}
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

              {/* Returns + Risk */}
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
                       const navDate = getResearchNavDate(d.navObservationDate || d.navDate);
                       if (!navDate) return (
                         <p className="text-xs text-amber-500/80 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1 mb-3">
                           NAV observation date unavailable; returns shown are research evidence and cannot be treated as current.
                         </p>
                       );
                       const stale = isNavOlderThanYear(navDate);
                      if (!stale) return null;
                      return (
                        <p className="text-xs text-amber-500/80 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1 mb-3">
                           NAV is more than one year old — returns shown are historical, computed to last available NAV ({navDate})
                        </p>
                      );
                    })()}
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 z-20 bg-card">
                        <tr className="text-xs text-muted-foreground border-b border-border">
                          <th className="text-left pb-2 font-normal">Period</th>
                          <th className="text-right pb-2 font-normal">Fund</th>
                          <th className="text-right pb-2 font-normal">Benchmark</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {([
                          ["6 Months", d.returns.return6m, d.benchmarkReturns?.return6m ?? null, 0.5],
                          ["1 Year",   d.returns.return1y, d.benchmarkReturns?.return1y ?? null, 1],
                          ["3 Years",  d.returns.return3y, d.benchmarkReturns?.return3y ?? null, 3],
                          ["5 Years",  d.returns.return5y, d.benchmarkReturns?.return5y ?? null, 5],
                          ["Inception",d.returns.returnSinceInception, null, 0],
                        ] as Array<[string, number | null, number | null, number]>).map(([label, val, bm, period]) => {
                          const tooYoung = period > 0 && !isOldEnoughFor(d.inceptionDate, period);
                          return (
                          <tr key={label} className="py-1">
                            <td className="py-2.5 text-muted-foreground">{label}</td>
                            <td className="py-2.5 text-right"><ReturnCell val={val} bm={null} tooYoung={tooYoung} /></td>
                            <td className="py-2.5 text-right text-muted-foreground text-xs">
                              {tooYoung ? "—" : (bm != null ? `${bm >= 0 ? "+" : ""}${bm.toFixed(2)}%` : "—")}
                            </td>
                          </tr>
                          );
                        })}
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
                        { label: "Sharpe Ratio",  val: fmtPlain(d.risk.sharpeRatio) },
                        { label: "Sortino Ratio", val: fmtPlain(d.risk.sortinoRatio) },
                        { label: "Std Deviation", val: d.risk.stdDeviation != null ? `${d.risk.stdDeviation.toFixed(1)}%` : "—" },
                        { label: "Max Drawdown",  val: d.risk.maxDrawdown != null ? `${d.risk.maxDrawdown.toFixed(2)}%` : "—" },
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

              {/* Score breakdown — full width */}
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

              {/* Portfolio Holdings — clickable card, opens full dialog */}
              <Card
                className={cn(d.holdings.length > 0 && "cursor-pointer hover:border-primary/50 transition-colors")}
                onClick={() => d.holdings.length > 0 && setHoldingsOpen(true)}
              >
                <CardContent className="pt-4 pb-4">
                  <div className="flex items-center gap-4 mb-3">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                      <BarChart3 className="size-3.5" /> Portfolio Holdings
                    </span>
                    {d.portfolioDate && (
                      <span className="text-xs text-muted-foreground">as of {d.portfolioDate}</span>
                    )}
                    <div className="flex gap-3 text-xs text-muted-foreground ml-auto items-center">
                      {d.equityPct != null && <span>Equity: {d.equityPct.toFixed(2)}%</span>}
                      {(d.debtPct ?? 0) > 0 && <span>Debt: {d.debtPct!.toFixed(2)}%</span>}
                      {d.totalHoldings != null && <span>{d.totalHoldings} stocks</span>}
                      {d.holdings.length > 0 && (
                        <span className="flex items-center gap-1 text-primary/70">
                          <Maximize2 className="size-3" /> View all
                        </span>
                      )}
                    </div>
                  </div>

                  {d.holdings.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-4 text-center">Holdings data not available.</p>
                  ) : (
                    <>
                      {/* Preview: first 8 holdings in compact grid */}
                      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-0">
                        {d.holdings.slice(0, 8).map((h, i) => (
                          <div key={i} className="flex items-center justify-between text-xs py-0.5">
                            <span className="truncate mr-2 text-foreground" title={h.companyName}>{h.companyName}</span>
                            <span className="font-mono text-muted-foreground shrink-0">
                              {h.percentage != null ? `${h.percentage.toFixed(2)}%` : "—"}
                            </span>
                          </div>
                        ))}
                      </div>
                      {d.holdings.length > 8 && (
                        <p className="text-xs text-muted-foreground mt-2 text-center">
                          + {d.holdings.length - 8} more — click to view all
                        </p>
                      )}

                      {d.topSectors && d.topSectors.length > 0 && (
                        <div className="mt-3 pt-3 border-t border-border/50">
                          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Top Sectors</span>
                          <div className="flex flex-wrap gap-2 mt-1.5">
                            {d.topSectors.map((s, i) => (
                              <Badge key={i} variant="outline" className="text-xs font-mono">
                                {s.sector} {s.pct.toFixed(2)}%
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>

              {/* Full holdings dialog */}
              <Dialog open={holdingsOpen} onOpenChange={setHoldingsOpen}>
                <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
                  <DialogHeader className="shrink-0 pb-3 border-b border-border">
                    <DialogTitle className="flex items-center gap-2">
                      <BarChart3 className="size-4 text-muted-foreground" />
                      Portfolio Holdings — {d.schemeName || selected?.schemeName}
                    </DialogTitle>
                    <div className="flex flex-wrap gap-3 text-xs text-muted-foreground mt-1">
                      {d.portfolioDate && <span>as of {d.portfolioDate}</span>}
                      {d.equityPct != null && <span>Equity: {d.equityPct.toFixed(2)}%</span>}
                      {(d.debtPct ?? 0) > 0 && <span>Debt: {d.debtPct!.toFixed(2)}%</span>}
                      <span className="font-medium text-foreground">{d.holdings.length} holdings shown</span>
                      {d.totalHoldings != null && d.totalHoldings > d.holdings.length && (
                        <span>({d.totalHoldings} total in portfolio)</span>
                      )}
                    </div>
                  </DialogHeader>

                  <div className="flex-1 overflow-y-auto min-h-0">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-background z-10 border-b border-border">
                        <tr>
                          <th className="text-left py-2.5 pl-1 font-normal text-xs text-muted-foreground w-8">#</th>
                          <th className="text-left py-2.5 font-normal text-xs text-muted-foreground">Company</th>
                          <th className="text-left py-2.5 font-normal text-xs text-muted-foreground hidden sm:table-cell">Sector</th>
                          <th className="text-right py-2.5 pr-1 font-normal text-xs text-muted-foreground">Allocation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/30">
                        {d.holdings.map((h, i) => (
                          <tr key={i} className="hover:bg-muted/30 transition-colors">
                            <td className="py-2 pl-1 text-xs text-muted-foreground tabular-nums">{i + 1}</td>
                            <td className="py-2 font-medium text-sm">{h.companyName}</td>
                            <td className="py-2 text-xs text-muted-foreground hidden sm:table-cell">
                              {h.sector || "—"}
                            </td>
                            <td className="py-2 pr-1 text-right">
                              {h.percentage != null ? (
                                <div className="flex items-center justify-end gap-2">
                                  <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden hidden sm:block">
                                    <div
                                      className="h-full bg-primary/60 rounded-full"
                                      style={{ width: `${Math.min(h.percentage * 2, 100)}%` }}
                                    />
                                  </div>
                                  <span className="font-mono tabular-nums text-sm font-medium">
                                    {h.percentage.toFixed(2)}%
                                  </span>
                                </div>
                              ) : <span className="text-muted-foreground">—</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {d.topSectors && d.topSectors.length > 0 && (
                    <div className="shrink-0 pt-3 border-t border-border mt-2">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Sector Allocation</p>
                      <div className="flex flex-wrap gap-2">
                        {d.topSectors.map((s, i) => (
                          <Badge key={i} variant="outline" className="text-xs font-mono">
                            {s.sector} {s.pct.toFixed(2)}%
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </DialogContent>
              </Dialog>
            </>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════ SCREENER TAB */}
      {activeTab === "screener" && (
        <div className="space-y-5">
          {/* Screener input */}
          <Card>
            <CardContent className="pt-5 pb-4">
              <div className="flex gap-3 items-end">
                <div className="flex-1">
                  <p className="text-xs text-muted-foreground mb-1.5 font-medium">Theme / keyword</p>
                  <div className="relative">
                    <Layers className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
                    <Input
                      value={screenerInput}
                      placeholder="e.g. renewable energy, pharma, midcap, infrastructure…"
                      className="pl-9 h-10"
                      onChange={e => setScreenerInput(e.target.value)}
                      onKeyDown={e => e.key === "Enter" && runScreener()}
                    />
                  </div>
                </div>
                <Button onClick={runScreener} disabled={screenerInput.trim().length < 2 || screenerQ.isFetching} className="h-10 px-5">
                  {screenerQ.isFetching
                    ? <><div className="size-4 border-2 border-current/30 border-t-current rounded-full animate-spin mr-2" />Screening…</>
                    : <><Filter className="size-4 mr-1.5" />Run Screener</>}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                Returns all matching Direct Plan – Growth funds, ranked by performance. Click a fund to open its full profile.
              </p>
            </CardContent>
          </Card>

          {/* Screener loading skeleton */}
          {screenerQ.isFetching && (
            <div className="space-y-2">
              {[...Array(8)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          )}

          {/* Screener error */}
          {screenerQ.isError && (
            <Card className="border-destructive/30">
              <CardContent className="py-6 text-center text-destructive text-sm">
                Screener failed. Please try again.
              </CardContent>
            </Card>
          )}

          {/* Screener empty */}
          {screenerQ.data && screenerQ.data.funds.length === 0 && (
            <Card className="border-dashed">
              <CardContent className="py-12 text-center text-muted-foreground text-sm">
                No matching funds found for "{screenerQ.data.query}". Try a different keyword.
              </CardContent>
            </Card>
          )}

          {/* Screener results table */}
          {!screenerQ.isFetching && sortedFunds.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Filter className="size-4 text-muted-foreground" />
                    {sortedFunds.length} funds matching "{screenerQ.data?.query}"
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">Click any column header to sort · Click a fund row to open full profile</p>
                </div>
              </CardHeader>
              <CardContent className="px-0 pb-0">
                <div className="overflow-x-auto md:overflow-x-visible">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-20 bg-card border-b border-border">
                      <tr>
                        <th className="text-left pb-2 pl-4 pr-2 font-normal text-xs text-muted-foreground w-8">#</th>
                        <th className="text-left pb-2 pr-4 font-normal text-xs text-muted-foreground">Fund</th>
                        <SortHeader label="AUM"    col="aum"        sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                        <SortHeader label="1Y"     col="return1y"   sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                        <SortHeader label="3Y"     col="return3y"   sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                        <SortHeader label="5Y"     col="return5y"   sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                        <SortHeader label="Sharpe" col="sharpeRatio"  sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                        <SortHeader label="Sortino" col="sortinoRatio" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                        <SortHeader label="Max DD" col="maxDrawdown"  sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                        <th className="text-right pb-2 pr-4 font-normal text-xs text-muted-foreground">ER</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/30">
                      {sortedFunds.map((f, idx) => {
                        const ageY = parseFundAgeString(f.fundAge);
                        const young = isYoungFundAge(ageY);
                        return (
                        <tr
                          key={f.schemeCode}
                          className="hover:bg-muted/40 cursor-pointer transition-colors group"
                          onClick={() => openInResearch(f)}
                          data-testid={`row-mf-screener-${f.schemeCode}`}
                        >
                          <td className="py-2.5 pl-4 pr-2 text-xs text-muted-foreground tabular-nums">{idx + 1}</td>
                          <td className="py-2.5 pr-4 max-w-[260px]">
                            <p className="text-sm font-medium truncate group-hover:text-primary transition-colors flex items-center gap-1.5" title={f.schemeName}>
                              <span className="truncate">{f.schemeName}</span>
                              {young && (
                                <span
                                  className="inline-flex items-center text-[9px] px-1 border border-amber-500 text-amber-600 rounded shrink-0"
                                  title={`Fund age: ${f.fundAge ?? "<3yr"} — period returns longer than track record shown as —`}
                                  data-testid={`badge-young-mf-${f.schemeCode}`}
                                >
                                  &lt;3yr
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground truncate">{f.fundHouse}{f.category ? ` · ${f.category}` : ""}</p>
                          </td>
                          <td className="py-2.5 pr-2 text-right">
                            <span className="font-mono text-xs tabular-nums text-muted-foreground">{fmtAum(f.aum)}</span>
                          </td>
                          <td className="py-2.5 pr-2 text-right"><RCell v={f.return1y} tooYoung={!ageYearsOldEnoughFor(ageY, 1)} /></td>
                          <td className="py-2.5 pr-2 text-right"><RCell v={f.return3y} tooYoung={!ageYearsOldEnoughFor(ageY, 3)} /></td>
                          <td className="py-2.5 pr-2 text-right"><RCell v={f.return5y} tooYoung={!ageYearsOldEnoughFor(ageY, 5)} /></td>
                          <td className="py-2.5 pr-2 text-right">
                            <span className={cn("font-mono text-xs tabular-nums", f.sharpeRatio != null && f.sharpeRatio > 0 ? "text-foreground" : "text-muted-foreground")}>
                              {f.sharpeRatio != null ? f.sharpeRatio.toFixed(2) : "—"}
                            </span>
                          </td>
                          <td className="py-2.5 pr-2 text-right">
                            <span className={cn("font-mono text-xs tabular-nums", f.sortinoRatio != null && f.sortinoRatio > 0 ? "text-foreground" : "text-muted-foreground")}>
                              {f.sortinoRatio != null ? f.sortinoRatio.toFixed(2) : "—"}
                            </span>
                          </td>
                          <td className="py-2.5 pr-2 text-right">
                            <span className={cn("font-mono text-xs tabular-nums", f.maxDrawdown != null && f.maxDrawdown < -15 ? "text-red-400" : "text-muted-foreground")}>
                              {f.maxDrawdown != null ? `${f.maxDrawdown.toFixed(2)}%` : "—"}
                            </span>
                          </td>
                          <td className="py-2.5 pr-4 text-right">
                            <span className="font-mono text-xs tabular-nums text-muted-foreground">
                              {f.expenseRatio != null ? `${f.expenseRatio.toFixed(2)}%` : "—"}
                            </span>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Screener empty start state */}
          {!screenerQuery && (
            <Card className="border-dashed">
              <CardContent className="py-16 text-center space-y-3">
                <Filter className="size-10 mx-auto text-muted-foreground/20" />
                <p className="text-muted-foreground">Enter a theme or keyword above and click Run Screener.</p>
                <div className="flex flex-wrap gap-2 justify-center pt-2">
                  {["renewable energy", "pharma", "infrastructure", "consumption", "banking", "midcap", "PSU", "defence"].map(s => (
                    <button
                      key={s}
                      className="px-3 py-1 text-xs rounded-full border border-border hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
                      onClick={() => { setScreenerInput(s); setScreenerQuery(s); }}
                    >{s}</button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
