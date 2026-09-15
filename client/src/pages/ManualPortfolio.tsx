import { useState, useEffect, useRef, Fragment } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  Loader2, Plus, TrendingUp, ChevronDown, ChevronRight,
  Search, RefreshCw, Copy, Trash2,
} from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { cn } from "@/lib/utils";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";

const fmt = (n: number | null | undefined, dec = 2) =>
  n == null ? "—" : n.toLocaleString("en-IN", { minimumFractionDigits: dec, maximumFractionDigits: dec });

const fmtPct = (n: number | null | undefined) =>
  n == null ? "—" : `${n >= 0 ? "+" : ""}${(n * 100).toFixed(2)}%`;

const fmtCr = (n: number | null | undefined) => {
  if (n == null) return "—";
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return `₹${n.toFixed(0)}`;
};

// ─── Types ────────────────────────────────────────────────────────────────────

interface ManualPortfolio {
  id: string;
  name: string;
  description?: string;
  currency: string;
  createdAt: string;
}

interface ManualTransaction {
  id: string;
  portfolioId: string;
  assetType: string;
  transactionType: string;
  date: string;
  ticker?: string;
  name: string;
  quantity: number;
  pricePerUnit: number;
  amount?: number;
  brokerage?: number;
  currency: string;
  notes?: string;
  exchange?: string;
  schemeCode?: string;
}

interface HoldingSummary {
  ticker: string;
  name: string;
  exchange?: string;
  netQty: number;
  avgCost: number;
  investedValue: number;
  totalBuyCost: number;
  isClosed: boolean;
  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;
  currentPrice?: number;
  currentValue?: number;
  pnl?: number;
  pnlPct?: number;
  xirr?: number | null;
  valuation?: ValuationMark;
  priceDate?: string | null;
  terminalXirrAsOf?: string | null;
  transactions: ManualTransaction[];
}

interface PortfolioSummary {
  totalInvested: number;
  currentValue: number;
  pnl: number;
  pnlPct: number;
  xirr?: number | null;
  totalRealizedPnl: number;
  totalUnrealizedPnl: number;
  totalPnl: number;
  holdings: HoldingSummary[];
  valuationCoverage?: ValuationCoverage;
  valuationDate?: string | null;
  terminalXirrAsOf?: string | null;
}

interface MfFundResult {
  schemeCode: string;
  schemeName: string;
  fundHouse: string | null;
}

interface MfHolding {
  schemeCode: string;
  name: string;
  fundHouse: string | null;
  netUnits: number;
  avgNav: number;
  investedValue: number;
  currentNav?: number;
  currentValue?: number;
  pnl?: number;
  pnlPct?: number;
  xirr?: number | null;
  valuation?: ValuationMark;
  priceDate?: string | null;
  terminalXirrAsOf?: string | null;
  transactions: ManualTransaction[];
}

interface MfSummary {
  totalInvested: number;
  currentValue: number;
  pnl: number;
  pnlPct: number;
  xirr?: number | null;
  valuationCoverage?: ValuationCoverage;
  valuationDate?: string | null;
  terminalXirrAsOf?: string | null;
  holdings: MfHolding[];
}

interface ValuationMark {
  value: number | null;
  asOfDate: string | null;
  source: "market-close" | "nav" | "statement" | "manual" | string;
  status: "current" | "stale" | "undated" | "unavailable" | string;
  reason: string | null;
}

interface ValuationCoverage {
  current: number;
  stale: number;
  undated: number;
  unavailable: number;
  statement: number;
  manual: number;
  total: number;
  complete: boolean;
}

interface TotalSummary {
  totalInvested: number;
  currentValue: number;
  pnl: number;
  pnlPct: number;
  xirr?: number | null;
  valuationCoverage?: ValuationCoverage;
  valuationDate?: string | null;
  terminalXirrAsOf?: string | null;
  equity: { totalInvested: number; currentValue: number; pnl: number; pnlPct: number; xirr?: number | null; valuationCoverage?: ValuationCoverage };
  mf: { totalInvested: number; currentValue: number; pnl: number; pnlPct: number; xirr?: number | null; valuationCoverage?: ValuationCoverage };
}

interface StockSearchResult {
  name: string;
  ticker: string;
  exchange: string;
  market: string;
  currency: string;
}

type EquityRow = {
  id: string;
  transactionType: "buy" | "sell";
  date: string;
  ticker: string;
  name: string;
  exchange: string;
  search: string;
  quantity: string;
  pricePerUnit: string;
  brokerage: string;
  brokerageMode: "flat" | "pct";
  notes: string;
};

type MfTransactionType = "buy" | "redeem" | "switch_in" | "switch_out";
type MfRow = {
  id: string;
  transactionType: MfTransactionType;
  date: string;
  sourceSchemeCode: string;
  sourceName: string;
  sourceFundHouse: string;
  sourceSearch: string;
  destinationSchemeCode: string;
  destinationName: string;
  destinationFundHouse: string;
  destinationSearch: string;
  amount: string;
  units: string;
  sourceNav: string;
  destinationNav: string;
  notes: string;
};

let manualRowSequence = 0;
const nextRowId = () => `manual-row-${++manualRowSequence}`;
const today = () => new Date().toISOString().slice(0, 10);
const newEquityRow = (): EquityRow => ({
  id: nextRowId(), transactionType: "buy", date: today(), ticker: "", name: "",
  exchange: "NSE", search: "", quantity: "", pricePerUnit: "", brokerage: "0",
  brokerageMode: "flat", notes: "",
});
const newMfRow = (): MfRow => ({
  id: nextRowId(), transactionType: "buy", date: today(),
  sourceSchemeCode: "", sourceName: "", sourceFundHouse: "", sourceSearch: "",
  destinationSchemeCode: "", destinationName: "", destinationFundHouse: "", destinationSearch: "",
  amount: "", units: "", sourceNav: "", destinationNav: "", notes: "",
});

// ─── Sub-components ──────────────────────────────────────────────────────────

function XirrBadge({ value }: { value?: number | null }) {
  if (value == null) return <span className="text-muted-foreground text-xs">—</span>;
  const pct = (value * 100).toFixed(2);
  const positive = value >= 0;
  return (
    <span className={cn("text-xs font-semibold", positive ? "text-emerald-500" : "text-red-500")}>
      {positive ? "+" : ""}{pct}%
    </span>
  );
}

function SummaryCard({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <Card className="border-border/60 bg-card">
      <CardContent className="pt-4 pb-4 px-5">
        <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">{label}</p>
        <p className={cn("text-2xl font-bold font-mono mt-1.5 tracking-tight", color ?? "text-foreground")}>{value}</p>
        {sub && <p className={cn("text-xs font-medium mt-0.5", color ?? "text-muted-foreground")}>{sub}</p>}
      </CardContent>
    </Card>
  );
}

function ValuationStatus({ valuation, coverage, terminalXirrAsOf }: {
  valuation?: ValuationMark;
  coverage?: ValuationCoverage;
  terminalXirrAsOf?: string | null;
}) {
  const coverageSource = coverage
    ? coverage.statement > 0 && coverage.manual > 0 ? "Mixed"
      : coverage.statement > 0 ? "Statement"
        : coverage.manual > 0 ? "Manual"
          : "Market/NAV"
    : null;
  const source = valuation?.source === "market-close" ? "Market close"
    : valuation?.source === "nav" ? "NAV"
      : valuation?.source === "statement" ? "Statement"
        : valuation?.source === "manual" ? "Manual" : coverageSource;
  const status = valuation?.status || (coverage?.complete ? "current" : null);
  const label = status === "current" ? "Current"
    : status === "stale" ? "Stale"
      : status === "undated" ? "Undated"
        : status === "unavailable" ? "Unavailable" : "Coverage unavailable";
  const date = valuation?.asOfDate || terminalXirrAsOf || null;
  const coverageText = coverage
    ? `${coverage.current + coverage.stale}/${coverage.total} dated`
    : null;
  return (
    <span className="block text-[10px] font-normal text-muted-foreground whitespace-nowrap" title={valuation?.reason || undefined}>
      {coverageText ? `${coverageText} · ` : ""}{label}{source ? ` · ${source}` : ""}{date ? ` · ${date}` : ""}
    </span>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function ManualPortfolio() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [selectedPortfolioId, setSelectedPortfolioId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"equity" | "mf">("equity");
  const [showCreatePortfolio, setShowCreatePortfolio] = useState(false);
  const [newPortfolioName, setNewPortfolioName] = useState("");
  const [newPortfolioDesc, setNewPortfolioDesc] = useState("");

  // ── Equity state ──
  const [showAddTx, setShowAddTx] = useState(false);
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [showTxHistory, setShowTxHistory] = useState<string | null>(null);
  const [showClosedPositions, setShowClosedPositions] = useState(false);
  const [equityRows, setEquityRows] = useState<EquityRow[]>(() => [newEquityRow()]);
  const [activeEquitySearchRow, setActiveEquitySearchRow] = useState<string | null>(null);
  const [stockSearchResults, setStockSearchResults] = useState<StockSearchResult[]>([]);
  const [stockSearchLoading, setStockSearchLoading] = useState(false);
  const [priceLoadingRow, setPriceLoadingRow] = useState<string | null>(null);

  // ── MF state ──
  const [showAddMfTx, setShowAddMfTx] = useState(false);
  const [expandedScheme, setExpandedScheme] = useState<string | null>(null);
  const [showMfTxHistory, setShowMfTxHistory] = useState<string | null>(null);
  const [mfRows, setMfRows] = useState<MfRow[]>(() => [newMfRow()]);
  const [activeMfSearch, setActiveMfSearch] = useState<{ rowId: string; side: "source" | "destination" } | null>(null);
  const [mfSearchResults, setMfSearchResults] = useState<MfFundResult[]>([]);
  const [mfSearchLoading, setMfSearchLoading] = useState(false);
  const [mfNavLoadingKey, setMfNavLoadingKey] = useState<string | null>(null);

  // ── Queries ──
  const { data: portfolios = [], isLoading: portfoliosLoading } = useQuery<ManualPortfolio[]>({
    queryKey: ["/api/manual-portfolios"],
    queryFn: async () => {
      const res = await fetch("/api/manual-portfolios", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load portfolios");
      return res.json();
    },
  });

  useEffect(() => {
    if (portfolios.length > 0 && !selectedPortfolioId) {
      setSelectedPortfolioId(portfolios[0].id);
    }
  }, [portfolios, selectedPortfolioId]);

  const { data: totalSummary, isLoading: totalLoading, refetch: refetchTotal } = useQuery<TotalSummary>({
    queryKey: ["/api/manual-portfolios", selectedPortfolioId, "total-summary"],
    queryFn: async () => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/total-summary`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load total summary");
      return res.json();
    },
    enabled: !!selectedPortfolioId,
    staleTime: 5 * 60 * 1000,
  });

  const { data: equitySummary, isLoading: equityLoading, refetch: refetchEquity } = useQuery<PortfolioSummary>({
    queryKey: ["/api/manual-portfolios", selectedPortfolioId, "equity-summary"],
    queryFn: async () => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/equity-summary`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load equity summary");
      return res.json();
    },
    enabled: !!selectedPortfolioId && activeTab === "equity",
    staleTime: 5 * 60 * 1000,
  });

  const { data: mfSummary, isLoading: mfLoading, refetch: refetchMf } = useQuery<MfSummary>({
    queryKey: ["/api/manual-portfolios", selectedPortfolioId, "mf-summary"],
    queryFn: async () => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/mf-summary`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load MF summary");
      return res.json();
    },
    enabled: !!selectedPortfolioId && activeTab === "mf",
    staleTime: 5 * 60 * 1000,
  });

  // ── Mutations ──
  const createPortfolioMutation = useMutation({
    mutationFn: async (data: { name: string; description?: string }) => {
      const res = await fetch("/api/manual-portfolios", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to create portfolio");
      return res.json();
    },
    onSuccess: (p: ManualPortfolio) => {
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios"] });
      setSelectedPortfolioId(p.id);
      setShowCreatePortfolio(false);
      setNewPortfolioName(""); setNewPortfolioDesc("");
      toast({ title: "Portfolio created", description: p.name });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deletePortfolioMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/manual-portfolios/${id}`, { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error("Failed to delete");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios"] });
      setSelectedPortfolioId(null);
      toast({ title: "Portfolio deleted" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const addTransactionMutation = useMutation({
    mutationFn: async (transactions: object[]) => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/transactions`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactions }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Failed to add transaction" }));
        throw new Error(err.message);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "equity-summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "total-summary"] });
      setShowAddTx(false);
      resetTxForm();
      toast({ title: "Transactions added" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const addMfTransactionMutation = useMutation({
    mutationFn: async (transactions: object[]) => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/transactions`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactions }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Failed to add transaction" }));
        throw new Error(err.message);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "mf-summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "total-summary"] });
      setShowAddMfTx(false);
      resetMfTxForm();
      toast({ title: "MF transactions added" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deleteTransactionMutation = useMutation({
    mutationFn: async (txId: string) => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/transactions/${txId}`, {
        method: "DELETE", credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to delete transaction");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "equity-summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "mf-summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "total-summary"] });
      toast({ title: "Transaction deleted" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deletePositionMutation = useMutation({
    mutationFn: async (positionKey: string) => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/positions/${encodeURIComponent(positionKey)}`, {
        method: "DELETE", credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to delete position");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "equity-summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "mf-summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "total-summary"] });
      toast({ title: "Position deleted" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  // ── Equity helpers ──
  function resetTxForm() {
    setEquityRows([newEquityRow()]);
    setActiveEquitySearchRow(null); setStockSearchResults([]);
  }

  const updateEquityRow = (id: string, patch: Partial<EquityRow>) =>
    setEquityRows(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row));

  async function handleStockSearch(rowId: string, q: string) {
    updateEquityRow(rowId, { search: q, ticker: "", name: "" });
    setActiveEquitySearchRow(rowId);
    if (q.length < 2) { setStockSearchResults([]); return; }
    setStockSearchLoading(true);
    try {
      const res = await fetch(`/api/stock-search?q=${encodeURIComponent(q)}`, { credentials: "include" });
      if (res.ok) setStockSearchResults(await res.json());
    } finally { setStockSearchLoading(false); }
  }

  function handleSelectStock(rowId: string, s: StockSearchResult) {
    setStockSearchResults([]);
    setActiveEquitySearchRow(null);
    updateEquityRow(rowId, { search: s.name, ticker: s.ticker, name: s.name, exchange: s.exchange });
  }

  async function fetchHistoricalPrice(row: EquityRow) {
    const canonicalDate = assetDateToIso(row.date);
    if (!row.ticker || !canonicalDate) {
      toast({ title: "Enter a valid date as DD-MM-YY", variant: "destructive" });
      return;
    }
    setPriceLoadingRow(row.id);
    try {
      const res = await fetch(`/api/historical-price?ticker=${encodeURIComponent(row.ticker)}&date=${canonicalDate}`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (data.price) {
          updateEquityRow(row.id, { pricePerUnit: String(data.price.toFixed(2)) });
          toast({ title: "Price fetched", description: `₹${data.price.toFixed(2)} on ${formatAssetDate(canonicalDate)}` });
        } else {
          toast({ title: "No price found", description: "Try a different date or enter manually", variant: "destructive" });
        }
      }
    } catch {
      toast({ title: "Failed to fetch price", variant: "destructive" });
    } finally { setPriceLoadingRow(null); }
  }

  function handleSubmitTx() {
    const transactions = [];
    for (let index = 0; index < equityRows.length; index++) {
      const row = equityRows[index];
      const date = assetDateToIso(row.date);
      if (!date || !row.ticker || !row.name || !(Number(row.quantity) > 0) || !(Number(row.pricePerUnit) > 0)) {
        toast({ title: `Complete equity row ${index + 1}`, description: "Date, stock, quantity and price are required.", variant: "destructive" }); return;
      }
      const value = Number(row.quantity) * Number(row.pricePerUnit);
      transactions.push({
        assetType: "equity", transactionType: row.transactionType, date,
        ticker: row.ticker, name: row.name, exchange: row.exchange,
        quantity: Number(row.quantity), pricePerUnit: Number(row.pricePerUnit),
        brokerage: row.brokerageMode === "pct" ? Number(row.brokerage || 0) / 100 * value : Number(row.brokerage) || 0,
        notes: row.notes || undefined,
      });
    }
    addTransactionMutation.mutate(transactions);
  }

  // ── MF helpers ──
  function resetMfTxForm() {
    setMfRows([newMfRow()]);
    setActiveMfSearch(null); setMfSearchResults([]);
  }

  const updateMfRow = (id: string, patch: Partial<MfRow>) =>
    setMfRows(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row));

  const mfSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  async function handleMfSearch(rowId: string, side: "source" | "destination", q: string) {
    updateMfRow(rowId, side === "source"
      ? { sourceSearch: q, sourceSchemeCode: "", sourceName: "", sourceFundHouse: "" }
      : { destinationSearch: q, destinationSchemeCode: "", destinationName: "", destinationFundHouse: "" });
    setActiveMfSearch({ rowId, side });
    if (q.length < 2) { setMfSearchResults([]); return; }
    if (mfSearchTimer.current) clearTimeout(mfSearchTimer.current);
    mfSearchTimer.current = setTimeout(async () => {
      setMfSearchLoading(true);
      try {
        const res = await fetch(`/api/mf-search?q=${encodeURIComponent(q)}`, { credentials: "include" });
        if (res.ok) setMfSearchResults(await res.json());
      } finally { setMfSearchLoading(false); }
    }, 300);
  }

  function handleSelectMfFund(rowId: string, side: "source" | "destination", f: MfFundResult) {
    setMfSearchResults([]);
    setActiveMfSearch(null);
    updateMfRow(rowId, side === "source"
      ? { sourceSearch: f.schemeName, sourceSchemeCode: f.schemeCode, sourceName: f.schemeName, sourceFundHouse: f.fundHouse || "" }
      : { destinationSearch: f.schemeName, destinationSchemeCode: f.schemeCode, destinationName: f.schemeName, destinationFundHouse: f.fundHouse || "" });
  }

  async function fetchNavOnDate(row: MfRow, side: "source" | "destination") {
    const canonicalDate = assetDateToIso(row.date);
    const schemeCode = side === "source" ? row.sourceSchemeCode : row.destinationSchemeCode;
    if (!schemeCode || !canonicalDate) {
      toast({ title: "Select a fund and date first", variant: "destructive" }); return;
    }
    setMfNavLoadingKey(`${row.id}-${side}`);
    try {
      const res = await fetch(`/api/mf-nav-on-date?schemeCode=${encodeURIComponent(schemeCode)}&date=${canonicalDate}`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (data.nav) {
          const nav = data.nav;
          updateMfRow(row.id, side === "source"
            ? { sourceNav: String(nav.toFixed(4)) }
            : { destinationNav: String(nav.toFixed(4)) });
          toast({ title: "NAV fetched", description: `NAV: ₹${nav.toFixed(4)} (${formatAssetDate(data.date)})` });
        } else {
          toast({ title: "NAV not found", description: "Try a different date or enter manually", variant: "destructive" });
        }
      }
    } catch {
      toast({ title: "Failed to fetch NAV", variant: "destructive" });
    } finally { setMfNavLoadingKey(null); }
  }

  function handleSubmitMfTx() {
    const transactions: object[] = [];
    for (let index = 0; index < mfRows.length; index++) {
      const row = mfRows[index];
      const date = assetDateToIso(row.date);
      const isSwitch = row.transactionType === "switch_in" || row.transactionType === "switch_out";
      const sourceNav = Number(row.sourceNav);
      const units = Number(row.units) || (Number(row.amount) > 0 && sourceNav > 0 ? Number(row.amount) / sourceNav : 0);
      if (!date || !row.sourceSchemeCode || !row.sourceName || !(sourceNav > 0) || !(units > 0)) {
        toast({ title: `Complete mutual fund row ${index + 1}`, description: "Date, fund, units/amount and NAV are required.", variant: "destructive" }); return;
      }
      if (isSwitch) {
        const destinationNav = Number(row.destinationNav);
        if (!row.destinationSchemeCode || !row.destinationName || !(destinationNav > 0) || row.destinationSchemeCode === row.sourceSchemeCode) {
          toast({ title: `Complete switch row ${index + 1}`, description: "Choose different source and destination funds and enter both NAVs.", variant: "destructive" }); return;
        }
        const switchPairId = `switch-${row.id}`;
        const switchAmount = units * sourceNav;
        transactions.push(
          { assetType: "mutual_fund", transactionType: "switch_out", date, schemeCode: row.sourceSchemeCode, name: row.sourceName, quantity: units, pricePerUnit: sourceNav, amount: switchAmount, switchPairId, notes: row.notes || undefined },
          { assetType: "mutual_fund", transactionType: "switch_in", date, schemeCode: row.destinationSchemeCode, name: row.destinationName, quantity: switchAmount / destinationNav, pricePerUnit: destinationNav, amount: switchAmount, switchPairId, notes: row.notes || undefined },
        );
      } else {
        transactions.push({
          assetType: "mutual_fund", transactionType: row.transactionType, date,
          schemeCode: row.sourceSchemeCode, name: row.sourceName, quantity: units,
          pricePerUnit: sourceNav, amount: units * sourceNav, notes: row.notes || undefined,
        });
      }
    }
    addMfTransactionMutation.mutate(transactions);
  }

  const selectedPortfolio = portfolios.find(p => p.id === selectedPortfolioId);
  const equityHoldings = equitySummary?.holdings ?? [];
  const openHoldings = equityHoldings.filter(h => !h.isClosed);
  const closedHoldings = equityHoldings.filter(h => h.isClosed);
  const mfHoldings = mfSummary?.holdings ?? [];

  function handleRefresh() {
    refetchTotal();
    if (activeTab === "equity") refetchEquity();
    else refetchMf();
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Manual Portfolio</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Track equity & mutual fund investments with XIRR analysis</p>
        </div>
        <AssetEntryMenu><Button onClick={() => setShowCreatePortfolio(true)} size="sm" data-testid="button-create-portfolio">
          <Plus className="size-4 mr-1" /> New Portfolio
        </Button></AssetEntryMenu>
      </div>

      {portfoliosLoading ? (
        <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading…</div>
      ) : portfolios.length === 0 ? (
        <Card>
          <CardContent className="pt-12 pb-12 text-center text-muted-foreground">
            <TrendingUp className="size-10 mx-auto mb-4 opacity-30" />
            <p className="font-medium mb-2">No portfolios yet</p>
            <p className="text-sm">Create a portfolio to start tracking your investments</p>
            <Button className="mt-4" onClick={() => setShowCreatePortfolio(true)}>
              <Plus className="size-4 mr-1" /> Create Portfolio
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Portfolio Selector */}
          <div className="flex items-center gap-3 flex-wrap">
            {portfolios.map(p => (
              <div key={p.id} className="flex items-center gap-1 group">
                <button
                  data-testid={`button-portfolio-${p.id}`}
                  onClick={() => setSelectedPortfolioId(p.id)}
                  className={cn(
                    "px-4 py-1.5 rounded-full text-sm font-medium border transition-colors",
                    selectedPortfolioId === p.id
                      ? "bg-primary text-primary-foreground border-primary"
                      : "border-border text-muted-foreground hover:border-primary hover:text-foreground"
                  )}
                >{p.name}</button>
                <DeleteActionMenu
                  itemLabel="portfolio"
                  triggerLabel={`Delete "${p.name}"`}
                  triggerTestId={`button-actions-portfolio-${p.id}`}
                  menuItemTestId={`button-delete-portfolio-${p.id}`}
                  onDelete={() => {
                    if (confirm(`Delete portfolio "${p.name}"? This will delete all transactions.`)) {
                      deletePortfolioMutation.mutate(p.id);
                    }
                  }}
                  className="opacity-0 group-hover:opacity-100 transition-opacity"
                />
              </div>
            ))}
          </div>

          {selectedPortfolioId && (
            <>
              {/* Total Portfolio Summary Bar */}
              {totalLoading ? (
                <div className="flex items-center gap-2 text-muted-foreground text-sm"><Loader2 className="size-4 animate-spin" /> Loading portfolio data…</div>
              ) : totalSummary ? (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3" data-private>
                    <SummaryCard
                      label="Total Invested"
                      value={fmtCr(totalSummary.totalInvested)}
                    />
                    <SummaryCard
                      label="Current Value"
                      value={fmtCr(totalSummary.currentValue)}
                    />
                    <SummaryCard
                      label="Unrealised P&L"
                      value={(totalSummary.pnl >= 0 ? "+" : "") + fmtCr(totalSummary.pnl)}
                      sub={fmtPct(totalSummary.pnlPct)}
                      color={totalSummary.pnl >= 0 ? "text-emerald-500" : "text-red-500"}
                    />
                    <SummaryCard
                      label="Total Portfolio XIRR"
                      value={totalSummary.xirr != null ? `${(totalSummary.xirr * 100).toFixed(2)}%` : "—"}
                      sub={totalSummary.terminalXirrAsOf ? `Terminal · ${totalSummary.terminalXirrAsOf}` : "Dated terminal unavailable"}
                      color={totalSummary.xirr != null ? (totalSummary.xirr >= 0 ? "text-emerald-500" : "text-red-500") : undefined}
                    />
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="valuation-coverage-total">
                    <span className="font-semibold uppercase tracking-widest text-[10px]">Valuation coverage</span>
                    <ValuationStatus coverage={totalSummary.valuationCoverage} terminalXirrAsOf={totalSummary.terminalXirrAsOf} />
                  </div>

                  {/* Per-class mini cards */}
                  {(totalSummary.equity.totalInvested > 0 || totalSummary.mf.totalInvested > 0) && (
                    <div className="grid grid-cols-2 gap-3" data-private>
                      {[
                        { label: "Direct Equity", data: totalSummary.equity },
                        { label: "Mutual Funds", data: totalSummary.mf },
                      ].map(({ label, data }) => (
                        <Card key={label} className="border-border/60">
                          <CardContent className="pt-3.5 pb-3.5 px-5">
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">{label}</span>
                              <XirrBadge value={data.xirr} />
                            </div>
                            <div className="grid grid-cols-2 gap-3 text-xs">
                              <div>
                                <p className="text-muted-foreground">Invested</p>
                                <p className="font-mono font-semibold text-foreground mt-0.5">{fmtCr(data.totalInvested)}</p>
                              </div>
                              <div>
                                <p className="text-muted-foreground">Mkt Value</p>
                                <p className="font-mono font-semibold text-foreground mt-0.5">{fmtCr(data.currentValue)}</p>
                                <ValuationStatus coverage={data.valuationCoverage} terminalXirrAsOf={totalSummary.terminalXirrAsOf} />
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  )}
                </>
              ) : null}

              {/* Tab Switcher + Actions */}
              <div className="flex items-center justify-between">
                <Tabs value={activeTab} onValueChange={v => setActiveTab(v as "equity" | "mf")}>
                  <TabsList>
                    <TabsTrigger value="equity" data-testid="tab-equity">Direct Equity</TabsTrigger>
                    <TabsTrigger value="mf" data-testid="tab-mf">Mutual Funds</TabsTrigger>
                  </TabsList>
                </Tabs>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={handleRefresh} data-testid="button-refresh">
                    <RefreshCw className="size-3.5 mr-1" /> Refresh
                  </Button>
                  {activeTab === "equity" ? (
                    <Button size="sm" onClick={() => setShowAddTx(true)} data-testid="button-add-equity-tx">
                      <Plus className="size-4 mr-1" /> Add Transaction
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setShowAddMfTx(true)} data-testid="button-add-mf-tx">
                      <Plus className="size-4 mr-1" /> Add Transaction
                    </Button>
                  )}
                </div>
              </div>

              {/* ── EQUITY TAB ── */}
              {activeTab === "equity" && (
                equityLoading ? (
                  <div className="flex items-center gap-2 text-muted-foreground text-sm"><Loader2 className="size-4 animate-spin" /> Loading equity holdings…</div>
                ) : equityHoldings.length === 0 ? (
                  <Card>
                    <CardContent className="pt-10 pb-10 text-center text-muted-foreground">
                      <p>No equity transactions yet. Add your first buy transaction.</p>
                      <Button className="mt-4" size="sm" onClick={() => setShowAddTx(true)}>
                        <Plus className="size-4 mr-1" /> Add Transaction
                      </Button>
                    </CardContent>
                  </Card>
                ) : (
                  <>
                    {/* Equity P&L Summary Bar */}
                    {equitySummary && (
                      <Card className="border-border/60">
                        <CardContent className="p-0">
                          <div className="grid grid-cols-3 divide-x divide-border/60">
                            {[
                              { label: "Unrealised P&L", value: equitySummary.totalUnrealizedPnl, sub: "Open positions" },
                              { label: "Realised P&L", value: equitySummary.totalRealizedPnl, sub: "Avg cost basis" },
                              { label: "Total P&L", value: equitySummary.totalPnl, sub: "Realised + Unrealised" },
                            ].map(({ label, value, sub }) => (
                              <div key={label} className="px-5 py-3.5">
                                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">{label}</p>
                                <p className={cn("text-lg font-bold font-mono mt-1 tracking-tight", value >= 0 ? "text-emerald-500" : "text-red-500")}>
                                  {value >= 0 ? "+" : ""}{fmtCr(value)}
                                </p>
                                <p className="text-[11px] text-muted-foreground mt-0.5">{sub}</p>
                              </div>
                            ))}
                          </div>
                        </CardContent>
                      </Card>
                    )}

                    {/* Open Positions Table */}
                    {openHoldings.length > 0 && (
                      <Card className="border-border/60 overflow-hidden">
                        <div className="px-5 py-3 border-b border-border/60 flex items-center justify-between">
                          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Open Positions</p>
                          <span className="text-xs text-muted-foreground">{openHoldings.length} stock{openHoldings.length !== 1 ? "s" : ""}</span>
                        </div>
                        <div className="overflow-x-auto md:overflow-x-visible">
                          <table className="w-full text-sm">
                            <thead className="sticky top-0 z-20 bg-card">
                              <tr className="bg-muted/40 border-b border-border/60 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                                <th className="text-left px-5 py-2.5 font-semibold">Stock</th>
                                <th className="text-right px-4 py-2.5 font-semibold">Qty</th>
                                <th className="text-right px-4 py-2.5 font-semibold">Avg Cost</th>
                                <th className="text-right px-4 py-2.5 font-semibold">LTP</th>
                                <th className="text-right px-4 py-2.5 font-semibold">Invested</th>
                                <th className="text-right px-4 py-2.5 font-semibold">Mkt Value</th>
                                 <th className="text-right px-4 py-2.5 font-semibold">Valuation</th>
                                <th className="text-right px-4 py-2.5 font-semibold">Unrealised P&amp;L</th>
                                <th className="text-right px-4 py-2.5 font-semibold">Realised P&amp;L</th>
                                <th className="text-right px-4 py-2.5 font-semibold">XIRR</th>
                                <th className="px-4 py-2.5"></th>
                              </tr>
                            </thead>
                            <tbody>
                              {openHoldings.map((h, idx) => {
                                const unrPos = h.unrealizedPnl >= 0;
                                const realPos = h.realizedPnl >= 0;
                                const isExpanded = expandedTicker === h.ticker;
                                return (
                                  <Fragment key={h.ticker}>
                                    <tr
                                      className={cn(
                                        "border-b border-border/40 hover:bg-muted/40 transition-colors cursor-pointer",
                                        idx % 2 === 1 ? "bg-muted/10" : "",
                                        isExpanded ? "bg-muted/30" : ""
                                      )}
                                      onClick={() => setExpandedTicker(isExpanded ? null : h.ticker)}
                                      data-testid={`row-holding-${h.ticker}`}
                                    >
                                      <td className="px-5 py-3">
                                        <div className="flex items-center gap-2.5">
                                          <AssetSerialNumber number={idx + 1} />
                                          <div className={cn("w-0.5 h-8 rounded-full shrink-0", isExpanded ? "bg-primary" : "bg-transparent")} />
                                          {isExpanded ? <ChevronDown className="size-3.5 text-primary shrink-0" /> : <ChevronRight className="size-3.5 text-muted-foreground shrink-0" />}
                                          <div>
                                            <p className="font-semibold text-sm leading-tight">{h.name}</p>
                                            <p className="text-[11px] text-muted-foreground mt-0.5 font-mono">{h.ticker}{h.exchange ? ` · ${h.exchange}` : ""}</p>
                                          </div>
                                        </div>
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono text-sm">{fmt(h.netQty, 0)}</td>
                                      <td className="px-4 py-3 text-right font-mono text-sm">{fmt(h.avgCost)}</td>
                                      <td className="px-4 py-3 text-right font-mono text-sm">
                                        {h.currentPrice != null ? (
                                          <span className={cn(h.currentPrice >= h.avgCost ? "text-emerald-500" : "text-red-500")}>{fmt(h.currentPrice)}</span>
                                        ) : <span className="text-muted-foreground">—</span>}
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono text-sm">{fmtCr(h.investedValue)}</td>
                                      <td className="px-4 py-3 text-right font-mono text-sm font-medium">{h.currentValue != null ? fmtCr(h.currentValue) : <span className="text-muted-foreground">—</span>}</td>
                                       <td className="px-4 py-3 text-right">
                                         <ValuationStatus valuation={h.valuation} terminalXirrAsOf={h.terminalXirrAsOf} />
                                       </td>
                                      <td className="px-4 py-3 text-right">
                                        {h.currentValue != null ? (
                                          <div className={cn("font-mono", unrPos ? "text-emerald-500" : "text-red-500")}>
                                            <div className="text-sm font-semibold">{unrPos ? "+" : ""}{fmtCr(h.unrealizedPnl)}</div>
                                            <div className="text-[11px] opacity-80">{fmtPct(h.pnlPct)}</div>
                                          </div>
                                        ) : <span className="text-muted-foreground text-xs">—</span>}
                                      </td>
                                      <td className="px-4 py-3 text-right">
                                        {h.realizedPnl !== 0 ? (
                                          <span className={cn("font-mono text-sm font-semibold", realPos ? "text-emerald-500" : "text-red-500")}>
                                            {realPos ? "+" : ""}{fmtCr(h.realizedPnl)}
                                          </span>
                                        ) : <span className="text-muted-foreground text-xs">—</span>}
                                      </td>
                                      <td className="px-4 py-3 text-right"><XirrBadge value={h.xirr} /></td>
                                      <td className="px-4 py-3">
                                        <div className="flex items-center gap-1">
                                          <Button variant="ghost" size="sm" onClick={e => { e.stopPropagation(); setShowTxHistory(h.ticker); }} data-testid={`button-equity-history-${h.ticker}`} className="text-xs h-7 px-2 text-muted-foreground hover:text-foreground">
                                            Correct via history
                                          </Button>
                                          <DeleteActionMenu
                                            itemLabel="position"
                                            triggerLabel="Position actions"
                                            triggerTestId={`button-actions-position-${h.ticker}`}
                                            menuItemTestId={`button-delete-position-${h.ticker}`}
                                            onDelete={() => {
                                              const key = h.ticker || h.name;
                                              if (confirm(`Delete all transactions for ${h.name}?`)) {
                                                deletePositionMutation.mutate(key);
                                              }
                                            }}
                                          />
                                        </div>
                                      </td>
                                    </tr>
                                    {isExpanded && (
                                      <tr key={`${h.ticker}-expanded`} className="bg-muted/20 border-b border-border/40">
                                        <td colSpan={11} className="px-10 py-4">
                                          <div className="grid grid-cols-2 md:grid-cols-5 gap-6 text-xs">
                                            {[
                                              { label: "Transactions", val: String(h.transactions.length), color: "" },
                                              { label: "Unrealised P&L", val: h.currentValue != null ? `${h.unrealizedPnl >= 0 ? "+" : ""}${fmtCr(h.unrealizedPnl)}` : "—", color: h.unrealizedPnl >= 0 ? "text-emerald-500" : "text-red-500" },
                                              { label: "Realised P&L", val: h.realizedPnl !== 0 ? `${h.realizedPnl >= 0 ? "+" : ""}${fmtCr(h.realizedPnl)}` : "₹0", color: h.realizedPnl >= 0 ? "text-emerald-500" : "text-red-500" },
                                              { label: "Total P&L", val: `${h.totalPnl >= 0 ? "+" : ""}${fmtCr(h.totalPnl)}`, color: h.totalPnl >= 0 ? "text-emerald-500" : "text-red-500" },
                                              { label: "XIRR", val: h.xirr != null ? `${(h.xirr * 100).toFixed(2)}%` : "N/A", color: (h.xirr ?? 0) >= 0 ? "text-emerald-500" : "text-red-500" },
                                            ].map(({ label, val, color }) => (
                                              <div key={label}>
                                                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
                                                <p className={cn("font-semibold font-mono mt-1", color || "text-foreground")}>{val}</p>
                                              </div>
                                            ))}
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </Card>
                    )}

                    {/* Closed Positions */}
                    {closedHoldings.length > 0 && (
                      <div>
                        <button
                          className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors mb-2 px-1"
                          onClick={() => setShowClosedPositions(v => !v)}
                          data-testid="button-toggle-closed-positions"
                        >
                          {showClosedPositions ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                          Closed Positions <span className="ml-1 px-1.5 py-0.5 rounded bg-muted text-muted-foreground normal-case font-medium tracking-normal">{closedHoldings.length}</span>
                        </button>
                        {showClosedPositions && (
                          <Card className="border-border/60 overflow-hidden">
                            <div className="overflow-x-auto md:overflow-x-visible">
                              <table className="w-full text-sm">
                                <thead className="sticky top-0 z-20 bg-card">
                                  <tr className="bg-muted/40 border-b border-border/60 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                                    <th className="text-left px-5 py-2.5 font-semibold">Stock</th>
                                    <th className="text-right px-4 py-2.5 font-semibold">Invested</th>
                                    <th className="text-right px-4 py-2.5 font-semibold">Proceeds</th>
                                    <th className="text-right px-4 py-2.5 font-semibold">Realised P&amp;L</th>
                                    <th className="text-right px-4 py-2.5 font-semibold">Return</th>
                                    <th className="text-right px-4 py-2.5 font-semibold">XIRR</th>
                                    <th className="px-4 py-2.5"></th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {closedHoldings.map((h, serialIndex) => {
                                    const realPos = h.realizedPnl >= 0;
                                    const proceeds = h.totalBuyCost + h.realizedPnl;
                                    const returnPct = h.totalBuyCost > 0 ? h.realizedPnl / h.totalBuyCost : 0;
                                    const isClosedExpanded = expandedTicker === h.ticker;
                                    return (
                                      <Fragment key={h.ticker}>
                                        <tr
                                          className={cn(
                                            "border-b border-border/40 hover:bg-muted/40 transition-colors cursor-pointer",
                                            isClosedExpanded ? "bg-muted/30" : ""
                                          )}
                                          onClick={() => setExpandedTicker(isClosedExpanded ? null : h.ticker)}
                                          data-testid={`row-closed-${h.ticker}`}
                                        >
                                          <td className="px-5 py-3">
                                            <div className="flex items-center gap-2.5">
                                              <AssetSerialNumber number={serialIndex + 1} />
                                              <div className={cn("w-0.5 h-8 rounded-full shrink-0", isClosedExpanded ? "bg-primary" : "bg-transparent")} />
                                              {isClosedExpanded ? <ChevronDown className="size-3.5 text-primary shrink-0" /> : <ChevronRight className="size-3.5 text-muted-foreground shrink-0" />}
                                              <div>
                                                <div className="flex items-center gap-1.5">
                                                  <p className="font-semibold text-sm leading-tight">{h.name}</p>
                                                  <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-muted/80 text-muted-foreground uppercase tracking-wider">Exited</span>
                                                </div>
                                                <p className="text-[11px] text-muted-foreground mt-0.5 font-mono">{h.ticker}{h.exchange ? ` · ${h.exchange}` : ""}</p>
                                              </div>
                                            </div>
                                          </td>
                                          <td className="px-4 py-3 text-right font-mono text-sm">{fmtCr(h.totalBuyCost)}</td>
                                          <td className="px-4 py-3 text-right font-mono text-sm">{fmtCr(proceeds)}</td>
                                          <td className="px-4 py-3 text-right">
                                            <div className={cn("font-mono", realPos ? "text-emerald-500" : "text-red-500")}>
                                              <div className="text-sm font-semibold">{realPos ? "+" : ""}{fmtCr(h.realizedPnl)}</div>
                                              <div className="text-[11px] opacity-80">{fmtPct(returnPct)}</div>
                                            </div>
                                          </td>
                                          <td className={cn("px-4 py-3 text-right text-sm font-mono", realPos ? "text-emerald-500" : "text-red-500")}>
                                            {fmtPct(returnPct)}
                                          </td>
                                          <td className="px-4 py-3 text-right"><XirrBadge value={h.xirr} /></td>
                                          <td className="px-4 py-3">
                                            <Button variant="ghost" size="sm" onClick={e => { e.stopPropagation(); setShowTxHistory(h.ticker); }} data-testid={`button-closed-history-${h.ticker}`} className="text-xs h-7 px-2 text-muted-foreground hover:text-foreground">
                                              History
                                            </Button>
                                          </td>
                                        </tr>
                                        {isClosedExpanded && (
                                          <tr key={`${h.ticker}-closed-expanded`} className="bg-muted/20 border-b border-border/40">
                                            <td colSpan={7} className="px-10 py-4">
                                              <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-xs">
                                                {[
                                                  { label: "Transactions", val: String(h.transactions.length), color: "" },
                                                  { label: "Total Invested", val: fmtCr(h.totalBuyCost), color: "" },
                                                  { label: "Total Proceeds", val: fmtCr(proceeds), color: "" },
                                                  { label: "XIRR", val: h.xirr != null ? `${(h.xirr * 100).toFixed(2)}%` : "N/A", color: (h.xirr ?? 0) >= 0 ? "text-emerald-500" : "text-red-500" },
                                                ].map(({ label, val, color }) => (
                                                  <div key={label}>
                                                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
                                                    <p className={cn("font-semibold font-mono mt-1", color || "text-foreground")}>{val}</p>
                                                  </div>
                                                ))}
                                              </div>
                                            </td>
                                          </tr>
                                        )}
                                      </Fragment>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </Card>
                        )}
                      </div>
                    )}
                  </>
                )
              )}

              {/* ── MUTUAL FUNDS TAB ── */}
              {activeTab === "mf" && (
                mfLoading ? (
                  <div className="flex items-center gap-2 text-muted-foreground text-sm"><Loader2 className="size-4 animate-spin" /> Loading MF holdings…</div>
                ) : mfHoldings.length === 0 ? (
                  <Card>
                    <CardContent className="pt-10 pb-10 text-center text-muted-foreground">
                      <p>No mutual fund transactions yet. Add your first SIP or lump sum.</p>
                      <Button className="mt-4" size="sm" onClick={() => setShowAddMfTx(true)}>
                        <Plus className="size-4 mr-1" /> Add Transaction
                      </Button>
                    </CardContent>
                  </Card>
                ) : (
                  <Card className="border-border/60 overflow-hidden">
                    <div className="px-5 py-3 border-b border-border/60 flex items-center justify-between">
                      <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Mutual Fund Holdings</p>
                      <span className="text-xs text-muted-foreground">{mfHoldings.length} fund{mfHoldings.length !== 1 ? "s" : ""}</span>
                    </div>
                    <div className="overflow-x-auto md:overflow-x-visible">
                      <table className="w-full text-sm">
                        <thead className="sticky top-0 z-20 bg-card">
                          <tr className="bg-muted/40 border-b border-border/60 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                            <th className="text-left px-5 py-2.5 font-semibold">Fund</th>
                            <th className="text-right px-4 py-2.5 font-semibold">Units</th>
                            <th className="text-right px-4 py-2.5 font-semibold">Avg NAV</th>
                            <th className="text-right px-4 py-2.5 font-semibold">Curr NAV</th>
                            <th className="text-right px-4 py-2.5 font-semibold">Invested</th>
                            <th className="text-right px-4 py-2.5 font-semibold">Mkt Value</th>
                            <th className="text-right px-4 py-2.5 font-semibold">Valuation</th>
                            <th className="text-right px-4 py-2.5 font-semibold">P&amp;L</th>
                            <th className="text-right px-4 py-2.5 font-semibold">XIRR</th>
                            <th className="px-4 py-2.5"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {mfHoldings.map((h, idx) => {
                            const pnlPos = (h.pnl ?? 0) >= 0;
                            const key = h.schemeCode;
                            const isExpanded = expandedScheme === key;
                            return (
                              <Fragment key={key}>
                                <tr
                                  className={cn(
                                    "border-b border-border/40 hover:bg-muted/40 transition-colors cursor-pointer",
                                    idx % 2 === 1 ? "bg-muted/10" : "",
                                    isExpanded ? "bg-muted/30" : ""
                                  )}
                                  onClick={() => setExpandedScheme(isExpanded ? null : key)}
                                  data-testid={`row-mf-${key}`}
                                >
                                  <td className="px-5 py-3">
                                    <div className="flex items-center gap-2.5">
                                      <div className={cn("w-0.5 h-8 rounded-full shrink-0", isExpanded ? "bg-primary" : "bg-transparent")} />
                                      {isExpanded ? <ChevronDown className="size-3.5 text-primary shrink-0" /> : <ChevronRight className="size-3.5 text-muted-foreground shrink-0" />}
                                      <div className="min-w-0">
                                        <p className="font-semibold text-sm leading-tight truncate max-w-[260px]">{h.name}</p>
                                        {h.fundHouse && <p className="text-[11px] text-muted-foreground mt-0.5 truncate">{h.fundHouse}</p>}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 text-right font-mono text-sm">{fmt(h.netUnits, 3)}</td>
                                  <td className="px-4 py-3 text-right font-mono text-sm">{fmt(h.avgNav, 2)}</td>
                                  <td className="px-4 py-3 text-right font-mono text-sm">
                                    {h.currentNav != null ? (
                                      <span className={cn(h.currentNav >= h.avgNav ? "text-emerald-500" : "text-red-500")}>{fmt(h.currentNav, 2)}</span>
                                    ) : <span className="text-muted-foreground">—</span>}
                                  </td>
                                  <td className="px-4 py-3 text-right font-mono text-sm">{fmtCr(h.investedValue)}</td>
                                  <td className="px-4 py-3 text-right font-mono text-sm font-medium">{h.currentValue != null ? fmtCr(h.currentValue) : <span className="text-muted-foreground">—</span>}</td>
                                  <td className="px-4 py-3 text-right">
                                    <ValuationStatus valuation={h.valuation} terminalXirrAsOf={h.terminalXirrAsOf} />
                                  </td>
                                  <td className="px-4 py-3 text-right">
                                    {h.pnl != null ? (
                                      <div className={cn("font-mono", pnlPos ? "text-emerald-500" : "text-red-500")}>
                                        <div className="text-sm font-semibold">{pnlPos ? "+" : ""}{fmtCr(h.pnl)}</div>
                                        <div className="text-[11px] opacity-80">{fmtPct(h.pnlPct)}</div>
                                      </div>
                                    ) : <span className="text-muted-foreground text-xs">—</span>}
                                  </td>
                                  <td className="px-4 py-3 text-right"><XirrBadge value={h.xirr} /></td>
                                  <td className="px-4 py-3">
                                    <Button variant="ghost" size="sm" onClick={e => { e.stopPropagation(); setShowMfTxHistory(key); }} data-testid={`button-mf-history-${key}`} className="text-xs h-7 px-2 text-muted-foreground hover:text-foreground">
                                      Correct via history
                                    </Button>
                                  </td>
                                </tr>
                                {isExpanded && (
                                  <tr key={`${key}-expanded`} className="bg-muted/20 border-b border-border/40">
                                    <td colSpan={10} className="px-10 py-4">
                                      <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-xs">
                                        {[
                                          { label: "Transactions", val: String(h.transactions.length), color: "" },
                                          { label: "Units Held", val: fmt(h.netUnits, 3), color: "" },
                                          { label: "Avg NAV Paid", val: `₹${fmt(h.avgNav, 4)}`, color: "" },
                                          { label: "XIRR", val: h.xirr != null ? `${(h.xirr * 100).toFixed(2)}%` : "N/A", color: (h.xirr ?? 0) >= 0 ? "text-emerald-500" : "text-red-500" },
                                        ].map(({ label, val, color }) => (
                                          <div key={label}>
                                            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
                                            <p className={cn("font-semibold font-mono mt-1", color || "text-foreground")}>{val}</p>
                                          </div>
                                        ))}
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                )
              )}

            </>
          )}
        </>
      )}

      {/* ── Create Portfolio Dialog ── */}
      <Dialog open={showCreatePortfolio} onOpenChange={setShowCreatePortfolio}>
        <DialogContent>
          <DialogHeader><DialogTitle>New Manual Portfolio</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label htmlFor="portfolio-name">Portfolio Name</Label>
              <Input id="portfolio-name" data-testid="input-portfolio-name" placeholder="e.g. Personal Direct Equity" value={newPortfolioName} onChange={e => setNewPortfolioName(e.target.value)} className="mt-1" />
            </div>
            <div>
              <Label htmlFor="portfolio-desc">Description (optional)</Label>
              <Input id="portfolio-desc" data-testid="input-portfolio-desc" placeholder="Brief description" value={newPortfolioDesc} onChange={e => setNewPortfolioDesc(e.target.value)} className="mt-1" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreatePortfolio(false)}>Cancel</Button>
            <Button data-testid="button-submit-create-portfolio" onClick={() => {
              if (!newPortfolioName.trim()) { toast({ title: "Portfolio name required", variant: "destructive" }); return; }
              createPortfolioMutation.mutate({ name: newPortfolioName.trim(), description: newPortfolioDesc.trim() || undefined });
            }} disabled={createPortfolioMutation.isPending}>
              {createPortfolioMutation.isPending && <Loader2 className="size-4 mr-1 animate-spin" />} Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Add Equity Transaction Sheet ── */}
      <Sheet open={showAddTx} onOpenChange={v => { if (!v) { setShowAddTx(false); resetTxForm(); } }}>
        <SheetContent className="w-full sm:max-w-4xl overflow-y-auto">
          <SheetHeader><SheetTitle>Add Equity Transactions</SheetTitle></SheetHeader>
          <div className="space-y-4 mt-6 pb-4">
            {equityRows.map((row, index) => (
              <Card key={row.id} className="overflow-visible" data-testid={`equity-transaction-row-${index + 1}`}>
                <CardContent className="p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">Row {index + 1}</span>
                    <div className="flex gap-1">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEquityRows(rows => [...rows.slice(0, index + 1), { ...row, id: nextRowId() }, ...rows.slice(index + 1)])} data-testid={`button-equity-duplicate-row-${index + 1}`}>
                        <Copy className="size-3.5 mr-1" /> Duplicate
                      </Button>
                      <Button type="button" variant="ghost" size="sm" className="text-destructive" disabled={equityRows.length === 1} onClick={() => setEquityRows(rows => rows.filter(r => r.id !== row.id))} data-testid={`button-equity-remove-row-${index + 1}`}>
                        <Trash2 className="size-3.5 mr-1" /> Remove
                      </Button>
                    </div>
                  </div>
                  <div className="grid md:grid-cols-4 gap-3">
                    <div><Label>Type</Label><Select value={row.transactionType} onValueChange={v => updateEquityRow(row.id, { transactionType: v as EquityRow["transactionType"] })}><SelectTrigger className="mt-1"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="buy">Buy</SelectItem><SelectItem value="sell">Sell</SelectItem></SelectContent></Select></div>
                    <div><Label>Date</Label><Input className="mt-1" placeholder="DD-MM-YY" value={assetDateInputValue(row.date)} onChange={e => updateEquityRow(row.id, { date: e.target.value })} /></div>
                    <div className="md:col-span-2">
                      <Label>Stock</Label>
                      <div className="relative mt-1">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                        <Input className="pl-9" placeholder="Search by name or ticker…" value={row.search} onChange={e => handleStockSearch(row.id, e.target.value)} />
                        {stockSearchLoading && activeEquitySearchRow === row.id && <Loader2 className="absolute right-3 top-3 size-4 animate-spin" />}
                        {activeEquitySearchRow === row.id && stockSearchResults.length > 0 && (
                          <div className="absolute z-50 w-full mt-1 bg-background border rounded-lg shadow-lg max-h-48 overflow-y-auto">
                            {stockSearchResults.map(s => <button type="button" key={`${s.exchange}-${s.ticker}`} onClick={() => handleSelectStock(row.id, s)} className="w-full text-left px-3 py-2 hover:bg-muted"><span className="font-medium text-sm">{s.name}</span><span className="text-xs text-muted-foreground ml-2">{s.ticker} · {s.exchange}</span></button>)}
                          </div>
                        )}
                      </div>
                    </div>
                    <div><Label>Exchange</Label><Select value={row.exchange} onValueChange={exchange => updateEquityRow(row.id, { exchange })}><SelectTrigger className="mt-1"><SelectValue /></SelectTrigger><SelectContent>{["NSE", "BSE", "NYSE", "NASDAQ", "OTHER"].map(x => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></div>
                    <div><Label>Quantity</Label><Input className="mt-1" type="number" min="0" step="any" value={row.quantity} onChange={e => updateEquityRow(row.id, { quantity: e.target.value })} /></div>
                    <div>
                      <div className="flex justify-between"><Label>Price per share</Label><button type="button" className="text-xs text-primary" disabled={!row.ticker || !assetDateToIso(row.date)} onClick={() => fetchHistoricalPrice(row)}>{priceLoadingRow === row.id ? "Fetching…" : "Fetch close"}</button></div>
                      <Input className="mt-1" type="number" min="0" step="any" value={row.pricePerUnit} onChange={e => updateEquityRow(row.id, { pricePerUnit: e.target.value })} />
                    </div>
                    <div>
                      <div className="flex justify-between"><Label>Charges</Label><button type="button" className="text-xs text-primary" onClick={() => updateEquityRow(row.id, { brokerageMode: row.brokerageMode === "flat" ? "pct" : "flat" })}>{row.brokerageMode === "flat" ? "₹ flat" : "% value"}</button></div>
                      <Input className="mt-1" type="number" min="0" step="any" value={row.brokerage} onChange={e => updateEquityRow(row.id, { brokerage: e.target.value })} />
                    </div>
                    <div className="md:col-span-4"><Label>Notes (optional)</Label><Input className="mt-1" value={row.notes} onChange={e => updateEquityRow(row.id, { notes: e.target.value })} /></div>
                  </div>
                </CardContent>
              </Card>
            ))}
            <Button type="button" variant="outline" onClick={() => setEquityRows(rows => [...rows, newEquityRow()])} data-testid="button-equity-add-row"><Plus className="size-4 mr-1" /> Add row</Button>
            <Button data-testid="button-submit-equity-tx" className="w-full" onClick={handleSubmitTx} disabled={addTransactionMutation.isPending}>
              {addTransactionMutation.isPending && <Loader2 className="size-4 mr-1 animate-spin" />}
              Submit {equityRows.length} transaction{equityRows.length === 1 ? "" : "s"}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* ── Add MF Transaction Sheet ── */}
      <Sheet open={showAddMfTx} onOpenChange={v => { if (!v) { setShowAddMfTx(false); resetMfTxForm(); } }}>
        <SheetContent className="w-full sm:max-w-4xl overflow-y-auto">
          <SheetHeader><SheetTitle>Add Mutual Fund Transactions</SheetTitle></SheetHeader>
          <p className="text-xs text-muted-foreground mt-2">Equity, debt and liquid funds all use the mutual fund category and the choices below.</p>
          <div className="space-y-4 mt-5 pb-4">
            {mfRows.map((row, index) => {
              const isSwitch = row.transactionType === "switch_in" || row.transactionType === "switch_out";
              const fundSearch = (side: "source" | "destination") => {
                const search = side === "source" ? row.sourceSearch : row.destinationSearch;
                const selectedCode = side === "source" ? row.sourceSchemeCode : row.destinationSchemeCode;
                return <div className="relative">
                  <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
                  <Input className="pl-9" placeholder="Search fund name…" value={search} onChange={e => handleMfSearch(row.id, side, e.target.value)} data-testid={`input-mf-${side}-fund-${index + 1}`} />
                  {mfSearchLoading && activeMfSearch?.rowId === row.id && activeMfSearch.side === side && <Loader2 className="absolute right-3 top-3 size-4 animate-spin" />}
                  {activeMfSearch?.rowId === row.id && activeMfSearch.side === side && mfSearchResults.length > 0 && <div className="absolute z-50 w-full mt-1 bg-background border rounded-lg shadow-lg max-h-52 overflow-y-auto">
                    {mfSearchResults.map(f => <button type="button" key={f.schemeCode} onClick={() => handleSelectMfFund(row.id, side, f)} className="w-full text-left px-3 py-2 hover:bg-muted"><p className="text-sm font-medium">{f.schemeName}</p>{f.fundHouse && <p className="text-xs text-muted-foreground">{f.fundHouse}</p>}</button>)}
                  </div>}
                  {selectedCode && <p className="text-[11px] text-muted-foreground mt-1">Scheme code: {selectedCode}</p>}
                </div>;
              };
              const navInput = (side: "source" | "destination") => {
                const value = side === "source" ? row.sourceNav : row.destinationNav;
                const code = side === "source" ? row.sourceSchemeCode : row.destinationSchemeCode;
                return <div>
                  <div className="flex justify-between"><Label>{side === "source" && !isSwitch ? "NAV" : `${side === "source" ? "Source" : "Destination"} NAV`}</Label><button type="button" className="text-xs text-primary" disabled={!code || !assetDateToIso(row.date)} onClick={() => fetchNavOnDate(row, side)}>{mfNavLoadingKey === `${row.id}-${side}` ? "Fetching…" : "Fetch NAV"}</button></div>
                  <Input className="mt-1" type="number" min="0" step="any" value={value} onChange={e => updateMfRow(row.id, side === "source" ? { sourceNav: e.target.value } : { destinationNav: e.target.value })} data-testid={`input-mf-${side}-nav-${index + 1}`} />
                </div>;
              };
              return (
                <Card key={row.id} className="overflow-visible" data-testid={`mf-transaction-row-${index + 1}`}>
                  <CardContent className="p-4 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold">Row {index + 1}</span>
                      <div className="flex gap-1">
                        <Button type="button" variant="ghost" size="sm" onClick={() => setMfRows(rows => [...rows.slice(0, index + 1), { ...row, id: nextRowId() }, ...rows.slice(index + 1)])} data-testid={`button-mf-duplicate-row-${index + 1}`}><Copy className="size-3.5 mr-1" /> Duplicate</Button>
                        <Button type="button" variant="ghost" size="sm" className="text-destructive" disabled={mfRows.length === 1} onClick={() => setMfRows(rows => rows.filter(r => r.id !== row.id))} data-testid={`button-mf-remove-row-${index + 1}`}><Trash2 className="size-3.5 mr-1" /> Remove</Button>
                      </div>
                    </div>
                    <div className="grid md:grid-cols-4 gap-3">
                      <div><Label>Type</Label><Select value={row.transactionType} onValueChange={v => updateMfRow(row.id, { transactionType: v as MfTransactionType })}><SelectTrigger className="mt-1" data-testid={`select-mf-type-${index + 1}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="buy">Buy / SIP</SelectItem><SelectItem value="redeem">Redemption</SelectItem><SelectItem value="switch_in">Switch In</SelectItem><SelectItem value="switch_out">Switch Out</SelectItem></SelectContent></Select></div>
                      <div><Label>Date</Label><Input className="mt-1" placeholder="DD-MM-YY" value={assetDateInputValue(row.date)} onChange={e => updateMfRow(row.id, { date: e.target.value })} data-testid={`input-mf-date-${index + 1}`} /></div>
                      <div className="md:col-span-2"><Label>{isSwitch ? "Source fund" : "Mutual / liquid fund"}</Label><div className="mt-1">{fundSearch("source")}</div></div>
                      {isSwitch && <div className="md:col-span-2"><Label>Destination fund</Label><div className="mt-1">{fundSearch("destination")}</div></div>}
                      <div><Label>{row.transactionType === "buy" ? "Amount invested (₹)" : "Amount (optional)"}</Label><Input className="mt-1" type="number" min="0" step="any" value={row.amount} onChange={e => updateMfRow(row.id, { amount: e.target.value })} data-testid={`input-mf-amount-${index + 1}`} /></div>
                      <div><Label>{row.transactionType === "buy" ? "Units (or auto from amount)" : "Source units"}</Label><Input className="mt-1" type="number" min="0" step="any" value={row.units} onChange={e => updateMfRow(row.id, { units: e.target.value })} data-testid={`input-mf-units-${index + 1}`} /></div>
                      <div>{navInput("source")}</div>
                      {isSwitch && <div>{navInput("destination")}</div>}
                      <div className="md:col-span-4"><Label>Notes (optional)</Label><Input className="mt-1" placeholder="e.g. SIP April 2024" value={row.notes} onChange={e => updateMfRow(row.id, { notes: e.target.value })} /></div>
                    </div>
                    {isSwitch && Number(row.units) > 0 && Number(row.sourceNav) > 0 && Number(row.destinationNav) > 0 && <div className="rounded-md bg-muted/50 px-3 py-2 text-xs">Linked switch: {row.units} units leave the source; {(Number(row.units) * Number(row.sourceNav) / Number(row.destinationNav)).toFixed(4)} units enter the destination.</div>}
                  </CardContent>
                </Card>
              );
            })}
            <Button type="button" variant="outline" onClick={() => setMfRows(rows => [...rows, newMfRow()])} data-testid="button-mf-add-row"><Plus className="size-4 mr-1" /> Add row</Button>
            <Button data-testid="button-submit-mf-tx" className="w-full" onClick={handleSubmitMfTx} disabled={addMfTransactionMutation.isPending}>
              {addMfTransactionMutation.isPending && <Loader2 className="size-4 mr-1 animate-spin" />}
              Submit batch ({mfRows.reduce((count, row) => count + (row.transactionType.startsWith("switch_") ? 2 : 1), 0)} linked transaction{mfRows.length === 1 && !mfRows[0].transactionType.startsWith("switch_") ? "" : "s"})
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* ── Equity Transaction History Sheet ── */}
      <Sheet open={!!showTxHistory} onOpenChange={v => { if (!v) setShowTxHistory(null); }}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader><SheetTitle>Transaction History — {showTxHistory}</SheetTitle></SheetHeader>
          <div className="mt-4 space-y-2">
            <div className="rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              This position is calculated from its transaction ledger. It cannot be overwritten directly; correct or remove the underlying transaction to preserve the audit trail and recalculate balances.
            </div>
            {(() => {
              const h = equityHoldings.find(h => h.ticker === showTxHistory);
              if (!h) return null;
              return [...h.transactions].sort((a, b) => b.date.localeCompare(a.date)).map(tx => (
                <div key={tx.id} className="flex items-start justify-between bg-muted/30 rounded-lg px-4 py-3 gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className={cn("text-xs capitalize", tx.transactionType === "buy" ? "border-emerald-500/50 text-emerald-600" : "border-red-500/50 text-red-600")}>{tx.transactionType}</Badge>
                      <span className="text-xs text-muted-foreground">{formatAssetDate(tx.date)}</span>
                    </div>
                    <div className="mt-1.5 text-sm font-mono">{fmt(tx.quantity, 2)} shares @ ₹{fmt(tx.pricePerUnit)}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">Total: ₹{fmt(tx.quantity * tx.pricePerUnit + (tx.brokerage ?? 0))}{tx.brokerage ? ` (incl. ₹${fmt(tx.brokerage)} charges)` : ""}</div>
                    {tx.notes && <p className="text-xs text-muted-foreground mt-1 italic">{tx.notes}</p>}
                  </div>
                  <DeleteActionMenu
                    itemLabel="transaction"
                    triggerLabel="Transaction actions"
                    triggerTestId={`button-actions-tx-${tx.id}`}
                    menuItemTestId={`button-delete-tx-${tx.id}`}
                    onDelete={() => { if (confirm("Delete this transaction?")) deleteTransactionMutation.mutate(tx.id); }}
                  />
                </div>
              ));
            })()}
          </div>
        </SheetContent>
      </Sheet>

      {/* ── MF Transaction History Sheet ── */}
      <Sheet open={!!showMfTxHistory} onOpenChange={v => { if (!v) setShowMfTxHistory(null); }}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle className="text-sm leading-snug">
              {mfHoldings.find(h => h.schemeCode === showMfTxHistory)?.name ?? "MF Transactions"}
            </SheetTitle>
          </SheetHeader>
          <div className="mt-4 space-y-2">
            <div className="rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              This position is calculated from its transaction ledger. It cannot be overwritten directly; correct or remove the underlying transaction to preserve the audit trail and recalculate units and returns.
            </div>
            {(() => {
              const h = mfHoldings.find(h => h.schemeCode === showMfTxHistory);
              if (!h) return null;
              return [...h.transactions].sort((a, b) => b.date.localeCompare(a.date)).map(tx => (
                <div key={tx.id} className="flex items-start justify-between bg-muted/30 rounded-lg px-4 py-3 gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className={cn("text-xs capitalize", tx.transactionType === "buy" ? "border-emerald-500/50 text-emerald-600" : "border-amber-500/50 text-amber-600")}>{tx.transactionType === "redeem" ? "Redeem" : "Buy"}</Badge>
                      <span className="text-xs text-muted-foreground">{formatAssetDate(tx.date)}</span>
                    </div>
                    <div className="mt-1.5 text-sm font-mono">{fmt(tx.quantity, 4)} units @ ₹{fmt(tx.pricePerUnit, 4)}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {tx.transactionType === "buy" ? "Invested" : "Proceeds"}: ₹{fmt(tx.amount ?? tx.quantity * tx.pricePerUnit)}
                    </div>
                    {tx.notes && <p className="text-xs text-muted-foreground mt-1 italic">{tx.notes}</p>}
                  </div>
                  <DeleteActionMenu
                    itemLabel="transaction"
                    triggerLabel="MF transaction actions"
                    triggerTestId={`button-actions-mf-tx-${tx.id}`}
                    menuItemTestId={`button-delete-mf-tx-${tx.id}`}
                    onDelete={() => { if (confirm("Delete this transaction?")) deleteTransactionMutation.mutate(tx.id); }}
                  />
                </div>
              ));
            })()}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
