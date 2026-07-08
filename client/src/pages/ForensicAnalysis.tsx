import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  Legend, ResponsiveContainer,
} from "recharts";
import {
  Search, AlertTriangle, CheckCircle2, Info, ShieldAlert, ShieldCheck,
  TrendingUp, TrendingDown, Zap, ChevronRight, ChevronDown,
} from "lucide-react";
import { useLocation } from "wouter";

// ─── Types (mirrors ForensicReport from server) ───────────────────────────────
interface ForensicReport {
  ticker: string;
  companyName: string | null;
  status: 'ok' | 'error';
  error?: string;
  years: string[];
  financials: {
    sales: (number|null)[]; ebitda: (number|null)[]; depreciation: (number|null)[];
    interest: (number|null)[]; otherIncome: (number|null)[]; pat: (number|null)[];
    opm: (number|null)[]; eps: (number|null)[];
  };
  balanceSheet: {
    shareCapital: (number|null)[]; reserves: (number|null)[]; equity: (number|null)[];
    borrowings: (number|null)[]; totalLiabilities: (number|null)[]; fixedAssets: (number|null)[];
    cwip: (number|null)[]; investments: (number|null)[]; debtors: (number|null)[];
    inventory: (number|null)[]; cash: (number|null)[]; totalAssets: (number|null)[];
  };
  cashFlows: {
    cfo: (number|null)[]; cfi: (number|null)[]; cff: (number|null)[];
    capex: (number|null)[]; fcf: (number|null)[];
  };
  metrics: {
    cashConversionRatio: (number|null)[]; accrualRatio: (number|null)[];
    receivablesDays: (number|null)[]; inventoryDays: (number|null)[];
    daysPayable: (number|null)[]; cashConversionCycle: (number|null)[];
    debtToEquity: (number|null)[]; fcfMargin: (number|null)[];
    fcfYield: number|null; otherIncomeAsPctPAT: (number|null)[];
    revenueGrowthYoY: (number|null)[]; patGrowthYoY: (number|null)[];
    cfoGrowthYoY: (number|null)[];
  };
  beneish: {
    score: number|null;
    verdict: 'clean'|'gray'|'manipulator'|'insufficient-data';
    factors: {
      dsri: number|null; gmi: number|null; aqi: number|null; sgi: number|null;
      depi: number|null; sgai: number|null; tata: number|null; lvgi: number|null;
    };
  };
  redFlags: Array<{ category: string; flag: string; severity: 'high'|'medium'|'low'; detail: string }>;
  currentMarketCap: number|null;
}

// ─── Formatters ───────────────────────────────────────────────────────────────
const fmtCr = (v: number|null|undefined, dp = 2) =>
  v == null ? '—' : `₹${v < 0 ? '-' : ''}${Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp })} Cr`;
const fmtX  = (v: number|null|undefined, dp = 2) => v == null ? '—' : `${v.toFixed(dp)}×`;
const fmtPct = (v: number|null|undefined, dp = 1) => v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(dp)}%`;
const fmtDays = (v: number|null|undefined) => v == null ? '—' : `${Math.round(v)}d`;
const shortYear = (y: string) => y.replace('Mar ', 'FY').replace(/^20/, '');

// ─── Beneish verdict UI ───────────────────────────────────────────────────────
const beneishConfig = {
  clean:               { label: 'Likely Clean',          color: 'text-emerald-500', bg: 'bg-emerald-500/10', icon: ShieldCheck },
  gray:                { label: 'Gray Zone',              color: 'text-amber-400',   bg: 'bg-amber-400/10',   icon: ShieldAlert },
  manipulator:         { label: 'Potential Manipulation', color: 'text-red-500',     bg: 'bg-red-500/10',     icon: ShieldAlert },
  'insufficient-data': { label: 'Insufficient Data',      color: 'text-muted-foreground', bg: 'bg-muted/30', icon: Info },
};

// ─── Row color helpers ────────────────────────────────────────────────────────
const ccrColor = (v: number|null) => v == null ? '' : v >= 0.8 ? 'text-emerald-500' : v >= 0.6 ? 'text-amber-400' : 'text-red-400';
const fcfColor = (v: number|null) => v == null ? '' : v >= 0 ? 'text-emerald-500' : 'text-red-400';
const deColor  = (v: number|null) => v == null ? '' : v <= 1  ? 'text-emerald-500' : v <= 2 ? 'text-amber-400' : 'text-red-400';

const EXAMPLES = ["RELIANCE", "INFY", "TCS", "HDFCBANK", "BAJFINANCE", "TITAN", "ASIANPAINT", "PIDILITIND", "NESTLEIND"];

// ─── Search dropdown ──────────────────────────────────────────────────────────
function TickerSearch({ value, onChange, onSelect }: {
  value: string;
  onChange: (v: string) => void;
  onSelect: (ticker: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Primary: Screener.in search (returns all Indian companies by name)
  const { data: screenerResults = [] } = useQuery<{ slug: string; name: string }[]>({
    queryKey: ['forensic-screener-search', value],
    queryFn: async () => {
      const r = await fetch(`/api/forecast/search?q=${encodeURIComponent(value)}`);
      if (!r.ok) return [];
      return r.json();
    },
    enabled: value.trim().length >= 2,
    staleTime: 60_000,
  });

  const handleChange = useCallback((v: string) => {
    onChange(v);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setOpen(v.trim().length >= 2), 380);
  }, [onChange]);

  const handleSelect = (slug: string) => {
    onChange(slug);
    setOpen(false);
    onSelect(slug);
  };

  return (
    <div className="relative w-full max-w-sm">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          value={value}
          onChange={e => handleChange(e.target.value)}
          onFocus={() => value.length >= 2 && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={e => { if (e.key === 'Enter' && value.trim()) { setOpen(false); onSelect(value.trim()); } }}
          placeholder="Ticker or company name…"
          className="pl-9 font-mono"
          data-testid="forensic-ticker-input"
        />
      </div>
      {open && screenerResults.length > 0 && (
        <div className="absolute z-50 mt-1 w-full max-w-sm rounded-lg border border-border bg-popover shadow-xl overflow-hidden">
          <div className="px-3 py-1.5 bg-muted/50 border-b border-border">
            <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Select company</span>
          </div>
          {screenerResults.slice(0, 10).map((r) => (
            <button key={r.slug} onMouseDown={() => handleSelect(r.slug)}
              className="w-full text-left px-3 py-2.5 text-sm hover:bg-accent transition-colors flex items-center justify-between gap-3 border-b border-border/30 last:border-0">
              <span className="font-medium text-foreground truncate">{r.name}</span>
              <span className="font-mono text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded shrink-0">{r.slug}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Metric table row ─────────────────────────────────────────────────────────
function MetricRow({ label, values, years, fmt, colorFn, tooltip }:
  { label: string; values: (number|null)[]; years: string[]; fmt: (v: number|null) => string; colorFn?: (v: number|null) => string; tooltip?: string }) {
  return (
    <tr className="border-b last:border-0 hover:bg-muted/20 transition-colors">
      <td className="px-3 py-2 text-muted-foreground text-xs whitespace-nowrap" title={tooltip}>{label}</td>
      {values.map((v, i) => {
        const isTTM = years[i] === 'TTM';
        return (
          <td key={i} className={`px-3 py-2 text-right font-mono text-xs font-semibold
            ${isTTM ? 'bg-violet-500/5 border-l border-violet-500/20' : ''}
            ${colorFn ? colorFn(v) : ''}`}>
            {fmt(v)}
          </td>
        );
      })}
    </tr>
  );
}

// ─── Collapsible raw statements ───────────────────────────────────────────────
function CollapsibleTable({ title, rows, years }:
  { title: string; rows: Array<{ label: string; values: (number|null)[]; fmt?: (v: number|null) => string }>; years: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border rounded-md overflow-hidden">
      <button onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-4 py-3 bg-muted/30 hover:bg-muted/50 text-sm font-medium">
        {title}
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      </button>
      {open && (
        <div className="overflow-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b bg-muted/20">
                <th className="text-left px-3 py-2 text-muted-foreground font-medium">Line Item</th>
                {years.map(y => (
                  <th key={y} className={`text-right px-3 py-2 font-medium
                    ${y === 'TTM' ? 'text-violet-400 bg-violet-500/5 border-l border-violet-500/20' : 'text-muted-foreground'}`}>
                    {shortYear(y)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.label} className="border-b last:border-0 hover:bg-muted/10">
                  <td className="px-3 py-2 text-muted-foreground">{r.label}</td>
                  {r.values.map((v, i) => (
                    <td key={i} className={`px-3 py-2 text-right font-mono
                      ${years[i] === 'TTM' ? 'bg-violet-500/5 border-l border-violet-500/20' : ''}`}>
                      {(r.fmt ?? fmtCr)(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────
export default function ForensicAnalysis() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [ticker, setTicker] = useState('');
  const [activeTicker, setActiveTicker] = useState('');

  const { data: report, isLoading, isError, error } = useQuery<ForensicReport>({
    queryKey: ['forensic', activeTicker],
    queryFn: () => api.getForensicData(activeTicker),
    enabled: !!activeTicker,
    staleTime: 30 * 60 * 1000,
    retry: 0,
  });

  const handleSearch = (t: string) => {
    const clean = t.trim().toUpperCase().replace(/\.(NS|BO)$/i, '');
    if (!clean) return;
    setTicker(clean);
    // If same ticker, force invalidate cache so we get a fresh fetch
    if (clean === activeTicker) {
      queryClient.invalidateQueries({ queryKey: ['forensic', clean] });
    } else {
      setActiveTicker(clean);
    }
  };

  const handleRetry = () => {
    if (!activeTicker) return;
    queryClient.invalidateQueries({ queryKey: ['forensic', activeTicker] });
  };

  // ── Chart data ─────────────────────────────────────────────────────────────
  const cashQualityChart = useMemo(() => {
    if (!report) return [];
    return report.years.map((y, i) => ({
      year: shortYear(y),
      PAT: report.financials.pat[i],
      CFO: report.cashFlows.cfo[i],
      FCF: report.cashFlows.fcf[i],
    }));
  }, [report]);

  const workingCapChart = useMemo(() => {
    if (!report) return [];
    return report.years.map((y, i) => ({
      year: shortYear(y),
      'Receivables Days':   report.metrics.receivablesDays[i],
      'Inventory Days':     report.metrics.inventoryDays[i],
      'Days Payable':       report.metrics.daysPayable[i],
      'Cash Conv. Cycle':   report.metrics.cashConversionCycle[i],
    }));
  }, [report]);

  const highFlags = report?.redFlags.filter(f => f.severity === 'high') ?? [];
  const medFlags  = report?.redFlags.filter(f => f.severity === 'medium') ?? [];
  const allClear  = report?.redFlags.length === 0;

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Forensic Accounting</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Are the profits real? Analyse P&amp;L, Balance Sheet, and Cash Flows for earnings quality and manipulation signals.
        </p>
        <p className="text-xs text-muted-foreground/60 mt-1">
          <span className="font-medium text-muted-foreground/80">Source:</span> Financial statements (P&amp;L, Balance Sheet, Cash Flow) from <span className="font-medium">Screener.in</span> — sourced from BSE/NSE filings. Beneish M-Score, accrual ratios, and FCF are computed by this application from the reported figures.
        </p>
      </div>

      {/* Search */}
      <Card>
        <CardContent className="pt-5 pb-4">
          <div className="flex flex-wrap gap-3 items-center">
            <TickerSearch
              value={ticker}
              onChange={setTicker}
              onSelect={handleSearch}
            />
            <Button
              onClick={() => handleSearch(ticker)}
              disabled={isLoading || !ticker.trim()}
              data-testid="forensic-run-btn"
            >
              {isLoading ? 'Analysing…' : 'Run Analysis'}
            </Button>
            {activeTicker && (
              <span className="text-xs text-muted-foreground font-mono">Analysing: {activeTicker}</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2 mt-3">
            {EXAMPLES.map(e => (
              <button key={e} onClick={() => handleSearch(e)}
                className="text-xs font-mono px-2 py-1 rounded bg-muted hover:bg-muted/70 text-muted-foreground hover:text-foreground transition-colors">
                {e}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Loading */}
      {isLoading && (
        <div className="space-y-4">
          {[1,2,3].map(i => <Skeleton key={i} className="h-40 w-full rounded-xl" />)}
        </div>
      )}

      {/* Error */}
      {isError && (
        <Card className="border-destructive/40">
          <CardContent className="pt-6">
            <div className="flex gap-3 items-start">
              <AlertTriangle className="h-5 w-5 mt-0.5 shrink-0 text-destructive" />
              <div className="flex-1">
                <p className="font-semibold text-destructive">Analysis failed</p>
                <p className="text-sm mt-1 text-muted-foreground">{(error as any)?.message ?? 'Could not fetch data from Screener. Check the ticker and try again.'}</p>
                <Button size="sm" variant="outline" className="mt-3" onClick={handleRetry} data-testid="button-forensic-retry">
                  Retry
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {report && report.status === 'ok' && (
        <>
          {/* ── Company header ───────────────────────────────────────────── */}
          <div className="flex flex-wrap items-start gap-4 justify-between">
            <div>
              <h2 className="text-xl font-bold">{report.companyName ?? report.ticker}</h2>
              <div className="flex flex-wrap gap-2 mt-2">
                <Badge variant="outline" className="font-mono">{report.ticker}</Badge>
                {report.currentMarketCap && (
                  <Badge variant="secondary">Market Cap: ₹{report.currentMarketCap.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr</Badge>
                )}
                <Badge variant="outline">{report.years.length} years of data</Badge>
              </div>
            </div>
            <button
              onClick={() => navigate(`/forecast?ticker=${report.ticker}`)}
              className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1 mt-1">
              View Price Forecast <ChevronRight className="h-3 w-3" />
            </button>
          </div>

          {/* ── Beneish M-Score & red flags summary ─────────────────────── */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Beneish card */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm text-muted-foreground font-medium flex items-center gap-2">
                  <Zap className="h-4 w-4" /> Beneish M-Score (Manipulation Detector)
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(() => {
                  const cfg = beneishConfig[report.beneish.verdict];
                  const Icon = cfg.icon;
                  return (
                    <div className={`flex items-start gap-3 rounded-lg p-3 ${cfg.bg}`}>
                      <Icon className={`h-6 w-6 mt-0.5 shrink-0 ${cfg.color}`} />
                      <div>
                        <div className={`font-bold text-lg ${cfg.color}`}>
                          {report.beneish.score != null ? report.beneish.score.toFixed(2) : '—'}
                          <span className="text-sm ml-2 font-normal">{cfg.label}</span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                          {report.beneish.verdict === 'clean' && 'Score below −2.22 → low probability of manipulation.'}
                          {report.beneish.verdict === 'gray'  && 'Score between −2.22 and −1.78 → inconclusive; review further.'}
                          {report.beneish.verdict === 'manipulator' && 'Score above −1.78 → statistically elevated manipulation risk.'}
                          {report.beneish.verdict === 'insufficient-data' && 'Insufficient financial data to compute a reliable score.'}
                        </p>
                      </div>
                    </div>
                  );
                })()}
                {/* Factor breakdown */}
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mt-1">
                  {([
                    ['DSRI', report.beneish.factors.dsri, 'Days Sales Receivable Index (>1 = rising receivables)'],
                    ['GMI',  report.beneish.factors.gmi,  'Gross Margin Index (>1 = margin declining)'],
                    ['AQI',  report.beneish.factors.aqi,  'Asset Quality Index (>1 = more intangibles/soft assets)'],
                    ['SGI',  report.beneish.factors.sgi,  'Sales Growth Index'],
                    ['DEPI', report.beneish.factors.depi, 'Depreciation Index (>1 = slowing depreciation rate)'],
                    ['TATA', report.beneish.factors.tata, 'Total Accruals to Assets (higher = more accrual, less cash)'],
                    ['LVGI', report.beneish.factors.lvgi, 'Leverage Index (>1 = rising debt)'],
                    ['SGAI', report.beneish.factors.sgai, 'SG&A Index (often N/A for Indian companies)'],
                  ] as [string, number|null, string][]).map(([label, val, tip]) => (
                    <div key={label} className="flex justify-between items-center py-0.5" title={tip}>
                      <span className="text-muted-foreground">{label}</span>
                      <span className={`font-mono font-semibold ${val != null && val > 1.2 ? 'text-amber-400' : 'text-foreground'}`}>
                        {val != null ? val.toFixed(3) : 'N/A'}
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Red flags card */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm text-muted-foreground font-medium flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4" /> Red Flags
                </CardTitle>
              </CardHeader>
              <CardContent>
                {allClear ? (
                  <div className="flex items-center gap-2 text-emerald-500">
                    <CheckCircle2 className="h-5 w-5" />
                    <span className="font-medium">No significant red flags detected</span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {report.redFlags.map((f, i) => (
                      <div key={i} className={`rounded-md px-3 py-2 text-xs flex items-start gap-2 ${
                        f.severity === 'high'   ? 'bg-red-500/10 border border-red-500/20' :
                        f.severity === 'medium' ? 'bg-amber-400/10 border border-amber-400/20' :
                                                  'bg-muted/30 border border-muted/50'
                      }`}>
                        <AlertTriangle className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${
                          f.severity === 'high' ? 'text-red-400' : f.severity === 'medium' ? 'text-amber-400' : 'text-muted-foreground'
                        }`} />
                        <div>
                          <span className="font-semibold">{f.category}: {f.flag}</span>
                          <p className="text-muted-foreground mt-0.5">{f.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* ── CFO / PAT / FCF chart ─────────────────────────────────────── */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground font-medium">
                PAT vs Operating Cash Flow vs Free Cash Flow (₹ Cr)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={240}>
                <ComposedChart data={cashQualityChart} margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.5} />
                  <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={v => `₹${(v/1000).toFixed(0)}k`} />
                  <Tooltip formatter={(v: any) => fmtCr(v)} />
                  <Legend iconType="circle" iconSize={8} />
                  <Bar dataKey="PAT" fill="#6366f1" name="Net Profit" radius={[2,2,0,0]} />
                  <Line dataKey="CFO" stroke="#10b981" strokeWidth={2} name="Oper. CF" dot={{ r: 3 }} />
                  <Line dataKey="FCF" stroke="#f59e0b" strokeWidth={2} name="Free CF" dot={{ r: 3 }} strokeDasharray="4 2" />
                </ComposedChart>
              </ResponsiveContainer>
              <p className="text-[10px] text-muted-foreground mt-2">
                CFO should track PAT over time. Persistent divergence (PAT &gt; CFO) = accrual earnings risk.
              </p>
            </CardContent>
          </Card>

          {/* ── Key metrics table ─────────────────────────────────────────── */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground font-medium">Forensic Metrics Summary</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b bg-muted/30">
                      <th className="text-left px-3 py-2 text-muted-foreground font-medium">Metric</th>
                      {report.years.map(y => (
                        <th key={y} className={`text-right px-3 py-2 font-medium
                          ${y === 'TTM' ? 'text-violet-400 bg-violet-500/5 border-l border-violet-500/20' : 'text-muted-foreground'}`}>
                          {shortYear(y)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <MetricRow label="Cash Conversion (CFO/PAT)" values={report.metrics.cashConversionRatio} years={report.years}
                      fmt={v => v == null ? '—' : v.toFixed(2) + '×'} colorFn={ccrColor}
                      tooltip="Operating Cash Flow ÷ Net Profit. Should stay above 0.8." />
                    <MetricRow label="FCF Margin %" values={report.metrics.fcfMargin} years={report.years}
                      fmt={v => v == null ? '—' : v.toFixed(1) + '%'} colorFn={fcfColor}
                      tooltip="Free Cash Flow as % of Revenue." />
                    <MetricRow label="Accrual Ratio" values={report.metrics.accrualRatio} years={report.years}
                      fmt={v => v == null ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(1) + '%'}
                      colorFn={v => v == null ? '' : Math.abs(v) < 0.05 ? 'text-emerald-500' : Math.abs(v) < 0.10 ? 'text-amber-400' : 'text-red-400'}
                      tooltip="(Net Profit - CFO) / Avg Total Assets. Closer to 0 = cash-backed earnings." />
                    <MetricRow label="Receivables Days" values={report.metrics.receivablesDays} years={report.years}
                      fmt={fmtDays}
                      colorFn={v => v == null ? '' : v < 60 ? 'text-emerald-500' : v < 90 ? 'text-amber-400' : 'text-red-400'}
                      tooltip="Debtor days from Screener ratios. Rising trend = collections slowing." />
                    <MetricRow label="Inventory Days" values={report.metrics.inventoryDays} years={report.years}
                      fmt={fmtDays}
                      colorFn={v => v == null ? '' : v < 60 ? 'text-emerald-500' : v < 90 ? 'text-amber-400' : 'text-red-400'}
                      tooltip="Inventory days from Screener ratios. Rising trend = possible demand slowdown." />
                    <MetricRow label="Days Payable" values={report.metrics.daysPayable} years={report.years}
                      fmt={fmtDays}
                      colorFn={v => v == null ? '' : v > 30 ? 'text-emerald-500' : 'text-amber-400'}
                      tooltip="How long the company takes to pay its suppliers. Higher = better cash management." />
                    <MetricRow label="Cash Conv. Cycle" values={report.metrics.cashConversionCycle} years={report.years}
                      fmt={fmtDays}
                      colorFn={v => v == null ? '' : v < 30 ? 'text-emerald-500' : v < 60 ? 'text-amber-400' : 'text-red-400'}
                      tooltip="Receivable Days + Inventory Days − Payable Days. Lower (or negative) = excellent working capital efficiency." />
                    <MetricRow label="Debt-to-Equity" values={report.metrics.debtToEquity} years={report.years}
                      fmt={v => v == null ? '—' : v.toFixed(2) + '×'} colorFn={deColor}
                      tooltip="Borrowings ÷ (Share Capital + Reserves)." />
                    <MetricRow label="Other Income / PAT %" values={report.metrics.otherIncomeAsPctPAT} years={report.years}
                      fmt={v => v == null ? '—' : v.toFixed(1) + '%'}
                      colorFn={v => v == null ? '' : v < 15 ? 'text-emerald-500' : v < 30 ? 'text-amber-400' : 'text-red-400'}
                      tooltip="High other income masks weak core operations." />
                    <MetricRow label="Revenue Growth YoY" values={report.metrics.revenueGrowthYoY} years={report.years}
                      fmt={v => v == null ? '—' : (v*100).toFixed(1) + '%'}
                      colorFn={v => v == null ? '' : v > 0 ? 'text-emerald-500' : 'text-red-400'} />
                    <MetricRow label="PAT Growth YoY" values={report.metrics.patGrowthYoY} years={report.years}
                      fmt={v => v == null ? '—' : (v*100).toFixed(1) + '%'}
                      colorFn={v => v == null ? '' : v > 0 ? 'text-emerald-500' : 'text-red-400'} />
                    <MetricRow label="CFO Growth YoY" values={report.metrics.cfoGrowthYoY} years={report.years}
                      fmt={v => v == null ? '—' : (v*100).toFixed(1) + '%'}
                      colorFn={v => v == null ? '' : v > 0 ? 'text-emerald-500' : 'text-red-400'} />
                  </tbody>
                </table>
              </div>
              {report.metrics.fcfYield != null && (
                <div className="px-3 pb-3 pt-2">
                  <span className="text-xs text-muted-foreground">FCF Yield (latest year): </span>
                  <span className={`text-xs font-mono font-semibold ${fcfColor(report.metrics.fcfYield)}`}>
                    {report.metrics.fcfYield.toFixed(2)}%
                  </span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ── Working capital chart ─────────────────────────────────────── */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground font-medium">Working Capital Efficiency (Days)</CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={200}>
                <ComposedChart data={workingCapChart} margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.5} />
                  <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} unit="d" />
                  <Tooltip formatter={(v: any) => `${Math.round(v)} days`} />
                  <Legend iconType="circle" iconSize={8} />
                  <Line dataKey="Receivables Days" stroke="#f59e0b" strokeWidth={2} dot={{ r: 3 }} />
                  <Line dataKey="Inventory Days" stroke="#6366f1" strokeWidth={2} dot={{ r: 3 }} />
                  <Line dataKey="Days Payable" stroke="#22c55e" strokeWidth={2} dot={{ r: 3 }} strokeDasharray="4 2" />
                  <Line dataKey="Cash Conv. Cycle" stroke="#f43f5e" strokeWidth={2} dot={{ r: 3 }} />
                </ComposedChart>
              </ResponsiveContainer>
              <p className="text-[10px] text-muted-foreground mt-2">
                Cash Conversion Cycle = Receivable Days + Inventory Days − Payable Days. Lower (or negative) is better.
              </p>
            </CardContent>
          </Card>

          {/* ── Raw financial statements (collapsible) ───────────────────── */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Raw Financial Statements</h3>
            <CollapsibleTable title="Profit & Loss (₹ Cr)" years={report.years} rows={[
              { label: 'Revenue',           values: report.financials.sales },
              { label: 'EBITDA',            values: report.financials.ebitda },
              { label: 'OPM %',             values: report.financials.opm, fmt: v => v == null ? '—' : v.toFixed(1) + '%' },
              { label: 'Depreciation',      values: report.financials.depreciation },
              { label: 'Interest',          values: report.financials.interest },
              { label: 'Other Income',      values: report.financials.otherIncome },
              { label: 'Net Profit (PAT)',  values: report.financials.pat },
              { label: 'EPS (₹)',           values: report.financials.eps, fmt: v => v == null ? '—' : `₹${v.toFixed(2)}` },
            ]} />
            <CollapsibleTable title="Balance Sheet (₹ Cr)" years={report.years} rows={[
              { label: 'Equity (Book)',     values: report.balanceSheet.equity },
              { label: 'Borrowings',        values: report.balanceSheet.borrowings },
              { label: 'Total Liabilities', values: report.balanceSheet.totalLiabilities },
              { label: 'Fixed Assets',      values: report.balanceSheet.fixedAssets },
              { label: 'CWIP',              values: report.balanceSheet.cwip },
              { label: 'Investments',       values: report.balanceSheet.investments },
              { label: 'Trade Receivables', values: report.balanceSheet.debtors },
              { label: 'Inventory',         values: report.balanceSheet.inventory },
              { label: 'Cash & Equiv.',     values: report.balanceSheet.cash },
              { label: 'Total Assets',      values: report.balanceSheet.totalAssets },
            ]} />
            <CollapsibleTable title="Cash Flow Statement (₹ Cr)" years={report.years} rows={[
              { label: 'Operating Cash Flow (CFO)', values: report.cashFlows.cfo },
              { label: 'Investing Cash Flow (CFI)', values: report.cashFlows.cfi },
              { label: 'Financing Cash Flow (CFF)', values: report.cashFlows.cff },
              { label: 'CapEx (outflow)',            values: report.cashFlows.capex },
              { label: 'Free Cash Flow (FCF)',       values: report.cashFlows.fcf },
            ]} />
          </div>

          {/* ── Methodology note ─────────────────────────────────────────── */}
          <Card className="bg-muted/20">
            <CardContent className="pt-4 pb-4">
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                <strong>Data source:</strong> Screener.in (consolidated financials preferred). &nbsp;
                <strong>Beneish M-Score:</strong> 7-factor model (SGAI excluded for Indian companies where SG&A is not separately disclosed). Computed on the most recent two full financial years. Thresholds: M &gt; −1.78 = likely manipulator; −2.22 to −1.78 = gray zone; M &lt; −2.22 = likely clean. &nbsp;
                <strong>Cash Conversion:</strong> CFO ÷ PAT &lt; 0.8 flags potential accrual earnings. &nbsp;
                <strong>COGS approximation:</strong> Revenue × (1 − OPM%) where direct COGS line is unavailable. &nbsp;
                All data cached for 1 hour.
              </p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
