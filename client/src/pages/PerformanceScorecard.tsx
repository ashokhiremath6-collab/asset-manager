import { Fragment, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Gauge, Loader2, AlertTriangle, TrendingUp, TrendingDown, Link2, X } from "lucide-react";
import { BarChart, Bar, Cell, LabelList, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid } from "recharts";
import { cn, formatCurrency } from "@/lib/utils";
import { apiRequest } from "@/lib/queryClient";

interface PeriodReturns {
  r1m: number | null;
  r3m: number | null;
  r1y: number | null;
  r3y: number | null;
  r5y: number | null;
  rSI: number | null;
  ageYears: number | null;
}
interface Constituent {
  name: string;
  valueInr: number;
  returns: PeriodReturns;
  xirr: number | null;
  young: boolean;
  gainPct?: number | null;
  invested?: number | null;
  historyPoints?: number;
  matched?: boolean;
  matchedName?: string;
  portfolioId?: string;
  matchedSchemeId?: string;
  manualMatch?: boolean;
  source?: string;
  asOfDate?: string;
}
interface CatalogScheme { id: string; strategyName: string; managerName: string }
interface BucketRow {
  key: string;
  label: string;
  valueInr: number;
  weightPct: number;
  returns: PeriodReturns;
  returnsGross?: PeriodReturns; // PMS Universe only: gross-of-fees (returns = net)
  xirr: number | null;
  coverage: { total: number; withData: number; matched?: number };
  constituents: Constituent[];
  gainPct?: number | null;
  reference?: boolean;
  asOfDate?: string; // PMS Universe: "as of" date of the QRC report
}
interface BenchmarkRow { key: string; label: string; returns: PeriodReturns }
interface Scorecard { asOf: string; buckets: BucketRow[]; total: BucketRow; benchmarks: BenchmarkRow[] }

const PERIODS: { key: keyof PeriodReturns; label: string }[] = [
  { key: "r1m", label: "1M" },
  { key: "r3m", label: "3M" },
  { key: "r1y", label: "1Y" },
  { key: "r3y", label: "3Y" },
  { key: "r5y", label: "5Y" },
  { key: "rSI", label: "SI" },
];

// Loose name normalisation, used only to decide whether the matched catalog
// scheme name is meaningfully different from the portfolio name before showing
// the "→ scheme" hint.
function normName(s: string): string {
  return (s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return `${v >= 0 ? "" : ""}${v.toFixed(2)}%`;
}

// Heat-map background tint keyed to the return magnitude (used for the
// benchmark reference rows).
function heatClass(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "text-muted-foreground";
  if (v >= 25) return "bg-emerald-500/25 text-emerald-700 dark:text-emerald-300";
  if (v >= 12) return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (v >= 0) return "bg-emerald-500/5 text-emerald-700 dark:text-emerald-400";
  if (v >= -12) return "bg-red-500/10 text-red-700 dark:text-red-400";
  return "bg-red-500/20 text-red-700 dark:text-red-300";
}

// Benchmark-relative tint: green when the bucket beats the selected benchmark,
// red when it lags, scaled by the size of the out/under-performance.
function relHeatClass(rel: number | null): string {
  if (rel === null || Number.isNaN(rel)) return "text-muted-foreground";
  if (rel >= 5) return "bg-emerald-500/25 text-emerald-700 dark:text-emerald-300";
  if (rel >= 0) return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  if (rel >= -5) return "bg-red-500/10 text-red-700 dark:text-red-400";
  return "bg-red-500/20 text-red-700 dark:text-red-300";
}

// Renders a catalog as-of date (ISO "YYYY-MM-DD") as a short readable date.
// Parsed date-only (no timezone conversion) to avoid an off-by-one day.
function fmtAsOf(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.trim());
  if (!m) return d;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function alphaClass(v: number | null): string {
  if (v === null || Number.isNaN(v)) return "text-muted-foreground";
  return v >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400";
}

export default function PerformanceScorecard() {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [benchKey, setBenchKey] = useState<string>("nifty500");
  const [showAlpha, setShowAlpha] = useState(false);
  const [chartPeriod, setChartPeriod] = useState<keyof PeriodReturns>("r1y");
  const [editingPortfolio, setEditingPortfolio] = useState<string | null>(null);
  const [pendingScheme, setPendingScheme] = useState<string>("");
  const qc = useQueryClient();

  const { data, isLoading, isError, error } = useQuery<Scorecard>({
    queryKey: ["/api/performance-scorecard"],
    staleTime: 5 * 60 * 1000,
  });

  // Catalog of schemes for the manual-mapping picker. Loaded lazily only when a
  // user opens a picker so it never slows the initial scorecard render.
  const { data: schemes } = useQuery<CatalogScheme[]>({
    queryKey: ["/api/pms-industry-schemes"],
    staleTime: 30 * 60 * 1000,
    enabled: editingPortfolio !== null,
  });
  const sortedSchemes = useMemo(
    () => (schemes ?? []).slice().sort((a, b) => a.strategyName.localeCompare(b.strategyName)),
    [schemes],
  );

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["/api/performance-scorecard"] });
  };

  const saveOverride = useMutation({
    mutationFn: async (vars: { portfolioId: string; schemeId: string }) => {
      await apiRequest("PUT", "/api/pms-scheme-overrides", vars);
    },
    onSuccess: () => { setEditingPortfolio(null); setPendingScheme(""); invalidate(); },
  });

  const clearOverride = useMutation({
    mutationFn: async (portfolioId: string) => {
      await apiRequest("DELETE", `/api/pms-scheme-overrides/${portfolioId}`);
    },
    onSuccess: () => { setEditingPortfolio(null); setPendingScheme(""); invalidate(); },
  });

  const openEditor = (c: Constituent) => {
    if (!c.portfolioId) return;
    setEditingPortfolio(c.portfolioId);
    setPendingScheme(c.manualMatch && c.matchedSchemeId ? c.matchedSchemeId : "");
  };

  const toggle = (k: string) => setExpanded((e) => ({ ...e, [k]: !e[k] }));

  const activeBench = data?.benchmarks.find((b) => b.key === benchKey);

  const renderReturnCell = (v: number | null, period: keyof PeriodReturns) => {
    if (showAlpha) {
      const benchVal = activeBench ? (activeBench.returns[period] as number | null) : null;
      const alpha = v != null && benchVal != null ? v - benchVal : null;
      return (
        <td key={period} className="px-3 py-2 text-right text-xs tabular-nums" data-testid={`cell-alpha-${period}`}>
          <span className={alphaClass(alpha)}>
            {alpha == null ? "—" : `${alpha >= 0 ? "+" : ""}${alpha.toFixed(2)}`}
          </span>
        </td>
      );
    }
    // Normal mode: display the raw return but tint the cell by how it compares
    // to the selected benchmark (out/under-performance).
    const benchVal = activeBench ? (activeBench.returns[period] as number | null) : null;
    const rel = v != null && benchVal != null ? v - benchVal : null;
    return (
      <td key={period} className="px-3 py-2 text-right">
        <span
          className={cn("inline-block rounded px-2 py-0.5 text-xs font-medium tabular-nums", rel != null ? relHeatClass(rel) : heatClass(v))}
          title={rel != null ? `${rel >= 0 ? "+" : ""}${rel.toFixed(2)} vs ${activeBench?.label}` : undefined}
        >
          {fmtPct(v)}
        </span>
      </td>
    );
  };

  // Special cell for the PMS Universe row: shows gross (struck through) above net,
  // plus the fee drag in red so the cost of fees is immediately legible.
  const renderUniverseCell = (period: keyof PeriodReturns, net: number | null, gross: number | null) => {
    const drag = gross != null && net != null ? net - gross : null; // always ≤ 0
    return (
      <td key={period} className="px-2 py-1.5 text-right">
        <div className="flex flex-col items-end gap-px leading-tight">
          {gross != null
            ? <span className="text-[10px] tabular-nums text-muted-foreground/60 line-through" title="Gross of fees (published catalog return)">{gross.toFixed(2)}%</span>
            : <span className="text-[10px] text-muted-foreground/40">—</span>}
          {net != null
            ? <span className="inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums bg-violet-500/15 text-violet-700 dark:text-violet-300" title="Net of fees (1.5% mgmt + 50% profit share above 10% hurdle)">{net.toFixed(2)}%</span>
            : <span className="text-[11px] text-muted-foreground">—</span>}
          {drag != null && <span className="text-[9px] tabular-nums text-red-500/80 font-mono">{drag.toFixed(2)}pp</span>}
        </div>
      </td>
    );
  };

  // Chart data: non-universe buckets as single bars; universe shown as two bars
  // (gross + net) so the fee drag is visible in the summary chart too.
  // When a bucket has no TWRR for the period but carries a stated XIRR, we show
  // a fallback "XIRR bar" in amber so it still appears in the chart with a remark.
  type ChartEntry = { name: string; value: number; isGross: boolean; isUniverse: boolean; isXirr: boolean };
  const chartData = useMemo<ChartEntry[]>(() => {
    const benchVal = activeBench ? (activeBench.returns[chartPeriod] as number | null) : null;
    // Helper: raw return → displayed value (alpha mode subtracts benchmark)
    const toDisplay = (v: number | null) =>
      v == null ? null : showAlpha ? (benchVal != null ? v - benchVal : null) : v;

    const universeRow = (data?.buckets ?? []).find((b) => b.key === "pms_universe");
    const base: ChartEntry[] = (data?.buckets ?? [])
      .filter((b) => b.key !== "pms_universe")
      .flatMap<ChartEntry>((b) => {
        const v = toDisplay(b.returns[chartPeriod] as number | null);
        if (v != null) return [{ name: b.label, value: v, isGross: false, isUniverse: false, isXirr: false }];
        // Fallback: use stated XIRR only on the SI tab.
        // XIRR is a since-inception annualised rate — showing it on the 1M/1Y tabs
        // is misleading because it looks like a period-specific return when it isn't.
        if (!showAlpha && chartPeriod === "rSI" && b.xirr != null) {
          return [{ name: b.label, value: b.xirr, isGross: false, isUniverse: false, isXirr: true }];
        }
        return [];
      });
    if (universeRow) {
      const gv = toDisplay(universeRow.returnsGross?.[chartPeriod] as number | null);
      const nv = toDisplay(universeRow.returns[chartPeriod] as number | null);
      if (gv != null) base.push({ name: "PMS Univ. (gross)", value: gv, isGross: true, isUniverse: true, isXirr: false });
      if (nv != null) base.push({ name: "PMS Univ. (net)", value: nv, isGross: false, isUniverse: true, isXirr: false });
    }
    return base;
  }, [data?.buckets, chartPeriod, showAlpha, activeBench]);

  const benchLine = activeBench ? (activeBench.returns[chartPeriod] as number | null) : null;
  const chartPeriodLabel = PERIODS.find((p) => p.key === chartPeriod)?.label ?? "";

  return (
    <div className="p-6 max-w-[1400px] mx-auto" data-testid="page-performance-scorecard">
      <div className="flex items-start justify-between gap-4 mb-6 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <Gauge className="size-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight" data-testid="text-page-title">Performance Scorecard</h1>
          </div>
          <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
            Time-weighted returns (TWRR) for every equity bucket versus the market indexes,
            side by side. XIRR is shown as extra context only. Blended bucket returns are
            value-weighted and renormalised where a period is unavailable.
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <label className="text-xs text-muted-foreground">Benchmark</label>
            <select
              data-testid="select-benchmark"
              value={benchKey}
              onChange={(e) => setBenchKey(e.target.value)}
              className="bg-card border border-border rounded-md px-2 py-1.5 text-xs"
            >
              {data?.benchmarks.map((b) => (
                <option key={b.key} value={b.key}>{b.label}</option>
              ))}
            </select>
          </div>
          <button
            data-testid="button-toggle-alpha"
            onClick={() => setShowAlpha((s) => !s)}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium border transition-colors",
              showAlpha
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-card border-border text-foreground hover:bg-accent",
            )}
          >
            {showAlpha ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
            {showAlpha ? "Showing Alpha" : "Show Alpha"}
          </button>
        </div>
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-24 text-muted-foreground gap-2" data-testid="status-loading">
          <Loader2 className="size-5 animate-spin" />
          Computing returns across your equity book…
        </div>
      )}

      {isError && (
        <div className="flex items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300" data-testid="status-error">
          <AlertTriangle className="size-4" />
          {(error as any)?.message || "Failed to load the scorecard."}
        </div>
      )}

      {data && !isLoading && (
        <>
          {showAlpha && (
            <p className="text-xs text-muted-foreground mb-2" data-testid="text-alpha-note">
              Alpha = bucket return − {activeBench?.label ?? "benchmark"} (in percentage points).
            </p>
          )}

          {chartData.length > 0 && (
            <div className="rounded-lg border border-border p-4 mb-4" data-testid="chart-summary">
              <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
                <h2 className="text-sm font-semibold">
                  {chartPeriodLabel} {showAlpha ? "alpha vs" : "return vs"} {activeBench?.label ?? "benchmark"}
                  {showAlpha && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">(pp above/below benchmark)</span>}
                </h2>
                <div className="flex gap-1">
                  {PERIODS.map((p) => (
                    <button
                      key={p.key}
                      onClick={() => setChartPeriod(p.key)}
                      data-testid={`button-chart-period-${p.label}`}
                      className={cn(
                        "px-2 py-0.5 rounded text-[11px] font-medium transition-colors",
                        chartPeriod === p.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-accent",
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={chartData} margin={{ top: 28, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" interval={0} />
                  <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => `${v}%`} />
                  <Tooltip
                    formatter={(v: any, _name: any, props: any) => [
                      `${Number(v).toFixed(2)}%`,
                      props?.payload?.isXirr ? "Stated XIRR (no TWRR history yet)" : showAlpha ? "Alpha (pp)" : "Return",
                    ]}
                    contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
                  />
                  {/* In alpha mode bars are already relative to benchmark so draw zero line.
                      In return mode draw the benchmark level so you can see who beat it. */}
                  {showAlpha ? (
                    <ReferenceLine y={0} stroke="hsl(var(--primary))" strokeDasharray="4 4"
                      label={{ value: "0 (benchmark)", fontSize: 10, fill: "hsl(var(--primary))", position: "insideTopRight" }} />
                  ) : benchLine != null && (
                    <ReferenceLine y={benchLine} stroke="hsl(var(--primary))" strokeDasharray="4 4"
                      label={{ value: activeBench?.label, fontSize: 10, fill: "hsl(var(--primary))", position: "insideTopRight" }} />
                  )}
                  <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                    {chartData.map((d, i) => (
                      <Cell
                        key={i}
                        fill={
                          d.isXirr
                            ? "#f59e0b"  // amber — stated XIRR fallback
                            : d.isUniverse
                              ? (d.isGross ? "#94a3b8" : "#a78bfa")
                              // alpha mode: green if positive alpha, red if negative
                              // return mode: green if beat benchmark, red if lagged
                              : showAlpha
                                ? (d.value >= 0 ? "#34d399" : "#f87171")
                                : (benchLine != null ? (d.value >= benchLine ? "#34d399" : "#f87171") : "#60a5fa")
                        }
                        opacity={d.isUniverse && d.isGross ? 0.55 : d.isXirr ? 0.85 : 1}
                      />
                    ))}
                    {/* Label pinned near the top of each bar — stays visible even
                        when a bar (e.g. LRS) extends above the chart boundary */}
                    <LabelList
                      dataKey="value"
                      content={(props: any) => {
                        const { x, y, width, value, index } = props;
                        if (value == null || width == null) return null;
                        const entry = chartData[index];
                        // Pin label to at least 6px from the top of the plot area
                        // so bars that extend off-screen still show their value.
                        const labelY = Math.max(6, (y as number) - 4);
                        const clipped = (y as number) < 6;
                        return (
                          <text
                            x={(x as number) + (width as number) / 2}
                            y={labelY}
                            textAnchor="middle"
                            fontSize={9}
                            fontWeight={clipped ? 700 : 500}
                            fill={clipped ? "#f59e0b" : entry?.isXirr ? "#f59e0b" : "hsl(var(--foreground))"}
                          >
                            {clipped ? "▲ " : ""}{Number(value).toFixed(1)}%{entry?.isXirr ? " †" : ""}
                          </text>
                        );
                      }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              {(chartData.some((d) => d.isUniverse) || chartData.some((d) => d.isXirr)) && (
                <div className="flex items-center gap-4 mt-1.5 justify-end pr-1 flex-wrap">
                  {chartData.some((d) => d.isXirr) && (
                    <span className="flex items-center gap-1.5 text-[10px] text-amber-400">
                      <span className="inline-block size-2.5 rounded-sm bg-amber-400/85" />
                      † Stated XIRR — no TWRR history yet
                    </span>
                  )}
                  {chartData.some((d) => d.isUniverse) && (
                    <>
                      <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                        <span className="inline-block size-2.5 rounded-sm bg-slate-400/55" />
                        PMS Universe gross
                      </span>
                      <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                        <span className="inline-block size-2.5 rounded-sm bg-violet-400" />
                        PMS Universe net of fees
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="rounded-lg border border-border">
            <div className="overflow-x-auto md:overflow-x-visible">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-20 bg-card">
                  <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-2.5 text-left font-medium bg-muted sticky top-0 z-10 rounded-tl-lg">Equity Bucket</th>
                    <th className="px-3 py-2.5 text-right font-medium bg-muted sticky top-0 z-10">Value</th>
                    <th className="px-3 py-2.5 text-right font-medium bg-muted sticky top-0 z-10">Weight</th>
                    {PERIODS.map((p) => (
                      <th key={p.key} className="px-3 py-2.5 text-right font-medium bg-muted sticky top-0 z-10">{p.label}</th>
                    ))}
                    <th className="px-3 py-2.5 text-right font-medium bg-muted sticky top-0 z-10 rounded-tr-lg">XIRR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {/* Total row */}
                  <tr className="bg-primary/5 font-semibold" data-testid="row-total">
                    <td className="px-3 py-2.5">{data.total.label}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(data.total.valueInr)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">100.00%</td>
                    {PERIODS.map((p) => renderReturnCell(data.total.returns[p.key] as number | null, p.key))}
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{fmtPct(data.total.xirr)}</td>
                  </tr>

                  {/* Bucket rows — real (non-reference) buckets first, then reference rows */}
                  {[...data.buckets.filter((b) => !b.reference), ...data.buckets.filter((b) => b.reference)].map((b, idx, arr) => (
                    <Fragment key={b.key}>
                      {b.reference && (idx === 0 || !arr[idx - 1].reference) && (
                        <tr className="bg-muted/30 border-t-2 border-border">
                          <td colSpan={10} className="px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground font-medium">
                            Reference — not part of your total book
                          </td>
                        </tr>
                      )}
                      <tr className={cn("hover:bg-accent/40 transition-colors", b.reference && "text-muted-foreground")} data-testid={`row-bucket-${b.key}`}>
                        <td className="px-3 py-2.5">
                          <button
                            onClick={() => toggle(b.key)}
                            className="flex items-center gap-1.5 font-medium"
                            data-testid={`button-expand-${b.key}`}
                            disabled={b.constituents.length === 0}
                          >
                            {b.constituents.length > 0
                              ? (expanded[b.key] ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />)
                              : <span className="size-3.5 inline-block" />}
                            {b.label}
                          </button>
                          {b.key === "pms" && b.gainPct != null && (
                            <span
                              className={cn(
                                "ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
                                b.gainPct >= 0
                                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : "bg-red-500/15 text-red-700 dark:text-red-300",
                              )}
                              title="Value-weighted cumulative gain since invested (current value vs cost). Not annualised."
                              data-testid="badge-pms-gain"
                            >
                              {b.gainPct >= 0 ? "▲" : "▼"} {b.gainPct >= 0 ? "+" : ""}{b.gainPct.toFixed(2)}% since invested
                            </span>
                          )}
                          {b.key !== "pms_universe" && b.coverage.total > 0 && b.coverage.withData < b.coverage.total && (
                            <span className="ml-2 text-[10px] font-medium text-amber-700 dark:text-amber-400" title="Some constituents lacked return data and were renormalised out">
                              {b.coverage.withData}/{b.coverage.total} priced
                            </span>
                          )}
                          {b.key === "pms_universe" && (
                            <span className="ml-2 text-[10px] font-medium text-muted-foreground/70" title="Equal-weighted average across all catalog schemes. Returns shown net of standard fees (1.5% mgmt + 50% profit share above 10% hurdle).">
                              {b.coverage.withData}/{b.coverage.total} schemes · equal-wt
                            </span>
                          )}
                          {b.key === "pms_universe" && (() => {
                            const qrcDate = b.asOfDate ? new Date(b.asOfDate) : null;
                            const monthsOld = qrcDate
                              ? (Date.now() - qrcDate.getTime()) / (1000 * 60 * 60 * 24 * 30.5)
                              : null;
                            const dateLabel = qrcDate
                              ? qrcDate.toLocaleDateString("en-IN", { month: "short", year: "numeric" })
                              : null;
                            const stale = monthsOld != null && monthsOld > 3;
                            return (
                              <p className="mt-1 text-[10px] text-muted-foreground/60 leading-snug">
                                <span className="font-medium text-muted-foreground/80">Source: PMS AIF World QRC</span>
                                {dateLabel && (
                                  <span className={stale ? "ml-1 font-semibold text-amber-400" : "ml-1"}>
                                    (data as of {dateLabel}{stale ? " — returns cover a different 12-month window than live benchmarks above" : ""})
                                  </span>
                                )}
                                {" "}— published gross returns for Indian PMS &amp; AIF strategies. Net returns deduct 1.5% p.a. + 50% profit share above 10% hurdle. This is a reference benchmark — not your portfolio.
                              </p>
                            );
                          })()}
                          {b.key === "pms" && (
                            <Link
                              href="/pms"
                              className="ml-2 rounded border border-primary/40 px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10"
                              title="Open a PMS/AIF fund and use Import Snapshot to upload its statement. Uploading dated statements over time fills in the per-period returns."
                              data-testid="link-upload-pms-statement"
                            >
                              + Upload statement
                            </Link>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(b.valueInr)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{b.weightPct.toFixed(2)}%</td>
                        {b.key === "pms_universe" && b.returnsGross
                          ? PERIODS.map((p) => renderUniverseCell(p.key, b.returns[p.key] as number | null, b.returnsGross![p.key] as number | null))
                          : PERIODS.map((p) => renderReturnCell(b.returns[p.key] as number | null, p.key))}
                        <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{fmtPct(b.xirr)}</td>
                      </tr>
                      {expanded[b.key] && b.constituents.map((c, i) => (
                        <tr key={`${b.key}-${i}`} className="bg-muted/20 text-xs" data-testid={`row-constituent-${b.key}-${i}`}>
                          <td className="px-3 py-1.5 pl-9">
                            <span className="text-muted-foreground">{c.name}</span>
                            {c.young && (
                              <span className="ml-1.5 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-medium text-amber-700 dark:text-amber-300">&lt;3yr</span>
                            )}
                            {b.key === "pms" && c.gainPct != null && (
                              <span
                                className={cn(
                                  "ml-1.5 rounded px-1 py-0.5 text-[9px] font-semibold tabular-nums",
                                  c.gainPct >= 0
                                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                    : "bg-red-500/15 text-red-700 dark:text-red-300",
                                )}
                                title={c.invested != null ? `Invested ${formatCurrency(c.invested)} → now ${formatCurrency(c.valueInr)}. Cumulative gain since invested (not annualised).` : "Cumulative gain since invested (not annualised)."}
                                data-testid={`badge-constituent-gain-${i}`}
                              >
                                {c.gainPct >= 0 ? "+" : ""}{c.gainPct.toFixed(2)}%
                              </span>
                            )}
                            {b.key === "pms" && (c.historyPoints ?? 0) < 2 && (
                              <span
                                className="ml-1.5 text-[9px] text-muted-foreground/70"
                                title="Only one dated statement so far, so per-period (1M/3M/1Y…) returns can't be computed yet. Upload statements over time to build history."
                                data-testid={`text-pms-history-${i}`}
                              >
                                periods build with history
                              </span>
                            )}
                            {b.key === "pms_universe" && c.matched === false && (
                              <span
                                className="ml-1.5 rounded bg-orange-500/20 px-1 py-0.5 text-[9px] font-medium text-orange-700 dark:text-orange-300"
                                title="No catalog scheme matched this PMS name, so published returns are unavailable."
                                data-testid={`badge-unmatched-${b.key}-${i}`}
                              >
                                not matched
                              </span>
                            )}
                            {b.key === "pms_universe" && c.matched && c.matchedName && normName(c.matchedName) !== normName(c.name) && (
                              <span className="ml-1.5 text-[9px] text-muted-foreground/70" title="Matched catalog scheme">
                                → {c.matchedName}
                              </span>
                            )}
                            {b.key === "pms_universe" && c.manualMatch && (
                              <span
                                className="ml-1.5 rounded bg-sky-500/20 px-1 py-0.5 text-[9px] font-medium text-sky-700 dark:text-sky-300"
                                title="This PMS is manually pinned to a catalog scheme."
                                data-testid={`badge-manual-${b.key}-${i}`}
                              >
                                manual
                              </span>
                            )}
                            {b.key === "pms_universe" && c.matched && (c.source || c.asOfDate) && (
                              <span
                                className="ml-1.5 text-[9px] text-muted-foreground/70"
                                title="These PMS returns are published, catalog figures (not computed from your own entry price), sourced as shown."
                                data-testid={`text-pms-source-${i}`}
                              >
                                {c.source}
                                {c.source && c.asOfDate ? " · " : ""}
                                {c.asOfDate ? `as of ${fmtAsOf(c.asOfDate)}` : ""}
                              </span>
                            )}
                            {b.key === "pms_universe" && c.portfolioId && editingPortfolio !== c.portfolioId && (
                              <button
                                onClick={() => openEditor(c)}
                                className="ml-2 inline-flex items-center gap-1 text-[9px] text-sky-400 hover:text-sky-300"
                                data-testid={`button-map-scheme-${i}`}
                                title="Manually map this PMS to a catalog scheme"
                              >
                                <Link2 className="size-3" />
                                {c.matched ? "remap" : "map scheme"}
                              </button>
                            )}
                            {b.key === "pms_universe" && c.portfolioId && editingPortfolio === c.portfolioId && (
                              <span className="ml-2 inline-flex items-center gap-1.5 flex-wrap">
                                <select
                                  value={pendingScheme}
                                  onChange={(e) => setPendingScheme(e.target.value)}
                                  className="bg-card border border-border rounded px-1.5 py-1 text-[11px] max-w-[240px]"
                                  data-testid={`select-scheme-${i}`}
                                >
                                  <option value="">Select a catalog scheme…</option>
                                  {sortedSchemes.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.strategyName} — {s.managerName}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  onClick={() => c.portfolioId && pendingScheme && saveOverride.mutate({ portfolioId: c.portfolioId, schemeId: pendingScheme })}
                                  disabled={!pendingScheme || saveOverride.isPending}
                                  className="rounded bg-primary px-2 py-1 text-[10px] font-medium text-primary-foreground disabled:opacity-40"
                                  data-testid={`button-save-scheme-${i}`}
                                >
                                  {saveOverride.isPending ? "Saving…" : "Save"}
                                </button>
                                {c.manualMatch && (
                                  <button
                                    onClick={() => c.portfolioId && clearOverride.mutate(c.portfolioId)}
                                    disabled={clearOverride.isPending}
                                    className="rounded border border-border px-2 py-1 text-[10px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-40"
                                    data-testid={`button-clear-scheme-${i}`}
                                    title="Remove the manual mapping and revert to auto-matching"
                                  >
                                    Clear
                                  </button>
                                )}
                                <button
                                  onClick={() => { setEditingPortfolio(null); setPendingScheme(""); }}
                                  className="inline-flex items-center text-muted-foreground hover:text-foreground"
                                  data-testid={`button-cancel-scheme-${i}`}
                                  title="Cancel"
                                >
                                  <X className="size-3.5" />
                                </button>
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{formatCurrency(c.valueInr)}</td>
                          <td className="px-3 py-1.5" />
                          {PERIODS.map((p) => renderReturnCell(c.returns[p.key] as number | null, p.key))}
                          <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{fmtPct(c.xirr)}</td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>

                {/* Benchmarks */}
                <tbody className="divide-y divide-border border-t-2 border-border">
                  <tr className="bg-muted/30">
                    <td colSpan={10} className="px-3 py-2 text-xs uppercase tracking-wide text-muted-foreground font-medium">
                      Market Indexes (TRI)
                    </td>
                  </tr>
                  {data.benchmarks.map((bm) => (
                    <tr key={bm.key} className={cn("hover:bg-accent/40", bm.key === benchKey && "bg-primary/5")} data-testid={`row-benchmark-${bm.key}`}>
                      <td className="px-3 py-2.5 font-medium">{bm.label}</td>
                      <td className="px-3 py-2.5" />
                      <td className="px-3 py-2.5" />
                      {PERIODS.map((p) => (
                        <td key={p.key} className="px-3 py-2 text-right">
                          <span className={cn("inline-block rounded px-2 py-0.5 text-xs font-medium tabular-nums", heatClass(bm.returns[p.key] as number | null))}>
                            {fmtPct(bm.returns[p.key] as number | null)}
                          </span>
                        </td>
                      ))}
                      <td className="px-3 py-2.5" />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-3 space-y-2 text-xs text-muted-foreground">
            <p>
              As of {new Date(data.asOf).toLocaleString("en-IN")}. Returns &gt;1Y are annualised (CAGR);
              ≤1Y are absolute. LRS/foreign returns are INR-normalised using historical FX so they are
              comparable to the INR benchmarks. IIFL is a summary holding, so only XIRR is comparable.
              Data cached for 5 minutes.
            </p>
            <div className="rounded-md border border-border bg-muted/30 p-3">
              <div className="font-semibold text-foreground mb-1.5">Data sources</div>
              <ul className="space-y-1 list-disc pl-4">
                <li><span className="font-medium text-foreground">Equity Mutual Funds</span> — AMFI/mfapi.in NAV history (growth option ≈ TRI), computed live.</li>
                <li><span className="font-medium text-foreground">Direct Equity &amp; LRS/Foreign</span> — Yahoo Finance dividend-adjusted daily prices, computed live.</li>
                <li><span className="font-medium text-foreground">PMS</span> — YOUR actual funds: cumulative gain since invested (current value vs cost) and the stated XIRR imported with each statement, value-weighted. Per-period (1M/3M/1Y…) returns build up from your dated statement snapshots over time — open a fund from the <Link href="/pms" className="font-medium text-primary underline underline-offset-2" data-testid="link-pms-page">PMS page</Link> and use <span className="font-medium text-foreground">Import Snapshot</span> to upload each statement. Because dated cashflows aren't captured yet, value-series period returns can be distorted by contributions/withdrawals between statements.</li>
                <li><span className="font-medium text-foreground">PMS Universe (reference)</span> — <span className="font-medium text-foreground">Source: PMS AIF World QRC</span>, a published report of Indian PMS &amp; AIF strategies. This row shows the equal-weighted average of all ~99 schemes in the QRC catalog. Returns are <em>not</em> computed by this app from NAV history — they are the published gross figures from the QRC report, reproduced as-is. Net returns additionally deduct a standard fee structure (1.5% p.a. management fee + 50% performance fee on returns above the 10% hurdle), applied per annum to each period's CAGR. This is a reference benchmark — not matched to your actual holdings, and excluded from the Total Equity Book.</li>
                <li><span className="font-medium text-foreground">IIFL</span> — imported summary holding; only XIRR is comparable.</li>
                <li><span className="font-medium text-foreground">Market Indexes (TRI)</span> — total-return index-fund NAVs (AMFI/mfapi.in) as proxies for the Nifty TRI series.</li>
              </ul>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
