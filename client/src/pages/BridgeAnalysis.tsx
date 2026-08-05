import { useState, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowRight, BarChart2, RefreshCw, ArrowUpDown, Upload, FileSpreadsheet, Image, FileText, CheckCircle2, X } from "lucide-react";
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
  if (abs >= 1000) return `${sign}${sym}${(abs / 1e3).toFixed(0)}K`;
  return `${sign}${sym}${abs.toFixed(0)}`;
}

function fmtDelta(val: number, currency = "INR") {
  const s = fmtCr(Math.abs(val), currency);
  return val >= 0 ? `+${s}` : `-${s.replace(/^[-₹$]/, "")}`;
}

// ── Type badge meta ───────────────────────────────────────────────────────────
const TYPE_META: Record<string, { label: string; color: string; bg: string }> = {
  new_purchase:  { label: "New Buy",  color: "text-emerald-600", bg: "bg-emerald-50 dark:bg-emerald-950/40" },
  exit:          { label: "Exit",     color: "text-red-600",     bg: "bg-red-50 dark:bg-red-950/40" },
  added:         { label: "Added",    color: "text-blue-600",    bg: "bg-blue-50 dark:bg-blue-950/40" },
  reduced:       { label: "Reduced",  color: "text-orange-600",  bg: "bg-orange-50 dark:bg-orange-950/40" },
  valuation_up:  { label: "Up",       color: "text-emerald-600", bg: "bg-emerald-50 dark:bg-emerald-950/40" },
  valuation_down:{ label: "Down",     color: "text-red-600",     bg: "bg-red-50 dark:bg-red-950/40" },
};

// ── Waterfall chart ───────────────────────────────────────────────────────────
function buildWaterfall(opening: number, purchases: number, exits: number, valuation: number, closing: number) {
  let running = opening;
  const data: any[] = [];
  data.push({ label: "Opening", value: opening, base: 0, color: "#6366f1", isTotal: true });
  if (purchases > 0) {
    data.push({ label: "Purchases", value: purchases, base: running, color: "#10b981", isTotal: false });
    running += purchases;
  }
  if (exits > 0) {
    data.push({ label: "Exits", value: -exits, base: running - exits, color: "#ef4444", isTotal: false });
    running -= exits;
  }
  if (Math.abs(valuation) > 0) {
    data.push({ label: "Valuation", value: valuation, base: valuation >= 0 ? running : running + valuation, color: valuation >= 0 ? "#10b981" : "#ef4444", isTotal: false });
    running += valuation;
  }
  data.push({ label: "Closing", value: closing, base: 0, color: "#6366f1", isTotal: true });
  return data;
}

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

// ── File Upload Zone ──────────────────────────────────────────────────────────
function FileUploadZone({ label, badge, parsed, loading, error, onFile, onClear }: {
  label: string; badge: string; parsed: any; loading: boolean; error: string | null;
  onFile: (f: File) => void; onClear: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) onFile(f);
  };

  const fileIcon = parsed?.fileName?.match(/\.(xlsx?|csv)$/i)
    ? <FileSpreadsheet className="size-8 text-emerald-500" />
    : parsed?.fileName?.match(/\.(png|jpg|jpeg|webp)$/i)
    ? <Image className="size-8 text-blue-500" />
    : <FileText className="size-8 text-orange-500" />;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className={cn("size-6 rounded-full flex items-center justify-center text-xs font-bold",
          badge === "A" ? "bg-indigo-500/20 text-indigo-600" : "bg-emerald-500/20 text-emerald-600"
        )}>
          {badge}
        </div>
        <p className="font-medium text-sm">{label}</p>
      </div>

      {!parsed ? (
        <div
          onClick={() => inputRef.current?.click()}
          onDrop={handleDrop}
          onDragOver={e => e.preventDefault()}
          className={cn(
            "border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors",
            loading ? "border-primary/50 bg-primary/5" : "border-border hover:border-primary/50 hover:bg-muted/30"
          )}
          data-testid={`dropzone-${badge.toLowerCase()}`}
        >
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-muted-foreground">
              <RefreshCw className="size-7 animate-spin" />
              <p className="text-sm">Parsing file…</p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 text-muted-foreground">
              <Upload className="size-7 opacity-40" />
              <p className="text-sm font-medium">Drop file here or click to browse</p>
              <p className="text-xs">Excel (.xlsx), Screenshot (.png/.jpg), or PDF</p>
            </div>
          )}
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp,.pdf"
            className="hidden"
            onChange={e => { if (e.target.files?.[0]) onFile(e.target.files[0]); }}
            data-testid={`input-file-${badge.toLowerCase()}`}
          />
        </div>
      ) : (
        <div className="border rounded-xl p-4 bg-muted/20 relative">
          <button
            onClick={onClear}
            className="absolute top-2 right-2 size-5 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted"
          >
            <X className="size-3" />
          </button>
          <div className="flex items-start gap-3">
            {fileIcon}
            <div className="min-w-0">
              <p className="font-medium text-sm truncate">{parsed.fileName}</p>
              <p className="text-xs text-muted-foreground">{parsed.holdingsCount} holdings parsed</p>
              {parsed.asOfDate && <p className="text-xs text-muted-foreground">Date: {parsed.asOfDate}</p>}
              {parsed.errors?.length > 0 && (
                <p className="text-xs text-amber-600 mt-1">{parsed.errors.length} warning(s)</p>
              )}
            </div>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}

// ── Bridge Results shared component ──────────────────────────────────────────
function BridgeResults({ bridge, currency }: { bridge: any; currency: string }) {
  const [filter, setFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"abs" | "delta">("abs");

  const counts = useMemo(() => {
    if (!bridge?.items) return {} as Record<string, number>;
    const c: Record<string, number> = {};
    for (const i of bridge.items) c[i.type] = (c[i.type] || 0) + 1;
    return c;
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

  const waterfallData = useMemo(() => buildWaterfall(
    bridge.openingValue, bridge.summary.newPurchases, bridge.summary.exits,
    bridge.summary.valuationChanges, bridge.closingValue,
  ), [bridge]);

  return (
    <div className="space-y-4">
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
          <CardTitle className="text-base">Value Bridge — {bridge.snapshotA.portfolioName} ({bridge.snapshotA.asOfDate}) → {bridge.snapshotB.asOfDate}</CardTitle>
        </CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={waterfallData} barCategoryGap="35%">
              <XAxis dataKey="label" tick={{ fontSize: 12 }} />
              <YAxis tickFormatter={v => fmtCr(v, currency)} width={80} tick={{ fontSize: 11 }} />
              <Tooltip content={<WaterfallTooltip currency={currency} />} />
              <ReferenceLine y={0} stroke="hsl(var(--border))" />
              <Bar dataKey="base" stackId="a" fill="transparent" />
              <Bar dataKey="value" stackId="a" radius={[4, 4, 0, 0]}>
                {waterfallData.map((entry, i) => <Cell key={i} fill={entry.color} fillOpacity={entry.isTotal ? 1 : 0.85} />)}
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
              {[
                { key: "all", label: "All" },
                { key: "new_purchase", label: `New Buy (${counts["new_purchase"] ?? 0})` },
                { key: "exit", label: `Exits (${counts["exit"] ?? 0})` },
                { key: "added", label: `Added (${counts["added"] ?? 0})` },
                { key: "reduced", label: `Reduced (${counts["reduced"] ?? 0})` },
                { key: "valuation", label: `Valuation (${(counts["valuation_up"] ?? 0) + (counts["valuation_down"] ?? 0)})` },
              ].map(f => (
                <button key={f.key} onClick={() => setFilter(f.key)}
                  className={cn("text-xs px-2.5 py-1 rounded-full border transition-colors",
                    filter === f.key ? "bg-primary text-primary-foreground border-primary"
                      : "bg-transparent text-muted-foreground border-border hover:border-primary/50"
                  )}>{f.label}</button>
              ))}
              <button onClick={() => setSortBy(s => s === "abs" ? "delta" : "abs")}
                className="text-xs px-2.5 py-1 rounded-full border border-border text-muted-foreground hover:border-primary/50 flex items-center gap-1">
                <ArrowUpDown className="size-3" />
                {sortBy === "abs" ? "By Impact" : "By Change"}
              </button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto md:overflow-x-visible">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-20 bg-card">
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
                        <span className={cn("text-[10px] font-semibold px-1.5 py-0.5 rounded", meta.bg, meta.color)}>{meta.label}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-xs text-muted-foreground">
                        {item.type === "new_purchase" ? <span className="text-emerald-600">+{item.qtyB?.toLocaleString()}</span>
                          : item.type === "exit" ? <span className="text-red-500">-{item.qtyA?.toLocaleString()}</span>
                          : <span>{item.qtyA?.toLocaleString()} → {item.qtyB?.toLocaleString()}</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right text-xs text-muted-foreground">{item.valueA > 0 ? fmtCr(item.valueA, currency) : "—"}</td>
                      <td className="px-4 py-2.5 text-right text-xs text-muted-foreground">{item.valueB > 0 ? fmtCr(item.valueB, currency) : "—"}</td>
                      <td className="px-4 py-2.5 text-right font-medium">
                        <span className={item.delta >= 0 ? "text-emerald-600" : "text-red-500"}>{fmtDelta(item.delta, currency)}</span>
                      </td>
                    </tr>
                  );
                })}
                {filteredItems.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground text-sm">No items match this filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ── Portfolio type labels ─────────────────────────────────────────────────────
const TYPE_LABELS: Record<string, string> = {
  DIRECT_EQUITY:       "Direct Stocks",
  PMS:                 "PMS",
  MUTUAL_FUND:         "Equity Mutual Funds",
  FOREIGN_STOCKS:      "LRS",
  PRIVATE_INVESTMENTS: "Private Investments",
  PRIVATE_EQUITY:      "Private Equity",
  DEBT_FUND:           "Debt Funds",
};

// ── Main page ─────────────────────────────────────────────────────────────────
export default function BridgeAnalysis() {
  const [mode, setMode] = useState<"snapshots" | "files">("snapshots");

  // ── Category filter state ──
  const [selectedCategory, setSelectedCategory] = useState<string>("all");

  // ── Snapshot mode state ──
  const [portfolioA, setPortfolioA] = useState("");
  const [portfolioB, setPortfolioB] = useState("");
  const [snapshotA, setSnapshotA] = useState("");
  const [snapshotB, setSnapshotB] = useState("");
  const [snapshotBridge, setSnapshotBridge] = useState<any>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  // ── File mode state ──
  const [parsedA, setParsedA] = useState<any>(null);
  const [parsedB, setParsedB] = useState<any>(null);
  const [loadingA, setLoadingA] = useState(false);
  const [loadingB, setLoadingB] = useState(false);
  const [errorA, setErrorA] = useState<string | null>(null);
  const [errorB, setErrorB] = useState<string | null>(null);
  const [fileBridge, setFileBridge] = useState<any>(null);
  const [fileComparing, setFileComparing] = useState(false);
  const [fileCompareError, setFileCompareError] = useState<string | null>(null);

  const { data: portfolios = [] } = useQuery<any[]>({
    queryKey: ["/api/portfolios"],
    queryFn: () => api.getPortfolios(),
  });

  // Derive available categories from actual portfolio data
  const availableCategories = useMemo(() => {
    const types = new Set(portfolios.map((p: any) => p.type).filter(Boolean));
    return Array.from(types).sort((a, b) => {
      const order = ["DIRECT_EQUITY", "PMS", "MUTUAL_FUND", "FOREIGN_STOCKS", "DEBT_FUND", "PRIVATE_INVESTMENTS", "PRIVATE_EQUITY"];
      return (order.indexOf(a) ?? 99) - (order.indexOf(b) ?? 99);
    });
  }, [portfolios]);

  // Filtered portfolio list based on selected category
  const filteredPortfolios = useMemo(() =>
    selectedCategory === "all" ? portfolios : portfolios.filter((p: any) => p.type === selectedCategory),
    [portfolios, selectedCategory]
  );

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

  const currency = useMemo(() => {
    const p = portfolios.find((x: any) => x.id === portfolioA);
    return p?.currency || "INR";
  }, [portfolioA, portfolios]);

  // ── Clear / reset all state ──
  const clearSnapshots = () => {
    setPortfolioA(""); setPortfolioB(""); setSnapshotA(""); setSnapshotB("");
    setSnapshotBridge(null); setSnapshotError(null);
  };
  const clearFiles = () => {
    setParsedA(null); setParsedB(null); setFileBridge(null);
    setErrorA(null); setErrorB(null); setFileCompareError(null);
  };

  // ── Snapshot mode: run analysis ──
  const runSnapshotBridge = async () => {
    if (!snapshotA || !snapshotB) return;
    setSnapshotLoading(true);
    setSnapshotError(null);
    try {
      const r = await fetch(`/api/bridge?snapshotA=${snapshotA}&snapshotB=${snapshotB}`);
      const data = await r.json();
      if (!r.ok) throw new Error(data.message || "Failed");
      setSnapshotBridge(data);
    } catch (e: any) {
      setSnapshotError(e.message || "Analysis failed");
    } finally {
      setSnapshotLoading(false);
    }
  };

  // ── File mode: parse one file ──
  const parseFile = async (file: File, side: "A" | "B") => {
    const setLoading = side === "A" ? setLoadingA : setLoadingB;
    const setError = side === "A" ? setErrorA : setErrorB;
    const setParsed = side === "A" ? setParsedA : setParsedB;
    setLoading(true);
    setError(null);
    setFileBridge(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await fetch("/api/snapshots/upload", { method: "POST", body: fd });
      const data = await r.json();
      if (!r.ok) throw new Error(data.message || "Parse failed");
      if (!data.preview?.length) throw new Error("No holdings found in file");
      setParsed({ fileName: file.name, holdings: data.preview, holdingsCount: data.preview.length, asOfDate: data.asOfDate, errors: data.errors });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  // ── File mode: compare ──
  const runFileBridge = async () => {
    if (!parsedA || !parsedB) return;
    setFileComparing(true);
    setFileCompareError(null);
    try {
      const r = await fetch("/api/bridge/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          holdingsA: parsedA.holdings,
          holdingsB: parsedB.holdings,
          dateA: parsedA.asOfDate || parsedA.fileName,
          dateB: parsedB.asOfDate || parsedB.fileName,
          labelA: parsedA.fileName,
          labelB: parsedB.fileName,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.message || "Compare failed");
      setFileBridge(data);
    } catch (e: any) {
      setFileCompareError(e.message);
    } finally {
      setFileComparing(false);
    }
  };

  const activeBridge = mode === "snapshots" ? snapshotBridge : fileBridge;

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Portfolio Bridge Analysis</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Compare two portfolio snapshots to see purchases, exits, and valuation movements.
          </p>
        </div>
        {/* Mode toggle */}
        <div className="flex items-center rounded-lg border p-1 gap-1">
          <button
            onClick={() => setMode("snapshots")}
            className={cn("text-sm px-3 py-1.5 rounded-md transition-colors",
              mode === "snapshots" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
            data-testid="tab-snapshots"
          >
            Saved Snapshots
          </button>
          <button
            onClick={() => setMode("files")}
            className={cn("text-sm px-3 py-1.5 rounded-md transition-colors",
              mode === "files" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
            data-testid="tab-files"
          >
            Upload Files
          </button>
        </div>
      </div>

      {/* ── Saved Snapshots mode ── */}
      {mode === "snapshots" && (
        <Card>
          <CardContent className="pt-5 space-y-5">
            {/* Category filter */}
            <div className="flex items-center gap-3 pb-4 border-b">
              <p className="text-sm font-medium shrink-0">Filter by category:</p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => { setSelectedCategory("all"); setPortfolioA(""); setPortfolioB(""); setSnapshotA(""); setSnapshotB(""); }}
                  className={cn("text-xs px-3 py-1.5 rounded-full border transition-colors",
                    selectedCategory === "all" ? "bg-primary text-primary-foreground border-primary" : "text-muted-foreground border-border hover:border-primary/50")}
                  data-testid="cat-all"
                >
                  All
                </button>
                {availableCategories.map((type: string) => (
                  <button
                    key={type}
                    onClick={() => { setSelectedCategory(type); setPortfolioA(""); setPortfolioB(""); setSnapshotA(""); setSnapshotB(""); setSnapshotBridge(null); }}
                    className={cn("text-xs px-3 py-1.5 rounded-full border transition-colors",
                      selectedCategory === type ? "bg-primary text-primary-foreground border-primary" : "text-muted-foreground border-border hover:border-primary/50")}
                    data-testid={`cat-${type.toLowerCase()}`}
                  >
                    {TYPE_LABELS[type] ?? type}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <div className="size-6 rounded-full bg-indigo-500/20 flex items-center justify-center">
                    <span className="text-xs font-bold text-indigo-600">A</span>
                  </div>
                  <p className="font-medium text-sm">Earlier Snapshot (From)</p>
                </div>
                <Select value={portfolioA} onValueChange={v => { setPortfolioA(v); setSnapshotA(""); }}>
                  <SelectTrigger data-testid="select-portfolio-a"><SelectValue placeholder="Select portfolio…" /></SelectTrigger>
                  <SelectContent>{filteredPortfolios.map((p: any) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
                {portfolioA && (
                  <Select value={snapshotA} onValueChange={setSnapshotA} disabled={!snapshotsA.length}>
                    <SelectTrigger data-testid="select-snapshot-a">
                      <SelectValue placeholder={snapshotsA.length ? "Select date…" : "No snapshots found"} />
                    </SelectTrigger>
                    <SelectContent>{snapshotsA.map((s: any) => <SelectItem key={s.id} value={s.id}>{s.asOfDate}{s.sourceName ? ` · ${s.sourceName}` : ""}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </div>

              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <div className="size-6 rounded-full bg-emerald-500/20 flex items-center justify-center">
                    <span className="text-xs font-bold text-emerald-600">B</span>
                  </div>
                  <p className="font-medium text-sm">Later Snapshot (To)</p>
                </div>
                <Select value={portfolioB} onValueChange={v => { setPortfolioB(v); setSnapshotB(""); }}>
                  <SelectTrigger data-testid="select-portfolio-b"><SelectValue placeholder="Select portfolio…" /></SelectTrigger>
                  <SelectContent>{filteredPortfolios.map((p: any) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
                {portfolioB && (
                  <Select value={snapshotB} onValueChange={setSnapshotB} disabled={!snapshotsB.length}>
                    <SelectTrigger data-testid="select-snapshot-b">
                      <SelectValue placeholder={snapshotsB.length ? "Select date…" : "No snapshots found"} />
                    </SelectTrigger>
                    <SelectContent>{snapshotsB.map((s: any) => <SelectItem key={s.id} value={s.id}>{s.asOfDate}{s.sourceName ? ` · ${s.sourceName}` : ""}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 flex-wrap">
              {snapshotError && <p className="text-sm text-red-500">{snapshotError}</p>}
              <div className="flex items-center gap-2 ml-auto">
                {(portfolioA || portfolioB || snapshotBridge) && (
                  <Button
                    variant="ghost"
                    onClick={clearSnapshots}
                    data-testid="button-clear-snapshots"
                    className="gap-2 text-muted-foreground"
                  >
                    <X className="size-4" />
                    Clear
                  </Button>
                )}
                <Button
                  onClick={runSnapshotBridge}
                  disabled={!snapshotA || !snapshotB || snapshotA === snapshotB || snapshotLoading}
                  data-testid="button-run-bridge"
                  className="gap-2"
                >
                  {snapshotLoading ? <RefreshCw className="size-4 animate-spin" /> : <BarChart2 className="size-4" />}
                  Run Bridge Analysis
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Upload Files mode ── */}
      {mode === "files" && (
        <Card>
          <CardContent className="pt-5 space-y-5">
            <p className="text-sm text-muted-foreground">
              Upload your portfolio exports directly — no need to save them first. Supports Excel (.xlsx), screenshots (.png/.jpg), and PDFs.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <FileUploadZone
                label="Earlier Portfolio (From)"
                badge="A"
                parsed={parsedA}
                loading={loadingA}
                error={errorA}
                onFile={f => parseFile(f, "A")}
                onClear={() => { setParsedA(null); setFileBridge(null); }}
              />
              <FileUploadZone
                label="Later Portfolio (To)"
                badge="B"
                parsed={parsedB}
                loading={loadingB}
                error={errorB}
                onFile={f => parseFile(f, "B")}
                onClear={() => { setParsedB(null); setFileBridge(null); }}
              />
            </div>

            {(parsedA || parsedB) && (
              <div className="flex items-center justify-between gap-3 pt-2 border-t flex-wrap">
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  {parsedA && parsedB ? (
                    <>
                      <CheckCircle2 className="size-4 text-emerald-500 shrink-0" />
                      <span>Both files parsed — {parsedA.holdingsCount} and {parsedB.holdingsCount} holdings ready to compare</span>
                    </>
                  ) : (
                    <span>{parsedA ? `File A loaded (${parsedA.holdingsCount} holdings)` : `File B loaded (${parsedB?.holdingsCount} holdings)`} — upload the other file to compare</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    onClick={clearFiles}
                    data-testid="button-clear-files"
                    className="gap-2 text-muted-foreground"
                  >
                    <X className="size-4" />
                    Clear All
                  </Button>
                  {parsedA && parsedB && (
                    <Button
                      onClick={runFileBridge}
                      disabled={fileComparing}
                      data-testid="button-compare-files"
                      className="gap-2"
                    >
                      {fileComparing ? <RefreshCw className="size-4 animate-spin" /> : <BarChart2 className="size-4" />}
                      Compare Now
                    </Button>
                  )}
                </div>
              </div>
            )}
            {fileCompareError && <p className="text-sm text-red-500">{fileCompareError}</p>}
          </CardContent>
        </Card>
      )}

      {/* Results */}
      {activeBridge && <BridgeResults bridge={activeBridge} currency={currency} />}

      {!activeBridge && (
        <div className="flex flex-col items-center justify-center py-20 text-center text-muted-foreground space-y-2">
          <BarChart2 className="size-10 opacity-30" />
          <p className="text-sm">
            {mode === "snapshots"
              ? <>Select two snapshots and click <strong>Run Bridge Analysis</strong> to see what changed.</>
              : <>Upload two portfolio files and click <strong>Compare Now</strong> to see what changed.</>
            }
          </p>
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
