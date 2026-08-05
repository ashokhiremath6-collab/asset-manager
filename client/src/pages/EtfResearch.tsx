import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Search, TrendingUp, TrendingDown, BarChart3, Globe,
  ChevronUp, ChevronDown, Activity, Maximize2, MapPin, ArrowRight, Loader2,
} from "lucide-react";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer,
} from "recharts";
import { cn } from "@/lib/utils";
import { isOldEnoughFor, isYoungFund } from "@/lib/fundAge";

// ─── Types ───────────────────────────────────────────────────────────────────
interface EtfSearchResult {
  ticker: string;
  name: string;
  exchange: string | null;
}

interface EtfData {
  ticker: string;
  name: string;
  exchange: string | null;
  currency: string;
  currentPrice: number | null;
  previousClose: number | null;
  dayChange: number | null;
  dayChangePct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  week52High: number | null;
  week52Low: number | null;
  volume: number | null;
  aum: number | null;
  expenseRatio: number | null;
  yieldPct: number | null;
  category: string | null;
  fundFamily: string | null;
  inceptionDate: string | null;
  beta: number | null;
  returns: {
    return1m: number | null;
    return6m: number | null;
    returnYtd: number | null;
    return1y: number | null;
    return3y: number | null;
    return5y: number | null;
  };
  holdings: { ticker: string | null; name: string; pct: number | null }[];
  sectorWeights: { sector: string; pct: number | null }[];
  priceHistory: { date: string; close: number }[];
}

interface CompareEtf {
  ticker: string;
  name: string;
  exchange: string | null;
  currency: string;
  currentPrice: number | null;
  dayChangePct: number | null;
  aum: number | null;
  expenseRatio: number | null;
  yieldPct: number | null;
  category: string | null;
  returnYtd: number | null;
  return1y: number | null;
  return3y: number | null;
  return5y: number | null;
  week52High: number | null;
  week52Low: number | null;
}

// ─── Regional ETF catalogue ───────────────────────────────────────────────────
interface RegionDef {
  id: string;
  label: string;
  flag: string;
  description: string;
  color: string;
  etfs: { ticker: string; label: string }[];
}

const REGIONS: RegionDef[] = [
  {
    id: "americas",
    label: "Americas",
    flag: "🌎",
    description: "US, Canada, Latin America",
    color: "from-blue-500/10 to-indigo-500/5",
    etfs: [
      { ticker: "SPY",  label: "S&P 500" },
      { ticker: "QQQ",  label: "Nasdaq-100" },
      { ticker: "IWM",  label: "Russell 2000" },
      { ticker: "VTI",  label: "Total US Market" },
      { ticker: "EWC",  label: "Canada" },
      { ticker: "EWZ",  label: "Brazil" },
      { ticker: "EWW",  label: "Mexico" },
    ],
  },
  {
    id: "europe",
    label: "Europe",
    flag: "🌍",
    description: "Western & Eastern Europe",
    color: "from-emerald-500/10 to-teal-500/5",
    etfs: [
      { ticker: "VGK",  label: "Europe Broad" },
      { ticker: "EZU",  label: "Eurozone" },
      { ticker: "EWG",  label: "Germany" },
      { ticker: "EWU",  label: "United Kingdom" },
      { ticker: "EWQ",  label: "France" },
      { ticker: "EWI",  label: "Italy" },
      { ticker: "EWP",  label: "Spain" },
      { ticker: "EWD",  label: "Sweden" },
    ],
  },
  {
    id: "asia",
    label: "Asia Pacific",
    flag: "🌏",
    description: "Japan, China, SE Asia, Oceania",
    color: "from-orange-500/10 to-amber-500/5",
    etfs: [
      { ticker: "EWJ",  label: "Japan" },
      { ticker: "FXI",  label: "China Large-Cap" },
      { ticker: "MCHI", label: "MSCI China" },
      { ticker: "EWT",  label: "Taiwan" },
      { ticker: "EWY",  label: "South Korea" },
      { ticker: "EWH",  label: "Hong Kong" },
      { ticker: "EWA",  label: "Australia" },
      { ticker: "EWS",  label: "Singapore" },
    ],
  },
  {
    id: "emerging",
    label: "Emerging Markets",
    flag: "📈",
    description: "Broad EM & frontier markets",
    color: "from-purple-500/10 to-violet-500/5",
    etfs: [
      { ticker: "EEM",  label: "EM iShares" },
      { ticker: "VWO",  label: "EM Vanguard" },
      { ticker: "IEMG", label: "Core MSCI EM" },
      { ticker: "INDA", label: "India (iShares)" },
      { ticker: "INDY", label: "India 50" },
      { ticker: "EIDO", label: "Indonesia" },
      { ticker: "TUR",  label: "Turkey" },
      { ticker: "RSX",  label: "Russia (legacy)" },
    ],
  },
  {
    id: "india",
    label: "India NSE ETFs",
    flag: "🇮🇳",
    description: "NSE-listed Indian equity ETFs",
    color: "from-rose-500/10 to-orange-500/5",
    etfs: [
      { ticker: "NIFTYBEES.NS",    label: "Nifty 50" },
      { ticker: "JUNIORBEES.NS",   label: "Nifty Next 50" },
      { ticker: "MOM100.NS",       label: "Momentum 100" },
      { ticker: "GOLDBEES.NS",     label: "Gold" },
      { ticker: "BANKBEES.NS",     label: "Bank Nifty" },
      { ticker: "ITBEES.NS",       label: "Nifty IT" },
      { ticker: "HEALTHIETF.NS",   label: "Nifty Pharma" },
      { ticker: "INFRABEES.NS",    label: "Infrastructure" },
    ],
  },
  {
    id: "global",
    label: "Global Broad",
    flag: "🌐",
    description: "Multi-region & world ETFs",
    color: "from-sky-500/10 to-cyan-500/5",
    etfs: [
      { ticker: "VT",   label: "Total World" },
      { ticker: "ACWI", label: "MSCI ACWI" },
      { ticker: "IOO",  label: "Global 100" },
      { ticker: "URTH", label: "MSCI World" },
      { ticker: "EFA",  label: "Intl Dev Markets" },
      { ticker: "GLD",  label: "Gold" },
      { ticker: "SLV",  label: "Silver" },
      { ticker: "PDBC", label: "Commodities" },
    ],
  },
  {
    id: "multiregion",
    label: "Multi-Geography",
    flag: "🗺️",
    description: "Cross-regional & blended international",
    color: "from-violet-500/10 to-fuchsia-500/5",
    etfs: [
      { ticker: "VT",   label: "Total World (All Countries)" },
      { ticker: "ACWI", label: "MSCI ACWI" },
      { ticker: "VXUS", label: "Total International (ex-US)" },
      { ticker: "EFA",  label: "MSCI EAFE (Dev ex-US)" },
      { ticker: "VEA",  label: "FTSE Developed Markets" },
      { ticker: "IXUS", label: "Core MSCI Total Intl" },
      { ticker: "IDEV", label: "Core MSCI Intl Developed" },
      { ticker: "BNDX", label: "Total Intl Bond" },
    ],
  },
  {
    id: "sgx",
    label: "Singapore SGX",
    flag: "🇸🇬",
    description: "SGX-listed ETFs (SGD/USD)",
    color: "from-red-500/10 to-rose-500/5",
    etfs: [
      { ticker: "ES3.SI",  label: "STI ETF (SPDR)" },
      { ticker: "G3B.SI",  label: "Nikko AM STI" },
      { ticker: "S27.SI",  label: "SPDR S&P 500 (USD)" },
      { ticker: "S28.SI",  label: "SPDR Gold (USD)" },
      { ticker: "CFA.SI",  label: "Nikko AM SGD IG Bond" },
      { ticker: "A35.SI",  label: "ABF Singapore Bond" },
      { ticker: "MBH.SI",  label: "Nikko AM MBH Bond" },
      { ticker: "HST.SI",  label: "Lion-OCBC Hang Seng Tech" },
    ],
  },
  {
    id: "uk-ucits",
    label: "UK / Ireland UCITS (LSE)",
    flag: "🇬🇧",
    description: "Ireland-domiciled UCITS — preferred for non-US investors (15% US dividend WHT vs 30%)",
    color: "from-indigo-500/10 to-blue-500/5",
    etfs: [
      { ticker: "CSPX.L", label: "iShares Core S&P 500 UCITS (USD)" },
      { ticker: "VUSA.L", label: "Vanguard S&P 500 UCITS" },
      { ticker: "CNDX.L", label: "iShares Nasdaq-100 UCITS" },
      { ticker: "IWDA.L", label: "iShares Core MSCI World UCITS" },
      { ticker: "VWRL.L", label: "Vanguard FTSE All-World UCITS" },
      { ticker: "EIMI.L", label: "iShares Core MSCI EM IMI UCITS" },
      { ticker: "VUKE.L", label: "Vanguard FTSE 100" },
      { ticker: "VEUR.L", label: "Vanguard FTSE Dev Europe" },
    ],
  },
  {
    id: "japan-local",
    label: "Japan (Tokyo)",
    flag: "🇯🇵",
    description: "TSE-listed ETFs (JPY)",
    color: "from-pink-500/10 to-rose-500/5",
    etfs: [
      { ticker: "1306.T", label: "TOPIX (Nomura)" },
      { ticker: "1321.T", label: "Nikkei 225 (Nomura)" },
      { ticker: "1330.T", label: "Nikkei 225 (Daiwa)" },
      { ticker: "1545.T", label: "Nasdaq-100 (JPY-hedged)" },
      { ticker: "1655.T", label: "S&P 500 (iShares)" },
      { ticker: "2558.T", label: "MAXIS S&P 500" },
      { ticker: "1475.T", label: "iShares TOPIX" },
      { ticker: "1343.T", label: "TSE REIT" },
    ],
  },
  {
    id: "hk-local",
    label: "Hong Kong HKEX",
    flag: "🇭🇰",
    description: "HKEX-listed ETFs (HKD)",
    color: "from-amber-500/10 to-yellow-500/5",
    etfs: [
      { ticker: "2800.HK", label: "Tracker Fund of HK (HSI)" },
      { ticker: "2828.HK", label: "Hang Seng China Ent" },
      { ticker: "3033.HK", label: "Hang Seng TECH" },
      { ticker: "2823.HK", label: "iShares FTSE A50 China" },
      { ticker: "2840.HK", label: "SPDR Gold" },
      { ticker: "3067.HK", label: "iShares Hang Seng TECH" },
      { ticker: "3110.HK", label: "Premia CSI Caixin China Bedrock" },
      { ticker: "2801.HK", label: "iShares MSCI China" },
    ],
  },
  {
    id: "xetra",
    label: "Germany (Xetra UCITS)",
    flag: "🇩🇪",
    description: "Xetra-listed UCITS ETFs (EUR)",
    color: "from-yellow-500/10 to-amber-500/5",
    etfs: [
      { ticker: "EUNL.DE", label: "iShares Core MSCI World UCITS" },
      { ticker: "IUSA.DE", label: "iShares Core S&P 500 UCITS" },
      { ticker: "EXS1.DE", label: "iShares Core DAX" },
      { ticker: "SXR8.DE", label: "iShares Core S&P 500 (acc)" },
      { ticker: "IS3N.DE", label: "iShares Core MSCI EM IMI" },
      { ticker: "EXSA.DE", label: "iShares STOXX Europe 600" },
      { ticker: "EUNK.DE", label: "iShares MSCI Europe UCITS" },
      { ticker: "VWCE.DE", label: "Vanguard FTSE All-World (acc)" },
    ],
  },
  {
    id: "canada-local",
    label: "Canada (TSX)",
    flag: "🇨🇦",
    description: "TSX-listed ETFs (CAD)",
    color: "from-red-500/10 to-orange-500/5",
    etfs: [
      { ticker: "XIU.TO",  label: "iShares S&P/TSX 60" },
      { ticker: "XIC.TO",  label: "iShares Core S&P/TSX Composite" },
      { ticker: "VFV.TO",  label: "Vanguard S&P 500 (CAD)" },
      { ticker: "VEQT.TO", label: "Vanguard All-Equity" },
      { ticker: "VGRO.TO", label: "Vanguard Growth (80/20)" },
      { ticker: "ZSP.TO",  label: "BMO S&P 500" },
      { ticker: "XEF.TO",  label: "iShares Core MSCI EAFE IMI" },
      { ticker: "XEC.TO",  label: "iShares Core MSCI EM IMI" },
    ],
  },
  {
    id: "australia-local",
    label: "Australia (ASX)",
    flag: "🇦🇺",
    description: "ASX-listed ETFs (AUD)",
    color: "from-teal-500/10 to-cyan-500/5",
    etfs: [
      { ticker: "VAS.AX",  label: "Vanguard ASX 300" },
      { ticker: "A200.AX", label: "BetaShares ASX 200" },
      { ticker: "IVV.AX",  label: "iShares S&P 500 (AUD)" },
      { ticker: "VGS.AX",  label: "Vanguard MSCI World (ex-AU)" },
      { ticker: "NDQ.AX",  label: "BetaShares Nasdaq-100" },
      { ticker: "VTS.AX",  label: "Vanguard US Total Market" },
      { ticker: "VEU.AX",  label: "Vanguard All-World ex-US" },
      { ticker: "VAP.AX",  label: "Vanguard Australian REIT" },
    ],
  },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────
const SECTOR_LABELS: Record<string, string> = {
  realestate: "Real Estate", utilities: "Utilities", basicMaterials: "Basic Materials",
  consumerCyclical: "Consumer Cyclical", financialServices: "Financial Services",
  communicationServices: "Communication Services", energy: "Energy",
  industrials: "Industrials", technology: "Technology", healthcare: "Healthcare",
  consumerDefensive: "Consumer Defensive",
};

function fmtPct(v: number | null, dec = 1) {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(dec)}%`;
}

const CCY_SYMBOL: Record<string, string> = {
  USD: "$", EUR: "€", GBP: "£", INR: "₹", JPY: "¥", CNY: "¥", HKD: "HK$",
  SGD: "S$", AUD: "A$", CAD: "C$", CHF: "CHF ", KRW: "₩", TWD: "NT$",
};

function ccySym(currency = "USD") {
  return CCY_SYMBOL[currency.toUpperCase()] ?? `${currency} `;
}

function fmtPrice(v: number | null, currency = "USD") {
  if (v == null) return "—";
  const cur = (currency || "USD").toUpperCase();
  const decimals = cur === "JPY" || cur === "KRW" ? 0 : 2;
  return `${ccySym(cur)}${v.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

function fmtAum(v: number | null) {
  if (v == null) return "—";
  if (v >= 1e12) return `$${(v / 1e12).toFixed(0)}T`;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(0)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(0)}M`;
  return `$${v.toFixed(0)}`;
}

function fmtVol(v: number | null) {
  if (v == null) return "—";
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
  return String(v);
}

function ReturnCell({ v }: { v: number | null }) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cn("font-mono tabular-nums text-xs font-semibold", v >= 0 ? "text-emerald-400" : "text-red-400")}>
      {v >= 0 ? "+" : ""}{v.toFixed(2)}%
    </span>
  );
}

function ReturnPill({ v, label, tooYoung }: { v: number | null; label: string; tooYoung?: boolean }) {
  return (
    <div className={cn("rounded-lg p-3 text-center border", tooYoung ? "bg-amber-500/5 border-amber-500/30" : "bg-muted/30 border-border/40")}>
      <p className="text-xs text-muted-foreground mb-1">{label}</p>
      {tooYoung
        ? <p className="text-lg font-bold text-amber-600/80" title="ETF younger than this period">—</p>
        : v == null
        ? <p className="text-lg font-bold text-muted-foreground">—</p>
        : <p className={cn("text-lg font-bold tabular-nums", v >= 0 ? "text-emerald-400" : "text-red-400")}>
            {v >= 0 ? "+" : ""}{v.toFixed(2)}%
          </p>}
    </div>
  );
}

// ─── Price chart ─────────────────────────────────────────────────────────────
function PriceChart({ data, currency }: { data: { date: string; close: number }[]; currency: string }) {
  const sampled = data.length > 260 ? data.filter((_, i) => i % Math.ceil(data.length / 260) === 0) : data;
  const sym = ccySym(currency);

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (!active || !payload?.length) return null;
    return (
      <div className="bg-background border border-border rounded-lg px-3 py-2 text-xs shadow-xl">
        <p className="text-muted-foreground">{label}</p>
        <p className="font-semibold">{sym}{payload[0].value.toFixed(2)}</p>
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
          tickFormatter={d => d ? d.slice(0, 7) : ""}
          interval="preserveStartEnd"
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
          width={55}
          tickFormatter={v => `${sym}${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v.toFixed(0)}`}
          domain={["auto", "auto"]}
        />
        <Tooltip content={<CustomTooltip />} />
        <Line type="monotone" dataKey="close" stroke="hsl(var(--primary))" strokeWidth={1.5} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

// ─── 52-Week range bar ────────────────────────────────────────────────────────
function RangeBar({ low, high, current }: { low: number; high: number; current: number }) {
  const pct = high > low ? ((current - low) / (high - low)) * 100 : 50;
  return (
    <div className="space-y-1">
      <div className="relative h-1.5 bg-muted rounded-full">
        <div className="absolute inset-y-0 left-0 bg-gradient-to-r from-red-500/40 to-emerald-500/40 rounded-full w-full" />
        <div
          className="absolute top-1/2 -translate-y-1/2 size-3 bg-primary border-2 border-background rounded-full shadow-sm"
          style={{ left: `${Math.min(Math.max(pct, 2), 98)}%`, transform: "translate(-50%, -50%)" }}
        />
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{low.toFixed(2)}</span>
        <span className="text-foreground font-medium">{current.toFixed(2)}</span>
        <span>{high.toFixed(2)}</span>
      </div>
    </div>
  );
}

// ─── Regional Explorer Tab ────────────────────────────────────────────────────
type SortKey = "name" | "price" | "dayChange" | "ytd" | "return1y" | "return3y" | "return5y" | "aum" | "er";

function RegionalExplorer({ onSelectEtf }: { onSelectEtf: (r: EtfSearchResult) => void }) {
  const [activeRegion, setActiveRegion] = useState<RegionDef>(REGIONS[0]);
  const [sortKey, setSortKey] = useState<SortKey>("ytd");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const tickers = activeRegion.etfs.map(e => e.ticker);
  const tickersStr = tickers.join(",");

  const compareQ = useQuery<{ funds: CompareEtf[] }>({
    queryKey: ["etf-compare", tickersStr],
    queryFn: () => fetch(`/api/etf/compare?tickers=${encodeURIComponent(tickersStr)}`).then(r => r.json()),
    enabled: tickers.length > 0,
    staleTime: 15 * 60 * 1000,
  });

  const handleSort = (key: SortKey) => {
    if (key === sortKey) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir("desc"); }
  };

  const funds = (compareQ.data?.funds || []).slice().sort((a, b) => {
    let av: number | null = null, bv: number | null = null;
    if (sortKey === "name") return sortDir === "asc"
      ? a.name.localeCompare(b.name)
      : b.name.localeCompare(a.name);
    if (sortKey === "price") { av = a.currentPrice; bv = b.currentPrice; }
    if (sortKey === "dayChange") { av = a.dayChangePct; bv = b.dayChangePct; }
    if (sortKey === "ytd") { av = a.returnYtd; bv = b.returnYtd; }
    if (sortKey === "return1y") { av = a.return1y; bv = b.return1y; }
    if (sortKey === "return3y") { av = a.return3y; bv = b.return3y; }
    if (sortKey === "return5y") { av = a.return5y; bv = b.return5y; }
    if (sortKey === "aum") { av = a.aum; bv = b.aum; }
    if (sortKey === "er") { av = a.expenseRatio; bv = b.expenseRatio; }
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    return sortDir === "asc" ? av - bv : bv - av;
  });

  const SortTh = ({ label, k }: { label: string; k: SortKey }) => (
    <th
      className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide cursor-pointer select-none hover:text-foreground transition-colors whitespace-nowrap"
      onClick={() => handleSort(k)}
    >
      <span className="inline-flex items-center gap-0.5 justify-end">
        {label}
        {sortKey === k
          ? sortDir === "desc" ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />
          : <span className="size-3" />}
      </span>
    </th>
  );

  return (
    <div className="space-y-5">
      {/* Region tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {REGIONS.map(r => (
          <button
            key={r.id}
            onClick={() => setActiveRegion(r)}
            className={cn(
              "rounded-xl border p-3 text-left transition-all hover:shadow-md",
              `bg-gradient-to-br ${r.color}`,
              activeRegion.id === r.id
                ? "border-primary/60 shadow-md ring-1 ring-primary/30"
                : "border-border/50 hover:border-border"
            )}
          >
            <div className="text-2xl mb-1.5">{r.flag}</div>
            <div className="text-sm font-semibold leading-tight">{r.label}</div>
            <div className="text-xs text-muted-foreground mt-0.5 leading-tight">{r.description}</div>
          </button>
        ))}
      </div>

      {/* Comparison table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <MapPin className="size-4 text-muted-foreground" />
            {activeRegion.flag} {activeRegion.label} — ETF Comparison
            <span className="ml-auto text-xs text-muted-foreground font-normal">Click a row to open full research</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {compareQ.isLoading && (
            <div className="flex items-center justify-center gap-2 py-12 text-muted-foreground text-sm">
              <Loader2 className="size-4 animate-spin" /> Loading {activeRegion.label} ETFs…
            </div>
          )}
          {compareQ.isError && (
            <div className="py-8 text-center text-sm text-destructive">Failed to load comparison data.</div>
          )}
          {!compareQ.isLoading && funds.length > 0 && (
            <div className="overflow-x-auto md:overflow-x-visible">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-20 bg-card">
                  <tr className="border-b border-border/60">
                    <th
                      className="pl-4 pr-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide cursor-pointer select-none hover:text-foreground transition-colors"
                      onClick={() => handleSort("name")}
                    >
                      <span className="inline-flex items-center gap-0.5">
                        ETF
                        {sortKey === "name"
                          ? sortDir === "desc" ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />
                          : <span className="size-3" />}
                      </span>
                    </th>
                    <SortTh label="Price" k="price" />
                    <SortTh label="Day" k="dayChange" />
                    <SortTh label="YTD" k="ytd" />
                    <SortTh label="1Y" k="return1y" />
                    <SortTh label="3Y Ann." k="return3y" />
                    <SortTh label="5Y Ann." k="return5y" />
                    <SortTh label="AUM" k="aum" />
                    <SortTh label="ER" k="er" />
                    <th className="pr-3" />
                  </tr>
                </thead>
                <tbody>
                  {funds.map((f, i) => {
                    const curated = activeRegion.etfs.find(e => e.ticker === f.ticker);
                    return (
                      <tr
                        key={f.ticker}
                        className="border-b border-border/30 last:border-0 hover:bg-muted/40 cursor-pointer transition-colors group"
                        onClick={() => onSelectEtf({ ticker: f.ticker, name: f.name, exchange: f.exchange })}
                      >
                        <td className="pl-4 pr-3 py-3">
                          <div className="font-mono font-semibold text-primary text-xs">{f.ticker}</div>
                          <div className="text-xs text-muted-foreground mt-0.5 leading-tight truncate max-w-[160px]">
                            {curated?.label || f.name}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <span className="font-mono text-xs font-medium">
                            {fmtPrice(f.currentPrice, f.currency)}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <ReturnCell v={f.dayChangePct} />
                        </td>
                        <td className="px-3 py-3 text-right"><ReturnCell v={f.returnYtd} /></td>
                        <td className="px-3 py-3 text-right"><ReturnCell v={f.return1y} /></td>
                        <td className="px-3 py-3 text-right"><ReturnCell v={f.return3y} /></td>
                        <td className="px-3 py-3 text-right"><ReturnCell v={f.return5y} /></td>
                        <td className="px-3 py-3 text-right">
                          <span className="text-xs text-muted-foreground font-mono">{fmtAum(f.aum)}</span>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <span className="text-xs text-muted-foreground font-mono">
                            {f.expenseRatio != null ? `${(f.expenseRatio * 100).toFixed(2)}%` : "—"}
                          </span>
                        </td>
                        <td className="pr-3 py-3 text-right">
                          <ArrowRight className="size-3.5 text-muted-foreground group-hover:text-primary transition-colors" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!compareQ.isLoading && compareQ.data && funds.length === 0 && (
            <div className="py-8 text-center text-sm text-muted-foreground">No data returned for this region.</div>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground text-center pb-2">
        Returns sourced from Yahoo Finance pre-computed statistics. Click any row to open the full research profile with price chart, sector weights, and holdings.
      </p>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────
type TabId = "research" | "regional";

export default function EtfResearch() {
  const [activeTab, setActiveTab] = useState<TabId>("research");
  const [prevTab, setPrevTab] = useState<TabId | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<EtfSearchResult | null>(null);
  const [showDropdown, setShowDropdown] = useState(false);
  const [priceRange, setPriceRange] = useState<"1Y" | "3Y" | "5Y" | "ALL">("3Y");
  const [holdingsOpen, setHoldingsOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Search ETFs
  const searchQ = useQuery<EtfSearchResult[]>({
    queryKey: ["etf-search", query],
    queryFn: () => fetch(`/api/etf/search?q=${encodeURIComponent(query)}`).then(r => r.json()),
    enabled: query.length >= 2 && !selected,
    staleTime: 60000,
  });

  // Research data
  const researchQ = useQuery<EtfData>({
    queryKey: ["etf-research", selected?.ticker],
    queryFn: () => fetch(`/api/etf/research?ticker=${encodeURIComponent(selected!.ticker)}`).then(r => r.json()),
    enabled: !!selected,
    staleTime: 600000,
  });

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
        inputRef.current && !inputRef.current.contains(e.target as Node)
      ) setShowDropdown(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleSelect = (r: EtfSearchResult) => {
    setPrevTab(activeTab !== "research" ? activeTab : null);
    setSelected(r);
    setQuery(`${r.ticker} – ${r.name}`);
    setShowDropdown(false);
    setPriceRange("3Y");
    setActiveTab("research");
  };

  const handleClear = () => {
    setSelected(null);
    setQuery("");
    setShowDropdown(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  // Filter price history by range
  const filteredHistory = (() => {
    const data = researchQ.data?.priceHistory || [];
    if (!data.length || priceRange === "ALL") return data;
    const now = Date.now();
    const cutoffMs =
      priceRange === "1Y" ? now - 365 * 24 * 60 * 60 * 1000 :
      priceRange === "3Y" ? now - 3 * 365 * 24 * 60 * 60 * 1000 :
      now - 5 * 365 * 24 * 60 * 60 * 1000;
    return data.filter(d => new Date(d.date).getTime() >= cutoffMs);
  })();

  const d = researchQ.data;
  const isUp = d?.dayChangePct != null ? d.dayChangePct >= 0 : true;

  // Popular ETF suggestions
  const SUGGESTIONS = [
    { ticker: "SPY",  name: "S&P 500", exchange: "NYSE" },
    { ticker: "QQQ",  name: "Nasdaq-100", exchange: "NASDAQ" },
    { ticker: "VTI",  name: "Total US Market", exchange: "NYSE" },
    { ticker: "EEM",  name: "Emerging Markets", exchange: "NYSE" },
    { ticker: "GLD",  name: "Gold", exchange: "NYSE" },
    { ticker: "ACWI", name: "MSCI All World", exchange: "NASDAQ" },
    { ticker: "NIFTYBEES.NS", name: "Nifty 50 (India)", exchange: "NSE" },
    { ticker: "GOLDBEES.NS", name: "Gold BeES (India)", exchange: "NSE" },
  ];

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header */}
      <div>
        <h2 className="text-3xl font-bold tracking-tight">ETF Research</h2>
        <p className="text-muted-foreground">Analyse any global ETF or compare funds by geographic region.</p>
        <p className="text-xs text-muted-foreground mt-1">
          <span className="font-medium text-foreground/70">Source:</span> Live prices, historical returns, sector allocation, and top holdings from <span className="font-medium">Yahoo Finance</span>. Data is cached for 5 minutes; intraday prices may lag the exchange by 15–20 minutes.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-border/60">
        {([
          { id: "research" as TabId,  label: "Fund Research",       icon: Search },
          { id: "regional" as TabId,  label: "Regional Explorer",   icon: Globe },
        ]).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            className={cn(
              "flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors",
              activeTab === id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <Icon className="size-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* ── Regional Explorer ── */}
      {activeTab === "regional" && (
        <RegionalExplorer onSelectEtf={handleSelect} />
      )}

      {/* ── Fund Research ── */}
      {activeTab === "research" && (
        <>
          {/* Back button */}
          {selected && (
            <button
              onClick={() => {
                if (prevTab) {
                  setActiveTab(prevTab);
                  setPrevTab(null);
                } else {
                  handleClear();
                }
              }}
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowRight className="size-3.5 rotate-180" />
              {prevTab === "regional" ? "Back to Regional Explorer" : "Clear search"}
            </button>
          )}

          {/* Search bar */}
          <div className="relative max-w-2xl">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
            <Input
              ref={inputRef}
              value={query}
              placeholder="Ticker or name — SPY, QQQ, NIFTYBEES.NS, iShares MSCI World…"
              className="pl-9 pr-10 h-11 text-base"
              onChange={e => { setQuery(e.target.value); setSelected(null); setShowDropdown(true); }}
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
              <div ref={dropdownRef} className="absolute z-50 top-full mt-1 w-full bg-background border border-border rounded-lg shadow-xl overflow-hidden">
                <div className="max-h-72 overflow-y-auto">
                  {searchQ.data.map(r => (
                    <button
                      key={r.ticker}
                      className="w-full px-4 py-3 text-left hover:bg-muted/60 transition-colors border-b border-border/40 last:border-0"
                      onClick={() => handleSelect(r)}
                    >
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-bold font-mono text-primary">{r.ticker}</span>
                        <span className="text-sm truncate flex-1">{r.name}</span>
                        {r.exchange && <span className="text-xs text-muted-foreground shrink-0">{r.exchange}</span>}
                      </div>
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
              <CardContent className="py-12 text-center space-y-4">
                <Globe className="size-12 mx-auto text-muted-foreground/20" />
                <div>
                  <p className="text-muted-foreground">Search for any ETF above, or pick a popular one below.</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Tip: use the <strong>Regional Explorer</strong> tab to compare ETFs by geography.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 justify-center pt-1">
                  {SUGGESTIONS.map(s => (
                    <button
                      key={s.ticker}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-border hover:bg-muted hover:border-primary/40 transition-colors text-left"
                      onClick={() => handleSelect(s)}
                    >
                      <span className="font-mono font-semibold text-primary">{s.ticker}</span>
                      <span className="text-muted-foreground">{s.name}</span>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Loading skeleton */}
          {researchQ.isLoading && (
            <div className="space-y-4">
              <Skeleton className="h-32 w-full" />
              <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
                {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-20" />)}
              </div>
              <Skeleton className="h-56 w-full" />
            </div>
          )}

          {/* Error */}
          {researchQ.isError && (
            <Card className="border-destructive/30">
              <CardContent className="py-8 text-center text-destructive text-sm">
                Failed to load ETF data. The ticker may not exist or Yahoo Finance is temporarily unavailable.
              </CardContent>
            </Card>
          )}

          {/* ── ETF Data ── */}
          {d && (
            <>
              {/* Header card */}
              <Card>
                <CardContent className="pt-5 pb-4">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-mono font-bold text-primary text-lg">{d.ticker}</span>
                        {d.exchange && <Badge variant="outline" className="text-xs">{d.exchange}</Badge>}
                        {d.currency !== "USD" && <Badge variant="secondary" className="text-xs">{d.currency}</Badge>}
                      </div>
                      <h3 className="text-xl font-bold leading-snug">{d.name}</h3>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {d.category && <Badge variant="secondary" className="text-xs">{d.category}</Badge>}
                        {d.fundFamily && <Badge variant="outline" className="text-xs">{d.fundFamily}</Badge>}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-3xl font-bold tabular-nums">{fmtPrice(d.currentPrice, d.currency)}</p>
                      {d.dayChangePct != null && (
                        <div className={cn("flex items-center justify-end gap-1 mt-1 text-sm font-medium",
                          isUp ? "text-emerald-400" : "text-red-400"
                        )}>
                          {isUp ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                          {d.dayChange != null && `${d.dayChange >= 0 ? "+" : ""}${d.dayChange.toFixed(2)} `}
                          ({d.dayChangePct >= 0 ? "+" : ""}{d.dayChangePct.toFixed(2)}%) today
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Key stats */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4 mt-4 pt-4 border-t border-border/40">
                    {[
                      { label: "AUM",           val: fmtAum(d.aum) },
                      { label: "Expense Ratio", val: d.expenseRatio != null ? `${(d.expenseRatio * 100).toFixed(2)}%` : "—" },
                      { label: "Dividend Yield",val: d.yieldPct != null ? `${d.yieldPct.toFixed(2)}%` : "—" },
                      { label: "Beta",          val: d.beta != null ? d.beta.toFixed(2) : "—" },
                      { label: "Volume",        val: fmtVol(d.volume) },
                      { label: "Inception",     val: d.inceptionDate ? new Date(d.inceptionDate).getFullYear().toString() : "—" },
                    ].map(m => (
                      <div key={m.label}>
                        <p className="text-xs text-muted-foreground">{m.label}</p>
                        <p className="font-semibold text-sm mt-0.5">{m.val}</p>
                      </div>
                    ))}
                  </div>

                  {/* 52W range bar */}
                  {d.week52Low != null && d.week52High != null && d.currentPrice != null && (
                    <div className="mt-4 pt-4 border-t border-border/40">
                      <p className="text-xs text-muted-foreground mb-2">52-Week Range</p>
                      <RangeBar low={d.week52Low} high={d.week52High} current={d.currentPrice} />
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Returns */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <TrendingUp className="size-4 text-muted-foreground" /> Performance Returns
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
                    <ReturnPill v={d.returns.return1m}  label="1 Month" />
                    <ReturnPill v={d.returns.return6m}  label="6 Months" />
                    <ReturnPill v={d.returns.returnYtd} label="YTD" />
                    <ReturnPill v={isOldEnoughFor(d.inceptionDate, 1) ? d.returns.return1y : null}  label="1 Year" tooYoung={!isOldEnoughFor(d.inceptionDate, 1)} />
                    <ReturnPill v={isOldEnoughFor(d.inceptionDate, 3) ? d.returns.return3y : null}  label="3 Years (ann.)" tooYoung={!isOldEnoughFor(d.inceptionDate, 3)} />
                    <ReturnPill v={isOldEnoughFor(d.inceptionDate, 5) ? d.returns.return5y : null}  label="5 Years (ann.)" tooYoung={!isOldEnoughFor(d.inceptionDate, 5)} />
                  </div>
                  {isYoungFund(d.inceptionDate) && (
                    <p className="text-[11px] text-amber-600 mt-3 flex items-center gap-1.5" data-testid="text-etf-young-notice">
                      <span className="inline-flex items-center text-[10px] px-1.5 py-0.5 border border-amber-500 text-amber-600 rounded">&lt;3yr</span>
                      ETF younger than 3 years — long-period returns shown as "—".
                    </p>
                  )}
                </CardContent>
              </Card>

              {/* Price chart */}
              {filteredHistory.length > 0 && (
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-base">Price History</CardTitle>
                      <div className="flex gap-1">
                        {(["1Y", "3Y", "5Y", "ALL"] as const).map(r => (
                          <button
                            key={r}
                            onClick={() => setPriceRange(r)}
                            className={cn(
                              "px-2.5 py-1 text-xs rounded-md font-medium transition-colors",
                              priceRange === r
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-foreground hover:bg-muted"
                            )}
                          >{r}</button>
                        ))}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <PriceChart data={filteredHistory} currency={d.currency} />
                  </CardContent>
                </Card>
              )}

              {/* Sector weights + Top holdings side by side */}
              <div className={cn("gap-5", d.sectorWeights.length > 0 ? "grid md:grid-cols-2" : "")}>
                {/* Sector weights */}
                {d.sectorWeights.length > 0 && (
                  <Card>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base flex items-center gap-2">
                        <BarChart3 className="size-4 text-muted-foreground" /> Sector Allocation
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2.5">
                        {d.sectorWeights.map((s, i) => (
                          <div key={i}>
                            <div className="flex justify-between text-xs mb-1">
                              <span className="text-muted-foreground">{SECTOR_LABELS[s.sector] || s.sector}</span>
                              <span className="font-mono font-medium">{s.pct?.toFixed(2)}%</span>
                            </div>
                            <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                              <div
                                className="h-full bg-primary/70 rounded-full"
                                style={{ width: `${Math.min(s.pct ?? 0, 100)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Top holdings */}
                {d.holdings.length > 0 && (
                  <Card
                    className="cursor-pointer hover:border-primary/50 transition-colors"
                    onClick={() => setHoldingsOpen(true)}
                  >
                    <CardContent className="pt-4 pb-4">
                      <div className="flex items-center gap-4 mb-3">
                        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                          <BarChart3 className="size-3.5" /> Top Holdings
                        </span>
                        <span className="text-xs text-muted-foreground ml-auto flex items-center gap-1 text-primary/70">
                          <Maximize2 className="size-3" /> View all
                        </span>
                      </div>
                      <div className="space-y-0">
                        {d.holdings.slice(0, 8).map((h, i) => (
                          <div key={i} className="flex items-center justify-between text-xs py-1 border-b border-border/20 last:border-0">
                            <div className="flex items-center gap-2 min-w-0">
                              {h.ticker && <span className="font-mono text-primary shrink-0">{h.ticker}</span>}
                              <span className="truncate text-muted-foreground">{h.name}</span>
                            </div>
                            <span className="font-mono text-foreground shrink-0 ml-2">
                              {h.pct != null ? `${h.pct.toFixed(2)}%` : "—"}
                            </span>
                          </div>
                        ))}
                        {d.holdings.length > 8 && (
                          <p className="text-xs text-muted-foreground mt-2 text-center">
                            + {d.holdings.length - 8} more — click to view all
                          </p>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            </>
          )}

          {/* Holdings dialog */}
          <Dialog open={holdingsOpen} onOpenChange={setHoldingsOpen}>
            <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{d?.ticker} — All Holdings</DialogTitle>
              </DialogHeader>
              {d?.holdings.map((h, i) => {
                const totalKnown = d.holdings.reduce((s, x) => s + (x.pct ?? 0), 0);
                return (
                  <div key={i} className="flex items-center gap-3 py-2 border-b border-border/30 last:border-0">
                    <span className="text-xs text-muted-foreground w-6 text-right shrink-0">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        {h.ticker && <span className="font-mono text-xs text-primary">{h.ticker}</span>}
                        <span className="text-xs truncate">{h.name}</span>
                      </div>
                      {h.pct != null && (
                        <div className="mt-1 h-1 bg-muted rounded-full overflow-hidden">
                          <div
                            className="h-full bg-primary/60 rounded-full"
                            style={{ width: `${(h.pct / Math.max(totalKnown, 100)) * 100}%` }}
                          />
                        </div>
                      )}
                    </div>
                    <span className="font-mono text-xs font-semibold shrink-0">
                      {h.pct != null ? `${h.pct.toFixed(2)}%` : "—"}
                    </span>
                  </div>
                );
              })}
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
