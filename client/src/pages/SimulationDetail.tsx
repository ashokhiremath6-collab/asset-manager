import { useState, useEffect, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { api } from "@/lib/api";
import { formatCurrency, formatCurrencyPlain, formatNumberOnly, currencySymbol, type CurrencyCode, cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/hooks/use-toast";
import {
  Plus, ArrowLeft, Pencil, TrendingUp, TrendingDown,
  FlaskConical, Search, Loader2, RefreshCw, BarChart3
} from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { ValuationStatus } from "@/components/ValuationStatus";

function fmtCurrency(val: number | null | undefined, currency: string = "INR") {
  if (val == null) return "—";
  return formatCurrencyPlain(val, currency as CurrencyCode);
}

function fmtAmt(val: number | null | undefined, currency: string = "INR") {
  if (val == null) return "—";
  return formatNumberOnly(val, currency as CurrencyCode);
}

function fmtPrice(val: number | null | undefined, currency: string = "INR") {
  if (val == null) return "—";
  const locale = currency === "INR" ? "en-IN" : "en-US";
  return val.toLocaleString(locale, { maximumFractionDigits: 2 });
}

function fmtPct(val: number | null | undefined) {
  if (val == null) return "—";
  const sign = val >= 0 ? "+" : "";
  return `${sign}${val.toFixed(2)}%`;
}

function fmtNum(val: number | null | undefined) {
  if (val == null) return "—";
  return val.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function normalizeQuoteDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? value : null;
}

const EMPTY_HOLDING_FORM = {
  companyName: "",
  ticker: "",
  quantity: "",
  buyPrice: "",
  buyDate: "",
  currency: "INR",
  notes: "",
};

export default function SimulationDetail({ params }: { params: { id: string } }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const portfolioId = params.id;

  const [showAddHolding, setShowAddHolding] = useState(false);
  const [editingHoldingId, setEditingHoldingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState("");
  const [holdingForm, setHoldingForm] = useState({ ...EMPTY_HOLDING_FORM });
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["simulation", portfolioId],
    queryFn: () => api.getSimulation(portfolioId),
    staleTime: 60000,
  });

  const createHoldingMutation = useMutation({
    mutationFn: (formData: any) => api.createSimulationHolding(portfolioId, formData),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["simulation", portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["simulations"] });
      setShowAddHolding(false);
      setHoldingForm({ ...EMPTY_HOLDING_FORM });
      setSearchResults([]);
      setSearchQuery("");
      toast({ title: "Stock added to simulation" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const updateHoldingMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => api.updateSimulationHolding(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["simulation", portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["simulations"] });
      setEditingHoldingId(null);
      setHoldingForm({ ...EMPTY_HOLDING_FORM });
      toast({ title: "Holding updated" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deleteHoldingMutation = useMutation({
    mutationFn: (id: string) => api.deleteSimulationHolding(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["simulation", portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["simulations"] });
      toast({ title: "Holding removed" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const debounceSearch = useCallback(
    (() => {
      let timeout: NodeJS.Timeout;
      return (q: string) => {
        clearTimeout(timeout);
        if (q.length < 2) { setSearchResults([]); setSearching(false); return; }
        setSearching(true);
        timeout = setTimeout(async () => {
          try {
            const results = await api.searchSimulationStock(q);
            setSearchResults(results);
          } catch { setSearchResults([]); }
          setSearching(false);
        }, 400);
      };
    })(),
    []
  );

  function handleSearchChange(q: string) {
    setSearchQuery(q);
    debounceSearch(q);
  }

  function selectStock(stock: any) {
    setHoldingForm({
      ...holdingForm,
      companyName: stock.name,
      ticker: stock.symbol,
    });
    setSearchResults([]);
    setSearchQuery("");
  }

  function openEditHolding(h: any) {
    setHoldingForm({
      companyName: h.companyName,
      ticker: h.ticker || "",
      quantity: String(h.quantity),
      buyPrice: String(h.buyPrice),
      buyDate: h.buyDate || "",
      currency: h.currency || "INR",
      notes: h.notes || "",
    });
    setEditingHoldingId(h.id);
  }

  function handleSubmitHolding() {
    if (editingHoldingId) {
      updateHoldingMutation.mutate({
        id: editingHoldingId,
        data: {
          companyName: holdingForm.companyName,
          ticker: holdingForm.ticker || null,
          quantity: parseFloat(holdingForm.quantity),
          buyPrice: parseFloat(holdingForm.buyPrice),
          buyDate: holdingForm.buyDate || null,
          notes: holdingForm.notes || null,
        },
      });
    } else {
      createHoldingMutation.mutate(holdingForm);
    }
  }

  const portfolio = data?.portfolio;
  const holdings = data?.holdings || [];
  const summary = data?.summary;
  const currency = portfolio?.currency || "INR";

  if (isLoading) {
    return (
      <div className="p-6 max-w-7xl mx-auto space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-4 gap-4">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24" />)}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (!portfolio) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <p className="text-muted-foreground">Simulation not found.</p>
        <Button variant="link" onClick={() => navigate("/simulations")}>Back to Simulations</Button>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" data-testid="button-back-simulations" onClick={() => navigate("/simulations")}>
          <ArrowLeft className="size-4" />
        </Button>
        <div className="flex-1">
          <h1 data-testid="text-sim-detail-title" className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <FlaskConical className="size-5" /> {portfolio.name}
          </h1>
          <div className="flex items-center gap-2 mt-1">
            {portfolio.theme && <Badge variant="secondary" className="text-xs">{portfolio.theme}</Badge>}
            <Badge variant="outline" className="text-xs">Hypothetical · excluded from net worth</Badge>
            {portfolio.description && <span className="text-xs text-muted-foreground">{portfolio.description}</span>}
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} data-testid="button-refresh-simulation">
          <RefreshCw className="size-3.5 mr-1" /> Refresh Quotes
        </Button>
        <Button size="sm" onClick={() => { setHoldingForm({ ...EMPTY_HOLDING_FORM, currency }); setShowAddHolding(true); }} data-testid="button-add-holding">
          <Plus className="size-4 mr-1" /> Add Stock
        </Button>
      </div>

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Total Invested</p>
              <p data-testid="text-summary-invested" className="text-lg font-bold font-mono">{fmtCurrency(summary.totalInvested, currency)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Simulated Value</p>
              <p data-testid="text-summary-current" className="text-lg font-bold font-mono">{fmtCurrency(summary.totalCurrentValue, currency)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Total P&L</p>
              <p data-testid="text-summary-pnl" className={cn("text-lg font-bold font-mono", summary.totalGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-600")}>
                {fmtCurrency(summary.totalGain, currency)}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Return</p>
              <p data-testid="text-summary-return" className={cn("text-lg font-bold font-mono flex items-center gap-1", summary.totalGainPct >= 0 ? "text-emerald-700 font-semibold" : "text-red-600")}>
                {summary.totalGainPct >= 0 ? <TrendingUp className="size-4" /> : <TrendingDown className="size-4" />}
                {fmtPct(summary.totalGainPct)}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {holdings.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <BarChart3 className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold">No Holdings Yet</h3>
            <p className="text-sm text-muted-foreground mt-1">Add stocks to this simulation to start tracking performance</p>
            <Button className="mt-4" onClick={() => { setHoldingForm({ ...EMPTY_HOLDING_FORM, currency }); setShowAddHolding(true); }}>
              <Plus className="size-4 mr-2" /> Add Stock
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Holdings ({holdings.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-auto max-h-[calc(100vh-280px)]">
              <Table>
                <TableHeader>
                  <TableRow className="text-xs">
                    <TableHead>Company</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Buy Price ({currencySymbol(currency)})</TableHead>
                    <TableHead className="text-right">Invested ({currencySymbol(currency)})</TableHead>
                    <TableHead className="text-right">Observed Quote ({currencySymbol(currency)})</TableHead>
                    <TableHead className="text-right">Simulated Value ({currencySymbol(currency)})</TableHead>
                    <TableHead className="text-right">P&L ({currencySymbol(currency)})</TableHead>
                    <TableHead className="text-right">Return</TableHead>
                    <TableHead className="text-right">Day Chg</TableHead>
                    <TableHead className="w-16"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {holdings.map((h: any) => (
                    <TableRow key={h.id} data-testid={`row-holding-${h.id}`}>
                      <TableCell>
                        <div>
                          <p className="font-medium text-sm truncate max-w-[200px]">{h.companyName}</p>
                          <div className="flex items-center gap-1.5">
                            {h.ticker && <span className="text-xs text-muted-foreground font-mono">{h.ticker}</span>}
                            {h.buyDate && <span className="text-xs text-muted-foreground">| {h.buyDate}</span>}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">{fmtNum(h.quantity)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{fmtPrice(h.buyPrice, h.currency || currency)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{fmtAmt(h.invested, h.currency || currency)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        <div className="flex flex-col items-end gap-0.5">
                          {h.livePrice != null ? fmtPrice(h.livePrice, h.currency || currency) : <span className="text-muted-foreground text-xs">N/A</span>}
                          <ValuationStatus
                            source="market-close"
                            asOfDate={normalizeQuoteDate(h.livePriceDate)}
                            stale={normalizeQuoteDate(h.livePriceDate)
                              ? Date.now() - Date.parse(normalizeQuoteDate(h.livePriceDate)!) > 3 * 24 * 60 * 60 * 1000
                              : false}
                            compact
                          />
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm font-semibold">{fmtAmt(h.currentValue, h.currency || currency)}</TableCell>
                      <TableCell className={cn("text-right font-mono text-sm", h.gainValue >= 0 ? "text-emerald-700 font-semibold" : "text-red-600")}>
                        {fmtAmt(h.gainValue, h.currency || currency)}
                      </TableCell>
                      <TableCell className={cn("text-right font-mono text-sm font-semibold", h.gainPct >= 0 ? "text-emerald-700 font-semibold" : "text-red-600")}>
                        {fmtPct(h.gainPct)}
                      </TableCell>
                      <TableCell className={cn("text-right font-mono text-xs", h.dayChange != null ? (h.dayChange >= 0 ? "text-emerald-700 font-semibold" : "text-red-600") : "text-muted-foreground")}>
                        {h.dayChange != null ? fmtPct(h.dayChange) : "—"}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1 justify-end">
                          <Button variant="ghost" size="icon" className="size-7" data-testid={`button-edit-holding-${h.id}`} onClick={() => openEditHolding(h)}>
                            <Pencil className="size-3" />
                          </Button>
                          <DeleteActionMenu
                            itemLabel="holding"
                            onDelete={() => { setConfirmDeleteId(h.id); setConfirmDeleteName(h.companyName); }}
                            triggerTestId={`button-delete-holding-${h.id}`}
                            className="size-7"
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={showAddHolding || !!editingHoldingId} onOpenChange={(open) => { if (!open) { setShowAddHolding(false); setEditingHoldingId(null); setHoldingForm({ ...EMPTY_HOLDING_FORM }); setSearchResults([]); setSearchQuery(""); } }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingHoldingId ? "Edit Holding" : "Add Stock to Simulation"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {!editingHoldingId && (
              <div className="relative">
                <Label>Search Stock</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                  <Input
                    data-testid="input-search-stock"
                    value={searchQuery}
                    onChange={e => handleSearchChange(e.target.value)}
                    placeholder="Search by name or ticker..."
                    className="pl-9"
                  />
                  {searching && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 size-4 animate-spin text-muted-foreground" />}
                </div>
                {searchResults.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-popover border rounded-md shadow-lg max-h-48 overflow-y-auto">
                    {searchResults.map((r: any, i: number) => (
                      <button
                        key={i}
                        data-testid={`button-select-stock-${i}`}
                        className="w-full px-3 py-2 text-left hover:bg-accent text-sm flex justify-between items-center"
                        onClick={() => selectStock(r)}
                      >
                        <div>
                          <p className="font-medium">{r.name}</p>
                          <p className="text-xs text-muted-foreground">{r.symbol} · {r.exchange}</p>
                        </div>
                        <Badge variant="outline" className="text-xs">{r.type}</Badge>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <Label>Company Name *</Label>
                <Input data-testid="input-holding-company" value={holdingForm.companyName} onChange={e => setHoldingForm({ ...holdingForm, companyName: e.target.value })} placeholder="Company name" />
              </div>
              <div>
                <Label>Ticker</Label>
                <Input data-testid="input-holding-ticker" value={holdingForm.ticker} onChange={e => setHoldingForm({ ...holdingForm, ticker: e.target.value })} placeholder="e.g., RELIANCE.NS" />
                {!holdingForm.ticker && holdingForm.companyName && (
                  <p className="text-xs text-muted-foreground mt-1">Auto-resolved on save if left blank</p>
                )}
              </div>
              <div>
                <Label>Buy Date</Label>
                <Input data-testid="input-holding-date" type="date" value={holdingForm.buyDate} onChange={e => setHoldingForm({ ...holdingForm, buyDate: e.target.value })} />
              </div>
              <div>
                <Label>Quantity *</Label>
                <Input data-testid="input-holding-qty" type="number" value={holdingForm.quantity} onChange={e => setHoldingForm({ ...holdingForm, quantity: e.target.value })} placeholder="100" />
              </div>
              <div>
                <Label>Buy Price *</Label>
                <Input data-testid="input-holding-price" type="number" value={holdingForm.buyPrice} onChange={e => setHoldingForm({ ...holdingForm, buyPrice: e.target.value })} placeholder="1500.00" />
              </div>
            </div>
            <div>
              <Label>Notes</Label>
              <Input data-testid="input-holding-notes" value={holdingForm.notes} onChange={e => setHoldingForm({ ...holdingForm, notes: e.target.value })} placeholder="Optional notes..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowAddHolding(false); setEditingHoldingId(null); setHoldingForm({ ...EMPTY_HOLDING_FORM }); setSearchResults([]); setSearchQuery(""); }}>
              Cancel
            </Button>
            <Button
              data-testid="button-save-holding"
              onClick={handleSubmitHolding}
              disabled={!holdingForm.companyName || !holdingForm.quantity || !holdingForm.buyPrice || createHoldingMutation.isPending || updateHoldingMutation.isPending}
            >
              {createHoldingMutation.isPending || updateHoldingMutation.isPending ? <Loader2 className="size-4 mr-1 animate-spin" /> : null}
              {editingHoldingId ? "Save Changes" : "Add Stock"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title="Remove Holding?"
        description={`Remove "${confirmDeleteName}" from this simulation?`}
        onConfirm={() => { if (confirmDeleteId) deleteHoldingMutation.mutate(confirmDeleteId); setConfirmDeleteId(null); }}
      />
    </div>
  );
}
