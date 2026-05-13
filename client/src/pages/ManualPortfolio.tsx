import { useState, useEffect, useCallback, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Plus, Trash2, TrendingUp, TrendingDown, ChevronDown, ChevronRight, Search, X, RefreshCw, Edit2 } from "lucide-react";
import { cn } from "@/lib/utils";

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
  brokerage?: number;
  currency: string;
  notes?: string;
  exchange?: string;
}

interface HoldingSummary {
  ticker: string;
  name: string;
  exchange?: string;
  netQty: number;
  avgCost: number;
  investedValue: number;
  currentPrice?: number;
  currentValue?: number;
  pnl?: number;
  pnlPct?: number;
  xirr?: number;
  transactions: ManualTransaction[];
}

interface PortfolioSummary {
  totalInvested: number;
  currentValue: number;
  pnl: number;
  pnlPct: number;
  xirr?: number;
  holdings: HoldingSummary[];
}

interface StockSearchResult {
  name: string;
  ticker: string;
  exchange: string;
  market: string;
  currency: string;
}

function XirrBadge({ value }: { value?: number }) {
  if (value == null) return <span className="text-muted-foreground text-xs">—</span>;
  const pct = (value * 100).toFixed(1);
  const positive = value >= 0;
  return (
    <span className={cn("text-xs font-semibold", positive ? "text-emerald-500" : "text-red-500")}>
      {positive ? "+" : ""}{pct}%
    </span>
  );
}

export default function ManualPortfolio() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [selectedPortfolioId, setSelectedPortfolioId] = useState<string | null>(null);
  const [showCreatePortfolio, setShowCreatePortfolio] = useState(false);
  const [newPortfolioName, setNewPortfolioName] = useState("");
  const [newPortfolioDesc, setNewPortfolioDesc] = useState("");

  const [showAddTx, setShowAddTx] = useState(false);
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [showTxHistory, setShowTxHistory] = useState<string | null>(null);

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
  const [searchLoading, setSearchLoading] = useState(false);
  const [priceLoading, setPriceLoading] = useState(false);
  const [selectedStock, setSelectedStock] = useState<StockSearchResult | null>(null);
  const autoFetchRef = useRef(false);

  useEffect(() => {
    if (!txForm.ticker || !txForm.date || txForm.pricePerUnit) return;
    if (autoFetchRef.current) return;
    autoFetchRef.current = true;
    const run = async () => {
      setPriceLoading(true);
      try {
        const res = await fetch(`/api/historical-price?ticker=${encodeURIComponent(txForm.ticker)}&date=${txForm.date}`, { credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          if (data.price) setTxForm(f => ({ ...f, pricePerUnit: String(data.price.toFixed(2)) }));
        }
      } finally {
        setPriceLoading(false);
        autoFetchRef.current = false;
      }
    };
    const timer = setTimeout(run, 400);
    return () => clearTimeout(timer);
  }, [txForm.ticker, txForm.date]);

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

  const { data: summary, isLoading: summaryLoading, refetch: refetchSummary } = useQuery<PortfolioSummary>({
    queryKey: ["/api/manual-portfolios", selectedPortfolioId, "equity-summary"],
    queryFn: async () => {
      if (!selectedPortfolioId) throw new Error("No portfolio selected");
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/equity-summary`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load summary");
      return res.json();
    },
    enabled: !!selectedPortfolioId,
    staleTime: 5 * 60 * 1000,
  });

  const createPortfolioMutation = useMutation({
    mutationFn: async (data: { name: string; description?: string }) => {
      const res = await fetch("/api/manual-portfolios", {
        method: "POST",
        credentials: "include",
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
      setNewPortfolioName("");
      setNewPortfolioDesc("");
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
        method: "POST",
        credentials: "include",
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
      setShowAddTx(false);
      resetTxForm();
      toast({ title: "Transaction added" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deleteTransactionMutation = useMutation({
    mutationFn: async (txId: string) => {
      const res = await fetch(`/api/manual-portfolios/${selectedPortfolioId}/transactions/${txId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to delete transaction");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/manual-portfolios", selectedPortfolioId, "equity-summary"] });
      toast({ title: "Transaction deleted" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  function resetTxForm() {
    setTxForm({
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
    setStockSearch("");
    setStockSearchResults([]);
    setSelectedStock(null);
  }

  async function handleStockSearch(q: string) {
    setStockSearch(q);
    if (q.length < 2) { setStockSearchResults([]); return; }
    setSearchLoading(true);
    try {
      const res = await fetch(`/api/stock-search?q=${encodeURIComponent(q)}`, { credentials: "include" });
      if (res.ok) setStockSearchResults(await res.json());
    } finally {
      setSearchLoading(false);
    }
  }

  function handleSelectStock(s: StockSearchResult) {
    setSelectedStock(s);
    setStockSearch(s.name);
    setStockSearchResults([]);
    setTxForm(f => ({ ...f, ticker: s.ticker, name: s.name, exchange: s.exchange }));
  }

  async function fetchHistoricalPrice() {
    if (!txForm.ticker || !txForm.date) return;
    setPriceLoading(true);
    try {
      const res = await fetch(`/api/historical-price?ticker=${encodeURIComponent(txForm.ticker)}&date=${txForm.date}`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (data.price) {
          setTxForm(f => ({ ...f, pricePerUnit: String(data.price.toFixed(2)) }));
          toast({ title: "Price fetched", description: `${txForm.ticker}: ₹${data.price.toFixed(2)} on ${txForm.date}` });
        } else {
          toast({ title: "No price found", description: "Try a different date or enter manually", variant: "destructive" });
        }
      }
    } catch {
      toast({ title: "Failed to fetch price", variant: "destructive" });
    } finally {
      setPriceLoading(false);
    }
  }

  function handleSubmitTx() {
    if (!txForm.ticker || !txForm.name) { toast({ title: "Select a stock first", variant: "destructive" }); return; }
    if (!txForm.quantity || isNaN(Number(txForm.quantity))) { toast({ title: "Enter a valid quantity", variant: "destructive" }); return; }
    if (!txForm.pricePerUnit || isNaN(Number(txForm.pricePerUnit))) { toast({ title: "Enter a valid price", variant: "destructive" }); return; }
    addTransactionMutation.mutate({
      assetType: "equity",
      transactionType: txForm.transactionType,
      date: txForm.date,
      ticker: txForm.ticker,
      name: txForm.name,
      exchange: txForm.exchange,
      quantity: Number(txForm.quantity),
      pricePerUnit: Number(txForm.pricePerUnit),
      brokerage: Number(txForm.brokerage) || 0,
      notes: txForm.notes || undefined,
    });
  }

  const selectedPortfolio = portfolios.find(p => p.id === selectedPortfolioId);
  const holdings = summary?.holdings ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Manual Portfolio</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Track direct equity purchases with XIRR analysis</p>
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
            <p className="text-sm">Create a portfolio to start tracking your equity transactions</p>
            <Button className="mt-4" onClick={() => setShowCreatePortfolio(true)}>
              <Plus className="size-4 mr-1" /> Create Portfolio
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex items-center gap-3 flex-wrap">
            {portfolios.map(p => (
              <button
                key={p.id}
                data-testid={`button-portfolio-${p.id}`}
                onClick={() => setSelectedPortfolioId(p.id)}
                className={cn(
                  "px-4 py-1.5 rounded-full text-sm font-medium border transition-colors",
                  selectedPortfolioId === p.id
                    ? "bg-primary text-primary-foreground border-primary"
                    : "border-border text-muted-foreground hover:border-primary hover:text-foreground"
                )}
              >{p.name}</button>
            ))}
          </div>

          {selectedPortfolioId && (
            <>
              {summaryLoading ? (
                <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading portfolio data…</div>
              ) : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                    <Card>
                      <CardContent className="pt-4 pb-4">
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">Invested</p>
                        <p className="text-xl font-bold font-mono mt-1">{fmtCr(summary?.totalInvested)}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-4 pb-4">
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">Current Value</p>
                        <p className="text-xl font-bold font-mono mt-1">{fmtCr(summary?.currentValue)}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-4 pb-4">
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">P&amp;L</p>
                        <p className={cn("text-xl font-bold font-mono mt-1", (summary?.pnl ?? 0) >= 0 ? "text-emerald-500" : "text-red-500")}>
                          {(summary?.pnl ?? 0) >= 0 ? "+" : ""}{fmtCr(summary?.pnl)}
                        </p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-4 pb-4">
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">Return %</p>
                        <p className={cn("text-xl font-bold font-mono mt-1", (summary?.pnlPct ?? 0) >= 0 ? "text-emerald-500" : "text-red-500")}>
                          {fmtPct(summary?.pnlPct)}
                        </p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-4 pb-4">
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">Portfolio XIRR</p>
                        <p className={cn("text-xl font-bold font-mono mt-1", (summary?.xirr ?? 0) >= 0 ? "text-emerald-500" : "text-red-500")}>
                          {summary?.xirr != null ? `${(summary.xirr * 100).toFixed(1)}%` : "—"}
                        </p>
                      </CardContent>
                    </Card>
                  </div>

                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold">Holdings ({holdings.length})</h2>
                    <div className="flex items-center gap-2">
                      <Button variant="ghost" size="sm" onClick={() => refetchSummary()} data-testid="button-refresh-summary">
                        <RefreshCw className="size-3.5 mr-1" /> Refresh
                      </Button>
                      <Button size="sm" onClick={() => setShowAddTx(true)} data-testid="button-add-transaction">
                        <Plus className="size-4 mr-1" /> Add Transaction
                      </Button>
                    </div>
                  </div>

                  {holdings.length === 0 ? (
                    <Card>
                      <CardContent className="pt-10 pb-10 text-center text-muted-foreground">
                        <p>No transactions yet. Add your first transaction to get started.</p>
                        <Button className="mt-4" size="sm" onClick={() => setShowAddTx(true)}>
                          <Plus className="size-4 mr-1" /> Add Transaction
                        </Button>
                      </CardContent>
                    </Card>
                  ) : (
                    <Card>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-border text-xs text-muted-foreground">
                              <th className="text-left px-4 py-3 font-medium">Stock</th>
                              <th className="text-right px-4 py-3 font-medium">Qty</th>
                              <th className="text-right px-4 py-3 font-medium">Avg Cost</th>
                              <th className="text-right px-4 py-3 font-medium">LTP</th>
                              <th className="text-right px-4 py-3 font-medium">Invested</th>
                              <th className="text-right px-4 py-3 font-medium">Value</th>
                              <th className="text-right px-4 py-3 font-medium">P&amp;L</th>
                              <th className="text-right px-4 py-3 font-medium">XIRR</th>
                              <th className="px-4 py-3"></th>
                            </tr>
                          </thead>
                          <tbody>
                            {holdings.map(h => {
                              const pnlPos = (h.pnl ?? 0) >= 0;
                              return (
                                <>
                                  <tr
                                    key={h.ticker}
                                    className="border-b border-border/50 hover:bg-muted/30 transition-colors cursor-pointer"
                                    onClick={() => setExpandedTicker(expandedTicker === h.ticker ? null : h.ticker)}
                                    data-testid={`row-holding-${h.ticker}`}
                                  >
                                    <td className="px-4 py-3">
                                      <div className="flex items-center gap-2">
                                        {expandedTicker === h.ticker
                                          ? <ChevronDown className="size-3.5 text-muted-foreground" />
                                          : <ChevronRight className="size-3.5 text-muted-foreground" />}
                                        <div>
                                          <p className="font-medium leading-none">{h.name}</p>
                                          <p className="text-xs text-muted-foreground mt-0.5">{h.ticker} {h.exchange ? `· ${h.exchange}` : ""}</p>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="px-4 py-3 text-right font-mono">{fmt(h.netQty, 0)}</td>
                                    <td className="px-4 py-3 text-right font-mono">{fmt(h.avgCost)}</td>
                                    <td className="px-4 py-3 text-right font-mono">{h.currentPrice != null ? fmt(h.currentPrice) : <span className="text-muted-foreground">—</span>}</td>
                                    <td className="px-4 py-3 text-right font-mono">{fmtCr(h.investedValue)}</td>
                                    <td className="px-4 py-3 text-right font-mono">{h.currentValue != null ? fmtCr(h.currentValue) : <span className="text-muted-foreground">—</span>}</td>
                                    <td className="px-4 py-3 text-right">
                                      {h.pnl != null ? (
                                        <div className={cn("text-right", pnlPos ? "text-emerald-500" : "text-red-500")}>
                                          <div className="font-mono text-xs">{pnlPos ? "+" : ""}{fmtCr(h.pnl)}</div>
                                          <div className="text-xs opacity-75">{fmtPct(h.pnlPct)}</div>
                                        </div>
                                      ) : "—"}
                                    </td>
                                    <td className="px-4 py-3 text-right"><XirrBadge value={h.xirr} /></td>
                                    <td className="px-4 py-3">
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={e => { e.stopPropagation(); setShowTxHistory(h.ticker); }}
                                        data-testid={`button-tx-history-${h.ticker}`}
                                        className="text-xs h-7 px-2"
                                      >
                                        History
                                      </Button>
                                    </td>
                                  </tr>
                                  {expandedTicker === h.ticker && (
                                    <tr key={`${h.ticker}-expanded`} className="bg-muted/20">
                                      <td colSpan={9} className="px-8 py-3">
                                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                                          <div>
                                            <p className="text-muted-foreground">Transactions</p>
                                            <p className="font-medium">{h.transactions.length}</p>
                                          </div>
                                          <div>
                                            <p className="text-muted-foreground">Net Qty</p>
                                            <p className="font-medium">{fmt(h.netQty, 2)}</p>
                                          </div>
                                          <div>
                                            <p className="text-muted-foreground">Avg Cost</p>
                                            <p className="font-medium font-mono">₹{fmt(h.avgCost)}</p>
                                          </div>
                                          <div>
                                            <p className="text-muted-foreground">XIRR (annualised)</p>
                                            <p className={cn("font-semibold", (h.xirr ?? 0) >= 0 ? "text-emerald-500" : "text-red-500")}>
                                              {h.xirr != null ? `${(h.xirr * 100).toFixed(2)}%` : "N/A"}
                                            </p>
                                          </div>
                                        </div>
                                      </td>
                                    </tr>
                                  )}
                                </>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  )}

                  <div className="flex justify-end">
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-red-500 border-red-500/30 hover:bg-red-500/10"
                      onClick={() => {
                        if (confirm(`Delete portfolio "${selectedPortfolio?.name}"? This will delete all transactions.`)) {
                          deletePortfolioMutation.mutate(selectedPortfolioId!);
                        }
                      }}
                      data-testid="button-delete-portfolio"
                    >
                      <Trash2 className="size-3.5 mr-1" /> Delete Portfolio
                    </Button>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}

      {/* Create Portfolio Dialog */}
      <Dialog open={showCreatePortfolio} onOpenChange={setShowCreatePortfolio}>
        <DialogContent>
          <DialogHeader><DialogTitle>New Manual Portfolio</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label htmlFor="portfolio-name">Portfolio Name</Label>
              <Input
                id="portfolio-name"
                data-testid="input-portfolio-name"
                placeholder="e.g. Personal Direct Equity"
                value={newPortfolioName}
                onChange={e => setNewPortfolioName(e.target.value)}
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor="portfolio-desc">Description (optional)</Label>
              <Input
                id="portfolio-desc"
                data-testid="input-portfolio-desc"
                placeholder="Brief description"
                value={newPortfolioDesc}
                onChange={e => setNewPortfolioDesc(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreatePortfolio(false)}>Cancel</Button>
            <Button
              data-testid="button-submit-create-portfolio"
              onClick={() => {
                if (!newPortfolioName.trim()) { toast({ title: "Portfolio name required", variant: "destructive" }); return; }
                createPortfolioMutation.mutate({ name: newPortfolioName.trim(), description: newPortfolioDesc.trim() || undefined });
              }}
              disabled={createPortfolioMutation.isPending}
            >
              {createPortfolioMutation.isPending && <Loader2 className="size-4 mr-1 animate-spin" />} Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Transaction Sheet */}
      <Sheet open={showAddTx} onOpenChange={v => { if (!v) { setShowAddTx(false); resetTxForm(); } }}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader><SheetTitle>Add Transaction</SheetTitle></SheetHeader>
          <div className="space-y-5 mt-6 pb-4">
            <div>
              <Label>Transaction Type</Label>
              <Select value={txForm.transactionType} onValueChange={v => setTxForm(f => ({ ...f, transactionType: v }))}>
                <SelectTrigger data-testid="select-tx-type" className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="buy">Buy</SelectItem>
                  <SelectItem value="sell">Sell</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Date</Label>
              <Input
                type="date"
                data-testid="input-tx-date"
                value={txForm.date}
                onChange={e => setTxForm(f => ({ ...f, date: e.target.value }))}
                className="mt-1"
              />
            </div>

            <div>
              <Label>Stock</Label>
              <div className="relative mt-1">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
                  <Input
                    data-testid="input-stock-search"
                    placeholder="Search by name or ticker…"
                    value={stockSearch}
                    onChange={e => handleStockSearch(e.target.value)}
                    className="pl-9 pr-8"
                  />
                  {(searchLoading) && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 size-4 animate-spin text-muted-foreground" />}
                  {!searchLoading && stockSearch && (
                    <button onClick={() => { setStockSearch(""); setStockSearchResults([]); setSelectedStock(null); setTxForm(f => ({ ...f, ticker: "", name: "" })); }} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      <X className="size-4" />
                    </button>
                  )}
                </div>
                {stockSearchResults.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-background border border-border rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {stockSearchResults.map(s => (
                      <button
                        key={s.ticker}
                        data-testid={`option-stock-${s.ticker}`}
                        onClick={() => handleSelectStock(s)}
                        className="w-full text-left px-4 py-2.5 hover:bg-muted/50 flex items-center justify-between"
                      >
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
              {selectedStock && (
                <p className="text-xs text-muted-foreground mt-1">
                  Selected: <span className="font-medium text-foreground">{selectedStock.name}</span> ({selectedStock.ticker})
                </p>
              )}
            </div>

            <div>
              <Label>Exchange</Label>
              <Select value={txForm.exchange} onValueChange={v => setTxForm(f => ({ ...f, exchange: v }))}>
                <SelectTrigger data-testid="select-exchange" className="mt-1">
                  <SelectValue />
                </SelectTrigger>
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
              <Label>Quantity</Label>
              <Input
                data-testid="input-quantity"
                type="number"
                min="0"
                step="any"
                placeholder="Number of shares"
                value={txForm.quantity}
                onChange={e => setTxForm(f => ({ ...f, quantity: e.target.value }))}
                className="mt-1"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <Label>Price per Share (₹)</Label>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs h-6 px-2"
                  onClick={fetchHistoricalPrice}
                  disabled={!txForm.ticker || !txForm.date || priceLoading}
                  data-testid="button-fetch-price"
                >
                  {priceLoading ? <Loader2 className="size-3 animate-spin mr-1" /> : null}
                  Fetch historical price
                </Button>
              </div>
              <Input
                data-testid="input-price"
                type="number"
                min="0"
                step="any"
                placeholder="Price per share"
                value={txForm.pricePerUnit}
                onChange={e => setTxForm(f => ({ ...f, pricePerUnit: e.target.value }))}
                className="mt-1"
              />
            </div>

            <div>
              <Label>Brokerage / Charges (₹)</Label>
              <Input
                data-testid="input-brokerage"
                type="number"
                min="0"
                step="any"
                placeholder="0"
                value={txForm.brokerage}
                onChange={e => setTxForm(f => ({ ...f, brokerage: e.target.value }))}
                className="mt-1"
              />
            </div>

            <div>
              <Label>Notes (optional)</Label>
              <Input
                data-testid="input-tx-notes"
                placeholder="Any notes for this transaction"
                value={txForm.notes}
                onChange={e => setTxForm(f => ({ ...f, notes: e.target.value }))}
                className="mt-1"
              />
            </div>

            {txForm.quantity && txForm.pricePerUnit && (
              <div className="bg-muted/50 rounded-lg px-4 py-3 text-sm">
                <p className="text-muted-foreground">Total Amount</p>
                <p className="font-mono font-semibold mt-0.5">
                  ₹{(Number(txForm.quantity) * Number(txForm.pricePerUnit) + Number(txForm.brokerage || 0)).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                </p>
              </div>
            )}

            <Button
              data-testid="button-submit-transaction"
              className="w-full"
              onClick={handleSubmitTx}
              disabled={addTransactionMutation.isPending}
            >
              {addTransactionMutation.isPending && <Loader2 className="size-4 mr-1 animate-spin" />}
              Add {txForm.transactionType.charAt(0).toUpperCase() + txForm.transactionType.slice(1)} Transaction
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* Transaction History Sheet */}
      <Sheet open={!!showTxHistory} onOpenChange={v => { if (!v) setShowTxHistory(null); }}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Transaction History — {showTxHistory}</SheetTitle>
          </SheetHeader>
          <div className="mt-4 space-y-2">
            {(() => {
              const h = holdings.find(h => h.ticker === showTxHistory);
              if (!h) return null;
              const sorted = [...h.transactions].sort((a, b) => b.date.localeCompare(a.date));
              return sorted.map(tx => (
                <div key={tx.id} className="flex items-start justify-between bg-muted/30 rounded-lg px-4 py-3 gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge
                        variant="outline"
                        className={cn("text-xs capitalize", tx.transactionType === "buy" ? "border-emerald-500/50 text-emerald-600" : "border-red-500/50 text-red-600")}
                      >
                        {tx.transactionType}
                      </Badge>
                      <span className="text-xs text-muted-foreground">{tx.date}</span>
                    </div>
                    <div className="mt-1.5 text-sm font-mono">
                      {fmt(tx.quantity, 2)} shares @ ₹{fmt(tx.pricePerUnit)}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Total: ₹{fmt(tx.quantity * tx.pricePerUnit + (tx.brokerage ?? 0))}
                      {tx.brokerage ? ` (incl. ₹${fmt(tx.brokerage)} charges)` : ""}
                    </div>
                    {tx.notes && <p className="text-xs text-muted-foreground mt-1 italic">{tx.notes}</p>}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 shrink-0 h-8 w-8 p-0"
                    onClick={() => {
                      if (confirm("Delete this transaction?")) deleteTransactionMutation.mutate(tx.id);
                    }}
                    data-testid={`button-delete-tx-${tx.id}`}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ));
            })()}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
