import { useState, useMemo, useEffect, useRef, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { classifyFinancialSector, sectorModelLabel } from "@/lib/sectorClassification";
import { AiForecastPanel } from "@/components/AiForecastPanel";
import {
  forecastEPSValue, forecastBookValue, combineFinancialValuation,
  getNBFCScenarioDefaults, getBankScenarioDefaults, getJustifiedPBRange,
  getNBFCRiskFlags, getBankRiskFlags,
} from "@/lib/financialForecast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  Legend, ReferenceLine, Cell, ResponsiveContainer, BarChart,
  AreaChart, Area,
} from "recharts";
import {
  TrendingUp, TrendingDown, Search, AlertTriangle, CheckCircle2,
  Info, Zap, BarChart3, Target, ChevronRight, IndianRupee, RefreshCw,
  Pencil, X, Calculator, Building2, FileText, Sparkles, Presentation,
  Video, Phone, ExternalLink, Loader2, Upload, Users, ShieldCheck, ShieldAlert, ShieldX,
} from "lucide-react";

const EXAMPLES_INDIA = ["RELIANCE", "INFY", "TCS", "HDFCBANK", "BAJFINANCE"];
const EXAMPLES_FOREIGN = ["AAPL", "MSFT", "005930.KS", "0700.HK", "TSMC34.SA"];
const EXAMPLES = [...EXAMPLES_INDIA, ...EXAMPLES_FOREIGN];

function fmt(n: number | null | undefined, dec = 0): string {
  if (n == null) return "—";
  return n.toLocaleString("en-IN", { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
function fmtPct(n: number | null | undefined, dec = 2): string {
  if (n == null) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(dec)}%`;
}
// Guard against NaN/Infinity leaking into the UI (fmt only handles null/undefined).
function nz(n: number | null | undefined): number | null {
  return typeof n === "number" && isFinite(n) ? n : null;
}
// Exchange-hosted PDFs (BSE/NSE) are fetched through our proxy and shown in an
// in-app viewer; other hosts (e.g. tcs.com) are opened directly in a new tab.
// Kept in lockstep with the server's ALLOWED_HOSTS in server/exchange-pdf.ts
// (apex + www only) so the proxy never 400s a URL the UI routed to the viewer.
const EXCHANGE_PDF_HOSTS = new Set(["www.bseindia.com", "bseindia.com", "www.nseindia.com", "nseindia.com"]);
function isExchangePdf(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol === "https:" && EXCHANGE_PDF_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

// Lightweight markdown renderer for AI-generated concall summaries (headings,
// bullets, bold). Avoids pulling in a full markdown dependency.
function renderInline(text: string, keyBase: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
    p.startsWith("**") && p.endsWith("**")
      ? <strong key={`${keyBase}-${i}`} className="font-semibold text-foreground">{p.slice(2, -2)}</strong>
      : <span key={`${keyBase}-${i}`}>{p}</span>
  );
}
function MiniMarkdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = (key: string) => {
    if (list.length) {
      const items = list;
      blocks.push(
        <ul key={`ul-${key}`} className="list-disc pl-5 space-y-1 my-1.5">
          {items.map((li, i) => <li key={i} className="text-sm text-foreground/90 leading-relaxed">{renderInline(li, `${key}-${i}`)}</li>)}
        </ul>
      );
      list = [];
    }
  };
  lines.forEach((raw, idx) => {
    const line = raw.trimEnd();
    if (/^#{1,6}\s/.test(line)) {
      flush(`${idx}`);
      blocks.push(
        <h4 key={`h-${idx}`} className="text-sm font-semibold mt-4 first:mt-0 mb-1 text-foreground flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-primary shrink-0" />
          {line.replace(/^#{1,6}\s/, "")}
        </h4>
      );
    } else if (/^[-*]\s/.test(line)) {
      list.push(line.replace(/^[-*]\s/, ""));
    } else if (line.trim() === "") {
      flush(`${idx}`);
    } else {
      flush(`${idx}`);
      blocks.push(<p key={`p-${idx}`} className="text-sm text-foreground/90 leading-relaxed my-1">{renderInline(line, `${idx}`)}</p>);
    }
  });
  flush("end");
  return <div data-testid="text-concall-summary-body">{blocks}</div>;
}
// Market cap arrives in absolute currency units. India → ₹ Cr / L Cr; others → M/B/T.
function fmtMarketCap(mc: number | null | undefined, cSym: string, isIndian: boolean): string {
  const v = nz(mc);
  if (v == null || v <= 0) return "—";
  if (isIndian) {
    const cr = v / 1e7; // 1 crore = 1e7
    if (cr >= 1e5) return `${cSym}${(cr / 1e5).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L Cr`;
    return `${cSym}${cr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;
  }
  if (v >= 1e12) return `${cSym}${(v / 1e12).toFixed(0)}T`;
  if (v >= 1e9) return `${cSym}${(v / 1e9).toFixed(0)}B`;
  if (v >= 1e6) return `${cSym}${(v / 1e6).toFixed(0)}M`;
  return `${cSym}${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}
function formatYear(y: string): string {
  // Screener format: "Mar 2023" → "FY23"
  const m1 = y.match(/(\w+)\s+(\d{4})/);
  if (m1) return `FY${m1[2].slice(2)}`;
  // Yahoo Finance format: "FY 2023" → "FY23"
  const m2 = y.match(/FY\s*(\d{4})/);
  if (m2) return `FY${m2[1].slice(2)}`;
  return y;
}

function fmtRevAxis(v: number, isIndian: boolean): string {
  if (isIndian) {
    if (Math.abs(v) >= 100000) return `${(v / 100000).toFixed(2)}L`;
    return `${(v / 1000).toFixed(0)}k`;
  }
  if (Math.abs(v) >= 1e12) return `${(v / 1e12).toFixed(0)}T`;
  if (Math.abs(v) >= 1e9) return `${(v / 1e9).toFixed(0)}B`;
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(0)}M`;
  return v.toFixed(0);
}

function fmtRevTooltip(v: number, isIndian: boolean, cSym: string): string {
  if (isIndian) return `${cSym}${(v / 1).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;
  if (Math.abs(v) >= 1e12) return `${cSym}${(v / 1e12).toFixed(0)}T`;
  if (Math.abs(v) >= 1e9) return `${cSym}${(v / 1e9).toFixed(0)}B`;
  if (Math.abs(v) >= 1e6) return `${cSym}${(v / 1e6).toFixed(0)}M`;
  return `${cSym}${v.toFixed(0)}`;
}

const CustomTooltip = ({ active, payload, label, cSym = '₹' }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-popover border border-border rounded-lg p-3 text-xs shadow-lg min-w-[160px]">
      <div className="font-semibold mb-1.5 text-foreground">{label}</div>
      {payload.map((p: any, i: number) => (
        <div key={i} className="flex justify-between gap-4">
          <span style={{ color: p.color }} className="text-muted-foreground">{p.name}</span>
          <span className="font-mono font-medium text-foreground">
            {p.value != null ? `${cSym}${Number(p.value).toFixed(2)}` : "—"}
          </span>
        </div>
      ))}
    </div>
  );
};

const RevenueTooltip = ({ active, payload, label, cSym = '₹', isIndian = true }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-popover border border-border rounded-lg p-3 text-xs shadow-lg min-w-[160px]">
      <div className="font-semibold mb-1.5">{label}</div>
      {payload.map((p: any, i: number) => (
        <div key={i} className="flex justify-between gap-4">
          <span style={{ color: p.color }} className="text-muted-foreground">{p.name}</span>
          <span className="font-mono font-medium">
            {p.value != null ? fmtRevTooltip(p.value, isIndian, cSym) : "—"}
          </span>
        </div>
      ))}
    </div>
  );
};

const PE_SENSITIVITY_MULTIPLES = [0.7, 0.85, 1.0, 1.15, 1.30];

function PriceHistoryChart({ ticker, currency }: { ticker: string; currency?: string }) {
  const [range, setRange] = useState<"1y" | "2y" | "5y" | "10y">("5y");
  const { data, isLoading, error } = useQuery<any>({
    queryKey: ["/api/stock-prices", ticker, range, currency],
    queryFn: async () => {
      const qs = new URLSearchParams({ range });
      if (currency) qs.set("currency", currency);
      const r = await fetch(`/api/stock-prices/${encodeURIComponent(ticker)}?${qs.toString()}`);
      if (!r.ok) throw new Error("no prices");
      return r.json();
    },
    enabled: !!ticker,
    staleTime: 5 * 60 * 1000,
  });

  const ccy = (data?.currency || currency || "USD").toUpperCase();
  const sym = ccy === "INR" ? "₹" : ccy === "USD" ? "$" : ccy === "EUR" ? "€" : ccy === "GBP" ? "£"
    : ccy === "JPY" ? "¥" : ccy === "HKD" ? "HK$" : ccy === "SGD" ? "S$" : ccy === "AUD" ? "A$"
    : ccy === "CAD" ? "C$" : ccy === "CHF" ? "Fr" : ccy === "KRW" ? "₩" : ccy === "TWD" ? "NT$" : "";
  const dec = ccy === "JPY" || ccy === "KRW" ? 0 : 2;

  const prices: { date: string; close: number }[] = data?.prices || [];
  const first = prices[0]?.close;
  const last = prices[prices.length - 1]?.close;
  const change = first && last ? ((last - first) / first) * 100 : null;
  const isUp = (change ?? 0) >= 0;

  const fmtDate = (d: string) => {
    const dt = new Date(d);
    return range === "1y" ? dt.toLocaleDateString(undefined, { month: "short", day: "numeric" })
      : dt.toLocaleDateString(undefined, { month: "short", year: "2-digit" });
  };

  return (
    <Card data-testid="card-price-history">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2 flex-wrap">
          <BarChart3 className="h-4 w-4 text-primary" />
          Price History
          {last != null && (
            <span className="text-sm font-mono text-foreground" data-testid="text-current-price">
              {sym}{last.toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec })}
            </span>
          )}
          {change != null && (
            <Badge variant="outline" className={isUp ? "text-emerald-600 border-emerald-500/40" : "text-rose-600 border-rose-500/40"} data-testid="badge-price-change">
              {isUp ? "+" : ""}{change.toFixed(1)}% · {range.toUpperCase()}
            </Badge>
          )}
          <div className="ml-auto flex gap-1">
            {(["1y", "2y", "5y", "10y"] as const).map(r => (
              <Button
                key={r}
                size="sm"
                variant={range === r ? "default" : "outline"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setRange(r)}
                data-testid={`button-range-${r}`}
              >
                {r.toUpperCase()}
              </Button>
            ))}
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-[260px] w-full" />
        ) : error || !prices.length ? (
          <div className="h-[260px] flex items-center justify-center text-sm text-muted-foreground">
            Price history unavailable for this ticker.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={prices} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
              <defs>
                <linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={isUp ? "#10b981" : "#f43f5e"} stopOpacity={0.3} />
                  <stop offset="100%" stopColor={isUp ? "#10b981" : "#f43f5e"} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.4} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 11 }}
                tickLine={false}
                tickFormatter={fmtDate}
                minTickGap={40}
              />
              <YAxis
                tick={{ fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                domain={["auto", "auto"]}
                tickFormatter={v => `${sym}${Number(v).toLocaleString(undefined, { maximumFractionDigits: dec })}`}
                width={70}
              />
              <Tooltip
                contentStyle={{ background: "hsl(var(--background))", border: "1px solid hsl(var(--border))", borderRadius: 6, fontSize: 12 }}
                labelFormatter={(d) => new Date(d as string).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                formatter={(v: any) => [`${sym}${Number(v).toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec })}`, "Close"]}
              />
              <Area
                type="monotone"
                dataKey="close"
                stroke={isUp ? "#10b981" : "#f43f5e"}
                strokeWidth={2}
                fill="url(#priceFill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </CardContent>
    </Card>
  );
}

export default function ForecastTool() {
  const queryClient = useQueryClient();
  const [input, setInput] = useState("");
  const [ticker, setTicker] = useState("");
  // customEPS: { "FY2026": "45.5", "FY2027": "" } — keyed by year label
  const [customEPS, setCustomEPS] = useState<Record<string, string>>({});

  const hasCustomEPS = Object.values(customEPS).some(v => v.trim() !== "" && !isNaN(parseFloat(v)));

  // Returns the user-provided EPS for a year if valid, else falls back to the model EPS
  const getEffectiveEPS = (year: string, modelEPS: number): number => {
    const raw = customEPS[year]?.trim();
    if (!raw) return modelEPS;
    const v = parseFloat(raw);
    return isNaN(v) || v <= 0 ? modelEPS : v;
  };

  // Price = effective EPS × PE multiple for the scenario
  const getEffectivePrice = (year: string, modelEPS: number, pe: number): number => {
    return getEffectiveEPS(year, modelEPS) * pe;
  };

  const setCustomEPSYear = (year: string, value: string) => {
    setCustomEPS(prev => ({ ...prev, [year]: value }));
  };

  const resetCustomEPS = () => setCustomEPS({});

  // PE override: one value per scenario (bear / base / bull). Applied to ALL forecast years
  // for that scenario, and feeds into both the scenario rows and the PE Sensitivity grid.
  type PeScenario = 'bear' | 'base' | 'bull';
  const [customPE, setCustomPE] = useState<Record<PeScenario, string>>({ bear: '', base: '', bull: '' });
  const hasCustomPE = (Object.values(customPE) as string[]).some(v => v.trim() !== '' && !isNaN(parseFloat(v)));
  const getEffectivePE = (scenario: PeScenario, modelPE: number): number => {
    const raw = customPE[scenario]?.trim();
    if (!raw) return modelPE;
    const v = parseFloat(raw);
    return isNaN(v) || v <= 0 ? modelPE : v;
  };
  const setCustomPEScenario = (scenario: PeScenario, value: string) => {
    setCustomPE(prev => ({ ...prev, [scenario]: value }));
  };
  const resetCustomPE = () => setCustomPE({ bear: '', base: '', bull: '' });

  // FCF growth rate override — percentage value (e.g. 15 means 15%), null = use model
  const [fcfGrowthOverride, setFcfGrowthOverride] = useState<number | null>(null);
  const [showFCFPerShare, setShowFCFPerShare] = useState(true);
  const resetFcfGrowthOverride = () => setFcfGrowthOverride(null);

  // Client-side reverse-DCF solver — mirrors server logic so we can re-solve live
  // whenever the user overrides the Base PE (the exit multiple).
  // PV(g) = Σ(t=1..T) EPS₀(1+g)^t/(1+r)^t  +  EPS₀(1+g)^T × terminalPE/(1+r)^T
  const solveImpliedGrowth = (
    price: number, eps0: number, terminalPE: number, r: number, T: number
  ): number | null => {
    if (!price || !eps0 || price <= 0 || eps0 <= 0 || terminalPE <= 0 || T <= 0) return null;
    const pv = (g: number): number => {
      let s = 0;
      for (let t = 1; t <= T; t++) s += eps0 * Math.pow(1 + g, t) / Math.pow(1 + r, t);
      return s + eps0 * Math.pow(1 + g, T) * terminalPE / Math.pow(1 + r, T);
    };
    let lo = -0.50, hi = 2.00;
    if (pv(lo) > price) return null;
    if (pv(hi) < price) return null;
    for (let i = 0; i < 120; i++) {
      const mid = (lo + hi) / 2;
      pv(mid) < price ? lo = mid : hi = mid;
      if (hi - lo < 1e-7) break;
    }
    return (lo + hi) / 2;
  };

  // Financial forecast assumption overrides (BANK / NBFC only)
  type FsScenarioOverrides = Partial<Record<'epsGrowth' | 'roe' | 'exitPE' | 'exitPB', string>>;
  const FS_EMPTY = { bear: {} as FsScenarioOverrides, base: {} as FsScenarioOverrides, bull: {} as FsScenarioOverrides, dividendPayoutRatio: '', currentBVPS: '', currentPB: '' };
  const [fsOverrides, setFsOverrides] = useState(FS_EMPTY);
  const resetFsOverrides = () => setFsOverrides(FS_EMPTY);
  const setFsScenarioField = (key: 'bear' | 'base' | 'bull', field: keyof FsScenarioOverrides, value: string) =>
    setFsOverrides(prev => ({ ...prev, [key]: { ...prev[key], [field]: value } }));
  const hasFinancialOverrides =
    (['bear', 'base', 'bull'] as const).some(k => Object.values(fsOverrides[k]).some(v => (v ?? '').trim() !== '')) ||
    fsOverrides.dividendPayoutRatio.trim() !== '' ||
    fsOverrides.currentBVPS.trim() !== '' ||
    fsOverrides.currentPB.trim() !== '';

  // ── Company name search / autocomplete ────────────────────────────────────
  const [showDropdown, setShowDropdown] = useState(false);
  const [debouncedInput, setDebouncedInput] = useState("");
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedInput(input), 380);
    return () => clearTimeout(timer);
  }, [input]);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node))
        setShowDropdown(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Combined search: Screener (Indian) + Yahoo Finance (global), merged server-side
  const { data: searchData } = useQuery({
    queryKey: ["forecast-search", debouncedInput],
    queryFn: async () => {
      const r = await fetch(`/api/forecast/search?q=${encodeURIComponent(debouncedInput)}`);
      if (!r.ok) return [];
      return r.json() as Promise<{ slug: string; name: string; exchange?: string; currency?: string; isForeign?: boolean }[]>;
    },
    enabled: debouncedInput.trim().length >= 2 && showDropdown,
    staleTime: 5 * 60 * 1000,
  });

  type SearchItem = { slug: string; name: string; exchange?: string; currency?: string; isForeign?: boolean };
  const searchResults: SearchItem[] = (searchData || []).slice(0, 12);

  const handleSelectCompany = (item: SearchItem) => {
    // For foreign items: keep full ticker (e.g. AAPL, 005930.KS, 0700.HK)
    // For Indian items: slug is already the Screener ticker
    setInput(item.slug);
    setTicker(item.slug);
    setShowDropdown(false);
    resetCustomEPS();
    resetCustomPE();
    resetFsOverrides();
    resetFcfGrowthOverride();
  };

  const { data: forecast, isLoading, error, refetch } = useQuery({
    queryKey: ["stock-forecast", ticker],
    queryFn: () => api.getStockForecast(ticker),
    enabled: ticker.length > 0,
    staleTime: 60 * 60 * 1000,
    retry: 1,
  });

  const handleSearch = () => {
    // Strip only Indian exchange suffixes; preserve foreign suffixes (.KS, .HK, etc.)
    const t = input.trim().toUpperCase().replace(/\.(NS|BO|NSE|BSE)$/i, "");
    if (!t) return;
    resetCustomEPS();
    resetCustomPE();
    resetFcfGrowthOverride();
    if (t === ticker) {
      queryClient.invalidateQueries({ queryKey: ["stock-forecast", t] });
    } else {
      setTicker(t);
    }
  };

  // Currency display helpers — derived from forecast.currency (case-insensitive).
  // GBp/GBX are normalized to GBP server-side; any unknown code falls back to the ISO code
  // itself (e.g. "SGD ", "CHF ") rather than misleadingly defaulting to ₹.
  const rawCcy = (forecast?.currency || '').toUpperCase();
  const SYMBOLS: Record<string, string> = {
    INR: '₹', USD: '$', GBP: '£', EUR: '€', JPY: '¥', CNY: '¥',
    KRW: '₩', HKD: 'HK$', SGD: 'S$', AUD: 'A$', CAD: 'C$',
    CHF: 'Fr ', TWD: 'NT$', BRL: 'R$',
  };
  const cSym = SYMBOLS[rawCcy] || (rawCcy ? `${rawCcy} ` : '₹');
  const isIndianData = !rawCcy || rawCcy === 'INR';

  // Concall (conference/investor call) transcripts — Screener.in, Indian stocks only
  const concallTicker = (forecast as any)?.resolvedTicker || (forecast as any)?.ticker || ticker;
  const { data: concallData, isLoading: concallsLoading } = useQuery<any>({
    queryKey: ["concalls", concallTicker],
    queryFn: () => api.getConcalls(concallTicker),
    enabled: !!forecast && (forecast as any).status === 'ok' && isIndianData && !!concallTicker,
    staleTime: 30 * 60 * 1000,
    retry: 1,
  });
  const concalls: any[] = concallData?.concalls || [];

  // In-app concall summary. Auto path pulls Screener's own summary; if that's
  // unavailable, the dialog offers an upload fallback (Claude summarizes the PDF).
  const [summaryView, setSummaryView] = useState<{ summaryUrl: string | null; transcriptUrl: string | null; company?: string; date: string } | null>(null);
  const [pdfView, setPdfView] = useState<{ url: string; title: string } | null>(null);
  const { data: summaryData, isLoading: summaryLoading, error: summaryError, refetch: refetchSummary } = useQuery<any>({
    queryKey: ["concall-summary", summaryView?.summaryUrl],
    queryFn: () => api.getConcallSummary({ summaryUrl: summaryView!.summaryUrl!, company: summaryView?.company, date: summaryView?.date }),
    enabled: !!summaryView?.summaryUrl,
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: 0,
  });

  // Upload fallback: user-provided transcript PDF → Claude summary.
  const [uploadedSummary, setUploadedSummary] = useState<any | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const handleUploadTranscript = async (file: File | undefined) => {
    if (!file || !summaryView) return;
    setUploading(true);
    setUploadError(null);
    try {
      const result = await api.uploadConcallSummary(file, { company: summaryView.company, date: summaryView.date });
      setUploadedSummary(result);
    } catch (e: any) {
      setUploadError(e?.message || "Failed to generate summary from the uploaded file.");
    } finally {
      setUploading(false);
    }
  };

  const chartData = useMemo(() => {
    if (!forecast || forecast.status !== 'ok') return [];
    const hist = forecast.historicals;
    // Build a lookup map: formatted year label → FCF/share value, from the advanced fcfDCF history
    const fcfHistory: { year: string; value: number | null }[] =
      (forecast as any).advanced?.fcfDCF?.fcfPerShareHistory ?? [];
    const fcfByYear = new Map<string, number | null>();
    for (const entry of fcfHistory) {
      fcfByYear.set(formatYear(entry.year), entry.value ?? null);
    }
    const historical = hist.years.map((year: string, i: number) => {
      const label = formatYear(year);
      return {
        label,
        fullYear: year,
        barValue: hist.eps[i],
        normalizedEPS: hist.normalizedEps[i],
        fcfPerShare: fcfByYear.has(label) ? fcfByYear.get(label) ?? null : null,
        isDisrupted: forecast.disruption.disruptedYears.includes(year),
        isProjected: false,
      };
    });
    const projected = forecast.projections.map((p: any) => ({
      label: p.year,
      fullYear: p.year,
      barValue: getEffectiveEPS(p.year, p.projectedEPS),  // updates live when user overrides EPS
      normalizedEPS: p.trendEPS,      // pure regression trend (reference — typically higher)
      fcfPerShare: null,              // FCF/share is historical only
      isDisrupted: false,
      isProjected: true,
    }));
    return [...historical, ...projected];
  }, [forecast, customEPS]);

  const revenueData = useMemo(() => {
    if (!forecast || forecast.status !== 'ok') return [];
    const hist = forecast.historicals;
    return hist.years.map((year: string, i: number) => ({
      label: formatYear(year),
      revenue: hist.sales[i],
      netProfit: hist.netProfit[i],
      isDisrupted: forecast.disruption.disruptedYears.includes(year),
    }));
  }, [forecast]);

  const sensitivityRows = useMemo(() => {
    if (!forecast || forecast.status !== 'ok') return [];
    const { projections, assumptions } = forecast;
    const effBasePE = getEffectivePE('base', assumptions.basePE);
    return PE_SENSITIVITY_MULTIPLES.map(mult => ({
      label: mult === 1.0 ? `PE ${fmt(effBasePE)} (Base)` : `PE ${(effBasePE * mult).toFixed(0)}`,
      isBase: mult === 1.0,
      // Use custom EPS if provided, else base model EPS
      targets: projections.map((p: any) => getEffectiveEPS(p.year, p.projectedEPS) * effBasePE * mult),
    }));
  }, [forecast, customEPS, customPE]);

  const financialScenarios = useMemo(() => {
    if (!forecast || forecast.status !== 'ok') return null;
    const sectorType = classifyFinancialSector(forecast.companyName || '');
    if (sectorType === 'OTHER') return null;

    const currentEPS = forecast.currentEPS;
    const actualBVPS = (forecast as any).bookValue as number | null ?? null;
    const currentPE = forecast.currentPE;
    const actualPB = (actualBVPS && actualBVPS > 0 && forecast.currentPrice)
      ? forecast.currentPrice / actualBVPS : null;

    // Parse helpers — user enters whole numbers (15 → 0.15) for pct, raw for multiples
    const parsePct = (s?: string) => { const v = parseFloat(s ?? ''); return isNaN(v) ? null : v / 100; };
    const parseNum = (s?: string) => { const v = parseFloat(s ?? ''); return isNaN(v) ? null : v; };

    // Effective BVPS / P/B: actual data first, then user overrides fill gaps
    const overrideBVPS = parseNum(fsOverrides.currentBVPS);
    const overridePB   = parseNum(fsOverrides.currentPB);
    const effectiveBVPS = actualBVPS ?? overrideBVPS;
    const effectivePB   = actualPB
      ?? overridePB
      ?? (overrideBVPS && overrideBVPS > 0 && forecast.currentPrice
          ? forecast.currentPrice / overrideBVPS : null);

    const defaults = sectorType === 'BANK'
      ? getBankScenarioDefaults(currentPE, effectivePB)
      : getNBFCScenarioDefaults(currentPE, effectivePB);

    const YEARS = 3;
    const overrideDividend = parsePct(fsOverrides.dividendPayoutRatio);

    const roe = (forecast as any).roe as number | null ?? null;
    const pbCheck = (() => {
      if (roe == null || effectivePB == null) return null;
      const range = getJustifiedPBRange(roe, sectorType);
      if (!range) return null;
      const verdict = effectivePB > range.high ? 'expensive'
        : effectivePB < range.low ? 'conservative' : 'fair';
      return { roe, currentPB: effectivePB, range, verdict };
    })();

    const nbfcRiskFlags = sectorType === 'NBFC'
      ? getNBFCRiskFlags({ roe: roe ?? undefined })
      : null;

    const bankRiskFlags = sectorType === 'BANK'
      ? getBankRiskFlags({ roe: roe ?? undefined })
      : null;

    // ── Sensitivity grid: Base EPS growth + ROE, 3×3 exit multiple matrix ────
    const baseSc        = defaults.base;
    const baseEpsGrowth = parsePct(fsOverrides.base.epsGrowth) ?? baseSc.epsGrowth;
    const baseRoe       = parsePct(fsOverrides.base.roe)       ?? baseSc.roe;
    const baseDividend  = overrideDividend ?? baseSc.dividendPayoutRatio;
    const futureEPSBase  = (currentEPS != null && currentEPS > 0)
      ? currentEPS * Math.pow(1 + baseEpsGrowth, YEARS) : null;
    const futureBVPSBase = (effectiveBVPS != null && effectiveBVPS > 0)
      ? forecastBookValue(effectiveBVPS, baseRoe, baseDividend, YEARS, 1).futureBVPS : null;
    const sensColsPE = (['bear', 'base', 'bull'] as const).map(k => ({
      key: k, exitPE: parseNum(fsOverrides[k].exitPE) ?? defaults[k].exitPE,
    }));
    const sensRowsPB = (['bear', 'base', 'bull'] as const).map(k => ({
      key: k, exitPB: parseNum(fsOverrides[k].exitPB) ?? defaults[k].exitPB,
    }));
    const sensitivityGrid = sensRowsPB.map(pb => ({
      pbKey: pb.key,
      exitPB: pb.exitPB,
      cells: sensColsPE.map(pe => {
        const peVal  = (futureEPSBase  != null && pe.exitPE != null) ? futureEPSBase  * pe.exitPE  : null;
        const pbVal  = (futureBVPSBase != null && pb.exitPB != null) ? futureBVPSBase * pb.exitPB  : null;
        const comb   = combineFinancialValuation(peVal, pbVal, sectorType);
        const upside = (comb.finalTargetPrice != null && forecast.currentPrice)
          ? ((comb.finalTargetPrice - forecast.currentPrice) / forecast.currentPrice) * 100 : null;
        return { peKey: pe.key, exitPE: pe.exitPE, target: comb.finalTargetPrice, upside };
      }),
    }));

    return {
      sectorType,
      sensitivityGrid,
      sensColsPE,
      sensRowsPB,
      currentBVPS: effectiveBVPS,
      currentPB: effectivePB,
      pbCheck,
      nbfcRiskFlags,
      bankRiskFlags,
      missingBVPS: actualBVPS == null,
      missingPB: actualPB == null,
      rawDefaults: defaults,
      hasPE: currentEPS != null && currentEPS > 0 && currentPE != null,
      hasPB: effectiveBVPS != null && effectiveBVPS > 0 && effectivePB != null,
      rows: (['bear', 'base', 'bull'] as const).map(key => {
        const sc = defaults[key];
        const epsGrowth         = parsePct(fsOverrides[key].epsGrowth)  ?? sc.epsGrowth;
        const rowRoe            = parsePct(fsOverrides[key].roe)         ?? sc.roe;
        const exitPE            = parseNum(fsOverrides[key].exitPE)      ?? sc.exitPE;
        const exitPB            = parseNum(fsOverrides[key].exitPB)      ?? sc.exitPB;
        const dividendPayoutRatio = overrideDividend ?? sc.dividendPayoutRatio;

        const peResult = (currentEPS != null && currentEPS > 0 && exitPE != null)
          ? forecastEPSValue(currentEPS, epsGrowth, YEARS, exitPE)
          : null;

        const pbResult = (effectiveBVPS != null && effectiveBVPS > 0 && exitPB != null)
          ? forecastBookValue(effectiveBVPS, rowRoe, dividendPayoutRatio, YEARS, exitPB)
          : null;

        const combined = combineFinancialValuation(
          peResult?.peValue ?? null,
          pbResult?.pbValue ?? null,
          sectorType,
        );

        const upside = (combined.finalTargetPrice != null && forecast.currentPrice)
          ? ((combined.finalTargetPrice - forecast.currentPrice) / forecast.currentPrice) * 100
          : null;

        return {
          key,
          label: sc.label,
          epsGrowth,
          roe: rowRoe,
          exitPE,
          exitPB,
          futureEPS: peResult?.futureEPS ?? null,
          futureBVPS: pbResult?.futureBVPS ?? null,
          peValue: peResult?.peValue ?? null,
          pbValue: pbResult?.pbValue ?? null,
          finalTargetPrice: combined.finalTargetPrice,
          peWeight: combined.peWeight,
          pbWeight: combined.pbWeight,
          upside,
        };
      }),
    };
  }, [forecast, fsOverrides]);

  const separatorLabel = forecast?.assumptions?.lastFY || "";

  return (
    <div className="space-y-5" data-testid="forecast-tool-page">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Zap className="h-6 w-6 text-yellow-500" />
          Stock Price Forecasting
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Fundamental earnings-based price targets — normalizes temporary disruptions and projects growth trajectory
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          <span className="font-medium text-foreground/70">Source:</span> Historical financials (EPS, revenue, margins, balance sheet) from <span className="font-medium">Screener.in</span> (BSE/NSE filings); live prices and analyst consensus targets from <span className="font-medium">Yahoo Finance</span>. Price targets are model outputs — not investment advice.
        </p>
      </div>

      {/* Search */}
      <Card>
        <CardContent className="pt-4 pb-4">
          <div className="flex gap-2">
            <div className="relative flex-1 max-w-md" ref={searchRef}>
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Company name or ticker (e.g. RELIANCE, AAPL, 005930.KS, 0700.HK, TSMC34.SA)"
                value={input}
                onChange={e => { setInput(e.target.value); setShowDropdown(true); }}
                onKeyDown={e => { if (e.key === "Enter") { setShowDropdown(false); handleSearch(); } if (e.key === "Escape") setShowDropdown(false); }}
                onFocus={() => input.length >= 2 && setShowDropdown(true)}
                className="pl-9"
                data-testid="input-forecast-ticker"
              />
              {/* Company search dropdown */}
              {showDropdown && searchResults.length > 0 && (
                <div className="absolute z-50 top-full mt-1 w-full bg-popover border border-border rounded-lg shadow-xl overflow-hidden">
                  <div className="px-3 py-1.5 bg-muted/50 border-b border-border">
                    <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Select company</span>
                  </div>
                  {searchResults.map((item) => (
                    <button
                      key={item.slug}
                      className="w-full text-left px-3 py-2.5 hover:bg-accent transition-colors flex items-center justify-between gap-3 border-b border-border/30 last:border-0"
                      onMouseDown={e => { e.preventDefault(); handleSelectCompany(item); }}
                      data-testid={`forecast-suggestion-${item.slug}`}
                    >
                      <span className="font-medium text-sm text-foreground truncate">{item.name}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.isForeign && item.exchange && (
                          <span className="text-[10px] text-blue-400 font-medium">{item.exchange}</span>
                        )}
                        <span className="text-xs text-muted-foreground font-mono bg-muted px-1.5 py-0.5 rounded">{item.slug}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <Button onClick={() => { setShowDropdown(false); handleSearch(); }} disabled={!input.trim() || isLoading} data-testid="button-forecast-search">
              {isLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : "Forecast"}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
            <span className="text-[11px] text-muted-foreground">Examples:</span>
            {EXAMPLES.map(ex => (
              <button
                key={ex}
                className="text-[11px] px-2 py-0.5 rounded bg-muted hover:bg-muted/70 text-muted-foreground hover:text-foreground transition-colors font-mono"
                onClick={() => { setInput(ex); setTicker(ex); }}
                data-testid={`button-example-${ex}`}
              >
                {ex}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground mt-2 flex items-center gap-1">
            <Info className="h-3 w-3 shrink-0" />
            Indian stocks: Screener.in ticker without .NS/.BO (e.g. RELIANCE). US stocks: bare ticker (AAPL). Korea: .KS/.KQ · HK: .HK · China: .SS/.SZ · Brazil: .SA · Toronto: .TO · London: .L · Australia: .AX
          </p>
        </CardContent>
      </Card>

      {/* Loading */}
      {isLoading && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
          </div>
          <Skeleton className="h-72" />
          <Skeleton className="h-56" />
        </div>
      )}

      {/* Error */}
      {error && !isLoading && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="pt-4 flex items-start gap-3 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <div className="flex-1">
              <div className="font-medium">Could not fetch data</div>
              <div className="text-xs text-muted-foreground mt-0.5">{(error as any)?.message || 'Check the ticker spelling. Indian stocks: Screener.in slug (e.g. RELIANCE). US: bare ticker (AAPL). Korea: ticker.KS. HK: ticker.HK.'}</div>
              <Button size="sm" variant="outline" className="mt-3" onClick={() => queryClient.invalidateQueries({ queryKey: ["stock-forecast", ticker] })} data-testid="button-forecast-retry">
                Retry
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Insufficient data */}
      {forecast && forecast.status === 'insufficient_data' && !isLoading && (
        <Card className="border-yellow-500/30 bg-yellow-500/5">
          <CardContent className="pt-4 flex items-start gap-3 text-sm">
            <AlertTriangle className="h-4 w-4 text-yellow-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              {forecast.companyName ? (
                <>
                  <div className="font-medium text-yellow-600 dark:text-yellow-400">
                    Found: {forecast.companyName}
                    {(forecast as any).resolvedTicker && (forecast as any).resolvedTicker !== ticker && (
                      <span className="ml-2 text-xs font-mono text-muted-foreground">({(forecast as any).resolvedTicker})</span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">{forecast.message}</div>
                  <div className="text-xs text-muted-foreground">
                    This company may have loss-making years that reduce usable EPS history.
                    {isIndianData && <>{" "}Try checking <a href={`https://www.screener.in/company/${(forecast as any).resolvedTicker || forecast.ticker}/`} target="_blank" rel="noreferrer" className="underline text-blue-500">Screener.in</a> to verify the EPS trend.</>}
                  </div>
                </>
              ) : (
                <>
                  <div className="font-medium text-yellow-600 dark:text-yellow-400">Company Not Found</div>
                  <div className="text-xs text-muted-foreground">
                    Looked up: <span className="font-mono">{(forecast as any).resolvedTicker || ticker}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Indian stocks: use Screener.in slug (e.g. <span className="font-mono">ASTECLIFE</span>). US: bare ticker (<span className="font-mono">AAPL</span>). Korea: <span className="font-mono">.KS</span> · HK: <span className="font-mono">.HK</span> · Brazil: <span className="font-mono">.SA</span> · London: <span className="font-mono">.L</span> · Toronto: <span className="font-mono">.TO</span>
                  </div>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Results */}
      {forecast && forecast.status === 'ok' && !isLoading && (
        <div className="space-y-5">
          {/* Stale data warning */}
          {(forecast as any).staleDataWarning && (
            <div className="flex items-start gap-3 bg-orange-500/10 border border-orange-500/30 rounded-lg px-4 py-3 text-sm">
              <AlertTriangle className="h-4 w-4 text-orange-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-orange-400 mb-0.5">Stale historical data</div>
                <div className="text-xs text-muted-foreground">{(forecast as any).staleDataWarning}</div>
              </div>
            </div>
          )}
          {/* Company header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">{forecast.companyName || forecast.ticker}</h2>
              <p className="text-sm text-foreground/75 font-medium flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>{forecast.ticker} · {isIndianData ? 'Screener.in' : 'Yahoo Finance'} · {forecast.currency || 'INR'}</span>
                <span className="text-[11px] bg-muted border border-border rounded px-1.5 py-0.5 font-semibold text-foreground/80">
                  {sectorModelLabel(classifyFinancialSector(forecast.companyName || ""))}
                </span>
              </p>
            </div>
            <Badge
              className={`text-sm px-3 py-1.5 ${
                (forecast.upside.baseCase ?? 0) > 30 ? "bg-emerald-500/20 text-emerald-500 border-emerald-500/30" :
                (forecast.upside.baseCase ?? 0) > 0 ? "bg-blue-500/20 text-blue-400 border-blue-500/30" :
                "bg-red-500/20 text-red-400 border-red-500/30"
              } border`}
            >
              {fmtPct(forecast.upside.baseCase)} 3Y base upside
            </Badge>
          </div>

          {/* Company profile / About writeup */}
          {(forecast.about || forecast.keyPoints) && (
            <Card data-testid="card-company-about">
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-muted-foreground" />
                  About {forecast.companyName || forecast.ticker}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {forecast.about && (
                  <p className="text-sm leading-relaxed text-foreground/85" data-testid="text-company-about">
                    {forecast.about}
                  </p>
                )}
                {forecast.keyPoints && (
                  <div className="pt-1 border-t border-border/60">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">
                      Key Points
                    </div>
                    <p className="text-sm leading-relaxed text-foreground/75" data-testid="text-company-keypoints">
                      {forecast.keyPoints}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* AI Analyst Forecast — user's qualitative research + historic financials */}
          <AiForecastPanel
            concalls={concalls.map((c: any) => ({ date: c.date, transcriptUrl: c.transcriptUrl ?? null }))}
            ticker={forecast.resolvedTicker || forecast.ticker}
            companyName={forecast.companyName || null}
            context={{
              currency: forecast.currency ?? null,
              currentPrice: forecast.currentPrice ?? null,
              currentPE: forecast.currentPE ?? null,
              marketCap: (forecast as any).marketCap ?? null,
              roe: (forecast as any).roe ?? null,
              bookValue: (forecast as any).bookValue ?? null,
              years: forecast.historicals?.years ?? [],
              sales: forecast.historicals?.sales ?? [],
              netProfit: forecast.historicals?.netProfit ?? [],
              eps: forecast.historicals?.eps ?? [],
              opm: forecast.historicals?.opm ?? [],
              ttmEps: forecast.historicals?.ttm?.eps ?? null,
              modelScenarios: (forecast.projections ?? []).map((s: any) => ({
                year: s.year,
                projectedEPSBear: s.projectedEPSBear,
                projectedEPS: s.projectedEPS,
                projectedEPSBull: s.projectedEPSBull,
                priceTargetBear: s.priceTargetBear,
                priceTargetBase: s.priceTargetBase,
                priceTargetBull: s.priceTargetBull,
              })),
              about: forecast.about ?? null,
              reverseDcf: forecast.reverseDCF ? {
                impliedGrowthAtBase: forecast.reverseDCF.impliedGrowthAtBase ?? null,
                discountRate: (forecast.reverseDCF.baseDiscountRate ?? 0) * 100 || null,
                terminalPE: forecast.reverseDCF.baseTerminalPE ?? null,
                horizon: forecast.reverseDCF.horizon ?? null,
              } : null,
              forwardDcfValue: (forecast as any).advanced?.valuation?.forwardDCF?.value ?? null,
              fcfDcfValue: (forecast as any).advanced?.fcfDCF?.intrinsicValue ?? null,
            }}
          />

          {/* Concall (conference/investor call) transcripts — Screener.in, Indian stocks only */}
          {isIndianData && (concallsLoading || concalls.length > 0) && (
            <Card data-testid="card-concalls">
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Phone className="h-4 w-4 text-muted-foreground" />
                  Concall Transcripts
                  {concalls.length > 0 && (
                    <span className="text-xs font-normal text-muted-foreground">({concalls.length})</span>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {concallsLoading ? (
                  <div className="space-y-2">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                    {concalls.map((c: any, i: number) => (
                      <div
                        key={`${c.date}-${i}`}
                        className="flex flex-wrap items-center gap-2 py-1.5 border-b border-border/50 last:border-0"
                        data-testid={`row-concall-${i}`}
                      >
                        <span className="text-sm font-medium w-20 shrink-0 text-foreground/90" data-testid={`text-concall-date-${i}`}>
                          {c.date}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {c.transcriptUrl && (
                            isExchangePdf(c.transcriptUrl) ? (
                              <Badge
                                variant="outline"
                                className="cursor-pointer hover:bg-muted gap-1 font-normal"
                                data-testid={`link-concall-transcript-${i}`}
                                onClick={() => setPdfView({ url: c.transcriptUrl, title: `Transcript — ${c.date}` })}
                              >
                                <FileText className="h-3 w-3" /> Transcript
                              </Badge>
                            ) : (
                              <a href={c.transcriptUrl} target="_blank" rel="noreferrer" data-testid={`link-concall-transcript-${i}`}>
                                <Badge variant="outline" className="cursor-pointer hover:bg-muted gap-1 font-normal">
                                  <FileText className="h-3 w-3" /> Transcript <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                                </Badge>
                              </a>
                            )
                          )}
                          {(c.aiSummaryUrl || c.transcriptUrl) && (
                            <Badge
                              variant="outline"
                              className="cursor-pointer hover:bg-muted gap-1 font-normal border-primary/40 text-primary"
                              data-testid={`link-concall-summary-${i}`}
                              onClick={() => {
                                setUploadedSummary(null);
                                setUploadError(null);
                                setSummaryView({ summaryUrl: c.aiSummaryUrl || null, transcriptUrl: c.transcriptUrl || null, company: (forecast as any)?.companyName, date: c.date });
                              }}
                            >
                              <Sparkles className="h-3 w-3" /> AI Summary
                            </Badge>
                          )}
                          {c.pptUrl && (
                            isExchangePdf(c.pptUrl) ? (
                              <Badge
                                variant="outline"
                                className="cursor-pointer hover:bg-muted gap-1 font-normal"
                                data-testid={`link-concall-ppt-${i}`}
                                onClick={() => setPdfView({ url: c.pptUrl, title: `Presentation — ${c.date}` })}
                              >
                                <Presentation className="h-3 w-3" /> PPT
                              </Badge>
                            ) : (
                              <a href={c.pptUrl} target="_blank" rel="noreferrer" data-testid={`link-concall-ppt-${i}`}>
                                <Badge variant="outline" className="cursor-pointer hover:bg-muted gap-1 font-normal">
                                  <Presentation className="h-3 w-3" /> PPT <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                                </Badge>
                              </a>
                            )
                          )}
                          {c.recUrl && (
                            <a href={c.recUrl} target="_blank" rel="noreferrer" data-testid={`link-concall-rec-${i}`}>
                              <Badge variant="outline" className="cursor-pointer hover:bg-muted gap-1 font-normal">
                                <Video className="h-3 w-3" /> Recording
                              </Badge>
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground mt-3 flex items-center gap-1">
                  <Sparkles className="h-3 w-3" />
                  Transcripts, presentations &amp; recordings open on the exchange/Screener. AI Summary is pulled from Screener; if it's unavailable you can upload the transcript to summarize it with Claude.
                </p>
              </CardContent>
            </Card>
          )}

          {/* In-app PDF viewer for exchange-hosted transcripts/presentations. The PDF
              is streamed through our proxy (same-origin) so it renders inside the app
              instead of the browser's own PDF handler. */}
          <Dialog open={!!pdfView} onOpenChange={(o) => { if (!o) setPdfView(null); }}>
            <DialogContent className="max-w-5xl w-[95vw] h-[90vh] flex flex-col p-0 gap-0" data-testid="dialog-concall-pdf">
              <DialogHeader className="px-4 py-3 border-b flex-row items-center gap-3 space-y-0">
                <DialogTitle className="text-sm flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                  <span className="truncate" data-testid="text-pdf-title">{pdfView?.title}</span>
                </DialogTitle>
                {pdfView && (
                  <a
                    href={pdfView.url}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-auto mr-6 text-xs font-normal text-muted-foreground hover:text-foreground flex items-center gap-1 shrink-0"
                    data-testid="link-pdf-newtab"
                  >
                    <ExternalLink className="h-3 w-3" /> Open original
                  </a>
                )}
              </DialogHeader>
              {pdfView && (
                <iframe
                  key={pdfView.url}
                  src={api.concallPdfUrl(pdfView.url)}
                  title={pdfView.title}
                  className="w-full flex-1 border-0 bg-muted"
                  data-testid="iframe-concall-pdf"
                />
              )}
            </DialogContent>
          </Dialog>

          {/* In-app concall summary — Screener (auto) with an upload → Claude fallback */}
          <Dialog open={!!summaryView} onOpenChange={(o) => { if (!o) { setSummaryView(null); setUploadedSummary(null); setUploadError(null); } }}>
            <DialogContent className="max-w-3xl w-[95vw] max-h-[90vh] flex flex-col p-0 gap-0" data-testid="dialog-concall-summary">
              <DialogHeader className="px-4 py-3 border-b">
                <DialogTitle className="text-sm flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  Concall Summary — {summaryView?.date}
                  <span className="text-xs font-normal text-muted-foreground">
                    {uploadedSummary?.source === "claude" ? "Claude" : "Screener"}
                  </span>
                </DialogTitle>
              </DialogHeader>
              <div className="overflow-y-auto px-5 py-4 flex-1">
                {(() => {
                  const uploadFallback = (heading: string, sub?: string) => (
                    <div className="flex flex-col items-center justify-center gap-3 py-10 text-center" data-testid="status-summary-upload">
                      <AlertTriangle className="h-6 w-6 text-amber-500" />
                      <p className="text-sm text-foreground max-w-md">{heading}</p>
                      {sub && <p className="text-xs text-muted-foreground max-w-md">{sub}</p>}
                      <input
                        ref={uploadInputRef}
                        type="file"
                        accept="application/pdf,.pdf"
                        className="hidden"
                        data-testid="input-transcript-upload"
                        onChange={(e) => handleUploadTranscript(e.target.files?.[0] ?? undefined)}
                      />
                      <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                        {summaryView?.transcriptUrl && (
                          <a href={summaryView.transcriptUrl} target="_blank" rel="noreferrer" data-testid="link-summary-open-transcript">
                            <Button variant="outline" size="sm">
                              <ExternalLink className="h-3.5 w-3.5 mr-1" /> Open transcript
                            </Button>
                          </a>
                        )}
                        <Button size="sm" onClick={() => uploadInputRef.current?.click()} data-testid="button-upload-transcript">
                          <Upload className="h-3.5 w-3.5 mr-1" /> Upload transcript PDF
                        </Button>
                      </div>
                    </div>
                  );

                  if (uploading) {
                    return (
                      <div className="flex flex-col items-center justify-center gap-3 py-14 text-center" data-testid="status-summary-uploading">
                        <Loader2 className="h-6 w-6 animate-spin text-primary" />
                        <p className="text-sm text-muted-foreground">Reading the transcript and generating a summary…</p>
                        <p className="text-xs text-muted-foreground">This can take 20–40 seconds for a long call.</p>
                      </div>
                    );
                  }
                  if (uploadedSummary?.summary) {
                    return (
                      <>
                        <MiniMarkdown text={uploadedSummary.summary} />
                        <p className="text-[11px] text-muted-foreground mt-5 pt-3 border-t flex items-center gap-1">
                          <Info className="h-3 w-3" />
                          AI-generated by Claude from the uploaded transcript. Verify against the source before acting.
                        </p>
                      </>
                    );
                  }
                  if (uploadError) {
                    return uploadFallback(uploadError, "Make sure it's the transcript PDF (not a scanned image).");
                  }
                  // Auto path: Screener summary.
                  if (summaryView?.summaryUrl) {
                    if (summaryLoading) {
                      return (
                        <div className="flex flex-col items-center justify-center gap-3 py-14 text-center" data-testid="status-summary-loading">
                          <Loader2 className="h-6 w-6 animate-spin text-primary" />
                          <p className="text-sm text-muted-foreground">Fetching the summary from Screener…</p>
                        </div>
                      );
                    }
                    if (summaryError) {
                      const msg = (summaryError as Error)?.message || "Screener's summary is unavailable.";
                      return uploadFallback(
                        msg,
                        summaryView?.transcriptUrl ? "Open the transcript, download it, then upload it here to summarize with Claude." : undefined,
                      );
                    }
                    if (summaryData?.summary) {
                      return (
                        <>
                          <MiniMarkdown text={summaryData.summary} />
                          <div className="mt-5 pt-3 border-t flex flex-wrap items-center gap-3">
                            <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                              <Info className="h-3 w-3" />
                              Summary sourced from Screener. Verify against the transcript before acting.
                            </p>
                            <Button variant="ghost" size="sm" className="ml-auto text-xs h-7" onClick={() => refetchSummary()} data-testid="button-summary-refresh">
                              <RefreshCw className="h-3 w-3 mr-1" /> Refresh
                            </Button>
                          </div>
                        </>
                      );
                    }
                    return null;
                  }
                  // No Screener summary available for this concall → straight to upload.
                  return uploadFallback(
                    "No Screener summary is available for this concall.",
                    summaryView?.transcriptUrl ? "Open the transcript, download it, then upload it here to summarize with Claude." : "Upload the transcript PDF to summarize it with Claude.",
                  );
                })()}
              </div>
            </DialogContent>
          </Dialog>

          {/* Key metric tiles */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-7 gap-3">
            <MetricTile label="Current Price" value={forecast.currentPrice != null ? `${cSym}${fmt(forecast.currentPrice)}` : "—"} icon={IndianRupee} />
            <MetricTile label="Market Cap" value={fmtMarketCap(forecast.marketCap, cSym, isIndianData)} icon={BarChart3} />
            <MetricTile label="Current PE" value={fmt(forecast.currentPE)} icon={BarChart3}
              sub={forecast.currentPE != null && forecast.currentPE < 15 ? "Cheap" : forecast.currentPE != null && forecast.currentPE > 40 ? "Expensive" : "Fair"} />
            <MetricTile label={`Latest EPS (${cSym})`} value={fmt(forecast.currentEPS, 2)} icon={TrendingUp} />
            <Return5YTile ticker={forecast.ticker} currency={forecast.currency} />
            <MetricTile label="Raw EPS CAGR" value={fmtPct(forecast.assumptions.rawEpsCAGR * 100, 1)} icon={TrendingUp}
              sub="Historical trend"
              className={(forecast.assumptions.rawEpsCAGR > 0.15 ? "text-emerald-500" : "text-foreground")} />
            <MetricTile label="3Y Bull Upside" value={fmtPct(forecast.upside.bullCase)} icon={Target}
              className={(forecast.upside.bullCase ?? 0) > 0 ? "text-emerald-500" : "text-red-400"} />
          </div>

          {/* Promoter Holding (India only, when shareholding data available) */}
          {isIndianData && (forecast as any).shareholding && (() => {
            const sh = (forecast as any).shareholding as {
              quarters: string[];
              promoterHoldingPct: (number | null)[];
              pledgePct: (number | null)[];
            };
            if (!sh.quarters.length) return null;
            const latestPct = sh.promoterHoldingPct.filter((v: number | null) => v != null).slice(-1)[0] as number | undefined;
            const prevPct = sh.promoterHoldingPct.filter((v: number | null) => v != null).slice(-2, -1)[0] as number | undefined;
            const latestPledge = sh.pledgePct.filter((v: number | null) => v != null).slice(-1)[0] as number | undefined;
            const trend = latestPct != null && prevPct != null
              ? latestPct > prevPct + 0.2 ? "up" : latestPct < prevPct - 0.2 ? "down" : "flat"
              : null;
            const trendColor = trend === "up" ? "text-emerald-500" : trend === "down" ? "text-amber-500" : "text-muted-foreground";
            const hasPledge = latestPledge != null && latestPledge > 0;
            const pledgeAlert = hasPledge && latestPledge! > 20;
            return (
              <Card data-testid="card-promoter-holding">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2 flex-wrap">
                    <Users className="h-4 w-4 text-primary" />
                    Promoter Holding
                    {latestPct != null && (
                      <Badge variant="secondary" className={`text-[11px] font-semibold ${latestPct >= 50 ? "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" : latestPct >= 30 ? "bg-amber-500/15 text-amber-600 border-amber-500/30" : "bg-red-500/15 text-red-500 border-red-500/30"} border`}>
                        {latestPct.toFixed(1)}%
                      </Badge>
                    )}
                    {hasPledge && (
                      <Badge variant="outline" className={`text-[11px] ${pledgeAlert ? "border-red-500/50 text-red-400" : "border-amber-500/40 text-amber-500"}`}>
                        {pledgeAlert ? "⚠ " : ""}Pledge {latestPledge!.toFixed(1)}%
                      </Badge>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex gap-1.5 flex-wrap">
                    {sh.quarters.map((q: string, i: number) => {
                      const pct = sh.promoterHoldingPct[i];
                      const pledge = sh.pledgePct[i];
                      const isLatest = i === sh.quarters.length - 1;
                      return (
                        <div key={i} className={`flex-1 min-w-[60px] rounded-md border px-2 py-1.5 text-center ${isLatest ? "border-primary/40 bg-primary/5" : "bg-muted/20"}`}>
                          <div className="text-[10px] text-muted-foreground truncate">{q}</div>
                          <div className={`text-sm font-mono font-semibold mt-0.5 ${pct != null && pct >= 50 ? "text-emerald-500" : pct != null && pct >= 30 ? "text-foreground" : "text-amber-500"}`}>
                            {pct != null ? `${pct.toFixed(1)}%` : "—"}
                          </div>
                          {pledge != null && pledge > 0 && (
                            <div className={`text-[9px] mt-0.5 ${pledge > 20 ? "text-red-400" : "text-muted-foreground"}`}>
                              ↳ {pledge.toFixed(1)}% pled
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-2 flex items-center gap-1">
                    <Info className="h-3 w-3 shrink-0" />
                    Promoter pledging above 20% is a yellow flag — pledged shares can be force-sold if the stock falls, creating downward pressure.
                  </p>
                </CardContent>
              </Card>
            );
          })()}

          {/* Analyst Consensus (Wall Street / Sell-Side targets) */}
          {(() => {
            const a = forecast.analystForecast;
            const hasCoverage = a && (a.targetMean != null || (a.numberOfAnalysts ?? 0) > 0);
            if (!hasCoverage) {
              return (
                <Card data-testid="card-analyst-forecast-empty" className="border-dashed">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Target className="h-4 w-4 text-muted-foreground" />
                      Analyst Consensus
                      <span className="text-xs font-normal text-muted-foreground ml-1">(Wall Street / sell-side)</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-start gap-2.5 text-sm text-muted-foreground">
                      <Info className="h-4 w-4 mt-0.5 shrink-0" />
                      <div className="space-y-1">
                        <p>
                          No analyst coverage available for <span className="font-medium text-foreground">{forecast.companyName || forecast.ticker}</span>.
                        </p>
                        <p className="text-xs">
                          Yahoo Finance does not currently publish sell-side target prices or recommendations for this ticker. This is common for small-cap, micro-cap, and recently-listed names. Rely on the model targets above for this stock.
                        </p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            }
            const cp = forecast.currentPrice;
            const upsideMean = (a.targetMean != null && cp) ? ((a.targetMean - cp) / cp) * 100 : null;
            const upsideHigh = (a.targetHigh != null && cp) ? ((a.targetHigh - cp) / cp) * 100 : null;
            const upsideLow  = (a.targetLow  != null && cp) ? ((a.targetLow  - cp) / cp) * 100 : null;
            const recLabel = a.recommendationKey ? a.recommendationKey.replace(/_/g, " ").toUpperCase() : null;
            const recColor =
              a.recommendationMean == null ? "bg-muted text-muted-foreground border-border" :
              a.recommendationMean <= 1.7 ? "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" :
              a.recommendationMean <= 2.4 ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/25" :
              a.recommendationMean <= 3.4 ? "bg-amber-500/10 text-amber-600 border-amber-500/25" :
              "bg-red-500/10 text-red-500 border-red-500/30";
            // Latest trend bucket (period '0m' if available, else first)
            const latest = (a.trend ?? []).find((t: any) => t.period === '0m') ?? a.trend?.[0];
            const totalRecs = latest ? (latest.strongBuy + latest.buy + latest.hold + latest.sell + latest.strongSell) : 0;
            return (
              <Card data-testid="card-analyst-forecast">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2 flex-wrap">
                    <Target className="h-4 w-4 text-primary" />
                    Analyst Consensus
                    <Badge variant="secondary" className="text-[10px] font-medium">12-MONTH HORIZON</Badge>
                    <span className="text-xs font-normal text-muted-foreground">(Wall Street / sell-side)</span>
                    {a.numberOfAnalysts != null && (
                      <Badge variant="outline" className="ml-auto text-[10px]">{a.numberOfAnalysts} analyst{a.numberOfAnalysts === 1 ? "" : "s"}</Badge>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Target price tiles */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div className="rounded-lg border bg-muted/20 p-3" data-testid="tile-analyst-low">
                      <p className="text-[11px] text-muted-foreground uppercase tracking-wide">Low Target <span className="text-muted-foreground">· 12-mo</span></p>
                      <p className="text-lg font-mono font-semibold mt-0.5">{a.targetLow != null ? `${cSym}${fmt(a.targetLow, 0)}` : "—"}</p>
                      {upsideLow != null && (
                        <p className={`text-[11px] ${upsideLow >= 0 ? "text-emerald-500" : "text-red-400"}`}>{fmtPct(upsideLow, 0)} vs current</p>
                      )}
                    </div>
                    <div className="rounded-lg border-2 border-primary/40 bg-primary/5 p-3" data-testid="tile-analyst-mean">
                      <p className="text-[11px] text-primary uppercase tracking-wide font-medium">Mean Target <span className="opacity-70">· 12-mo</span></p>
                      <p className="text-lg font-mono font-bold mt-0.5">{a.targetMean != null ? `${cSym}${fmt(a.targetMean, 0)}` : "—"}</p>
                      {upsideMean != null && (
                        <p className={`text-[11px] font-medium ${upsideMean >= 0 ? "text-emerald-500" : "text-red-400"}`}>{fmtPct(upsideMean, 0)} vs current</p>
                      )}
                    </div>
                    <div className="rounded-lg border bg-muted/20 p-3" data-testid="tile-analyst-median">
                      <p className="text-[11px] text-muted-foreground uppercase tracking-wide">Median Target <span className="text-muted-foreground">· 12-mo</span></p>
                      <p className="text-lg font-mono font-semibold mt-0.5">{a.targetMedian != null ? `${cSym}${fmt(a.targetMedian, 0)}` : "—"}</p>
                    </div>
                    <div className="rounded-lg border bg-muted/20 p-3" data-testid="tile-analyst-high">
                      <p className="text-[11px] text-muted-foreground uppercase tracking-wide">High Target <span className="text-muted-foreground">· 12-mo</span></p>
                      <p className="text-lg font-mono font-semibold mt-0.5">{a.targetHigh != null ? `${cSym}${fmt(a.targetHigh, 0)}` : "—"}</p>
                      {upsideHigh != null && (
                        <p className={`text-[11px] ${upsideHigh >= 0 ? "text-emerald-500" : "text-red-400"}`}>{fmtPct(upsideHigh, 0)} vs current</p>
                      )}
                    </div>
                  </div>

                  {/* Recommendation + trend */}
                  <div className="flex flex-wrap items-center gap-3">
                    {recLabel && (
                      <Badge className={`${recColor} border text-xs px-2.5 py-1`} data-testid="badge-analyst-rec">
                        {recLabel}{a.recommendationMean != null ? ` · ${a.recommendationMean.toFixed(2)}/5` : ""}
                      </Badge>
                    )}
                    {latest && totalRecs > 0 && (
                      <div className="flex items-center gap-1.5 text-[11px]" data-testid="row-analyst-trend">
                        <span className="text-muted-foreground">Current breakdown:</span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-600/15 text-emerald-700 dark:text-emerald-400 font-mono">SB {latest.strongBuy}</span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 font-mono">B {latest.buy}</span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 font-mono">H {latest.hold}</span>
                        <span className="px-1.5 py-0.5 rounded bg-red-500/10 text-red-500 font-mono">S {latest.sell}</span>
                        <span className="px-1.5 py-0.5 rounded bg-red-600/15 text-red-600 font-mono">SS {latest.strongSell}</span>
                      </div>
                    )}
                  </div>

                  {/* Compare to model base case */}
                  {a.targetMean != null && forecast.projections?.[2]?.basePrice != null && (
                    <div className="text-[11px] text-muted-foreground border-t pt-3 flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        <span className="font-medium text-foreground">Analyst mean (12-mo):</span>{" "}
                        {cSym}{fmt(a.targetMean, 0)}
                      </span>
                      <span>
                        <span className="font-medium text-foreground">Model 3Y base:</span>{" "}
                        {cSym}{fmt(forecast.projections[2].basePrice, 0)}
                      </span>
                      <span className="text-muted-foreground/70">
                        Note: analyst targets are 12-month; model targets are 3-year. Use as a sanity check, not a substitute.
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })()}

          {/* Disruption alert */}
          {forecast.disruption.detected && (
            <div className="flex items-start gap-2.5 bg-amber-500/10 border border-amber-500/30 rounded-lg px-4 py-3 text-sm">
              <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
              <div>
                <span className="font-semibold text-amber-600 dark:text-amber-400">Disruption Detected · </span>
                <span className="text-muted-foreground">{forecast.disruption.description}</span>
                <span className="text-muted-foreground ml-1">Model restores earnings to the long-run trend trajectory (orange line) to project prices.</span>
              </div>
            </div>
          )}
          {!forecast.disruption.detected && (
            <div className="flex items-center gap-2 bg-emerald-500/5 border border-emerald-500/20 rounded-lg px-4 py-2.5 text-sm">
              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
              <span className="text-muted-foreground">{forecast.disruption.description}</span>
            </div>
          )}

          {/* Historical Price Chart */}
          <PriceHistoryChart
            ticker={(forecast as any).resolvedTicker || forecast.ticker}
            currency={forecast.currency}
          />

          {/* Screener-style Financials Panel */}
          <FinancialsPanel
            ticker={(forecast as any).resolvedTicker || forecast.ticker}
            currency={forecast.currency}
            historicals={forecast.historicals}
            roe={forecast.roe}
            isIndian={isIndianData}
          />

          {/* Balance Sheet Strength — cash / debt / net-cash trend (Indian tickers) */}
          {isIndianData && (
            <BalanceSheetStrengthCard ticker={(forecast as any).resolvedTicker || forecast.ticker} />
          )}

          {/* EPS Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2 flex-wrap">
                <TrendingUp className="h-4 w-4 text-primary" />
                EPS Trend & 3-Year Forecast
                <div className="flex items-center gap-3 ml-auto text-[11px] font-normal text-muted-foreground flex-wrap">
                  <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-sm bg-blue-500" /> Normal</span>
                  <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-sm bg-amber-500" /> Disrupted</span>
                  <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-sm bg-emerald-500 opacity-75" /> Projected</span>
                  <span className="flex items-center gap-1"><span className="inline-block w-4 border-t-2 border-dashed border-orange-400" /> Trend</span>
                  {isIndianData && chartData.some((d: any) => d.fcfPerShare != null) && (
                    <button
                      onClick={() => setShowFCFPerShare(v => !v)}
                      className={`flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${showFCFPerShare ? "text-cyan-500" : "text-muted-foreground/50"}`}
                      title="Toggle FCF/share line"
                    >
                      <span className="inline-block w-4 border-t-2 border-cyan-500" />
                      FCF/share
                    </button>
                  )}
                </div>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={280}>
                <ComposedChart data={chartData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.4} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} />
                  <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={v => `${cSym}${v}`} />
                  <Tooltip content={(props) => <CustomTooltip {...props} cSym={cSym} />} />
                  <ReferenceLine x={separatorLabel ? formatYear(separatorLabel) : undefined}
                    stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" opacity={0.6}
                    label={{ value: "Forecast →", position: "insideTopRight", fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                  />
                  <Bar dataKey="barValue" name={`Base Forecast EPS (${cSym})`} maxBarSize={48} radius={[3, 3, 0, 0]}>
                    {chartData.map((entry, idx) => (
                      <Cell
                        key={idx}
                        fill={entry.isProjected ? "#10b981" : entry.isDisrupted ? "#f59e0b" : "hsl(var(--primary))"}
                        opacity={entry.isProjected ? 0.75 : entry.isDisrupted ? 0.85 : 1}
                      />
                    ))}
                  </Bar>
                  <Line
                    dataKey="normalizedEPS"
                    name="Historical Trend (reference)"
                    stroke="#f97316"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={false}
                    type="monotone"
                  />
                  {isIndianData && showFCFPerShare && (
                    <Line
                      dataKey="fcfPerShare"
                      name={`FCF/share (${cSym})`}
                      stroke="#06b6d4"
                      strokeWidth={2}
                      type="monotone"
                      connectNulls={false}
                      dot={(dotProps: any) => {
                        const { cx, cy, payload } = dotProps;
                        if (payload.fcfPerShare == null || cx == null || cy == null) return <g key={dotProps.key} />;
                        const isNeg = payload.fcfPerShare < 0;
                        return (
                          <circle
                            key={dotProps.key}
                            cx={cx} cy={cy} r={4}
                            fill={isNeg ? "#ef4444" : "#06b6d4"}
                            stroke={isNeg ? "#ef4444" : "#06b6d4"}
                            strokeWidth={1.5}
                          />
                        );
                      }}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
              <p className="text-[11px] text-muted-foreground text-center mt-1">
                Orange line = robust trend (Theil–Sen, winsorized — reference only). Green bars = base forecast — mean-reverted to 60% of trend + 40% long-run rate, more conservative.
                {isIndianData && showFCFPerShare && chartData.some((d: any) => d.fcfPerShare != null) && (
                  <> Cyan line = FCF/share (CFO − CapEx ÷ shares); <span className="text-red-400">red dot</span> = negative FCF year.</>
                )}
              </p>
            </CardContent>
          </Card>

          {/* Revenue & Net Profit Chart */}
          {revenueData.some((d: any) => d.revenue != null) && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-primary" />
                  Revenue & Net Profit History ({isIndianData ? `${cSym} Cr` : cSym})
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={220}>
                  <ComposedChart data={revenueData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.4} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} />
                    <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={v => fmtRevAxis(v, isIndianData)} />
                    <Tooltip content={(props) => <RevenueTooltip {...props} cSym={cSym} isIndian={isIndianData} />} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="revenue" name="Revenue" maxBarSize={40} radius={[2, 2, 0, 0]}>
                      {revenueData.map((entry: any, idx: number) => (
                        <Cell key={idx} fill={entry.isDisrupted ? "#f59e0b" : "hsl(var(--primary))"} opacity={0.7} />
                      ))}
                    </Bar>
                    <Bar dataKey="netProfit" name="Net Profit" maxBarSize={40} radius={[2, 2, 0, 0]}>
                      {revenueData.map((entry: any, idx: number) => (
                        <Cell key={idx} fill={entry.isDisrupted ? "#ef4444" : "#10b981"} opacity={0.8} />
                      ))}
                    </Bar>
                  </ComposedChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          {/* Price Target Table */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Target className="h-4 w-4 text-primary" />
                Price Targets — 3 Scenarios × 3 Years
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-20 bg-card">
                    <tr className="border-b bg-muted/30">
                      <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">Scenario</th>
                      <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground">Assumption</th>
                      {forecast.projections.map((p: any) => (
                        <th key={p.year} className="text-right px-4 py-2.5 text-xs font-medium text-muted-foreground">{p.year}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {/* Current price row */}
                    <tr className="border-b bg-muted/10">
                      <td className="px-4 py-2.5 font-medium text-xs">Current Price</td>
                      <td className="px-3 py-2.5 text-xs text-muted-foreground">PE {fmt(forecast.currentPE)}</td>
                      {forecast.projections.map((p: any) => (
                        <td key={p.year} className="text-right px-4 py-2.5 font-mono text-xs text-muted-foreground">
                          {cSym}{fmt(forecast.currentPrice)}
                        </td>
                      ))}
                    </tr>

                    {/* ── Manual EPS Override Row ──────────────────────────────── */}
                    <tr className="border-b bg-yellow-500/5 border-yellow-500/20">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <Pencil className="h-3.5 w-3.5 text-yellow-600 dark:text-yellow-400" />
                          <span className="font-medium text-xs text-yellow-700 dark:text-yellow-300">EPS Override</span>
                        </div>
                        {hasCustomEPS && (
                          <button
                            onClick={resetCustomEPS}
                            className="flex items-center gap-1 mt-1 text-[10px] text-muted-foreground hover:text-red-400 transition-colors"
                            data-testid="button-reset-eps"
                          >
                            <X className="h-2.5 w-2.5" /> Reset to model
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                        Type your EPS estimate.<br />
                        <span className="text-muted-foreground">Leave blank to use model.</span>
                      </td>
                      {forecast.projections.map((p: any) => {
                        const isOverridden = !!customEPS[p.year]?.trim() && !isNaN(parseFloat(customEPS[p.year])) && parseFloat(customEPS[p.year]) > 0;
                        return (
                          <td key={p.year} className="text-right px-4 py-2.5">
                            <div className="flex flex-col items-end gap-0.5">
                              <div className="relative w-28">
                                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground pointer-events-none">{cSym}</span>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  placeholder={p.projectedEPS.toFixed(1)}
                                  value={customEPS[p.year] ?? ""}
                                  onChange={e => {
                                    const v = e.target.value;
                                    if (v === '' || /^[0-9]*\.?[0-9]*$/.test(v)) setCustomEPSYear(p.year, v);
                                  }}
                                  className={`w-full pl-5 pr-2 py-1 text-right text-xs font-mono rounded border bg-background focus:outline-none focus:ring-1 focus:ring-yellow-500/50 ${
                                    isOverridden ? "border-yellow-500/60 bg-yellow-500/5" : "border-border"
                                  }`}
                                  data-testid={`input-custom-eps-${p.year}`}
                                />
                              </div>
                              {!isOverridden && (
                                <span className="text-[9px] text-muted-foreground/50">model: {cSym}{p.projectedEPS.toFixed(2)}</span>
                              )}
                              {isOverridden && (
                                <span className="text-[9px] text-yellow-600 dark:text-yellow-400 font-medium">custom ↑</span>
                              )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>

                    {/* ── Manual PE Override Row ───────────────────────────────── */}
                    <tr className="border-b bg-yellow-500/5 border-yellow-500/20">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <Pencil className="h-3.5 w-3.5 text-yellow-600 dark:text-yellow-400" />
                          <span className="font-medium text-xs text-yellow-700 dark:text-yellow-300">PE Override</span>
                        </div>
                        {hasCustomPE && (
                          <button
                            onClick={resetCustomPE}
                            className="flex items-center gap-1 mt-1 text-[10px] text-muted-foreground hover:text-red-400 transition-colors"
                            data-testid="button-reset-pe"
                          >
                            <X className="h-2.5 w-2.5" /> Reset to model
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                        Override exit PE per scenario.<br />
                        <span className="text-muted-foreground">Leave blank to use model.</span>
                      </td>
                      <td colSpan={forecast.projections.length} className="px-3 py-2.5">
                        <div className="flex items-center justify-end gap-3">
                          {(['bear', 'base', 'bull'] as const).map((sc) => {
                            const modelPE =
                              sc === 'bear' ? forecast.assumptions.bearPE
                              : sc === 'base' ? forecast.assumptions.basePE
                              : forecast.assumptions.bullPE;
                            const raw = customPE[sc]?.trim();
                            const isOverridden = !!raw && !isNaN(parseFloat(raw)) && parseFloat(raw) > 0;
                            const color = sc === 'bear' ? 'text-red-400' : sc === 'base' ? 'text-blue-400' : 'text-emerald-500';
                            return (
                              <div key={sc} className="flex flex-col items-end gap-0.5">
                                <div className="flex items-center gap-1.5">
                                  <span className={`text-[10px] font-medium ${color} capitalize w-9 text-right`}>{sc}</span>
                                  <div className="relative w-20">
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      placeholder={modelPE.toFixed(0)}
                                      value={customPE[sc]}
                                      onChange={e => {
                                        const v = e.target.value;
                                        if (v === '' || /^[0-9]*\.?[0-9]*$/.test(v)) setCustomPEScenario(sc, v);
                                      }}
                                      className={`w-full px-2 py-1 text-right text-xs font-mono rounded border bg-background focus:outline-none focus:ring-1 focus:ring-yellow-500/50 ${
                                        isOverridden ? "border-yellow-500/60 bg-yellow-500/5" : "border-border"
                                      }`}
                                      data-testid={`input-custom-pe-${sc}`}
                                    />
                                  </div>
                                </div>
                                <span className="text-[9px] text-muted-foreground/50">model: {modelPE.toFixed(1)}</span>
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    </tr>

                    {/* Bear */}
                    <tr className="border-b">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <TrendingDown className="h-3.5 w-3.5 text-red-400" />
                          <span className="font-medium text-red-400 text-sm">Bear</span>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-[11px] text-muted-foreground leading-relaxed">
                        <div>EPS growth {fmtPct(forecast.assumptions.bearEpsCAGR * 100, 1)}/yr</div>
                        <div>
                          PE {getEffectivePE('bear', forecast.assumptions.bearPE).toFixed(0)}
                          {getEffectivePE('bear', forecast.assumptions.bearPE) !== forecast.assumptions.bearPE
                            ? <span className="ml-1 text-yellow-600 dark:text-yellow-400">(custom, model {forecast.assumptions.bearPE.toFixed(0)})</span>
                            : <> (de-rated −32%)</>}
                        </div>
                      </td>
                      {forecast.projections.map((p: any) => {
                        const effEPS = getEffectiveEPS(p.year, p.projectedEPSBear);
                        const effPE = getEffectivePE('bear', forecast.assumptions.bearPE);
                        const price = effEPS * effPE;
                        const isCustom = effEPS !== p.projectedEPSBear || effPE !== forecast.assumptions.bearPE;
                        return (
                          <td key={p.year} className="text-right px-4 py-3">
                            <div className={`font-mono font-semibold text-red-400 ${isCustom ? "underline decoration-dashed decoration-yellow-500" : ""}`}>
                              {cSym}{fmt(price)}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono">EPS {cSym}{effEPS.toFixed(2)}</div>
                            {forecast.currentPrice && (
                              <div className="text-[10px] text-red-400/70">
                                {fmtPct(((price - forecast.currentPrice) / forecast.currentPrice) * 100, 0)}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                    {/* Base */}
                    <tr className="border-b bg-primary/5">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <ChevronRight className="h-3.5 w-3.5 text-blue-400" />
                          <span className="font-medium text-blue-400 text-sm">Base</span>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-[11px] text-muted-foreground leading-relaxed">
                        <div>EPS growth {fmtPct(forecast.assumptions.baseEpsCAGR * 100, 1)}/yr</div>
                        <div>
                          PE {getEffectivePE('base', forecast.assumptions.basePE).toFixed(0)}
                          {getEffectivePE('base', forecast.assumptions.basePE) !== forecast.assumptions.basePE && (
                            <span className="ml-1 text-yellow-600 dark:text-yellow-400">(custom, model {forecast.assumptions.basePE.toFixed(0)})</span>
                          )}
                          {getEffectivePE('base', forecast.assumptions.basePE) === forecast.assumptions.basePE &&
                           (forecast.assumptions as any).peerMedianPE &&
                           (forecast.assumptions as any).rawCurrentPE &&
                           (forecast.assumptions as any).rawCurrentPE > (forecast.assumptions as any).peerMedianPE * 1.5 && (
                            <span className="ml-1 text-amber-500">(peer-adj. from {((forecast.assumptions as any).rawCurrentPE as number).toFixed(0)})</span>
                          )}
                        </div>
                        <div className="text-[10px] text-muted-foreground">60% trend + 40% long-run mean</div>
                      </td>
                      {forecast.projections.map((p: any) => {
                        const effEPS = getEffectiveEPS(p.year, p.projectedEPS);
                        const effPE = getEffectivePE('base', forecast.assumptions.basePE);
                        const price = effEPS * effPE;
                        const isCustom = effEPS !== p.projectedEPS || effPE !== forecast.assumptions.basePE;
                        return (
                          <td key={p.year} className="text-right px-4 py-3">
                            <div className={`font-mono font-semibold text-blue-400 ${isCustom ? "underline decoration-dashed decoration-yellow-500" : ""}`}>
                              {cSym}{fmt(price)}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono">EPS {cSym}{effEPS.toFixed(2)}</div>
                            {forecast.currentPrice && (
                              <div className="text-[10px] text-blue-400/70">
                                {fmtPct(((price - forecast.currentPrice) / forecast.currentPrice) * 100, 0)}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                    {/* Bull */}
                    <tr>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
                          <span className="font-medium text-emerald-500 text-sm">Bull</span>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-[11px] text-muted-foreground leading-relaxed">
                        <div>EPS growth {fmtPct(forecast.assumptions.bullEpsCAGR * 100, 1)}/yr</div>
                        <div>
                          PE {getEffectivePE('bull', forecast.assumptions.bullPE).toFixed(0)}
                          {getEffectivePE('bull', forecast.assumptions.bullPE) !== forecast.assumptions.bullPE
                            ? <span className="ml-1 text-yellow-600 dark:text-yellow-400">(custom, model {forecast.assumptions.bullPE.toFixed(0)})</span>
                            : <> (re-rated +15%)</>}
                        </div>
                        <div className="text-[10px] text-muted-foreground">Full trend, capped 22%</div>
                      </td>
                      {forecast.projections.map((p: any) => {
                        const effEPS = getEffectiveEPS(p.year, p.projectedEPSBull);
                        const effPE = getEffectivePE('bull', forecast.assumptions.bullPE);
                        const price = effEPS * effPE;
                        const isCustom = effEPS !== p.projectedEPSBull || effPE !== forecast.assumptions.bullPE;
                        return (
                          <td key={p.year} className="text-right px-4 py-3">
                            <div className={`font-mono font-semibold text-emerald-500 ${isCustom ? "underline decoration-dashed decoration-yellow-500" : ""}`}>
                              {cSym}{fmt(price)}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono">EPS {cSym}{effEPS.toFixed(2)}</div>
                            {forecast.currentPrice && (
                              <div className="text-[10px] text-emerald-500/70">
                                {fmtPct(((price - forecast.currentPrice) / forecast.currentPrice) * 100, 0)}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* PE Sensitivity */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm text-muted-foreground font-medium flex items-center gap-2">
                <BarChart3 className="h-4 w-4" />
                PE Multiple Sensitivity — {forecast.projections[2]?.year} Price Targets
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 pb-2">
              <div className="overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-20 bg-card">
                    <tr className="border-b bg-muted/30">
                      <th className="text-left px-4 py-2 font-medium text-muted-foreground">PE Multiple</th>
                      {forecast.projections.map((p: any) => (
                        <th key={p.year} className="text-right px-4 py-2 font-medium text-muted-foreground">{p.year}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sensitivityRows.map((row, i) => (
                      <tr key={i} className={`border-b ${row.isBase ? "bg-primary/8 font-semibold" : ""}`}>
                        <td className={`px-4 py-2 ${row.isBase ? "font-semibold" : "text-muted-foreground"}`}>{row.label}</td>
                        {row.targets.map((target: number, j: number) => {
                          const upside = forecast.currentPrice ? ((target - forecast.currentPrice) / forecast.currentPrice) * 100 : null;
                          return (
                            <td key={j} className="text-right px-4 py-2">
                              <span className="font-mono">{cSym}{fmt(target)}</span>
                              {upside != null && (
                                <span className={`ml-1 text-[10px] ${upside > 0 ? "text-emerald-500" : "text-red-400"}`}>
                                  ({fmtPct(upside, 0)})
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* ── Financial Services Valuation (BANK / NBFC) ───────────────────── */}
          {financialScenarios && (
            <>
            {/* ROE-based P/B check */}
            {financialScenarios.pbCheck && (
              <div className="rounded-lg border bg-muted/20 px-4 py-3 text-xs space-y-2">
                <div className="flex items-center gap-2 font-semibold text-muted-foreground uppercase tracking-wide text-[11px]">
                  <Info className="h-3.5 w-3.5" />
                  ROE-based P/B Check
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-1.5">
                  <div>
                    <span className="text-muted-foreground">Current ROE</span>
                    <span className="ml-2 font-mono font-semibold">{financialScenarios.pbCheck.roe.toFixed(1)}%</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Current P/B</span>
                    <span className="ml-2 font-mono font-semibold">{financialScenarios.pbCheck.currentPB.toFixed(1)}x</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Suggested P/B range</span>
                    <span className="ml-2 font-mono font-semibold">
                      {financialScenarios.pbCheck.range.low.toFixed(1)}x – {financialScenarios.pbCheck.range.high.toFixed(1)}x
                    </span>
                  </div>
                </div>
                {financialScenarios.pbCheck.verdict === 'expensive' && (
                  <div className="flex items-center gap-1.5 text-red-400">
                    <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                    Current P/B appears expensive relative to ROE.
                  </div>
                )}
                {financialScenarios.pbCheck.verdict === 'conservative' && (
                  <div className="flex items-center gap-1.5 text-emerald-500">
                    <TrendingDown className="h-3.5 w-3.5 shrink-0" />
                    Current P/B appears conservative relative to ROE.
                  </div>
                )}
                {financialScenarios.pbCheck.verdict === 'fair' && (
                  <div className="flex items-center gap-1.5 text-blue-400">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    Current P/B is within the ROE-justified range.
                  </div>
                )}
              </div>
            )}

            {/* Bank Risk Checks */}
            {financialScenarios.bankRiskFlags != null && (
              <div className="rounded-lg border bg-muted/20 px-4 py-3 text-xs space-y-2">
                <div className="flex items-center gap-2 font-semibold text-muted-foreground uppercase tracking-wide text-[11px]">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Bank Risk Checks
                </div>
                {financialScenarios.bankRiskFlags.length === 0 ? (
                  <div className="flex items-center gap-1.5 text-emerald-500">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    No major bank risk flags detected from available data.
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {financialScenarios.bankRiskFlags.map((flag, i) => (
                      <li key={i} className={`flex items-start gap-1.5 ${flag.level === 'high' ? 'text-red-400' : 'text-amber-400'}`}>
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          <span className="font-semibold uppercase text-[10px] tracking-wide mr-1.5">
                            {flag.level === 'high' ? 'High' : 'Medium'}
                          </span>
                          {flag.message}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* NBFC Risk Checks */}
            {financialScenarios.nbfcRiskFlags != null && (
              <div className="rounded-lg border bg-muted/20 px-4 py-3 text-xs space-y-2">
                <div className="flex items-center gap-2 font-semibold text-muted-foreground uppercase tracking-wide text-[11px]">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  NBFC Risk Checks
                </div>
                {financialScenarios.nbfcRiskFlags.length === 0 ? (
                  <div className="flex items-center gap-1.5 text-emerald-500">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    No major NBFC risk flags detected from available data.
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {financialScenarios.nbfcRiskFlags.map((flag, i) => (
                      <li key={i} className={`flex items-start gap-1.5 ${flag.level === 'high' ? 'text-red-400' : 'text-amber-400'}`}>
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          <span className="font-semibold uppercase text-[10px] tracking-wide mr-1.5">
                            {flag.level === 'high' ? 'High' : 'Medium'}
                          </span>
                          {flag.message}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Financial Forecast Assumption Overrides */}
            <div className="rounded-lg border bg-muted/10 px-4 py-3 space-y-3">
              <div className="flex items-center gap-2">
                <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                  Financial Forecast Assumption Overrides
                </span>
                {hasFinancialOverrides && (
                  <Button
                    variant="ghost" size="sm"
                    className="h-5 px-2 text-[10px] ml-auto text-muted-foreground hover:text-foreground"
                    onClick={resetFsOverrides}
                  >
                    Reset to defaults
                  </Button>
                )}
              </div>

              {/* Per-scenario overrides */}
              <div className="overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-20 bg-card">
                    <tr className="text-muted-foreground border-b">
                      <th className="text-left py-1.5 pr-3 font-medium w-16">Scenario</th>
                      <th className="text-center py-1.5 px-1.5 font-medium whitespace-nowrap">EPS Growth %</th>
                      <th className="text-center py-1.5 px-1.5 font-medium whitespace-nowrap">ROE %</th>
                      <th className="text-center py-1.5 px-1.5 font-medium whitespace-nowrap">Exit P/E</th>
                      <th className="text-center py-1.5 px-1.5 font-medium whitespace-nowrap">Exit P/B</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(['bear', 'base', 'bull'] as const).map(key => {
                      const sc = financialScenarios.rawDefaults[key];
                      const color = key === 'bear' ? 'text-red-400' : key === 'bull' ? 'text-emerald-500' : 'text-blue-400';
                      return (
                        <tr key={key} className="border-b last:border-0">
                          <td className={`py-1.5 pr-3 font-semibold ${color}`}>
                            {key.charAt(0).toUpperCase() + key.slice(1)}
                          </td>
                          <td className="py-1.5 px-1.5">
                            <Input
                              className="h-7 w-20 text-xs text-right font-mono mx-auto block"
                              placeholder={(sc.epsGrowth * 100).toFixed(0)}
                              value={fsOverrides[key].epsGrowth ?? ''}
                              onChange={e => setFsScenarioField(key, 'epsGrowth', e.target.value)}
                            />
                          </td>
                          <td className="py-1.5 px-1.5">
                            <Input
                              className="h-7 w-20 text-xs text-right font-mono mx-auto block"
                              placeholder={(sc.roe * 100).toFixed(0)}
                              value={fsOverrides[key].roe ?? ''}
                              onChange={e => setFsScenarioField(key, 'roe', e.target.value)}
                            />
                          </td>
                          <td className="py-1.5 px-1.5">
                            <Input
                              className="h-7 w-20 text-xs text-right font-mono mx-auto block"
                              placeholder={sc.exitPE != null ? sc.exitPE.toFixed(1) : '—'}
                              value={fsOverrides[key].exitPE ?? ''}
                              onChange={e => setFsScenarioField(key, 'exitPE', e.target.value)}
                            />
                          </td>
                          <td className="py-1.5 px-1.5">
                            <Input
                              className="h-7 w-20 text-xs text-right font-mono mx-auto block"
                              placeholder={sc.exitPB != null ? sc.exitPB.toFixed(1) : '—'}
                              value={fsOverrides[key].exitPB ?? ''}
                              onChange={e => setFsScenarioField(key, 'exitPB', e.target.value)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Global overrides */}
              <div className="flex flex-wrap gap-3 pt-1">
                <div>
                  <div className="text-[11px] text-muted-foreground mb-1">Dividend Payout %</div>
                  <Input
                    className="h-7 w-24 text-xs text-right font-mono"
                    placeholder={`${(financialScenarios.rawDefaults.base.dividendPayoutRatio * 100).toFixed(0)}`}
                    value={fsOverrides.dividendPayoutRatio}
                    onChange={e => setFsOverrides(prev => ({ ...prev, dividendPayoutRatio: e.target.value }))}
                  />
                </div>
                {financialScenarios.missingBVPS && (
                  <div>
                    <div className="text-[11px] text-muted-foreground mb-1">Current BVPS ({cSym})</div>
                    <Input
                      className="h-7 w-28 text-xs text-right font-mono"
                      placeholder="Enter BVPS"
                      value={fsOverrides.currentBVPS}
                      onChange={e => setFsOverrides(prev => ({ ...prev, currentBVPS: e.target.value }))}
                    />
                  </div>
                )}
                {financialScenarios.missingPB && (
                  <div>
                    <div className="text-[11px] text-muted-foreground mb-1">Current P/B</div>
                    <Input
                      className="h-7 w-24 text-xs text-right font-mono"
                      placeholder="e.g. 3.5"
                      value={fsOverrides.currentPB}
                      onChange={e => setFsOverrides(prev => ({ ...prev, currentPB: e.target.value }))}
                    />
                  </div>
                )}
              </div>
            </div>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-primary" />
                  Financial Services Valuation — P/E + P/B Method
                  <span className="ml-auto text-[11px] font-normal text-muted-foreground">
                    {financialScenarios.sectorType === 'BANK'
                      ? '40% P/E + 60% P/B (Bank weighting)'
                      : '60% P/E + 40% P/B (NBFC weighting)'}
                    {' · '}3-year horizon
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0 pb-3">
                {/* Data-missing notes */}
                {!financialScenarios.hasPE && (
                  <div className="flex items-center gap-2 mx-4 mb-3 text-[11px] text-amber-500 bg-amber-500/10 border border-amber-500/20 rounded px-3 py-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    P/E method unavailable because EPS data is missing.
                  </div>
                )}
                {!financialScenarios.hasPB && (
                  <div className="flex items-center gap-2 mx-4 mb-3 text-[11px] text-amber-500 bg-amber-500/10 border border-amber-500/20 rounded px-3 py-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    P/B method unavailable because book value data is missing.
                  </div>
                )}
                <div className="overflow-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 z-20 bg-card">
                      <tr className="border-b bg-muted/30">
                        <th className="text-left px-4 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Scenario</th>
                        <th className="text-left px-3 py-2.5 font-medium text-muted-foreground">Assumption</th>
                        <th className="text-right px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">EPS Growth</th>
                        <th className="text-right px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">ROE</th>
                        <th className="text-right px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Future EPS</th>
                        <th className="text-right px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Future BVPS</th>
                        <th className="text-right px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Exit P/E</th>
                        <th className="text-right px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Exit P/B</th>
                        <th className="text-right px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">P/E Value</th>
                        <th className="text-right px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">P/B Value</th>
                        <th className="text-right px-3 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Weighted Target</th>
                        <th className="text-right px-4 py-2.5 font-medium text-muted-foreground whitespace-nowrap">Upside</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financialScenarios.rows.map((row, i) => {
                        const isBase = row.key === 'base';
                        const isBear = row.key === 'bear';
                        const isBull = row.key === 'bull';
                        const scenarioColor = isBear ? 'text-red-400' : isBull ? 'text-emerald-500' : 'text-blue-400';
                        return (
                          <tr key={row.key} className={`border-b last:border-0 ${isBase ? 'bg-primary/5' : ''}`}>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className={`flex items-center gap-1.5 font-semibold ${scenarioColor}`}>
                                {isBear && <TrendingDown className="h-3.5 w-3.5" />}
                                {isBase && <ChevronRight className="h-3.5 w-3.5" />}
                                {isBull && <TrendingUp className="h-3.5 w-3.5" />}
                                {row.key.charAt(0).toUpperCase() + row.key.slice(1)}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-muted-foreground max-w-[200px]">
                              <span className="leading-relaxed">{row.label}</span>
                            </td>
                            <td className="text-right px-3 py-3 font-mono">
                              {(row.epsGrowth * 100).toFixed(1)}%
                            </td>
                            <td className="text-right px-3 py-3 font-mono">
                              {(row.roe * 100).toFixed(1)}%
                            </td>
                            <td className="text-right px-3 py-3 font-mono">
                              {row.futureEPS != null ? `${cSym}${row.futureEPS.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                            </td>
                            <td className="text-right px-3 py-3 font-mono">
                              {row.futureBVPS != null ? `${cSym}${row.futureBVPS.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}` : '—'}
                            </td>
                            <td className="text-right px-3 py-3 font-mono">
                              {row.exitPE != null ? `${row.exitPE.toFixed(1)}x` : '—'}
                            </td>
                            <td className="text-right px-3 py-3 font-mono">
                              {row.exitPB != null ? `${row.exitPB.toFixed(1)}x` : '—'}
                            </td>
                            <td className="text-right px-3 py-3 font-mono">
                              {row.peValue != null ? `${cSym}${row.peValue.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}` : '—'}
                            </td>
                            <td className="text-right px-3 py-3 font-mono">
                              {row.pbValue != null ? `${cSym}${row.pbValue.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}` : '—'}
                            </td>
                            <td className={`text-right px-3 py-3 font-mono font-semibold ${scenarioColor}`}>
                              {row.finalTargetPrice != null
                                ? `${cSym}${row.finalTargetPrice.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
                                : '—'}
                            </td>
                            <td className="text-right px-4 py-3 font-mono font-semibold">
                              {row.upside != null ? (
                                <span className={row.upside >= 0 ? 'text-emerald-500' : 'text-red-400'}>
                                  {row.upside >= 0 ? '+' : ''}{row.upside.toFixed(1)}%
                                </span>
                              ) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {/* Footnote */}
                <p className="text-[10px] text-muted-foreground px-4 pt-2">
                  Defaults pre-filled from sector scenario library. EPS growth and ROE are compounded over 3 years.
                  {financialScenarios.currentPB != null && (
                    <> Current P/B: {financialScenarios.currentPB.toFixed(1)}x · BVPS: {cSym}{financialScenarios.currentBVPS?.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}.</>
                  )}
                </p>
              </CardContent>
            </Card>

            {/* P/E × P/B Sensitivity */}
            {(financialScenarios.hasPE || financialScenarios.hasPB) && (() => {
              const { hasPE, hasPB, sensitivityGrid, sensColsPE, sensRowsPB, sectorType: st } = financialScenarios;
              const blendLabel = st === 'BANK' ? '40% P/E + 60% P/B' : '60% P/E + 40% P/B';
              const scenCol = (key: string) =>
                key === 'bear' ? 'text-red-400' : key === 'bull' ? 'text-emerald-500' : 'text-blue-400';
              const cellNode = (cell: { target: number | null; upside: number | null }, isHighlight: boolean) => (
                <td className={`text-right px-3 py-2 ${isHighlight ? 'bg-primary/5' : ''}`}>
                  <div className={`font-mono text-xs ${isHighlight ? 'font-semibold' : ''}`}>
                    {cell.target != null
                      ? `${cSym}${cell.target.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
                      : '—'}
                  </div>
                  {cell.upside != null && (
                    <div className={`text-[10px] ${cell.upside >= 0 ? 'text-emerald-500' : 'text-red-400'}`}>
                      {cell.upside >= 0 ? '+' : ''}{cell.upside.toFixed(1)}%
                    </div>
                  )}
                </td>
              );
              return (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm text-muted-foreground font-medium flex items-center gap-2">
                      <BarChart3 className="h-4 w-4" />
                      P/E and P/B Sensitivity — Year 3 Target Price
                      <span className="ml-auto text-[11px] font-normal">{blendLabel} · Base growth &amp; ROE</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-0 pb-3">
                    {/* Full 3×3: both P/E and P/B available */}
                    {hasPE && hasPB && (
                      <div className="overflow-auto">
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 z-20 bg-card">
                            <tr className="border-b bg-muted/30">
                              <th className="text-left px-4 py-2 font-medium text-muted-foreground whitespace-nowrap">
                                P/B ↓ &nbsp;/&nbsp; P/E →
                              </th>
                              {sensColsPE.map(col => (
                                <th key={col.key} className="text-right px-3 py-2 font-medium whitespace-nowrap">
                                  <span className={scenCol(col.key)}>
                                    {col.key.charAt(0).toUpperCase() + col.key.slice(1)}
                                  </span>
                                  {col.exitPE != null && (
                                    <span className="text-muted-foreground font-normal"> {col.exitPE.toFixed(1)}x</span>
                                  )}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {sensitivityGrid.map((row, ri) => (
                              <tr key={row.pbKey} className="border-b last:border-0">
                                <td className={`px-4 py-2 font-medium whitespace-nowrap ${scenCol(row.pbKey)}`}>
                                  {row.pbKey.charAt(0).toUpperCase() + row.pbKey.slice(1)}
                                  {row.exitPB != null && (
                                    <span className="text-muted-foreground font-normal text-[10px] ml-1">
                                      {row.exitPB.toFixed(1)}x
                                    </span>
                                  )}
                                </td>
                                {row.cells.map((cell, ci) => cellNode(cell, ri === ci))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* P/E only (P/B data missing) */}
                    {hasPE && !hasPB && (
                      <div className="overflow-auto">
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 z-20 bg-card">
                            <tr className="border-b bg-muted/30">
                              {sensColsPE.map(col => (
                                <th key={col.key} className="text-right px-4 py-2 font-medium whitespace-nowrap">
                                  <span className={scenCol(col.key)}>
                                    {col.key.charAt(0).toUpperCase() + col.key.slice(1)} P/E
                                  </span>
                                  {col.exitPE != null && (
                                    <span className="text-muted-foreground font-normal"> {col.exitPE.toFixed(1)}x</span>
                                  )}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              {sensitivityGrid[1].cells.map((cell, ci) => cellNode(cell, ci === 1))}
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* P/B only (P/E data missing) */}
                    {!hasPE && hasPB && (
                      <div className="overflow-auto">
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 z-20 bg-card">
                            <tr className="border-b bg-muted/30">
                              <th className="text-left px-4 py-2 font-medium text-muted-foreground whitespace-nowrap">Scenario</th>
                              <th className="text-right px-3 py-2 font-medium text-muted-foreground whitespace-nowrap">Exit P/B</th>
                              <th className="text-right px-3 py-2 font-medium text-muted-foreground whitespace-nowrap">Target Price</th>
                              <th className="text-right px-4 py-2 font-medium text-muted-foreground whitespace-nowrap">Upside</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sensitivityGrid.map((row, ri) => {
                              const cell = row.cells[1]; // base P/E col (all cols same when no EPS)
                              return (
                                <tr key={row.pbKey} className={`border-b last:border-0 ${ri === 1 ? 'bg-primary/5' : ''}`}>
                                  <td className={`px-4 py-2 font-medium ${scenCol(row.pbKey)}`}>
                                    {row.pbKey.charAt(0).toUpperCase() + row.pbKey.slice(1)}
                                  </td>
                                  <td className="text-right px-3 py-2 font-mono">
                                    {row.exitPB != null ? `${row.exitPB.toFixed(1)}x` : '—'}
                                  </td>
                                  <td className={`text-right px-3 py-2 font-mono ${ri === 1 ? 'font-semibold' : ''}`}>
                                    {cell.target != null
                                      ? `${cSym}${cell.target.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
                                      : '—'}
                                  </td>
                                  <td className="text-right px-4 py-2 font-mono">
                                    {cell.upside != null ? (
                                      <span className={cell.upside >= 0 ? 'text-emerald-500' : 'text-red-400'}>
                                        {cell.upside >= 0 ? '+' : ''}{cell.upside.toFixed(1)}%
                                      </span>
                                    ) : '—'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <p className="text-[10px] text-muted-foreground px-4 pt-2">
                      All cells use Base scenario EPS growth ({(financialScenarios.rawDefaults.base.epsGrowth * 100).toFixed(0)}%) and ROE ({(financialScenarios.rawDefaults.base.roe * 100).toFixed(0)}%), compounded over 3 years. Exit multiples vary across Bear / Base / Bull columns and rows.
                    </p>
                  </CardContent>
                </Card>
              );
            })()}
            {/* Sector-specific guidance notes */}
            {financialScenarios.sectorType === 'NBFC' && (
              <p className="text-[11px] text-muted-foreground px-1 flex items-start gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                NBFC valuation is highly sensitive to credit cost, funding cost and asset quality. High AUM growth is not automatically positive if GNPA, NNPA or credit cost are rising.
              </p>
            )}
            {financialScenarios.sectorType === 'BANK' && (
              <p className="text-[11px] text-muted-foreground px-1 flex items-start gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                Bank valuation should be checked using P/B and ROE, not only P/E. Deposit growth, CASA ratio, capital adequacy and asset quality are key valuation drivers.
              </p>
            )}
            <p className="text-[11px] text-muted-foreground px-1 flex items-start gap-1.5">
              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              This model is a structured valuation aid, not an investment recommendation. It depends heavily on the quality of input data and assumptions.
            </p>

            </>
          )}

          {/* ── Advanced Driver-Based Analysis (equity path only) ────────────── */}
          {(forecast as any).advanced && (() => {
            const adv = (forecast as any).advanced;
            const dr = adv.drivers;
            const sg = adv.sustainableGrowth;
            const val = adv.valuation;
            const er = adv.expectedReturn;
            const mc = adv.monteCarlo;
            const ql = adv.quality;
            const bt = adv.backtest;
            const px = nz(forecast.currentPrice);

            const verdictMeta: Record<string, { cls: string; bg: string; label: string }> = {
              attractive: { cls: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/30", label: "Attractive" },
              fair:       { cls: "text-amber-400",   bg: "bg-amber-500/10 border-amber-500/30",     label: "Fairly Valued" },
              expensive:  { cls: "text-red-400",     bg: "bg-red-500/10 border-red-500/30",         label: "Expensive" },
            };
            const vm = verdictMeta[er?.verdict] || verdictMeta.fair;
            const revUnit = isIndianData ? " Cr" : "";
            const fmtRev = (v: number | null | undefined) => {
              const x = nz(v); if (x == null) return "—";
              return `${cSym}${fmt(x, 0)}${revUnit}`;
            };

            // Client-side FCF DCF re-computation when user overrides the growth rate
            const fcfDCFBase = adv?.fcfDCF;
            const computeFcfDCFValue = (growthPct: number): number | null => {
              if (!fcfDCFBase?.fcfPerShare || !fcfDCFBase?.discountRate || !fcfDCFBase?.terminalGrowth) return null;
              const fcfPS = fcfDCFBase.fcfPerShare as number;
              const r = fcfDCFBase.discountRate as number;
              const g2 = fcfDCFBase.terminalGrowth as number;
              const g1 = Math.min(Math.max(growthPct / 100, -0.10), 0.40);
              let pv = 0;
              for (let t = 1; t <= 5; t++) {
                pv += (fcfPS * Math.pow(1 + g1, t)) / Math.pow(1 + r, t);
              }
              const fcf5 = fcfPS * Math.pow(1 + g1, 5);
              if (r - g2 > 0.01) {
                pv += (fcf5 * (1 + g2) / (r - g2)) / Math.pow(1 + r, 5);
              }
              return isFinite(pv) && pv > 0 ? pv : null;
            };
            const hasFcfDCF = fcfDCFBase?.intrinsicValue != null;
            const effectiveFcfGrowthPct = fcfGrowthOverride ?? (hasFcfDCF ? (fcfDCFBase!.growthRate as number) * 100 : null);
            const effectiveFcfDCFValue = fcfGrowthOverride != null
              ? computeFcfDCFValue(fcfGrowthOverride)
              : (hasFcfDCF ? (fcfDCFBase!.intrinsicValue as number) : null);
            const isFcfGrowthOverridden = fcfGrowthOverride != null;

            // Triangulation rows
            const triRows = [
              { k: "Forward DCF (FCFE)", v: val?.forwardDCF?.value, note: `CAPM cost of equity ${fmtPct((nz(val?.costOfEquity) ?? 0) * 100, 1)}` },
              { k: "Justified P/E (Gordon)", v: val?.justifiedPE?.value, note: val?.justifiedPE?.pe != null ? `fair P/E ${nz(val.justifiedPE.pe)?.toFixed(1)}×` : "—" },
              { k: "Relative P/E (peers)", v: val?.relativePE?.value, note: val?.relativePE?.pe != null ? `applied P/E ${nz(val.relativePE.pe)?.toFixed(1)}×` : "—" },
              ...(hasFcfDCF ? [{
                k: "FCF DCF (2-stage)",
                v: effectiveFcfDCFValue,
                note: `FCF/sh ${cSym}${(fcfDCFBase!.fcfPerShare ?? 0).toFixed(1)} · g₁ ${fmtPct((effectiveFcfGrowthPct ?? 0), 1)}${isFcfGrowthOverridden ? ' (custom)' : ''} · r ${fmtPct((fcfDCFBase!.discountRate ?? 0) * 100, 1)}`,
                isOverridden: isFcfGrowthOverridden,
              }] : []),
            ];
            const blended = nz(val?.blendedFairValue);
            const fvUpside = blended != null && px != null && px > 0 ? (blended / px - 1) * 100 : null;

            return (
            <>
              {/* Expected return banner */}
              <Card className={`border ${vm.bg}`}>
                <CardContent className="pt-5 pb-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1 flex items-center gap-1.5">
                        <Target className="h-3.5 w-3.5" /> Forward Valuation Verdict
                      </div>
                      <div className={`text-2xl font-bold ${vm.cls}`} data-testid="text-advanced-verdict">{vm.label}</div>
                      {er?.pricedForPerfection && (
                        <Badge variant="outline" className="mt-1.5 border-red-500/40 text-red-400 text-[10px]">
                          Priced for perfection
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-8 gap-y-2 text-right">
                      <div>
                        <div className="text-[11px] text-muted-foreground">Blended Fair Value</div>
                        <div className="text-lg font-bold font-mono" data-testid="text-blended-fair-value">{blended != null ? `${cSym}${fmt(blended, 0)}` : "—"}</div>
                        {fvUpside != null && (
                          <div className={`text-xs font-mono ${fvUpside >= 0 ? "text-emerald-400" : "text-red-400"}`}>{fmtPct(fvUpside, 1)} vs price</div>
                        )}
                      </div>
                      <div>
                        <div className="text-[11px] text-muted-foreground">3yr Target (Base)</div>
                        <div className="text-lg font-bold font-mono">{er?.target != null ? `${cSym}${fmt(nz(er.target), 0)}` : "—"}</div>
                        <div className={`text-xs font-mono ${(nz(er?.annualizedReturn) ?? 0) >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                          {er?.annualizedReturn != null ? `${fmtPct((nz(er.annualizedReturn) ?? 0) * 100, 1)} p.a.` : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-muted-foreground">Hurdle (Cost of Equity)</div>
                        <div className="text-lg font-bold font-mono">{val?.costOfEquity != null ? fmtPct((nz(val.costOfEquity) ?? 0) * 100, 1) : "—"}</div>
                        <div className="text-xs text-muted-foreground">CAPM</div>
                      </div>
                    </div>
                  </div>
                  {er?.commentary && <p className={`text-sm mt-3 ${vm.cls}`}>{er.commentary}</p>}
                </CardContent>
              </Card>

              {/* Valuation triangulation */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm text-muted-foreground font-medium flex items-center gap-2">
                    <Calculator className="h-4 w-4" /> Valuation Triangulation
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* FCF Growth Rate Override — visible only when FCF DCF row is present */}
                  {hasFcfDCF && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-yellow-500/5 border border-yellow-500/20 rounded-md px-3 py-2.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Pencil className="h-3.5 w-3.5 text-yellow-600 dark:text-yellow-400 shrink-0" />
                        <span className="text-xs font-medium text-yellow-700 dark:text-yellow-300 whitespace-nowrap">FCF Growth Rate (g₁)</span>
                      </div>
                      <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                        <span className="text-[11px] text-muted-foreground w-8 text-right font-mono">−10%</span>
                        <input
                          type="range"
                          min={-10}
                          max={40}
                          step={0.5}
                          value={fcfGrowthOverride ?? ((fcfDCFBase!.growthRate as number) * 100)}
                          onChange={e => setFcfGrowthOverride(parseFloat(e.target.value))}
                          className="flex-1 accent-yellow-500 cursor-pointer"
                          data-testid="slider-fcf-growth"
                        />
                        <span className="text-[11px] text-muted-foreground w-8 font-mono">40%</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-sm font-bold font-mono w-14 text-right ${isFcfGrowthOverridden ? "text-yellow-600 dark:text-yellow-400" : "text-foreground"}`}>
                          {fmtPct(effectiveFcfGrowthPct ?? 0, 1)}
                        </span>
                        {isFcfGrowthOverridden && (
                          <button
                            onClick={resetFcfGrowthOverride}
                            className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-red-400 transition-colors"
                            data-testid="button-reset-fcf-growth"
                          >
                            <X className="h-2.5 w-2.5" /> Reset
                          </button>
                        )}
                        {!isFcfGrowthOverridden && (
                          <span className="text-[10px] text-muted-foreground italic">model</span>
                        )}
                      </div>
                    </div>
                  )}
                  <div className="overflow-auto">
                    <table className="w-full text-xs border rounded-md overflow-hidden">
                      <thead className="sticky top-0 z-20 bg-card">
                        <tr className="bg-muted/40 border-b">
                          <th className="text-left px-3 py-2 text-muted-foreground font-medium">Method</th>
                          <th className="text-right px-3 py-2 text-muted-foreground font-medium">Fair Value</th>
                          <th className="text-right px-3 py-2 text-muted-foreground font-medium">vs Price</th>
                          <th className="text-left px-3 py-2 text-muted-foreground font-medium">Basis</th>
                        </tr>
                      </thead>
                      <tbody>
                        {triRows.map((r) => {
                          const fv = nz(r.v);
                          const up = fv != null && px != null && px > 0 ? (fv / px - 1) * 100 : null;
                          const rowOverridden = (r as any).isOverridden;
                          return (
                            <tr key={r.k} className={`border-b last:border-0 ${rowOverridden ? "bg-yellow-500/5" : ""}`}>
                              <td className="px-3 py-2 font-medium">
                                {r.k}
                                {rowOverridden && <span className="ml-1.5 text-[9px] text-yellow-600 dark:text-yellow-400 font-normal">(custom g₁)</span>}
                              </td>
                              <td className={`px-3 py-2 text-right font-mono font-semibold ${rowOverridden ? "text-yellow-600 dark:text-yellow-400 underline decoration-dashed" : ""}`}>{fv != null ? `${cSym}${fmt(fv, 0)}` : "—"}</td>
                              <td className={`px-3 py-2 text-right font-mono ${up == null ? "text-muted-foreground" : up >= 0 ? "text-emerald-400" : "text-red-400"}`}>{up != null ? fmtPct(up, 1) : "—"}</td>
                              <td className="px-3 py-2 text-muted-foreground">{r.note}</td>
                            </tr>
                          );
                        })}
                        <tr className="border-t-2 bg-blue-500/5">
                          <td className="px-3 py-2 font-semibold">Blended Fair Value</td>
                          <td className="px-3 py-2 text-right font-mono font-bold">{blended != null ? `${cSym}${fmt(blended, 0)}` : "—"}</td>
                          <td className={`px-3 py-2 text-right font-mono font-semibold ${fvUpside == null ? "text-muted-foreground" : fvUpside >= 0 ? "text-emerald-400" : "text-red-400"}`}>{fvUpside != null ? fmtPct(fvUpside, 1) : "—"}</td>
                          <td className="px-3 py-2 text-muted-foreground">current price {px != null ? `${cSym}${fmt(px, 0)}` : "—"}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  {val?.commentary && <p className="text-[11px] text-muted-foreground">{val.commentary}</p>}
                  {/* EV/EBITDA reference */}
                  {val?.evEbitda?.currentMultiple != null && (
                    <div className="mt-3 pt-3 border-t border-border/60 flex flex-wrap gap-x-6 gap-y-1.5 text-xs">
                      <div>
                        <span className="text-muted-foreground">EV/EBITDA (current): </span>
                        <span className={`font-mono font-semibold ${val.evEbitda.currentMultiple > 30 ? "text-red-400" : val.evEbitda.currentMultiple < 10 ? "text-emerald-400" : "text-foreground"}`}>
                          {(val.evEbitda.currentMultiple as number).toFixed(1)}×
                        </span>
                        <span className="text-muted-foreground ml-1">
                          {val.evEbitda.currentMultiple > 30 ? "(elevated)" : val.evEbitda.currentMultiple < 10 ? "(cheap)" : "(moderate)"}
                        </span>
                      </div>
                      {val.evEbitda.ebitda != null && (
                        <div>
                          <span className="text-muted-foreground">EBITDA: </span>
                          <span className="font-mono">{cSym}{fmt(val.evEbitda.ebitda as number, 0)} Cr</span>
                        </div>
                      )}
                      {val.evEbitda.ev != null && (
                        <div>
                          <span className="text-muted-foreground">Enterprise Value: </span>
                          <span className="font-mono">{cSym}{fmt(val.evEbitda.ev as number, 0)} Cr</span>
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Driver build-up */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm text-muted-foreground font-medium flex items-center gap-2">
                    <BarChart3 className="h-4 w-4" /> Driver-Based Earnings Build-Up
                    {dr?.usedFullBuildUp === false && (
                      <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-400">simplified (net-margin path)</Badge>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="overflow-auto">
                    <table className="w-full text-xs border rounded-md overflow-hidden">
                      <thead className="sticky top-0 z-20 bg-card">
                        <tr className="bg-muted/40 border-b">
                          <th className="text-left px-3 py-2 text-muted-foreground font-medium">Driver</th>
                          {(dr?.years || []).map((y: string) => (
                            <th key={y} className="text-right px-3 py-2 text-muted-foreground font-medium">{formatYear(y)}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-b">
                          <td className="px-3 py-2 font-medium">Revenue</td>
                          {(dr?.revenue || []).map((v: number, i: number) => <td key={i} className="px-3 py-2 text-right font-mono">{fmtRev(v)}</td>)}
                        </tr>
                        <tr className="border-b">
                          <td className="px-3 py-2 text-muted-foreground">Revenue growth</td>
                          {(dr?.revenueGrowth || []).map((v: number, i: number) => <td key={i} className="px-3 py-2 text-right font-mono text-muted-foreground">{fmtPct((nz(v) ?? 0) * 100, 1)}</td>)}
                        </tr>
                        {dr?.usedFullBuildUp !== false && (
                          <tr className="border-b">
                            <td className="px-3 py-2 text-muted-foreground">EBIT margin</td>
                            {(dr?.ebitMargin || []).map((v: number, i: number) => <td key={i} className="px-3 py-2 text-right font-mono text-muted-foreground">{nz(v) != null ? fmtPct((nz(v) ?? 0) * 100, 1).replace("+", "") : "—"}</td>)}
                          </tr>
                        )}
                        <tr className="border-b">
                          <td className="px-3 py-2 text-muted-foreground">Net margin</td>
                          {(dr?.netMargin || []).map((v: number, i: number) => <td key={i} className="px-3 py-2 text-right font-mono text-muted-foreground">{nz(v) != null ? fmtPct((nz(v) ?? 0) * 100, 1).replace("+", "") : "—"}</td>)}
                        </tr>
                        <tr className="border-b">
                          <td className="px-3 py-2 text-muted-foreground">Net income</td>
                          {(dr?.netIncome || []).map((v: number, i: number) => <td key={i} className="px-3 py-2 text-right font-mono text-muted-foreground">{fmtRev(v)}</td>)}
                        </tr>
                        <tr className="bg-blue-500/5">
                          <td className="px-3 py-2 font-semibold">EPS</td>
                          {(dr?.eps || []).map((v: number, i: number) => <td key={i} className="px-3 py-2 text-right font-mono font-semibold">{cSym}{nz(v) != null ? (nz(v) as number).toFixed(2) : "—"}</td>)}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  {sg && (
                    <div className="text-[11px] text-muted-foreground border-t pt-2.5 space-y-1">
                      <div className="flex flex-wrap gap-x-6 gap-y-1">
                        <span>ROE <span className="font-mono text-foreground">{sg.roe != null ? fmtPct((nz(sg.roe) ?? 0) * 100, 1).replace("+", "") : "—"}</span></span>
                        <span>Retention <span className="font-mono text-foreground">{sg.retention != null ? fmtPct((nz(sg.retention) ?? 0) * 100, 0).replace("+", "") : "—"}</span></span>
                        <span>Sustainable growth (ROE×retention) <span className="font-mono text-foreground">{sg.sgr != null ? fmtPct((nz(sg.sgr) ?? 0) * 100, 1).replace("+", "") : "—"}</span></span>
                        {sg.constraintBinding && <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-400">growth capped to sustainable rate</Badge>}
                      </div>
                      {sg.note && <p>{sg.note}</p>}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Monte Carlo */}
              {mc && (
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm text-muted-foreground font-medium flex items-center gap-2">
                      <Zap className="h-4 w-4" /> Monte Carlo — 3yr Price Distribution
                      <span className="text-[10px] text-muted-foreground font-normal">({fmt(mc.runs, 0)} simulations)</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-3 md:grid-cols-5 gap-3">
                      {[
                        { l: "P10 (bear)", v: mc.p10, c: "text-red-400" },
                        { l: "P25", v: mc.p25, c: "text-amber-400" },
                        { l: "P50 (median)", v: mc.p50, c: "text-foreground" },
                        { l: "P75", v: mc.p75, c: "text-emerald-400" },
                        { l: "P90 (bull)", v: mc.p90, c: "text-emerald-400" },
                      ].map((s) => (
                        <div key={s.l} className="rounded-md border bg-muted/20 px-3 py-2">
                          <div className="text-[10px] text-muted-foreground">{s.l}</div>
                          <div className={`text-base font-bold font-mono ${s.c}`}>{nz(s.v) != null ? `${cSym}${fmt(nz(s.v), 0)}` : "—"}</div>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-x-8 gap-y-2 text-xs">
                      <div><span className="text-muted-foreground">Prob. of loss (3yr): </span><span className={`font-mono font-semibold ${(nz(mc.probLoss) ?? 0) > 0.4 ? "text-red-400" : "text-foreground"}`}>{fmtPct((nz(mc.probLoss) ?? 0) * 100, 0).replace("+", "")}</span></div>
                      <div><span className="text-muted-foreground">Prob. beat hurdle: </span><span className={`font-mono font-semibold ${(nz(mc.probBeatHurdle) ?? 0) > 0.5 ? "text-emerald-400" : "text-foreground"}`}>{fmtPct((nz(mc.probBeatHurdle) ?? 0) * 100, 0).replace("+", "")}</span></div>
                    </div>
                    {Array.isArray(mc.histogram) && mc.histogram.length > 0 && (
                      <div className="h-48">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={mc.histogram} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                            <XAxis dataKey="x" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(v: number) => `${cSym}${fmt(v, 0)}`} interval="preserveStartEnd" />
                            <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} allowDecimals={false} />
                            <Tooltip
                              contentStyle={{ background: "hsl(var(--background))", border: "1px solid hsl(var(--border))", borderRadius: 6, fontSize: 11 }}
                              formatter={(v: number) => [`${v} runs`, "Frequency"]}
                              labelFormatter={(v: number) => `~${cSym}${fmt(v, 0)}`}
                            />
                            {px != null && <ReferenceLine x={mc.histogram.reduce((a: any, b: any) => Math.abs(b.x - px) < Math.abs(a.x - px) ? b : a).x} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" label={{ value: "price", fontSize: 9, fill: "hsl(var(--muted-foreground))" }} />}
                            <Bar dataKey="count" radius={[2, 2, 0, 0]}>
                              {mc.histogram.map((h: any, i: number) => (
                                <Cell key={i} fill={px != null && h.x < px ? "hsl(0 72% 51% / 0.55)" : "hsl(160 60% 45% / 0.6)"} />
                              ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* Earnings Quality — consolidated RAG verdict */}
              {ql && ql.available && (() => {
                const vrd = ql.verdict as string | undefined;
                const ragMeta: Record<string, { bg: string; border: string; icon: any; label: string; labelCls: string }> = {
                  "strong":   { bg: "bg-emerald-500/8", border: "border-emerald-500/30", icon: ShieldCheck,  label: "Strong",   labelCls: "text-emerald-400" },
                  "mixed":    { bg: "bg-amber-500/8",   border: "border-amber-500/30",   icon: ShieldAlert,  label: "Mixed",    labelCls: "text-amber-400"   },
                  "weak":     { bg: "bg-orange-500/8",  border: "border-orange-500/30",  icon: ShieldAlert,  label: "Weak",     labelCls: "text-orange-400"  },
                  "red-flag": { bg: "bg-red-500/8",     border: "border-red-500/30",     icon: ShieldX,      label: "Red Flag", labelCls: "text-red-400"     },
                };
                const rm = ragMeta[vrd ?? "mixed"] ?? ragMeta["mixed"];
                const QIcon = rm.icon;
                return (
                  <Card className={`border ${rm.border} ${rm.bg}`}>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-sm font-medium flex items-center gap-2 flex-wrap">
                        <QIcon className={`h-4 w-4 ${rm.labelCls}`} />
                        Earnings Quality
                        <Badge className={`text-[11px] px-2 py-0.5 ${rm.border} ${rm.bg} ${rm.labelCls} border font-semibold`}>
                          {rm.label}
                        </Badge>
                        {ql.fcfTrend && (
                          <Badge variant="outline" className={`text-[10px] ${ql.fcfTrend === "improving" ? "border-emerald-500/40 text-emerald-400" : ql.fcfTrend === "declining" ? "border-red-500/40 text-red-400" : "border-muted-foreground/30 text-muted-foreground"}`}>
                            FCF {ql.fcfTrend}
                          </Badge>
                        )}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {ql.reason && (
                        <p className="text-xs leading-relaxed text-foreground/85">{ql.reason}</p>
                      )}
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                        <div className="rounded-md border bg-background/40 px-3 py-2">
                          <div className="text-[10px] text-muted-foreground uppercase tracking-wide mb-0.5">Beneish M-Score</div>
                          <div className={`font-mono font-semibold ${nz(ql.beneishScore) != null && (nz(ql.beneishScore) as number) > -1.78 ? "text-red-400" : "text-foreground"}`}>
                            {nz(ql.beneishScore) != null ? (nz(ql.beneishScore) as number).toFixed(2) : "—"}
                          </div>
                          <div className="text-[10px] text-muted-foreground mt-0.5">{ql.beneishVerdict ?? "—"} · threshold −1.78</div>
                        </div>
                        <div className="rounded-md border bg-background/40 px-3 py-2">
                          <div className="text-[10px] text-muted-foreground uppercase tracking-wide mb-0.5">Cash Conversion</div>
                          <div className={`font-mono font-semibold ${nz(ql.cashConversion) != null && (nz(ql.cashConversion) as number) < 0.6 ? "text-amber-400" : "text-foreground"}`}>
                            {nz(ql.cashConversion) != null ? (nz(ql.cashConversion) as number).toFixed(2) : "—"}
                          </div>
                          <div className="text-[10px] text-muted-foreground mt-0.5">CFO / PAT · good ≥ 0.8</div>
                        </div>
                        <div className="rounded-md border bg-background/40 px-3 py-2">
                          <div className="text-[10px] text-muted-foreground uppercase tracking-wide mb-0.5">Accrual Ratio</div>
                          <div className={`font-mono font-semibold ${nz(ql.accrualRatio) != null && (nz(ql.accrualRatio) as number) > 0.20 ? "text-amber-400" : "text-foreground"}`}>
                            {nz(ql.accrualRatio) != null ? (nz(ql.accrualRatio) as number).toFixed(2) : "—"}
                          </div>
                          <div className="text-[10px] text-muted-foreground mt-0.5">lower is better · flag &gt; 0.20</div>
                        </div>
                      </div>
                      {Array.isArray(ql.flags) && ql.flags.length > 0 && (
                        <ul className="space-y-1.5 pt-1 border-t border-border/50">
                          {ql.flags.map((f: any, i: number) => (
                            <li key={i} className="flex items-start gap-2 text-xs">
                              <span className={`mt-1.5 h-1.5 w-1.5 rounded-full flex-shrink-0 ${f.severity === "high" ? "bg-red-500" : f.severity === "medium" ? "bg-amber-500" : "bg-yellow-500"}`} />
                              <span className={f.severity === "high" ? "text-red-400" : f.severity === "medium" ? "text-amber-400" : "text-muted-foreground"}>{f.label}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {nz(ql.qualityAdjustedTarget) != null && (
                        <div className="text-xs pt-1 border-t border-border/50 flex items-center justify-between">
                          <span className="text-muted-foreground">Quality-adjusted 3yr target</span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold">{cSym}{fmt(nz(ql.qualityAdjustedTarget), 0)}</span>
                            {nz(ql.confidenceHaircut) != null && (nz(ql.confidenceHaircut) as number) > 0 && (
                              <Badge variant="outline" className="text-[10px] border-red-500/40 text-red-400">
                                −{fmtPct((nz(ql.confidenceHaircut) ?? 0) * 100, 0).replace("+", "")} haircut
                              </Badge>
                            )}
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })()}

              {/* Backtest */}
              {bt?.available && Array.isArray(bt.rows) && bt.rows.length > 0 && (
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm text-muted-foreground font-medium flex items-center gap-2">
                      <BarChart3 className="h-4 w-4" /> Backtest — Model Replayed on Past Data
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex flex-wrap gap-x-8 gap-y-2 text-xs">
                      <div><span className="text-muted-foreground">Median abs. error: </span><span className="font-mono font-semibold">{nz(bt.medianAbsErrorPct) != null ? `${(nz(bt.medianAbsErrorPct) as number).toFixed(1)}%` : "—"}</span></div>
                      <div><span className="text-muted-foreground">Directional accuracy: </span><span className="font-mono font-semibold">{nz(bt.directionalAccuracy) != null ? `${(nz(bt.directionalAccuracy) as number).toFixed(0)}%` : "—"}</span></div>
                    </div>
                    <div className="overflow-auto">
                      <table className="w-full text-xs border rounded-md overflow-hidden">
                        <thead className="sticky top-0 z-20 bg-card">
                          <tr className="bg-muted/40 border-b">
                            <th className="text-left px-3 py-2 text-muted-foreground font-medium">As of</th>
                            <th className="text-right px-3 py-2 text-muted-foreground font-medium">Predicted EPS</th>
                            <th className="text-right px-3 py-2 text-muted-foreground font-medium">Actual EPS</th>
                            <th className="text-right px-3 py-2 text-muted-foreground font-medium">Error</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bt.rows.map((r: any, i: number) => {
                            const err = nz(r.errorPct);
                            return (
                              <tr key={i} className="border-b last:border-0">
                                <td className="px-3 py-2">{r.year ? formatYear(String(r.year)) : "—"}</td>
                                <td className="px-3 py-2 text-right font-mono">{nz(r.predicted) != null ? `${cSym}${(nz(r.predicted) as number).toFixed(2)}` : "—"}</td>
                                <td className="px-3 py-2 text-right font-mono">{nz(r.actual) != null ? `${cSym}${(nz(r.actual) as number).toFixed(2)}` : "—"}</td>
                                <td className={`px-3 py-2 text-right font-mono ${err == null ? "text-muted-foreground" : err < 0 ? "text-red-400" : err <= 15 ? "text-emerald-400" : "text-amber-400"}`}>{err != null ? `${err >= 0 ? "+" : ""}${err.toFixed(1)}%` : "—"}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-[10px] text-muted-foreground">Replays the same driver model using data available 3 years ago and compares its EPS projection against what actually happened — a sanity check on model reliability for this company.</p>
                  </CardContent>
                </Card>
              )}
            </>
            );
          })()}

          {/* ── Reverse DCF ──────────────────────────────────────────────────── */}
          {forecast.reverseDCF && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm text-muted-foreground font-medium flex items-center gap-2">
                  <Calculator className="h-4 w-4" />
                  Reverse DCF — Implied EPS Growth Rate
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Headline */}
                {(() => {
                  const rdcf = forecast.reverseDCF!;
                  // If user has overridden Base PE, re-solve live; else use server value.
                  const effectiveBasePE = getEffectivePE('base', rdcf.baseTerminalPE);
                  const peOverridden = effectiveBasePE !== rdcf.baseTerminalPE;
                  const implied = peOverridden
                    ? solveImpliedGrowth(
                        forecast.currentPrice ?? 0,
                        forecast.currentEPS ?? 0,
                        effectiveBasePE,
                        rdcf.baseDiscountRate,
                        rdcf.horizon,
                      )
                    : rdcf.impliedGrowthAtBase;
                  const base = forecast.assumptions.baseEpsCAGR;
                  const bull = forecast.assumptions.bullEpsCAGR;
                  const bear = forecast.assumptions.bearEpsCAGR;
                  const verdict = implied == null ? null
                    : implied < bear ? "below-bear"
                    : implied < base ? "below-base"
                    : implied < bull ? "above-base"
                    : "above-bull";
                  const verdictText: Record<string, string> = {
                    "below-bear":  "Market is pricing in growth below even your Bear scenario — stock may be undervalued if the business stabilises.",
                    "below-base":  "Market expects less growth than your Base forecast — potential upside if base assumptions hold.",
                    "above-base":  "Market expects more growth than your Base scenario — execution must beat consensus to justify the price.",
                    "above-bull":  "Market is pricing in growth above even your Bull scenario — significant optimism already baked in.",
                  };
                  const verdictColor: Record<string, string> = {
                    "below-bear": "text-emerald-500", "below-base": "text-emerald-400",
                    "above-base": "text-amber-400",  "above-bull":  "text-red-400",
                  };
                  return (
                    <div className="space-y-3">
                      {/* Key metric */}
                      <div className="flex flex-wrap items-end gap-6">
                        <div>
                          <div className="text-[11px] text-muted-foreground uppercase tracking-wide mb-0.5">
                            Implied EPS CAGR ({(rdcf.baseDiscountRate * 100).toFixed(0)}% discount · {rdcf.horizon}yr · exit PE {effectiveBasePE.toFixed(0)}
                            {peOverridden && <span className="text-yellow-600 dark:text-yellow-400"> (custom)</span>})
                          </div>
                          {implied != null ? (
                            <div className={`text-3xl font-bold font-mono ${verdict ? verdictColor[verdict] : ""}`}>
                              {fmtPct(implied * 100, 1)}
                            </div>
                          ) : (
                            <div className="text-lg font-mono text-muted-foreground">Out of range</div>
                          )}
                        </div>
                        {/* Scenario comparison bar */}
                        <div className="flex-1 min-w-[220px]">
                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground mb-1">
                            <span className="text-red-400">Bear {fmtPct(bear * 100, 1)}</span>
                            <span className="mx-1">·</span>
                            <span className="text-blue-400">Base {fmtPct(base * 100, 1)}</span>
                            <span className="mx-1">·</span>
                            <span className="text-emerald-400">Bull {fmtPct(bull * 100, 1)}</span>
                          </div>
                          <div className="relative h-2 rounded-full bg-muted overflow-visible">
                            {/* Coloured track */}
                            <div className="absolute inset-0 flex rounded-full overflow-hidden">
                              <div className="flex-1 bg-red-500/30" />
                              <div className="flex-1 bg-amber-500/30" />
                              <div className="flex-1 bg-emerald-500/30" />
                            </div>
                            {/* Implied marker */}
                            {implied != null && (
                              <div
                                className="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full border-2 border-white bg-blue-500 shadow"
                                style={{
                                  left: `${Math.min(100, Math.max(0, ((implied - bear) / Math.max(bull - bear, 0.01)) * 100))}%`,
                                }}
                              />
                            )}
                          </div>
                        </div>
                      </div>
                      {/* Verdict */}
                      {verdict && (
                        <p className={`text-sm ${verdictColor[verdict]}`}>{verdictText[verdict]}</p>
                      )}
                    </div>
                  );
                })()}

                {/* Sensitivity grid */}
                <div>
                  <div className="text-[11px] text-muted-foreground mb-2">
                    Implied EPS CAGR at different discount rates and exit PE multiples:
                  </div>
                  <div className="overflow-auto">
                    <table className="w-full text-xs border rounded-md overflow-hidden">
                      <thead className="sticky top-0 z-20 bg-card">
                        <tr className="bg-muted/40 border-b">
                          <th className="text-left px-3 py-2 text-muted-foreground font-medium">Exit PE</th>
                          {[0.10, 0.12, 0.14].map(r => (
                            <th key={r} className={`text-right px-3 py-2 font-medium ${r === 0.12 ? "text-blue-400" : "text-muted-foreground"}`}>
                              {(r * 100).toFixed(0)}% WACC {r === 0.12 ? "(base)" : ""}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {[0.75, 1.00, 1.25].map((mult, rowIdx) => {
                          const rdcfBasePE = getEffectivePE('base', forecast.reverseDCF!.baseTerminalPE);
                          const peOverriddenLocal = rdcfBasePE !== forecast.reverseDCF!.baseTerminalPE;
                          const pe = Math.round(rdcfBasePE * mult);
                          return (
                            <tr key={mult} className={`border-b last:border-0 ${mult === 1.00 ? "bg-blue-500/5" : ""}`}>
                              <td className="px-3 py-2 font-medium">
                                PE {pe}
                                {mult === 1.00 && <span className="ml-1 text-[10px] text-muted-foreground">(base{peOverriddenLocal ? ", custom" : ""})</span>}
                                {mult === 0.75 && <span className="ml-1 text-[10px] text-muted-foreground">(−25%)</span>}
                                {mult === 1.25 && <span className="ml-1 text-[10px] text-muted-foreground">(+25%)</span>}
                              </td>
                              {[0.10, 0.12, 0.14].map(r => {
                                const g = peOverriddenLocal
                                  ? solveImpliedGrowth(
                                      forecast.currentPrice ?? 0,
                                      forecast.currentEPS ?? 0,
                                      pe,
                                      r,
                                      forecast.reverseDCF!.horizon,
                                    )
                                  : (forecast.reverseDCF!.sensitivity.find(
                                      (s: { discountRate: number; terminalPE: number; impliedGrowth: number | null }) =>
                                        s.discountRate === r && s.terminalPE === pe
                                    )?.impliedGrowth ?? null);
                                const baseCagr = forecast.assumptions.baseEpsCAGR;
                                const color = g == null ? "text-muted-foreground"
                                  : g < forecast.assumptions.bearEpsCAGR ? "text-emerald-500"
                                  : g < baseCagr ? "text-emerald-400"
                                  : g < forecast.assumptions.bullEpsCAGR ? "text-amber-400"
                                  : "text-red-400";
                                return (
                                  <td key={r} className={`text-right px-3 py-2 font-mono font-semibold ${color} ${r === 0.12 && mult === 1.00 ? "bg-blue-500/10" : ""}`}>
                                    {g != null ? fmtPct(g * 100, 1) : "—"}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1.5">
                    Green = market pricing below your scenario (potential upside) · Red = market pricing in more than Bull scenario (expensive)
                  </p>
                </div>

                {/* Method note */}
                <div className="text-[10px] text-muted-foreground space-y-1.5 border-t pt-2.5">
                  <p className="font-medium text-muted-foreground/90">How this is calculated</p>
                  <p>
                    Instead of forecasting EPS growth and computing a price target, we do the reverse:
                    we ask <em>what EPS growth rate would justify today's market price?</em>
                    The price the market is paying today must equal the present value of (a) the next {forecast.reverseDCF!.horizon} years of earnings,
                    plus (b) a terminal value at the end of year {forecast.reverseDCF!.horizon} (= EPS in that year × exit PE).
                    We solve numerically (bisection) for the single growth rate <code>g</code> that makes those two sides match.
                  </p>
                  <p className="font-mono text-[10px] text-foreground/70">
                    Price = Σ(t=1..{forecast.reverseDCF!.horizon}) [EPS₀·(1+g)<sup>t</sup> / (1+r)<sup>t</sup>] &nbsp;+&nbsp; EPS₀·(1+g)<sup>{forecast.reverseDCF!.horizon}</sup>·PE / (1+r)<sup>{forecast.reverseDCF!.horizon}</sup>
                  </p>
                  <p>
                    <strong>Inputs used:</strong>{" "}
                    EPS₀ = last reported positive EPS = {cSym}{forecast.currentEPS?.toFixed(2) ?? "—"};{" "}
                    Price = today's market price = {cSym}{forecast.currentPrice?.toFixed(2) ?? "—"};{" "}
                    r = discount rate (WACC), default 12%;{" "}
                    PE = exit multiple at year {forecast.reverseDCF!.horizon} = your Base PE ({getEffectivePE('base', forecast.reverseDCF!.baseTerminalPE).toFixed(0)}
                    {getEffectivePE('base', forecast.reverseDCF!.baseTerminalPE) !== forecast.reverseDCF!.baseTerminalPE && <span className="text-yellow-600 dark:text-yellow-400"> — your override</span>}).
                  </p>
                  <p>
                    <strong>How your overrides flow in:</strong> the <strong>Base PE override</strong> above directly replaces the exit PE in this calculation
                    (both the headline number and the sensitivity grid re-solve live). Your per-year <strong>EPS overrides</strong> apply to the forward
                    price-target table only — they don't change EPS₀ here, because the reverse DCF anchors on the <em>last reported</em> EPS so it answers
                    "what does the market believe?" rather than "what do I believe?". To stress-test that, change the exit PE — that's the lever the market
                    is implicitly pricing.
                  </p>
                  <p>
                    <strong>How to read the result:</strong> compare the implied CAGR to your Bear / Base / Bull EPS growth assumptions in the bar above.
                    If implied {"<"} Base, the market expects less growth than your view (potential upside). If implied {">"} Bull, the market is already
                    pricing in more growth than even your optimistic case (expensive).
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Assumptions */}
          <Card className="border-muted/60">
            <CardContent className="pt-4 pb-4">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3 flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5" /> Model Assumptions
              </h4>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-x-8 gap-y-3 text-xs">
                <div className="flex justify-between md:flex-col">
                  <span className="text-muted-foreground">Raw Trend CAGR</span>
                  <span className="font-semibold font-mono">{fmtPct(forecast.assumptions.rawEpsCAGR * 100, 1)}</span>
                </div>
                <div className="flex justify-between md:flex-col">
                  <span className="text-muted-foreground">Bear EPS Growth</span>
                  <span className="font-semibold font-mono text-red-400">{fmtPct(forecast.assumptions.bearEpsCAGR * 100, 1)}</span>
                </div>
                <div className="flex justify-between md:flex-col">
                  <span className="text-muted-foreground">Base EPS Growth</span>
                  <span className="font-semibold font-mono text-blue-400">{fmtPct(forecast.assumptions.baseEpsCAGR * 100, 1)}</span>
                </div>
                <div className="flex justify-between md:flex-col">
                  <span className="text-muted-foreground">Bull EPS Growth</span>
                  <span className="font-semibold font-mono text-emerald-500">{fmtPct(forecast.assumptions.bullEpsCAGR * 100, 1)}</span>
                </div>
                <div className="flex justify-between md:flex-col">
                  <span className="text-muted-foreground">Bear PE</span>
                  <span className="font-semibold font-mono text-red-400">{forecast.assumptions.bearPE.toFixed(0)} (−32%)</span>
                </div>
                <div className="flex justify-between md:flex-col">
                  <span className="text-muted-foreground">Base PE</span>
                  <div>
                    <span className="font-semibold font-mono">{forecast.assumptions.basePE.toFixed(0)}</span>
                    {(forecast.assumptions as any).peerMedianPE &&
                     (forecast.assumptions as any).rawCurrentPE &&
                     (forecast.assumptions as any).rawCurrentPE > (forecast.assumptions as any).peerMedianPE * 1.5 && (
                      <span className="text-[10px] text-amber-500 ml-1">peer-adj.</span>
                    )}
                  </div>
                </div>
                {(forecast.assumptions as any).peerMedianPE && (
                  <div className="flex justify-between md:flex-col">
                    <span className="text-muted-foreground">Peer Median PE</span>
                    <span className="font-semibold font-mono text-muted-foreground">
                      {((forecast.assumptions as any).peerMedianPE as number).toFixed(0)}
                      {(forecast.assumptions as any).rawCurrentPE && (
                        <span className="text-[10px] ml-1">(co: {((forecast.assumptions as any).rawCurrentPE as number).toFixed(0)})</span>
                      )}
                    </span>
                  </div>
                )}
                <div className="flex justify-between md:flex-col">
                  <span className="text-muted-foreground">Bull PE</span>
                  <span className="font-semibold font-mono text-emerald-500">{forecast.assumptions.bullPE.toFixed(0)} (+15%)</span>
                </div>
                <div className="flex justify-between md:flex-col">
                  <span className="text-muted-foreground">Start EPS (normalized)</span>
                  <span className="font-semibold font-mono">{cSym}{forecast.assumptions.startEPS.toFixed(2)}</span>
                </div>
                <div className="flex justify-between md:flex-col col-span-2">
                  <span className="text-muted-foreground">Disrupted Years (excl. from trend)</span>
                  <span className="font-medium">
                    {forecast.disruption.disruptedYears.length > 0
                      ? forecast.disruption.disruptedYears.map(formatYear).join(", ")
                      : "None"}
                  </span>
                </div>
                <div className="flex justify-between md:flex-col col-span-2">
                  <span className="text-muted-foreground">Methodology</span>
                  <span className="text-foreground/70">Log-linear regression → mean reversion to {isIndianData ? '12%' : 'market-specific'} long-run rate · Each scenario uses independent EPS growth + PE assumption · Data: {isIndianData ? 'Screener.in' : 'Yahoo Finance'}</span>
                </div>
              </div>
            </CardContent>
          </Card>

          <p className="text-[11px] text-muted-foreground px-1 flex items-start gap-1.5">
            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            This is a fundamental earnings-restoration model. It does not account for structural changes in the business, industry disruption, or M&A activity.
            Price targets are derived from EPS trend × current PE. Adjust the PE multiple based on your view of the business quality.
            Data sourced from {isIndianData ? 'Screener.in (Indian equities)' : 'Yahoo Finance (global equities)'}. Not investment advice.
          </p>
        </div>
      )}
    </div>
  );
}

function MetricTile({ label, value, sub, icon: Icon, className }: {
  label: string; value: string; sub?: string; icon?: any; className?: string;
}) {
  return (
    <div className="bg-muted/30 rounded-lg p-3 text-center" data-testid={`tile-${label.replace(/\s+/g, '-').toLowerCase()}`}>
      <div className="flex items-center justify-center gap-1 mb-1">
        {Icon && <Icon className="h-3.5 w-3.5 text-foreground/70" />}
        <span className="text-[11px] text-foreground/70 font-semibold uppercase tracking-wide">{label}</span>
      </div>
      <div className={`text-lg font-bold font-mono text-foreground ${className || ""}`}>{value}</div>
      {sub && <div className="text-[10px] text-foreground/65 font-medium mt-0.5">{sub}</div>}
    </div>
  );
}

/** Balance Sheet Strength — cash, investments, borrowings & net cash trend (₹ Cr).
 *  Data comes from /api/forensic/:ticker (Screener balance sheet), Indian stocks only. */
function BalanceSheetStrengthCard({ ticker }: { ticker: string }) {
  const { data, isLoading } = useQuery<any>({
    queryKey: ["forensic-bs", ticker],
    queryFn: () => api.getForensicData(ticker),
    enabled: !!ticker,
    staleTime: 30 * 60 * 1000,
    retry: 1,
  });

  if (isLoading) {
    return (
      <Card data-testid="card-balance-sheet-strength">
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Building2 className="h-4 w-4 text-primary" />
            Balance Sheet Strength
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-24 w-full" />
        </CardContent>
      </Card>
    );
  }

  // fetchForensicData returns {status:'error'} objects — gate on status==='ok'
  if (!data || data.status !== "ok") return null;

  const bs = data.balanceSheet || {};
  const allYears: string[] = data.years || [];
  const n = allYears.length;
  if (n === 0) return null;

  // Show up to the last 5 years
  const count = Math.min(5, n);
  const start = n - count;
  const years = allYears.slice(start);
  const pick = (arr: (number | null)[] | undefined) =>
    years.map((_, i) => (arr && arr.length === n ? arr[start + i] : arr?.[start + i] ?? null));

  const cash = pick(bs.cash);
  const investments = pick(bs.investments);
  const borrowings = pick(bs.borrowings);
  const netCash = years.map((_, i) => {
    const c = cash[i], inv = investments[i], b = borrowings[i];
    if (c == null && inv == null && b == null) return null;
    return (c ?? 0) + (inv ?? 0) - (b ?? 0);
  });

  const hasAny = [...cash, ...investments, ...borrowings].some(v => v != null);
  if (!hasAny) return null;

  const latestNet = netCash[netCash.length - 1];
  const fmtCr = (v: number | null) =>
    v == null ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: 0 });

  const rows: { label: string; values: (number | null)[]; cls?: (v: number | null) => string }[] = [
    { label: "Cash & Equivalents", values: cash },
    { label: "Investments", values: investments },
    { label: "Borrowings", values: borrowings, cls: v => (v != null && v > 0 ? "text-amber-500" : "") },
    { label: "Net Cash", values: netCash, cls: v => (v == null ? "" : v >= 0 ? "text-emerald-500 font-semibold" : "text-red-400 font-semibold") },
  ];

  return (
    <Card data-testid="card-balance-sheet-strength">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2 flex-wrap">
          <Building2 className="h-4 w-4 text-primary" />
          Balance Sheet Strength
          <span className="text-xs font-normal text-muted-foreground">(₹ Cr, from Screener)</span>
          {latestNet != null && (
            <Badge
              variant="secondary"
              className={`text-[11px] font-semibold border ml-auto ${latestNet >= 0 ? "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" : "bg-red-500/15 text-red-500 border-red-500/30"}`}
              data-testid="badge-net-cash"
            >
              {latestNet >= 0 ? "Net Cash" : "Net Debt"} ₹{fmtCr(Math.abs(latestNet))} Cr
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto md:overflow-x-visible">
          <table className="w-full text-sm" data-testid="table-balance-sheet-strength">
            <thead className="sticky top-0 z-20 bg-card">
              <tr className="text-muted-foreground text-xs border-b">
                <th className="text-left py-1.5 pr-2 font-medium"></th>
                {years.map((y, i) => (
                  <th key={i} className={`text-right py-1.5 px-2 font-medium whitespace-nowrap ${i === years.length - 1 ? "text-foreground" : ""}`}>{y}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.label} className="border-b last:border-0 border-border/40">
                  <td className="py-1.5 pr-2 text-muted-foreground whitespace-nowrap">{r.label}</td>
                  {r.values.map((v, i) => (
                    <td key={i} className={`text-right py-1.5 px-2 font-mono ${r.cls ? r.cls(v) : ""} ${i === years.length - 1 ? "bg-primary/5" : ""}`}>
                      {fmtCr(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-muted-foreground mt-2 flex items-center gap-1">
          <Info className="h-3 w-3 shrink-0" />
          Net Cash = Cash &amp; Equivalents + Investments − Borrowings. A rising net-cash trend signals balance-sheet strength; verify against the AI narrative above.
        </p>
      </CardContent>
    </Card>
  );
}

function FinancialsPanel({ ticker, currency, historicals, roe, isIndian }: {
  ticker: string;
  currency?: string;
  historicals: {
    years: string[];
    sales: (number | null)[];
    netProfit: (number | null)[];
    eps: (number | null)[];
    opm: (number | null)[];
    expenses?: (number | null)[];
    operatingProfit?: (number | null)[];
    otherIncome?: (number | null)[];
    interest?: (number | null)[];
    depreciation?: (number | null)[];
    profitBeforeTax?: (number | null)[];
    taxPct?: (number | null)[];
    dividendPayoutPct?: (number | null)[];
    ttm?: {
      sales: number | null; expenses: number | null; operatingProfit: number | null;
      opm: number | null; otherIncome: number | null; interest: number | null;
      depreciation: number | null; profitBeforeTax: number | null; taxPct: number | null;
      netProfit: number | null; eps: number | null; dividendPayoutPct: number | null;
    } | null;
  };
  roe: number | null;
  isIndian: boolean;
}) {
  const { data: priceData } = useQuery<{ prices: { date: string; close: number }[] }>({
    queryKey: ["/api/stock-prices", ticker, "10y", currency, "financials"],
    queryFn: async () => {
      const qs = new URLSearchParams({ range: "10y" });
      if (currency) qs.set("currency", currency);
      const r = await fetch(`/api/stock-prices/${encodeURIComponent(ticker)}?${qs.toString()}`);
      if (!r.ok) throw new Error("no prices");
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const years = historicals.years || [];
  const sales = historicals.sales || [];
  const netProfit = historicals.netProfit || [];
  const eps = historicals.eps || [];
  const opm = historicals.opm || [];
  const expenses = historicals.expenses || [];
  const operatingProfit = historicals.operatingProfit || [];
  const otherIncome = historicals.otherIncome || [];
  const interest = historicals.interest || [];
  const depreciation = historicals.depreciation || [];
  const profitBeforeTax = historicals.profitBeforeTax || [];
  const taxPct = historicals.taxPct || [];
  const dividendPayoutPct = historicals.dividendPayoutPct || [];
  const ttm = historicals.ttm || null;
  const n = years.length;

  // Compounded growth helper: needs starts > 0 to be meaningful
  const cagr = (series: (number | null)[], periodYears: number): number | null => {
    if (series.length < periodYears + 1) return null;
    const last = series[series.length - 1];
    const first = series[series.length - 1 - periodYears];
    if (last == null || first == null || first <= 0 || last <= 0) return null;
    return (Math.pow(last / first, 1 / periodYears) - 1) * 100;
  };

  // YoY series (for the P&L table)
  const yoy = (series: (number | null)[]): (number | null)[] =>
    series.map((v, i) => {
      if (i === 0 || v == null) return null;
      const prev = series[i - 1];
      if (prev == null || prev <= 0) return null;
      return ((v - prev) / prev) * 100;
    });

  const salesYoY = yoy(sales);
  const profitYoY = yoy(netProfit);
  const netMargin = sales.map((s, i) => {
    const np = netProfit[i];
    if (s == null || s <= 0 || np == null) return null;
    return (np / s) * 100;
  });

  // Stock price CAGR — annualised by actual elapsed years; only reports if full horizon is available
  const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;
  const priceCAGR = (yearsBack: number): number | null => {
    const prices = priceData?.prices || [];
    if (prices.length < 2) return null;
    const last = prices[prices.length - 1];
    if (!last || last.close <= 0) return null;
    const lastMs = new Date(last.date).getTime();
    const earliestMs = new Date(prices[0].date).getTime();
    const availableYears = (lastMs - earliestMs) / MS_PER_YEAR;
    // Require enough listing history for the requested horizon (5% tolerance for trading-day gaps)
    if (availableYears < yearsBack * 0.95) return null;
    const cutoffMs = lastMs - yearsBack * MS_PER_YEAR;
    // Find the price nearest to (and on/before) the cutoff date
    let startIdx = 0;
    for (let i = prices.length - 1; i >= 0; i--) {
      if (new Date(prices[i].date).getTime() <= cutoffMs) { startIdx = i; break; }
    }
    const start = prices[startIdx];
    if (!start || start.close <= 0) return null;
    const elapsedYears = (lastMs - new Date(start.date).getTime()) / MS_PER_YEAR;
    if (elapsedYears <= 0) return null;
    if (elapsedYears < 1.01) return ((last.close - start.close) / start.close) * 100;
    return (Math.pow(last.close / start.close, 1 / elapsedYears) - 1) * 100;
  };

  const unit = isIndian ? "Rs. Cr" : currency || "USD";
  const SYMS: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", JPY: "¥", HKD: "HK$", SGD: "S$", AUD: "A$", CAD: "C$" };
  const cSym = SYMS[(currency || "INR").toUpperCase()] || `${(currency || "INR")} `;

  const fmtN = (v: number | null): string => v == null ? "—" : v.toLocaleString(undefined, { maximumFractionDigits: 0 });
  const fmtP = (v: number | null, dp = 1): string => v == null ? "—" : `${v >= 0 ? "" : ""}${v.toFixed(dp)}%`;
  const fmtE = (v: number | null): string => v == null ? "—" : v.toFixed(2);
  const fmtYoY = (v: number | null): string => v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(0)}%`;
  const colorYoY = (v: number | null): string => v == null ? "text-foreground/60" : v >= 0 ? "text-emerald-600 dark:text-emerald-500" : "text-rose-600 dark:text-rose-500";

  // Helper: row is present only if any cell has data (so non-Indian/Yahoo doesn't show empty rows)
  const hasAny = (arr: (number | null)[]): boolean => arr.some(v => v != null);

  // TTM column values aligned to each row
  const ttmCellByRow: Record<string, number | null> = ttm ? {
    "Sales": ttm.sales,
    "Expenses": ttm.expenses,
    "Operating Profit": ttm.operatingProfit,
    "OPM %": ttm.opm,
    "Other Income": ttm.otherIncome,
    "Interest": ttm.interest,
    "Depreciation": ttm.depreciation,
    "Profit before tax": ttm.profitBeforeTax,
    "Tax %": ttm.taxPct,
    "Net Profit": ttm.netProfit,
    "EPS": ttm.eps,
    "Net Margin %": ttm.sales && ttm.sales > 0 && ttm.netProfit != null ? (ttm.netProfit / ttm.sales) * 100 : null,
    "Sales YoY": ttm.sales != null && sales[sales.length - 1] != null && (sales[sales.length - 1] as number) > 0 ? ((ttm.sales - (sales[sales.length - 1] as number)) / (sales[sales.length - 1] as number)) * 100 : null,
    "Profit YoY": ttm.netProfit != null && netProfit[netProfit.length - 1] != null && (netProfit[netProfit.length - 1] as number) > 0 ? ((ttm.netProfit - (netProfit[netProfit.length - 1] as number)) / (netProfit[netProfit.length - 1] as number)) * 100 : null,
    "Dividend Payout %": ttm.dividendPayoutPct,
  } : {};

  type Row = { label: string; cells: (string | null)[]; ttmCell?: string; cellClass?: (i: number) => string; ttmClass?: string; bold?: boolean; show: boolean };

  const makeRow = (label: string, series: (number | null)[], formatter: (v: number | null) => string, opts: { bold?: boolean; cellClass?: (i: number) => string; ttmClass?: string } = {}): Row => {
    const ttmVal = ttmCellByRow[label];
    return {
      label,
      cells: series.map(formatter),
      ttmCell: ttm ? formatter(ttmVal ?? null) : undefined,
      cellClass: opts.cellClass,
      ttmClass: opts.ttmClass ?? (opts.cellClass ? opts.cellClass(-1) : undefined),
      bold: opts.bold,
      show: hasAny(series) || ttmVal != null,
    };
  };

  const rows: Row[] = [
    makeRow("Sales", sales, fmtN, { bold: true }),
    makeRow("Expenses", expenses, fmtN),
    makeRow("Operating Profit", operatingProfit, fmtN, { bold: true }),
    makeRow("OPM %", opm, v => fmtP(v, 0)),
    makeRow("Other Income", otherIncome, fmtN),
    makeRow("Interest", interest, fmtN),
    makeRow("Depreciation", depreciation, fmtN),
    makeRow("Profit before tax", profitBeforeTax, fmtN, { bold: true }),
    {
      label: "Tax %",
      cells: taxPct.map(v => fmtP(v, 0)),
      ttmCell: ttm ? fmtP(ttm.taxPct, 0) : undefined,
      bold: false,
      show: hasAny(taxPct) || ttm?.taxPct != null,
    },
    makeRow("Net Profit", netProfit, fmtN, { bold: true }),
    makeRow("EPS", eps, fmtE),
    makeRow("Net Margin %", netMargin, v => fmtP(v, 1)),
    makeRow("Sales YoY", salesYoY, fmtYoY, { cellClass: (i) => i < 0 ? colorYoY(ttmCellByRow["Sales YoY"]) : colorYoY(salesYoY[i]) }),
    makeRow("Profit YoY", profitYoY, fmtYoY, { cellClass: (i) => i < 0 ? colorYoY(ttmCellByRow["Profit YoY"]) : colorYoY(profitYoY[i]) }),
    {
      label: "Dividend Payout %",
      cells: dividendPayoutPct.map(v => fmtP(v, 0)),
      ttmCell: ttm ? fmtP(ttm.dividendPayoutPct, 0) : undefined,
      show: hasAny(dividendPayoutPct) || ttm?.dividendPayoutPct != null,
    },
  ];

  const visibleRows = rows.filter(r => r.show);

  const cagrBox = (title: string, items: { label: string; value: number | null }[]) => (
    <div className="border border-border rounded-lg p-3 bg-card" data-testid={`cagr-box-${title.replace(/\s+/g, "-").toLowerCase()}`}>
      <div className="text-xs font-semibold text-foreground mb-2">{title}</div>
      <div className="space-y-1">
        {items.map(it => (
          <div key={it.label} className="flex justify-between items-center text-xs">
            <span className="text-foreground/70">{it.label}:</span>
            <span className={`font-mono font-semibold ${it.value == null ? "text-foreground/50" : it.value >= 0 ? "text-foreground" : "text-rose-600 dark:text-rose-500"}`}>
              {it.value == null ? "—" : `${it.value >= 0 ? "" : ""}${it.value.toFixed(0)}%`}
            </span>
          </div>
        ))}
      </div>
    </div>
  );

  if (n === 0) return null;

  return (
    <Card data-testid="card-financials">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2 flex-wrap">
          <BarChart3 className="h-4 w-4 text-primary" />
          Financials
          <span className="text-xs font-normal text-foreground/70">Standalone figures in {unit}{!isIndian ? ` (${cSym})` : ""}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="overflow-x-auto md:overflow-x-visible">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-20 bg-card">
              <tr className="border-b border-border">
                <th className="text-left py-2 pr-3 font-semibold text-foreground sticky left-0 bg-card">&nbsp;</th>
                {years.map(y => (
                  <th key={y} className="text-right py-2 px-2 font-semibold text-foreground/80 whitespace-nowrap">{y}</th>
                ))}
                {ttm && (
                  <th className="text-right py-2 px-2 font-semibold text-primary whitespace-nowrap border-l border-border" data-testid="th-ttm">TTM</th>
                )}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, rIdx) => (
                <tr key={row.label} className={`border-b border-border/50 ${rIdx % 2 === 0 ? "" : "bg-muted/20"}`}>
                  <td className={`py-1.5 pr-3 sticky left-0 ${rIdx % 2 === 0 ? "bg-card" : "bg-muted/20"} ${row.bold ? "font-semibold text-foreground" : "text-foreground/80"}`}>
                    {row.label}
                  </td>
                  {row.cells.map((c, i) => (
                    <td key={i} className={`text-right py-1.5 px-2 font-mono whitespace-nowrap ${row.cellClass ? row.cellClass(i) : "text-foreground"}`}>
                      {c}
                    </td>
                  ))}
                  {ttm && (
                    <td className={`text-right py-1.5 px-2 font-mono whitespace-nowrap border-l border-border font-semibold ${row.ttmClass || "text-foreground"}`} data-testid={`td-ttm-${row.label.replace(/\s+/g, "-").toLowerCase()}`}>
                      {row.ttmCell ?? "—"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {cagrBox("Compounded Sales Growth", [
            { label: "10 Years", value: cagr(sales, 10) },
            { label: "5 Years", value: cagr(sales, 5) },
            { label: "3 Years", value: cagr(sales, 3) },
            { label: ttm ? "TTM" : "Latest YoY", value: ttm ? (ttmCellByRow["Sales YoY"] ?? null) : (salesYoY[salesYoY.length - 1] ?? null) },
          ])}
          {cagrBox("Compounded Profit Growth", [
            { label: "10 Years", value: cagr(netProfit, 10) },
            { label: "5 Years", value: cagr(netProfit, 5) },
            { label: "3 Years", value: cagr(netProfit, 3) },
            { label: ttm ? "TTM" : "Latest YoY", value: ttm ? (ttmCellByRow["Profit YoY"] ?? null) : (profitYoY[profitYoY.length - 1] ?? null) },
          ])}
          {cagrBox("Stock Price CAGR", [
            { label: "10 Years", value: priceCAGR(10) },
            { label: "5 Years", value: priceCAGR(5) },
            { label: "3 Years", value: priceCAGR(3) },
            { label: "1 Year", value: priceCAGR(1) },
          ])}
          {cagrBox("Return on Equity", [
            { label: "Latest", value: roe },
            { label: "10 Years", value: null },
            { label: "5 Years", value: null },
            { label: "3 Years", value: null },
          ])}
        </div>
      </CardContent>
    </Card>
  );
}

function Return5YTile({ ticker, currency }: { ticker: string; currency?: string }) {
  const { data, isLoading } = useQuery<{ prices: { date: string; close: number }[] }>({
    queryKey: ["/api/stock-prices", ticker, "5y", currency],
    queryFn: async () => {
      const qs = new URLSearchParams({ range: "5y" });
      if (currency) qs.set("currency", currency);
      const r = await fetch(`/api/stock-prices/${encodeURIComponent(ticker)}?${qs.toString()}`);
      if (!r.ok) throw new Error("no prices");
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const prices = data?.prices || [];
  const first = prices[0]?.close;
  const last = prices[prices.length - 1]?.close;
  const pct = first && last && first > 0 ? ((last - first) / first) * 100 : null;
  const annualised = pct != null && prices.length > 0
    ? (Math.pow(last! / first!, 1 / 5) - 1) * 100
    : null;

  const value = isLoading ? "…" : pct != null ? `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%` : "—";
  const sub = annualised != null
    ? `${annualised >= 0 ? "+" : ""}${annualised.toFixed(2)}% p.a.`
    : "Insufficient history";
  const cls = pct == null ? "text-foreground" : pct >= 0 ? "text-emerald-500" : "text-red-400";

  return <MetricTile label="5Y Return" value={value} sub={sub} icon={TrendingUp} className={cls} />;
}
