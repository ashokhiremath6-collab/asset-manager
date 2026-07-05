import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Gauge, Loader2, AlertTriangle, TrendingUp, TrendingDown } from "lucide-react";
import { BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid } from "recharts";
import { cn, formatCurrency } from "@/lib/utils";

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
  matched?: boolean;
  matchedName?: string;
}
interface BucketRow {
  key: string;
  label: string;
  valueInr: number;
  weightPct: number;
  returns: PeriodReturns;
  xirr: number | null;
  coverage: { total: number; withData: number; matched?: number };
  constituents: Constituent[];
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
  if (v >= 25) return "bg-emerald-500/25 text-emerald-300";
  if (v >= 12) return "bg-emerald-500/15 text-emerald-300";
  if (v >= 0) return "bg-emerald-500/5 text-emerald-400";
  if (v >= -12) return "bg-red-500/10 text-red-400";
  return "bg-red-500/20 text-red-300";
}

// Benchmark-relative tint: green when the bucket beats the selected benchmark,
// red when it lags, scaled by the size of the out/under-performance.
function relHeatClass(rel: number | null): string {
  if (rel === null || Number.isNaN(rel)) return "text-muted-foreground";
  if (rel >= 5) return "bg-emerald-500/25 text-emerald-300";
  if (rel >= 0) return "bg-emerald-500/10 text-emerald-400";
  if (rel >= -5) return "bg-red-500/10 text-red-400";
  return "bg-red-500/20 text-red-300";
}

function alphaClass(v: number | null): string {
  if (v === null || Number.isNaN(v)) return "text-muted-foreground";
  return v >= 0 ? "text-emerald-400" : "text-red-400";
}

export default function PerformanceScorecard() {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [benchKey, setBenchKey] = useState<string>("nifty500");
  const [showAlpha, setShowAlpha] = useState(false);
  const [chartPeriod, setChartPeriod] = useState<keyof PeriodReturns>("r1y");

  const { data, isLoading, isError, error } = useQuery<Scorecard>({
    queryKey: ["/api/performance-scorecard"],
    staleTime: 5 * 60 * 1000,
  });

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

  const chartData = (data?.buckets ?? [])
    .map((b) => ({ name: b.label, value: b.returns[chartPeriod] as number | null }))
    .filter((d): d is { name: string; value: number } => d.value != null);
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
                  {chartPeriodLabel} return vs {activeBench?.label ?? "benchmark"}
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
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" interval={0} />
                  <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => `${v}%`} />
                  <Tooltip
                    formatter={(v: any) => [`${Number(v).toFixed(2)}%`, "Return"]}
                    contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
                  />
                  {benchLine != null && (
                    <ReferenceLine
                      y={benchLine}
                      stroke="hsl(var(--primary))"
                      strokeDasharray="4 4"
                      label={{ value: activeBench?.label, fontSize: 10, fill: "hsl(var(--primary))", position: "insideTopRight" }}
                    />
                  )}
                  <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                    {chartData.map((d, i) => (
                      <Cell key={i} fill={benchLine != null ? (d.value >= benchLine ? "#34d399" : "#f87171") : "#60a5fa"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="rounded-lg border border-border overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-2.5 text-left font-medium">Equity Bucket</th>
                    <th className="px-3 py-2.5 text-right font-medium">Value</th>
                    <th className="px-3 py-2.5 text-right font-medium">Weight</th>
                    {PERIODS.map((p) => (
                      <th key={p.key} className="px-3 py-2.5 text-right font-medium">{p.label}</th>
                    ))}
                    <th className="px-3 py-2.5 text-right font-medium">XIRR</th>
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

                  {/* Bucket rows */}
                  {data.buckets.map((b) => (
                    <Fragment key={b.key}>
                      <tr className="hover:bg-accent/40 transition-colors" data-testid={`row-bucket-${b.key}`}>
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
                          {b.coverage.total > 0 && b.coverage.withData < b.coverage.total && (
                            <span className="ml-2 text-[10px] text-amber-400" title="Some constituents lacked return data and were renormalised out">
                              {b.coverage.withData}/{b.coverage.total} priced
                            </span>
                          )}
                          {b.key === "pms" && b.coverage.matched != null && b.coverage.matched < b.coverage.total && (
                            <span className="ml-2 text-[10px] text-orange-400" title="Some PMS portfolios could not be matched to a catalog scheme, so they show no published returns. Expand to see which.">
                              {b.coverage.total - b.coverage.matched} unmatched
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(b.valueInr)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{b.weightPct.toFixed(2)}%</td>
                        {PERIODS.map((p) => renderReturnCell(b.returns[p.key] as number | null, p.key))}
                        <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{fmtPct(b.xirr)}</td>
                      </tr>
                      {expanded[b.key] && b.constituents.map((c, i) => (
                        <tr key={`${b.key}-${i}`} className="bg-muted/20 text-xs" data-testid={`row-constituent-${b.key}-${i}`}>
                          <td className="px-3 py-1.5 pl-9">
                            <span className="text-muted-foreground">{c.name}</span>
                            {c.young && (
                              <span className="ml-1.5 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-medium text-amber-300">&lt;3yr</span>
                            )}
                            {b.key === "pms" && c.matched === false && (
                              <span
                                className="ml-1.5 rounded bg-orange-500/20 px-1 py-0.5 text-[9px] font-medium text-orange-300"
                                title="No catalog scheme matched this PMS name, so published returns are unavailable."
                                data-testid={`badge-unmatched-${b.key}-${i}`}
                              >
                                not matched
                              </span>
                            )}
                            {b.key === "pms" && c.matched && c.matchedName && normName(c.matchedName) !== normName(c.name) && (
                              <span className="ml-1.5 text-[9px] text-muted-foreground/70" title="Matched catalog scheme">
                                → {c.matchedName}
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

          <p className="text-xs text-muted-foreground mt-3">
            As of {new Date(data.asOf).toLocaleString("en-IN")}. Returns &gt;1Y are annualised (CAGR);
            ≤1Y are absolute. Index proxies use total-return index-fund NAVs. LRS/foreign returns are
            INR-normalised using historical FX so they are comparable to the INR benchmarks. IIFL is a summary
            holding, so only XIRR is comparable. Data cached for 5 minutes.
          </p>
        </>
      )}
    </div>
  );
}
