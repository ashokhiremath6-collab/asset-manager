import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, TrendingUp, TrendingDown, ShoppingCart, LogOut, BarChart2, RefreshCw, ArrowUpDown } from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, ReferenceLine,
} from "recharts";
import { cn } from "@/lib/utils";

// ── Formatting helpers ────────────────────────────────────────────────────────
function fmtCr(val: number, currency = "INR") {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  const sym = currency === "INR" ? "₹" : "$";
  if (abs >= 1e7) return `${sign}${sym}${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}${sym}${(abs / 1e5).toFixed(2)} L`;
  if (abs >= 1000) return `${sign}${sym}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${sym}${abs.toFixed(0)}`;
}

function fmtDelta(val: number, currency = "INR") {
  const s = fmtCr(Math.abs(val), currency);
  return val >= 0 ? `+${s}` : `-${s.replace(/^[₹$]/, "")}`;
}

// ── Type badge ────────────────────────────────────────────────────────────────
const TYPE_META: Record<string, { label: string; color: string; bg: string }> = {
  new_purchase: { label: "New Buy", color: "text-emerald-600", bg: "bg-emerald-50 dark:bg-emerald-950/40" },
  exit:         { label: "Exit",    color: "text-red-600",     bg: "bg-red-50 dark:bg-red-950/40" },
  added:        { label: "Added",   color: "text-blue-600",    bg: "bg-blue-50 dark:bg-blue-950/40" },
  reduced:      { label: "Reduced", color: "text-orange-600",  bg: "bg-orange-50 dark:bg-orange-950/40" },
  valuation_up: { label: "Up",      color: "text-emerald-600", bg: "bg-emerald-50 dark:bg-emerald-950/40" },
  valuation_down:{ label: "Down",   color: "text-red-600",     bg: "bg-red-50 dark:bg-red-950/40" },
};

// ── Waterfall chart data builder ──────────────────────────────────────────────
function buildWaterfall(opening: number, purchases: number, exits: number, valuation: number, closing: number) {
  let running = opening;
  const data: any[] = [];
  data.push({ label: "Opening", value: opening, base: 0, color: "#6366f1", isTotal: true });
  running = opening;
  if (purchases > 0) {
    data.push({ label: "Purchases", value: purchases, base: running, color: "#10b981", isTotal: false });
    running += purchases;
  }
  if (exits > 0) {
    data.push({ label: "Exits", value: -exits, base: running - exits, color: "#ef4444", isTotal: false });
    running -= exits;
  }
  if (Math.abs(valuation) > 0) {
    const col = valuation >= 0 ? "#10b981" : "#ef4444";
    data.push({ label: "Valuation", value: valuation, base: valuation >= 0 ? running : running + valuation, color: col, isTotal: false });
    running += valuation;
  }
  data.push({ label: "Closing", value: closing, base: 0, color: "#6366f1", isTotal: true });
  return data;
}

// ── Custom Tooltip ────────────────────────────────────────────────────────────
function WaterfallTooltip({ active, payload, currency }: any) {
  if (!active || !payload?.length) return null;
  const d = payload[0]?.payload;
  if (!d) return null;
  return (
    <div className="bg-popover border rounded-lg shadow-lg px-3 py-2 text-sm">
      <p className="font-medium">{d.label}</p>
      <p className={d.value >= 0 ? "text-emerald-600" : "text-red-500"}>
        {d.isTotal ? fmtCr(d.value, currency) : fmtDelta(d.value, currency)}
      </p>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function BridgeAnalysis() {
  const [portfolioA, setPortfolioA] = useState<string>("");
  const [portfolioB, setPortfolioB] = useState<string>("");
  const [snapshotA, setSnapshotA] = useState<string>("");
  const [snapshotB, setSnapshotB] = useState<string>("");
  const [filter, setFilter] = useState<"all" | "new_purchase" | "exit" | "added" | "reduced" | "valuation">("all");
  const [sortBy, setSortBy] = useState<"abs" | "delta">("abs");

  const { data: portfolios = [] } = useQuery<any[]>({
    queryKey: ["/api/portfolios"],
    queryFn: () => api.getPortfolios(),
  });

  const { data: snapshotsA = [] } = useQuery<any[]>({
    queryKey: ["/api/portfolios", portfolioA, "snapshots"],
    queryFn: () => fetch(`/api/portfolios/${portfolioA}/snapshots`).then(r => r.json()),
    enabled: !!portfolioA,
  });

  const { data: snapshotsB = [] } = useQuery<any[]>({
    queryKey: ["/api/portfolios", portfolioB, "snapshots"],
    queryFn: () => fetch(`/api/portfolios/${portfolioB}/snapshots`).then(r => r.json()),
    enabled: !!portfolioB,
  });

  const canAnalyze = !!snapshotA && !!snapshotB && snapshotA !== snapshotB;

  const { data: bridge, isLoading, refetch, error } = useQuery<any>({
    queryKey: ["/api/bridge", snapshotA, snapshotB],
    queryFn: () => fetch(`/api/bridge?snapshotA=${snapshotA}&snapshotB=${snapshotB}`).then(r => r.json()),
    enabled: false,
    retry: 0,
  });

  const currency = useMemo(() => {
    if (!portfolioA) return "INR";
    const p = portfolios.find((x: any) => x.id === portfolioA);
    return p?.currency || "INR";
  }, [portfolioA, portfolios]);

  const waterfallData = useMemo(() => {
    if (!bridge) return [];
    return buildWaterfall(
      bridge.openingValue,
      bridge.summary.newPurchases,
      bridge.summary.exits,
      bridge.summary.valuationChanges,
      bridge.closingValue,
    );
  }, [bridge]);

  const filteredItems = useMemo(() => {
    if (!bridge?.items) return [];
    let items = bridge.items;
    if (filter !== "all") {
      if (filter === "valuation") items = items.filter((i: any) => i.type === "valuation_up" || i.type === "valuation_down");
      else items = items.filter((i: any) => i.type === filter);
    }
    return [...items].sort((a: any, b: any) =>
      sortBy === "abs" ? Math.abs(b.delta) - Math.abs(a.delta) : b.delta - a.delta
    );
  }, [bridge, filter, sortBy]);

  const counts = useMemo(() => {
    if (!bridge?.items) return {};
    const c: Record<string, number> = {};
    for (const i of bridge.items) c[i.type] = (c[i.type] || 0) + 1;
    return c;
  }, [bridge]);

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Portfolio Bridge Analysis</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Compare two portfolio snapshots to see exactly what changed — purchases, exits, and valuation movements.
        </p>
      </div>

      {/* Selectors */}
      <Card>
        <CardContent className="pt-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Snapshot A */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="size-6 rounded-full bg-indigo-500/20 flex items-center justify-center">
                  <span className="text-xs font-bold text-indigo-600">A</span>
                </div>
                <p className="font-medium text-sm">Earlier Snapshot (From)</p>
              </div>
              <Select value={portfolioA} onValueChange={v => { setPortfolioA(v); setSnapshotA(""); }}>
                <SelectTrigger data-testid="select-portfolio-a">
                  <SelectValue placeholder="Select portfolio…" />
                </SelectTrigger>
                <SelectContent>
                  {portfolios.map((p: any) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {portfolioA && (
                <Select value={snapshotA} onValueChange={setSnapshotA} disabled={!snapshotsA.length}>
                  <SelectTrigger data-testid="select-snapshot-a">
                    <SelectValue placeholder={snapshotsA.length ? "Select date…" : "No snapshots found"} />
                  </SelectTrigger>
                  <SelectContent>
                    {snapshotsA.map((s: any) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.asOfDate} {s.sourceName ? `· ${s.sourceName}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* Arrow */}
            <div className="hidden md:flex items-center justify-center absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
              <ArrowRight className="size-5 text-muted-foreground" />
            </div>

            {/* Snapshot B */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="size-6 rounded-full bg-emerald-500/20 flex items-center justify-center">
                  <span className="text-xs font-bold text-emerald-600">B</span>
                </div>
                <p className="font-medium text-sm">Later Snapshot (To)</p>
              </div>
              <Select value={portfolioB} onValueChange={v => { setPortfolioB(v); setSnapshotB(""); }}>
                <SelectTrigger data-testid="select-portfolio-b">
                  <SelectValue placeholder="Select portfolio…" />
                </SelectTrigger>
                <SelectContent>
                  {portfolios.map((p: any) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {portfolioB && (
                <Select value={snapshotB} onValueChange={setSnapshotB} disabled={!snapshotsB.length}>
                  <SelectTrigger data-testid="select-snapshot-b">
                    <SelectValue placeholder={snapshotsB.length ? "Select date…" : "No snapshots found"} />
                  </SelectTrigger>
                  <SelectContent>
                    {snapshotsB.map((s: any) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.asOfDate} {s.sourceName ? `· ${s.sourceName}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>

          <div className="mt-4 flex justify-end">
            <Button
              onClick={() => refetch()}
              disabled={!canAnalyze || isLoading}
              data-testid="button-run-bridge"
              className="gap-2"
            >
              {isLoading ? <RefreshCw className="size-4 animate-spin" /> : <BarChart2 className="size-4" />}
              Run Bridge Analysis
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <Card className="border-red-200 bg-red-50 dark:bg-red-950/20">
          <CardContent className="pt-4 text-sm text-red-600">
            Analysis failed. Please check your selections and try again.
          </CardContent>
        </Card>
      )}

      {bridge && (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <SummaryCard label="Opening Value" value={bridge.openingValue} currency={currency} date={bridge.snapshotA.asOfDate} neutral />
            <SummaryCard label="New Purchases" value={bridge.summary.newPurchases} currency={currency} positive count={counts["new_purchase"]} />
            <SummaryCard label="Exits / Sales" value={-bridge.summary.exits} currency={currency} negative count={counts["exit"]} />
            <SummaryCard label="Valuation Change" value={bridge.summary.valuationChanges} currency={currency} signed />
            <SummaryCard label="Closing Value" value={bridge.closingValue} currency={currency} date={bridge.snapshotB.asOfDate} neutral bold />
          </div>

          {/* Waterfall chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Value Bridge</CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={waterfallData} barCategoryGap="35%">
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tickFormatter={v => fmtCr(v, currency)} width={80} tick={{ fontSize: 11 }} />
                  <Tooltip content={<WaterfallTooltip currency={currency} />} />
                  <ReferenceLine y={0} stroke="hsl(var(--border))" />
                  {/* invisible base bar for floating effect */}
                  <Bar dataKey="base" stackId="a" fill="transparent" />
                  <Bar dataKey="value" stackId="a" radius={[4, 4, 0, 0]}>
                    {waterfallData.map((entry, i) => (
                      <Cell key={i} fill={entry.color} fillOpacity={entry.isTotal ? 1 : 0.85} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Detailed table */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <CardTitle className="text-base">Holdings Detail ({bridge.items.length} positions)</CardTitle>
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Filter buttons */}
                  {[
                    { key: "all", label: "All" },
                    { key: "new_purchase", label: `New Buy (${counts["new_purchase"] ?? 0})` },
                    { key: "exit", label: `Exits (${counts["exit"] ?? 0})` },
                    { key: "added", label: `Added (${counts["added"] ?? 0})` },
                    { key: "reduced", label: `Reduced (${counts["reduced"] ?? 0})` },
                    { key: "valuation", label: `Valuation (${(counts["valuation_up"] ?? 0) + (counts["valuation_down"] ?? 0)})` },
                  ].map(f => (
                    <button
                      key={f.key}
                      onClick={() => setFilter(f.key as any)}
                      className={cn(
                        "text-xs px-2.5 py-1 rounded-full border transition-colors",
                        filter === f.key
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-transparent text-muted-foreground border-border hover:border-primary/50"
                      )}
                    >{f.label}</button>
                  ))}
                  <button
                    onClick={() => setSortBy(s => s === "abs" ? "delta" : "abs")}
                    className="text-xs px-2.5 py-1 rounded-full border border-border text-muted-foreground hover:border-primary/50 flex items-center gap-1"
                  >
                    <ArrowUpDown className="size-3" />
                    {sortBy === "abs" ? "By Impact" : "By Change"}
                  </button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/30 text-xs text-muted-foreground">
                      <th className="text-left px-4 py-2.5 font-medium">Holding</th>
                      <th className="text-right px-4 py-2.5 font-medium">Type</th>
                      <th className="text-right px-4 py-2.5 font-medium">Qty A → B</th>
                      <th className="text-right px-4 py-2.5 font-medium">Value (A)</th>
                      <th className="text-right px-4 py-2.5 font-medium">Value (B)</th>
                      <th className="text-right px-4 py-2.5 font-medium">Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {filteredItems.map((item: any, i: number) => {
                      const meta = TYPE_META[item.type] ?? { label: item.type, color: "text-muted-foreground", bg: "bg-muted/30" };
                      return (
                        <tr key={i} className="hover:bg-muted/20 transition-colors">
                          <td className="px-4 py-2.5">
                            <p className="font-medium leading-tight">{item.name}</p>
                            {item.ticker && <p className="text-[10px] text-muted-foreground">{item.ticker}</p>}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <span className={cn("text-[10px] font-semibold px-1.5 py-0.5 rounded", meta.bg, meta.color)}>
                              {meta.label}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right text-xs text-muted-foreground">
                            {item.type === "new_purchase" ? (
                              <span className="text-emerald-600">+{item.qtyB.toLocaleString()}</span>
                            ) : item.type === "exit" ? (
                              <span className="text-red-500">-{item.qtyA.toLocaleString()}</span>
                            ) : (
                              <span>{item.qtyA.toLocaleString()} → {item.qtyB.toLocaleString()}</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right text-xs text-muted-foreground">
                            {item.valueA > 0 ? fmtCr(item.valueA, currency) : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right text-xs text-muted-foreground">
                            {item.valueB > 0 ? fmtCr(item.valueB, currency) : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right font-medium">
                            <span className={item.delta >= 0 ? "text-emerald-600" : "text-red-500"}>
                              {fmtDelta(item.delta, currency)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredItems.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground text-sm">
                          No items match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {!bridge && !isLoading && (
        <div className="flex flex-col items-center justify-center py-20 text-center text-muted-foreground space-y-2">
          <BarChart2 className="size-10 opacity-30" />
          <p className="text-sm">Select two snapshots and click <strong>Run Bridge Analysis</strong> to see what changed between them.</p>
        </div>
      )}
    </div>
  );
}

// ── Summary Card ──────────────────────────────────────────────────────────────
function SummaryCard({ label, value, currency, date, positive, negative, signed, neutral, bold, count }: {
  label: string; value: number; currency: string; date?: string;
  positive?: boolean; negative?: boolean; signed?: boolean; neutral?: boolean; bold?: boolean; count?: number;
}) {
  const isPos = positive || (signed && value >= 0);
  const isNeg = negative || (signed && value < 0);
  const color = neutral ? "" : isPos ? "text-emerald-600" : isNeg ? "text-red-500" : "";

  return (
    <Card className={cn("relative overflow-hidden", bold && "ring-1 ring-primary/30")}>
      <CardContent className="pt-4 pb-3">
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{label}</p>
        <p className={cn("text-lg font-bold mt-1 leading-tight", color, bold && "text-xl")}>
          {fmtCr(Math.abs(value), currency)}
        </p>
        {date && <p className="text-[10px] text-muted-foreground mt-0.5">{date}</p>}
        {count !== undefined && <p className="text-[10px] text-muted-foreground mt-0.5">{count} position{count !== 1 ? "s" : ""}</p>}
      </CardContent>
    </Card>
  );
}
