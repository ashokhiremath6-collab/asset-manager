import { useState, useEffect, useRef, Fragment } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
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
  Search, X, RefreshCw,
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
  transactions: ManualTransaction[];
}

interface MfSummary {
  totalInvested: number;
  currentValue: number;
  pnl: number;
  pnlPct: number;
  xirr?: number | null;
  holdings: MfHolding[];
}

interface TotalSummary {
  totalInvested: number;
  currentValue: number;
  pnl: number;
  pnlPct: number;
  xirr?: number | null;
  equity: { totalInvested: number; currentValue: number; pnl: number; pnlPct: number; xirr?: number | null };
  mf: { totalInvested: number; currentValue: number; pnl: number; pnlPct: number; xirr?: number | null };
}

interface StockSearchResult {
  name: string;
  ticker: string;
  exchange: string;
  market: string;
  currency: string;
}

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
  const [txForm, setTxForm] = useState({
    transactionType: "buy",
    date: new Date().toISOString().slice(0, 10),
    ticker: "",
    name: "",
    exchange: "NSE",
    quantity: "",
    pricePerUnit: "",
    brokerage: "0",
    notes: "",
  });
  const [stockSearch, setStockSearch] = useState("");
  const [stockSearchResults, setStockSearchResults] = useState<StockSearchResult[]>([]);
  const [stockSearchLoading, setStockSearchLoading] = useState(false);
  const [priceLoading, setPriceLoading] = useState(false);
  const [selectedStock, setSelectedStock] = useState<StockSearchResult | null>(null);
  const [brokerageMode, setBrokerageMode] = useState<"flat" | "pct">("flat");
  const autoFetchRef = useRef(false);

  // ── MF state ──
  const [showAddMfTx, setShowAddMfTx] = useState(false);
  const [expandedScheme, setExpandedScheme] = useState<string | null>(null);
  const [showMfTxHistory, setShowMfTxHistory] = useState<string | null>(null);
  const [mfTxForm, setMfTxForm] = useState({
    transactionType: "buy",
    date: new Date().toISOString().slice(0, 10),
    schemeCode: "",
    name: "",
    fundHouse: "",
    amountInvested: "", // ₹ for buy
    units: "",           // for redeem, or auto-calculated for buy
    nav: "",
    notes: "",
  });
  const [mfSearch, setMfSearch] = useState("");
  const [mfSearchResults, setMfSearchResults] = useState<MfFundResult[]>([]);
  const [mfSearchLoading, setMfSearchLoading] = useState(false);
  const [mfNavLoading, setMfNavLoading] = useState(false);
  const [selectedMfFund, setSelectedMfFund] = useState<MfFundResult | null>(null);

  // autoFetchRef kept for fetch button de-bounce only (no silent auto-fetch)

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
    mutationFn: async (data: object) => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/transactions`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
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
      toast({ title: "Transaction added" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const addMfTransactionMutation = useMutation({
    mutationFn: async (data: object) => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/transactions`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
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
      toast({ title: "MF transaction added" });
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
    setTxForm({ transactionType: "buy", date: new Date().toISOString().slice(0, 10), ticker: "", name: "", exchange: "NSE", quantity: "", pricePerUnit: "", brokerage: "0", notes: "" });
    setStockSearch(""); setStockSearchResults([]); setSelectedStock(null);
  }

  async function handleStockSearch(q: string) {
    setStockSearch(q);
    if (q.length < 2) { setStockSearchResults([]); return; }
    setStockSearchLoading(true);
    try {
      const res = await fetch(`/api/stock-search?q=${encodeURIComponent(q)}`, { credentials: "include" });
      if (res.ok) setStockSearchResults(await res.json());
    } finally { setStockSearchLoading(false); }
  }

  function handleSelectStock(s: StockSearchResult) {
    setSelectedStock(s);
    setStockSearch(s.name);
    setStockSearchResults([]);
    setTxForm(f => ({ ...f, ticker: s.ticker, name: s.name, exchange: s.exchange }));
  }

  async function fetchHistoricalPrice() {
    const canonicalDate = assetDateToIso(txForm.date);
    if (!txForm.ticker || !canonicalDate) {
      toast({ title: "Enter a valid date as DD-MM-YY", variant: "destructive" });
      return;
    }
    setPriceLoading(true);
    try {
      const res = await fetch(`/api/historical-price?ticker=${encodeURIComponent(txForm.ticker)}&date=${canonicalDate}`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (data.price) {
          setTxForm(f => ({ ...f, pricePerUnit: String(data.price.toFixed(2)) }));
          toast({ title: "Price fetched", description: `₹${data.price.toFixed(2)} on ${formatAssetDate(canonicalDate)}` });
        } else {
          toast({ title: "No price found", description: "Try a different date or enter manually", variant: "destructive" });
        }
      }
    } catch {
      toast({ title: "Failed to fetch price", variant: "destructive" });
    } finally { setPriceLoading(false); }
  }

  function handleSubmitTx() {
    const canonicalDate = assetDateToIso(txForm.date);
    if (!canonicalDate) { toast({ title: "Enter a valid date as DD-MM-YY", variant: "destructive" }); return; }
    if (!txForm.ticker || !txForm.name) { toast({ title: "Select a stock first", variant: "destructive" }); return; }
    if (!txForm.quantity || isNaN(Number(txForm.quantity))) { toast({ title: "Enter a valid quantity", variant: "destructive" }); return; }
    if (!txForm.pricePerUnit || isNaN(Number(txForm.pricePerUnit))) { toast({ title: "Enter a valid price", variant: "destructive" }); return; }
    addTransactionMutation.mutate({
      assetType: "equity",
      transactionType: txForm.transactionType,
      date: canonicalDate,
      ticker: txForm.ticker,
      name: txForm.name,
      exchange: txForm.exchange,
      quantity: Number(txForm.quantity),
      pricePerUnit: Number(txForm.pricePerUnit),
      brokerage: brokerageMode === "pct"
        ? (Number(txForm.brokerage) / 100) * (Number(txForm.quantity) * Number(txForm.pricePerUnit))
        : Number(txForm.brokerage) || 0,
      notes: txForm.notes || undefined,
    });
  }

  // ── MF helpers ──
  function resetMfTxForm() {
    setMfTxForm({ transactionType: "buy", date: new Date().toISOString().slice(0, 10), schemeCode: "", name: "", fundHouse: "", amountInvested: "", units: "", nav: "", notes: "" });
    setMfSearch(""); setMfSearchResults([]); setSelectedMfFund(null);
  }

  const mfSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  async function handleMfSearch(q: string) {
    setMfSearch(q);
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

  function handleSelectMfFund(f: MfFundResult) {
    setSelectedMfFund(f);
    setMfSearch(f.schemeName);
    setMfSearchResults([]);
    setMfTxForm(prev => ({ ...prev, schemeCode: f.schemeCode, name: f.schemeName, fundHouse: f.fundHouse || "" }));
  }

  async function fetchNavOnDate() {
    const canonicalDate = assetDateToIso(mfTxForm.date);
    if (!mfTxForm.schemeCode || !canonicalDate) {
      toast({ title: "Select a fund and date first", variant: "destructive" }); return;
    }
    setMfNavLoading(true);
    try {
      const res = await fetch(`/api/mf-nav-on-date?schemeCode=${encodeURIComponent(mfTxForm.schemeCode)}&date=${canonicalDate}`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (data.nav) {
          const nav = data.nav;
          setMfTxForm(f => {
            const newF = { ...f, nav: String(nav.toFixed(4)) };
            if (f.transactionType === "buy" && f.amountInvested) {
              const units = Number(f.amountInvested) / nav;
              newF.units = units.toFixed(4);
            }
            return newF;
          });
          toast({ title: "NAV fetched", description: `NAV: ₹${nav.toFixed(4)} (${formatAssetDate(data.date)})` });
        } else {
          toast({ title: "NAV not found", description: "Try a different date or enter manually", variant: "destructive" });
        }
      }
    } catch {
      toast({ title: "Failed to fetch NAV", variant: "destructive" });
    } finally { setMfNavLoading(false); }
  }

  function handleSubmitMfTx() {
    const canonicalDate = assetDateToIso(mfTxForm.date);
    if (!canonicalDate) { toast({ title: "Enter a valid date as DD-MM-YY", variant: "destructive" }); return; }
    if (!mfTxForm.schemeCode || !mfTxForm.name) { toast({ title: "Select a fund first", variant: "destructive" }); return; }
    if (!mfTxForm.nav || isNaN(Number(mfTxForm.nav))) { toast({ title: "Enter or fetch NAV", variant: "destructive" }); return; }

    if (mfTxForm.transactionType === "buy") {
      const units = mfTxForm.units ? Number(mfTxForm.units) : (Number(mfTxForm.amountInvested) / Number(mfTxForm.nav));
      if (!units || isNaN(units) || units <= 0) { toast({ title: "Enter amount invested or units", variant: "destructive" }); return; }
      const nav = Number(mfTxForm.nav);
      addMfTransactionMutation.mutate({
        assetType: "mutual_fund",
        transactionType: "buy",
        date: canonicalDate,
        schemeCode: mfTxForm.schemeCode,
        name: mfTxForm.name,
        quantity: units,
        pricePerUnit: nav,
        amount: units * nav,
        notes: mfTxForm.notes || undefined,
      });
    } else {
      const units = Number(mfTxForm.units);
      if (!units || isNaN(units) || units <= 0) { toast({ title: "Enter units to redeem", variant: "destructive" }); return; }
      const nav = Number(mfTxForm.nav);
      addMfTransactionMutation.mutate({
        assetType: "mutual_fund",
        transactionType: "redeem",
        date: canonicalDate,
        schemeCode: mfTxForm.schemeCode,
        name: mfTxForm.name,
        quantity: units,
        pricePerUnit: nav,
        amount: units * nav,
        notes: mfTxForm.notes || undefined,
      });
    }
  }

  const selectedPortfolio = portfolios.find(p => p.id === selectedPortfolioId);
  const equityHoldings = equitySummary?.holdings ?? [];
  const openHoldings = equityHoldings.filter(h => !h.isClosed);
  const closedHoldings = equityHoldings.filter(h => h.isClosed);
  const mfHoldings = mfSummary?.holdings ?? [];

  // Calculated MF buy units/amount preview
  const mfCalcUnits = mfTxForm.transactionType === "buy" && mfTxForm.units
    ? Number(mfTxForm.units)
    : (mfTxForm.transactionType === "buy" && mfTxForm.amountInvested && mfTxForm.nav
      ? Number(mfTxForm.amountInvested) / Number(mfTxForm.nav)
      : null);
  const mfCalcProceeds = mfTxForm.transactionType === "redeem" && mfTxForm.units && mfTxForm.nav
    ? Number(mfTxForm.units) * Number(mfTxForm.nav)
    : null;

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
        <Button onClick={() => setShowCreatePortfolio(true)} size="sm" data-testid="button-create-portfolio">
          <Plus className="size-4 mr-1" /> New Portfolio
        </Button>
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
                      color={totalSummary.xirr != null ? (totalSummary.xirr >= 0 ? "text-emerald-500" : "text-red-500") : undefined}
                    />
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
                                            History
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
                                        <td colSpan={10} className="px-10 py-4">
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
                                  {closedHoldings.map(h => {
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
                                      History
                                    </Button>
                                  </td>
                                </tr>
                                {isExpanded && (
                                  <tr key={`${key}-expanded`} className="bg-muted/20 border-b border-border/40">
                                    <td colSpan={9} className="px-10 py-4">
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
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader><SheetTitle>Add Equity Transaction</SheetTitle></SheetHeader>
          <div className="space-y-5 mt-6 pb-4">
            <div>
              <Label>Transaction Type</Label>
              <Select value={txForm.transactionType} onValueChange={v => setTxForm(f => ({ ...f, transactionType: v }))}>
                <SelectTrigger data-testid="select-tx-type" className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="buy">Buy</SelectItem>
                  <SelectItem value="sell">Sell</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Date</Label>
              <Input type="text" placeholder="DD-MM-YY" data-testid="input-tx-date" value={assetDateInputValue(txForm.date)} onChange={e => setTxForm(f => ({ ...f, date: e.target.value }))} className="mt-1" />
              {txForm.date && !assetDateToIso(txForm.date) && <p className="text-xs text-destructive mt-1">Enter a valid date as DD-MM-YY</p>}
            </div>
            <div>
              <Label>Stock</Label>
              <div className="relative mt-1">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
                  <Input data-testid="input-stock-search" placeholder="Search by name or ticker…" value={stockSearch} onChange={e => handleStockSearch(e.target.value)} className="pl-9 pr-8" />
                  {stockSearchLoading && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 size-4 animate-spin text-muted-foreground" />}
                  {!stockSearchLoading && stockSearch && (
                    <button onClick={() => { setStockSearch(""); setStockSearchResults([]); setSelectedStock(null); setTxForm(f => ({ ...f, ticker: "", name: "" })); }} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      <X className="size-4" />
                    </button>
                  )}
                </div>
                {stockSearchResults.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-background border border-border rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {stockSearchResults.map(s => (
                      <button key={s.ticker} data-testid={`option-stock-${s.ticker}`} onClick={() => handleSelectStock(s)} className="w-full text-left px-4 py-2.5 hover:bg-muted/50 flex items-center justify-between">
                        <div>
                          <p className="text-sm font-medium leading-none">{s.name}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">{s.ticker} · {s.exchange}</p>
                        </div>
                        <Badge variant="outline" className="text-xs">{s.market}</Badge>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {selectedStock && <p className="text-xs text-muted-foreground mt-1">Selected: <span className="font-medium text-foreground">{selectedStock.name}</span> ({selectedStock.ticker})</p>}
            </div>
            <div>
              <Label>Exchange</Label>
              <Select value={txForm.exchange} onValueChange={v => setTxForm(f => ({ ...f, exchange: v }))}>
                <SelectTrigger data-testid="select-exchange" className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NSE">NSE</SelectItem>
                  <SelectItem value="BSE">BSE</SelectItem>
                  <SelectItem value="NYSE">NYSE</SelectItem>
                  <SelectItem value="NASDAQ">NASDAQ</SelectItem>
                  <SelectItem value="OTHER">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Quantity (Shares)</Label>
              <Input data-testid="input-quantity" type="number" min="0" step="any" placeholder="Number of shares" value={txForm.quantity} onChange={e => setTxForm(f => ({ ...f, quantity: e.target.value }))} className="mt-1" />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <Label>Price per Share (₹)</Label>
                <Button variant="ghost" size="sm" className="text-xs h-6 px-2" onClick={fetchHistoricalPrice} disabled={!txForm.ticker || !assetDateToIso(txForm.date) || priceLoading} data-testid="button-fetch-price">
                  {priceLoading ? <Loader2 className="size-3 animate-spin mr-1" /> : null}
                  Use closing price on this date
                </Button>
              </div>
              <Input data-testid="input-price" type="number" min="0" step="any" placeholder="Enter your execution price" value={txForm.pricePerUnit} onChange={e => setTxForm(f => ({ ...f, pricePerUnit: e.target.value }))} className="mt-1" />
              <p className="text-xs text-muted-foreground mt-1">Type your actual buy/sell price — or use the button above to fill in the day's closing price.</p>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <Label>Brokerage / Charges</Label>
                <div className="flex items-center bg-muted rounded-md p-0.5 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setBrokerageMode("flat")}
                    className={`px-2 py-0.5 rounded transition-colors ${brokerageMode === "flat" ? "bg-background shadow text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                  >₹</button>
                  <button
                    type="button"
                    onClick={() => setBrokerageMode("pct")}
                    className={`px-2 py-0.5 rounded transition-colors ${brokerageMode === "pct" ? "bg-background shadow text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                  >%</button>
                </div>
              </div>
              <div className="relative">
                <Input
                  data-testid="input-brokerage"
                  type="number" min="0" step="any" placeholder="0"
                  value={txForm.brokerage}
                  onChange={e => setTxForm(f => ({ ...f, brokerage: e.target.value }))}
                  className={brokerageMode === "pct" ? "pr-8" : ""}
                />
                {brokerageMode === "pct" && (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
                )}
              </div>
              {brokerageMode === "pct" && txForm.brokerage && txForm.quantity && txForm.pricePerUnit && (
                <p className="text-xs text-muted-foreground mt-1">
                  = ₹{((Number(txForm.brokerage) / 100) * Number(txForm.quantity) * Number(txForm.pricePerUnit)).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                </p>
              )}
            </div>
            <div>
              <Label>Notes (optional)</Label>
              <Input data-testid="input-tx-notes" placeholder="Any notes" value={txForm.notes} onChange={e => setTxForm(f => ({ ...f, notes: e.target.value }))} className="mt-1" />
            </div>
            {txForm.quantity && txForm.pricePerUnit && (
              <div className="bg-muted/50 rounded-lg px-4 py-3 text-sm">
                <p className="text-muted-foreground">Total Amount</p>
                <p className="font-mono font-semibold mt-0.5">₹{(() => {
                  const tradeValue = Number(txForm.quantity) * Number(txForm.pricePerUnit);
                  const brok = brokerageMode === "pct"
                    ? (Number(txForm.brokerage || 0) / 100) * tradeValue
                    : Number(txForm.brokerage || 0);
                  return (tradeValue + brok).toLocaleString("en-IN", { maximumFractionDigits: 2 });
                })()}</p>
              </div>
            )}
            <Button data-testid="button-submit-equity-tx" className="w-full" onClick={handleSubmitTx} disabled={addTransactionMutation.isPending}>
              {addTransactionMutation.isPending && <Loader2 className="size-4 mr-1 animate-spin" />}
              Add {txForm.transactionType.charAt(0).toUpperCase() + txForm.transactionType.slice(1)} Transaction
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* ── Add MF Transaction Sheet ── */}
      <Sheet open={showAddMfTx} onOpenChange={v => { if (!v) { setShowAddMfTx(false); resetMfTxForm(); } }}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader><SheetTitle>Add Mutual Fund Transaction</SheetTitle></SheetHeader>
          <div className="space-y-5 mt-6 pb-4">
            <div>
              <Label>Transaction Type</Label>
              <Select value={mfTxForm.transactionType} onValueChange={v => setMfTxForm(f => ({ ...f, transactionType: v, units: "", nav: "" }))}>
                <SelectTrigger data-testid="select-mf-tx-type" className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="buy">Buy / SIP</SelectItem>
                  <SelectItem value="redeem">Redeem</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Date</Label>
              <Input type="text" placeholder="DD-MM-YY" data-testid="input-mf-date" value={assetDateInputValue(mfTxForm.date)} onChange={e => setMfTxForm(f => ({ ...f, date: e.target.value, nav: "", units: "" }))} className="mt-1" />
              {mfTxForm.date && !assetDateToIso(mfTxForm.date) && <p className="text-xs text-destructive mt-1">Enter a valid date as DD-MM-YY</p>}
            </div>
            <div>
              <Label>Mutual Fund</Label>
              <div className="relative mt-1">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
                  <Input data-testid="input-mf-search" placeholder="Search fund name…" value={mfSearch} onChange={e => handleMfSearch(e.target.value)} onBlur={() => setTimeout(() => setMfSearchResults([]), 150)} className="pl-9 pr-8" />
                  {mfSearchLoading && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 size-4 animate-spin text-muted-foreground" />}
                  {!mfSearchLoading && mfSearch && (
                    <button onClick={() => { setMfSearch(""); setMfSearchResults([]); setSelectedMfFund(null); setMfTxForm(f => ({ ...f, schemeCode: "", name: "", fundHouse: "" })); }} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      <X className="size-4" />
                    </button>
                  )}
                </div>
                {mfSearchResults.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-background border border-border rounded-lg shadow-lg max-h-52 overflow-y-auto">
                    {mfSearchResults.map(f => (
                      <button key={f.schemeCode} data-testid={`option-mf-${f.schemeCode}`} onClick={() => handleSelectMfFund(f)} className="w-full text-left px-4 py-2.5 hover:bg-muted/50">
                        <p className="text-sm font-medium leading-snug">{f.schemeName}</p>
                        {f.fundHouse && <p className="text-xs text-muted-foreground mt-0.5">{f.fundHouse}</p>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {selectedMfFund && <p className="text-xs text-muted-foreground mt-1">Code: <span className="font-mono">{selectedMfFund.schemeCode}</span></p>}
            </div>

            {mfTxForm.transactionType === "buy" ? (
              <>
                <div>
                  <Label>Amount Invested (₹)</Label>
                  <Input
                    data-testid="input-mf-amount"
                    type="number" min="0" step="any"
                    placeholder="e.g. 5000"
                    value={mfTxForm.amountInvested}
                    onChange={e => {
                      const amt = e.target.value;
                      setMfTxForm(f => {
                        const newF = { ...f, amountInvested: amt };
                        if (f.nav && amt) newF.units = (Number(amt) / Number(f.nav)).toFixed(4);
                        return newF;
                      });
                    }}
                    className="mt-1"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <Label>Units Allotted</Label>
                    <span className="text-xs text-muted-foreground">Auto-calculated or enter manually</span>
                  </div>
                  <Input
                    data-testid="input-mf-units-buy"
                    type="number" min="0" step="any"
                    placeholder="e.g. 76.543 (auto-filled from amount ÷ NAV)"
                    value={mfTxForm.units}
                    onChange={e => {
                      const units = e.target.value;
                      setMfTxForm(f => {
                        const newF = { ...f, units };
                        if (f.nav && units) newF.amountInvested = (Number(units) * Number(f.nav)).toFixed(2);
                        return newF;
                      });
                    }}
                    className="mt-1"
                  />
                </div>
              </>
            ) : (
              <div>
                <Label>Units to Redeem</Label>
                <Input data-testid="input-mf-units" type="number" min="0" step="any" placeholder="e.g. 45.678" value={mfTxForm.units} onChange={e => setMfTxForm(f => ({ ...f, units: e.target.value }))} className="mt-1" />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between">
                <Label>NAV (₹)</Label>
                <Button variant="ghost" size="sm" className="text-xs h-6 px-2" onClick={fetchNavOnDate} disabled={!mfTxForm.schemeCode || !assetDateToIso(mfTxForm.date) || mfNavLoading} data-testid="button-fetch-nav">
                  {mfNavLoading ? <Loader2 className="size-3 animate-spin mr-1" /> : null}
                  Fetch NAV on this date
                </Button>
              </div>
              <Input
                data-testid="input-mf-nav"
                type="number" min="0" step="any"
                placeholder="Net Asset Value"
                value={mfTxForm.nav}
                onChange={e => {
                  const nav = e.target.value;
                  setMfTxForm(f => {
                    const newF = { ...f, nav };
                    if (f.transactionType === "buy" && f.amountInvested && nav) {
                      newF.units = (Number(f.amountInvested) / Number(nav)).toFixed(4);
                    }
                    return newF;
                  });
                }}
                className="mt-1"
              />
            </div>

            {/* Calculated preview */}
            {mfTxForm.transactionType === "buy" && mfCalcUnits != null && !isNaN(mfCalcUnits) && mfCalcUnits > 0 && (
              <div className="bg-muted/50 rounded-lg px-4 py-3 text-sm space-y-1">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Units to be allotted</span>
                  <span className="font-mono font-semibold">{mfCalcUnits.toFixed(4)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount invested</span>
                  <span className="font-mono">₹{Number(mfTxForm.amountInvested).toLocaleString("en-IN")}</span>
                </div>
              </div>
            )}
            {mfTxForm.transactionType === "redeem" && mfCalcProceeds != null && !isNaN(mfCalcProceeds) && mfCalcProceeds > 0 && (
              <div className="bg-muted/50 rounded-lg px-4 py-3 text-sm space-y-1">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Redemption proceeds</span>
                  <span className="font-mono font-semibold">₹{mfCalcProceeds.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Units × NAV</span>
                  <span className="font-mono text-xs">{mfTxForm.units} × ₹{Number(mfTxForm.nav).toFixed(4)}</span>
                </div>
              </div>
            )}

            <div>
              <Label>Notes (optional)</Label>
              <Input data-testid="input-mf-notes" placeholder="e.g. SIP April 2024" value={mfTxForm.notes} onChange={e => setMfTxForm(f => ({ ...f, notes: e.target.value }))} className="mt-1" />
            </div>
            <Button data-testid="button-submit-mf-tx" className="w-full" onClick={handleSubmitMfTx} disabled={addMfTransactionMutation.isPending}>
              {addMfTransactionMutation.isPending && <Loader2 className="size-4 mr-1 animate-spin" />}
              {mfTxForm.transactionType === "buy" ? "Add Buy / SIP" : "Add Redemption"}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* ── Equity Transaction History Sheet ── */}
      <Sheet open={!!showTxHistory} onOpenChange={v => { if (!v) setShowTxHistory(null); }}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader><SheetTitle>Transaction History — {showTxHistory}</SheetTitle></SheetHeader>
          <div className="mt-4 space-y-2">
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
