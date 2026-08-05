import { useEntityFilter, resolveEntitySelection } from "@/contexts/EntityFilterContext";
import { useState, useRef, useMemo, Fragment } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Plus, Globe, ArrowRight, Trash2, TrendingUp, Upload, FileSpreadsheet, CheckCircle, Users, LayoutGrid, List, ChevronDown, ChevronRight } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";

export default function ForeignStocks() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showWealthImport, setShowWealthImport] = useState(false);
  const [wealthStep, setWealthStep] = useState<"upload" | "preview" | "done">("upload");
  const [wealthParsed, setWealthParsed] = useState<any>(null);
  const [wealthSelected, setWealthSelected] = useState<Set<string>>(new Set());
  const [wealthUploading, setWealthUploading] = useState(false);
  const [wealthConfirming, setWealthConfirming] = useState(false);
  const [wealthResult, setWealthResult] = useState<any[]>([]);
  const wealthFileRef = useRef<HTMLInputElement>(null);

  const [newPortfolio, setNewPortfolio] = useState({
    name: "",
    manager: "",
    description: "",
    market: "US",
    currency: "USD",
    entityId: "",
  });

  const { data: allPortfolios, isLoading } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
  });
  const globalEntityFilter = useEntityFilter();

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const foreignPortfolios = (allPortfolios || []).filter((p: any) =>
    p.type === "FOREIGN_STOCKS" && (globalEntityFilter.matchesId(p.entityId) || globalEntityFilter.matchesName(p.entityName)));

  // ── List view state ──────────────────────────────────────────────
  // Page-local scope filter (same options as the master sidebar filter):
  // "all" | "group:<id>" | "entity:<id>". Defaults to viewing the whole.
  const [localScope, setLocalScope] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"list" | "cards">("list");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const { data: fg } = useQuery<{ groups: any[]; members: any[] }>({
    queryKey: ["/api/family-groups"],
    queryFn: async () => {
      const r = await fetch("/api/family-groups", { credentials: "include" });
      if (!r.ok) return { groups: [], members: [] };
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
  });
  const fgGroups = useMemo(() => (fg?.groups || []).slice().sort((a: any, b: any) => a.displayOrder - b.displayOrder), [fg]);

  const { data: lrsHoldings, isLoading: holdingsLoading } = useQuery({
    queryKey: ["lrs-holdings"],
    queryFn: async () => {
      const r = await fetch("/api/portfolios/lrs-holdings", { credentials: "include" });
      if (!r.ok) throw new Error("Failed to load LRS holdings");
      return r.json();
    },
    staleTime: 60000,
  });

  const localFilter = useMemo(
    () => resolveEntitySelection(localScope, entities || [], fgGroups, fg?.members || []),
    [localScope, entities, fgGroups, fg],
  );

  const filteredHoldings = useMemo(() => {
    return (lrsHoldings || []).filter((h: any) =>
      // Master sidebar filter still applies, then the page-local scope on top.
      (globalEntityFilter.matchesId(h.entityId) || globalEntityFilter.matchesName(h.entityName)) &&
      (localFilter.matchesId(h.entityId) || localFilter.matchesName(h.entityName)));
  }, [lrsHoldings, globalEntityFilter, localFilter]);

  // Chevron view: group by portfolio (section), with per-group subtotals.
  const { groups: holdingGroups, grand } = useMemo(() => {
    const byPortfolio = new Map<string, any>();
    for (const h of filteredHoldings) {
      let g = byPortfolio.get(h.portfolioId);
      if (!g) {
        g = {
          portfolioId: h.portfolioId,
          label: String(h.portfolioName || "").replace(/^LRS\s*[–-]\s*/, ""),
          rows: [] as any[],
          invested: 0, current: 0, gain: 0, irrW: 0, irrA: 0,
        };
        byPortfolio.set(h.portfolioId, g);
      }
      g.rows.push(h);
      g.invested += h.purchaseValue || 0;
      g.current += h.currentValue || 0;
      g.gain += h.gainValue ?? ((h.currentValue || 0) - (h.purchaseValue || 0));
      if (typeof h.irr === "number" && (h.currentValue || 0) > 0) {
        g.irrA += h.irr * h.currentValue; g.irrW += h.currentValue;
      }
    }
    const groups = Array.from(byPortfolio.values());
    for (const g of groups) {
      g.rows.sort((a: any, b: any) => (b.currentValue || 0) - (a.currentValue || 0));
      g.irr = g.irrW > 0 ? g.irrA / g.irrW : null;
      g.gainPct = g.invested > 0 ? (g.gain / g.invested) * 100 : null;
    }
    groups.sort((a, b) => b.current - a.current);
    const grand = {
      invested: groups.reduce((s, g) => s + g.invested, 0),
      current: groups.reduce((s, g) => s + g.current, 0),
      gain: groups.reduce((s, g) => s + g.gain, 0),
    };
    for (const g of groups) g.allocationPct = grand.current > 0 ? (g.current / grand.current) * 100 : null;
    return { groups, grand };
  }, [filteredHoldings]);

  const toggleGroup = (id: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const fsIdsKey = (globalEntityFilter.entityIds ? [...globalEntityFilter.entityIds].sort().join(",") : "") + (globalEntityFilter.includeUnassigned ? ":u1" : "");
  const { data: foreignSummary } = useQuery({
    queryKey: ["foreign-summary", fsIdsKey],
    queryFn: () => api.getForeignSummary(globalEntityFilter.entityIds, globalEntityFilter.includeUnassigned),
    staleTime: 60000,
    enabled: foreignPortfolios.length > 0,
  });

  const fmtCr = (val: number) => {
    if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return `₹${val.toLocaleString("en-IN")}`;
  };

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPortfolio({ ...data, type: "FOREIGN_STOCKS" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setShowCreate(false);
      setNewPortfolio({ name: "", manager: "", description: "", market: "US", currency: "USD", entityId: "" });
      toast({ title: "LRS portfolio created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePortfolio(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "LRS portfolio deleted" });
    },
  });

  async function handleWealthUpload(file: File) {
    setWealthUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/snapshots/upload-wealth-register", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Upload failed");
      setWealthParsed(data);
      setWealthSelected(new Set(data.groups.map((g: any) => g.groupKey || g.subcategory)));
      setWealthStep("preview");
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message, variant: "destructive" });
    } finally {
      setWealthUploading(false);
    }
  }

  async function handleWealthConfirm() {
    if (!wealthParsed) return;
    setWealthConfirming(true);
    try {
      const res = await fetch("/api/snapshots/confirm-wealth-register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          groups: wealthParsed.groups,
          reportDate: wealthParsed.reportDate,
          selectedGroups: Array.from(wealthSelected),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Import failed");
      setWealthResult(data.created);
      setWealthStep("done");
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setWealthConfirming(false);
    }
  }

  function resetWealthDialog() {
    setWealthStep("upload");
    setWealthParsed(null);
    setWealthSelected(new Set());
    setWealthResult([]);
    if (wealthFileRef.current) wealthFileRef.current.value = "";
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-foreign-stocks-title">LRS</h1>
          <p className="text-muted-foreground text-sm mt-1">Track and analyze your international equity investments</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" data-testid="button-import-lrs" onClick={() => { resetWealthDialog(); setShowWealthImport(true); }}>
            <Upload className="size-4 mr-2" /> Import LRS
          </Button>
          <Dialog open={showCreate} onOpenChange={setShowCreate}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-foreign">
              <Plus className="size-4 mr-2" /> Add Portfolio
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add LRS Portfolio</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div>
                <Label>Portfolio Name *</Label>
                <Input
                  data-testid="input-foreign-name"
                  placeholder="e.g., US Growth, Global Tech"
                  value={newPortfolio.name}
                  onChange={(e) => setNewPortfolio({ ...newPortfolio, name: e.target.value })}
                />
              </div>
              <div>
                <Label>Investing Entity</Label>
                <Select value={newPortfolio.entityId} onValueChange={(v) => setNewPortfolio({ ...newPortfolio, entityId: v })}>
                  <SelectTrigger data-testid="select-foreign-entity">
                    <SelectValue placeholder="Select entity (optional)..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(entities || []).map((e: any) => (
                      <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Broker / Platform</Label>
                <Input
                  data-testid="input-foreign-manager"
                  placeholder="e.g., Interactive Brokers, Vested, INDmoney"
                  value={newPortfolio.manager}
                  onChange={(e) => setNewPortfolio({ ...newPortfolio, manager: e.target.value })}
                />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea
                  data-testid="input-foreign-description"
                  placeholder="Brief description of this portfolio"
                  value={newPortfolio.description}
                  onChange={(e) => setNewPortfolio({ ...newPortfolio, description: e.target.value })}
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Market</Label>
                  <Select value={newPortfolio.market} onValueChange={(v) => setNewPortfolio({ ...newPortfolio, market: v })}>
                    <SelectTrigger data-testid="select-foreign-market">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="US">US</SelectItem>
                      <SelectItem value="UK">UK</SelectItem>
                      <SelectItem value="Europe">Europe</SelectItem>
                      <SelectItem value="Global">Global</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Currency</Label>
                  <Select value={newPortfolio.currency} onValueChange={(v) => setNewPortfolio({ ...newPortfolio, currency: v })}>
                    <SelectTrigger data-testid="select-foreign-currency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="USD">USD</SelectItem>
                      <SelectItem value="SGD">SGD</SelectItem>
                      <SelectItem value="EUR">EUR</SelectItem>
                      <SelectItem value="GBP">GBP</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button
                data-testid="button-create-foreign"
                className="w-full"
                disabled={!newPortfolio.name.trim() || createMutation.isPending}
                onClick={() => createMutation.mutate(newPortfolio)}
              >
                {createMutation.isPending ? "Creating..." : "Create LRS Portfolio"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      {/* Wealth Register Import Dialog */}
      <Dialog open={showWealthImport} onOpenChange={(open) => { if (!open) { resetWealthDialog(); } setShowWealthImport(open); }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="size-5 text-blue-500" /> Import LRS / Wealth Register
            </DialogTitle>
          </DialogHeader>

          {wealthStep === "upload" && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Upload your DBS Wealth Register Report Excel file. The report will be parsed and each LRS sub-category (Bank Cash, Bonds, Stocks, etc.) will become a separate LRS portfolio.
              </p>
              <div
                className="border-2 border-dashed border-muted rounded-lg p-8 text-center cursor-pointer hover:border-primary/50 transition-colors"
                onClick={() => wealthFileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files[0];
                  if (f) handleWealthUpload(f);
                }}
                data-testid="dropzone-wealth-register"
              >
                {wealthUploading ? (
                  <p className="text-muted-foreground text-sm">Parsing file...</p>
                ) : (
                  <>
                    <Upload className="size-8 mx-auto text-muted-foreground mb-3" />
                    <p className="text-sm font-medium">Click to upload or drag & drop</p>
                    <p className="text-xs text-muted-foreground mt-1">Excel (.xlsx, .xls) files only</p>
                  </>
                )}
              </div>
              <input
                ref={wealthFileRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                data-testid="input-wealth-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleWealthUpload(f);
                }}
              />
            </div>
          )}

          {wealthStep === "preview" && wealthParsed && (
            <div className="space-y-4">
              <div className="bg-muted/40 rounded-md px-3 py-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Report: </span>{wealthParsed.reportTitle}
                {wealthParsed.reportDate && <span className="ml-2">· {wealthParsed.reportDate}</span>}
              </div>
              <p className="text-sm text-muted-foreground">Select which sections to import. Each will become a separate portfolio.</p>
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {wealthParsed.groups.map((g: any) => {
                  const groupKey = g.groupKey || g.subcategory;
                  const checked = wealthSelected.has(groupKey);
                  const totalVal = g.holdings.reduce((s: number, h: any) => s + (h.currentValue || 0), 0);
                  const typeLabel = g.assetType === "MUTUAL_FUND" ? "Mutual Fund"
                    : g.assetType === "DIRECT_EQUITY" ? "Direct Equity"
                    : "LRS";
                  const displayName = g.assetType === "FOREIGN_STOCKS" ? `LRS – ${g.subcategory}` : g.subcategory;
                  return (
                    <div
                      key={groupKey}
                      className={`flex items-start gap-3 p-3 rounded-md border cursor-pointer transition-colors ${checked ? "border-primary/50 bg-primary/5" : "border-muted"}`}
                      onClick={() => {
                        const next = new Set(wealthSelected);
                        if (checked) next.delete(groupKey); else next.add(groupKey);
                        setWealthSelected(next);
                      }}
                      data-testid={`wealth-group-${g.subcategory.replace(/\s+/g, "-")}`}
                    >
                      <Checkbox checked={checked} className="mt-0.5" onCheckedChange={() => {}} />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium leading-tight">{displayName}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {g.holdings.length} holding{g.holdings.length !== 1 ? "s" : ""}
                          {totalVal > 0 && <span className="ml-2 font-medium text-foreground">{g.currency} {totalVal.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span>}
                        </p>
                      </div>
                      <Badge variant="outline" className="text-xs shrink-0">{typeLabel}</Badge>
                    </div>
                  );
                })}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setWealthStep("upload")}>Back</Button>
                <Button
                  data-testid="button-confirm-wealth-import"
                  disabled={wealthSelected.size === 0 || wealthConfirming}
                  onClick={handleWealthConfirm}
                >
                  {wealthConfirming ? "Importing..." : `Import ${wealthSelected.size} Portfolio${wealthSelected.size !== 1 ? "s" : ""}`}
                </Button>
              </DialogFooter>
            </div>
          )}

          {wealthStep === "done" && (
            <div className="space-y-4">
              <div className="flex flex-col items-center py-4 gap-3">
                <CheckCircle className="size-12 text-green-500" />
                <p className="text-base font-semibold">Import successful</p>
                <p className="text-sm text-muted-foreground text-center">{wealthResult.length} portfolio{wealthResult.length !== 1 ? "s" : ""} created from your LRS Wealth Register Report.</p>
              </div>
              <div className="space-y-1.5">
                {wealthResult.map((r: any) => (
                  <div key={r.portfolioName} className="flex items-center justify-between bg-muted/40 rounded px-3 py-2 text-sm" data-testid={`wealth-result-${r.portfolioName}`}>
                    <span className="font-medium">{r.portfolioName}</span>
                    <Badge variant="secondary">{r.holdings} holdings</Badge>
                  </div>
                ))}
              </div>
              <DialogFooter>
                <Button onClick={() => { setShowWealthImport(false); resetWealthDialog(); }}>Done</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {foreignSummary && foreignSummary.totalValueInr > 0 && (
        <div className="grid grid-cols-3 gap-4" data-testid="foreign-summary-banner">
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Total Value (INR)</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-total-value" data-private>{fmtCr(foreignSummary.totalValueInr)}</p>
              <p className="text-xs text-muted-foreground mt-1">Across {foreignSummary.portfolioCount} portfolios</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Total Stocks</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-total-stocks">{foreignSummary.totalStocks}</p>
              <p className="text-xs text-muted-foreground mt-1">Holdings across all portfolios</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Currencies</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-currencies">{foreignSummary.currencies?.join(", ") || "—"}</p>
              <p className="text-xs text-muted-foreground mt-1">Active currencies</p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Scope filter + view toggle */}
      {foreignPortfolios.length > 0 && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-muted-foreground" />
            <Select value={localScope} onValueChange={setLocalScope}>
              <SelectTrigger className="w-[240px]" data-testid="select-lrs-scope">
                <SelectValue placeholder="View as..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Whole family — everything</SelectItem>
                {fgGroups.length > 0 && (
                  <>
                    {fgGroups.map((g: any) => (
                      <SelectItem key={g.id} value={`group:${g.id}`}>{g.name}</SelectItem>
                    ))}
                  </>
                )}
                {(entities || []).map((e: any) => (
                  <SelectItem key={e.id} value={`entity:${e.id}`}>{e.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="ml-auto flex items-center rounded-md border border-border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("list")}
              data-testid="button-lrs-view-list"
            >
              <List className="size-3.5" /> List
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "cards" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("cards")}
              data-testid="button-lrs-view-cards"
            >
              <LayoutGrid className="size-3.5" /> Portfolios
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading portfolios...</div>
      ) : foreignPortfolios.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Globe className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No LRS portfolios yet</h3>
            <p className="text-muted-foreground text-sm text-center max-w-md mb-4">
              Add your international equity holdings to track them alongside your Indian portfolio.
              You can import holdings from Excel just like your other portfolios.
            </p>
            <Button data-testid="button-add-foreign-empty" onClick={() => setShowCreate(true)}>
              <Plus className="size-4 mr-2" /> Add Your First Foreign Portfolio
            </Button>
          </CardContent>
        </Card>
      ) : viewMode === "cards" ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {foreignPortfolios.map((p: any) => (
            <ForeignCard key={p.id} portfolio={p} onDelete={() => setConfirmDeleteId(p.id)} />
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            {holdingsLoading ? (
              <div className="text-center py-12 text-muted-foreground">Loading holdings...</div>
            ) : filteredHoldings.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground text-sm">No holdings match this filter.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/60">
                      {["", "IRR %", "Allocation %", "Quantity", "Average Cost", "Market Price", "Purchase Value", "Current Value", "Un-realized Gain/Loss", "Gain/Loss %"].map((label, i) => (
                        <th key={i} className={`px-3 py-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap ${i === 0 ? "text-left" : "text-right"}`}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {holdingGroups.map((g: any) => {
                      const collapsed = collapsedGroups.has(g.portfolioId);
                      return (
                        <Fragment key={g.portfolioId}>
                          {/* Group (section) row */}
                          <tr
                            className="border-b border-border/40 bg-muted/30 hover:bg-muted/50 transition-colors cursor-pointer"
                            onClick={() => toggleGroup(g.portfolioId)}
                            data-testid={`row-lrs-group-${g.portfolioId}`}
                          >
                            <td className="px-3 py-2.5">
                              <span className="inline-flex items-center gap-1.5 font-semibold">
                                {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                                {g.label}
                                <span className="text-xs font-normal text-muted-foreground ml-1">({g.rows.length})</span>
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                              {g.irr != null ? `${g.irr.toFixed(2)}%` : "—"}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                              {g.allocationPct != null ? `${g.allocationPct.toFixed(2)}%` : "—"}
                            </td>
                            <td /><td /><td />
                            <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private>
                              {fmtHoldingVal(g.invested, "INR")}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private>
                              {fmtHoldingVal(g.current, "INR")}
                            </td>
                            <td className={`px-3 py-2.5 text-right font-mono text-xs font-semibold whitespace-nowrap ${g.gain >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-private>
                              {fmtHoldingVal(g.gain, "INR")}
                            </td>
                            <td className={`px-3 py-2.5 text-right font-mono text-xs font-semibold tabular-nums ${(g.gainPct ?? 0) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                              {g.gainPct != null ? `${g.gainPct.toFixed(2)}%` : "—"}
                            </td>
                          </tr>
                          {/* Holding rows */}
                          {!collapsed && g.rows.map((h: any) => (
                            <tr
                              key={h.id}
                              className="border-b border-border/20 last:border-0 hover:bg-muted/40 transition-colors cursor-pointer"
                              data-testid={`row-lrs-holding-${h.id}`}
                              onClick={() => window.location.href = `/foreign-stocks/${h.portfolioId}`}
                            >
                              <td className="px-3 py-2 pl-9">
                                <div className="font-medium leading-tight max-w-[340px]">{h.name}</div>
                                {h.entityName && (
                                  <div className="text-[11px] text-muted-foreground lowercase mt-0.5">{h.entityName.toLowerCase()}</div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right">
                                {h.irr != null ? (
                                  <span className={`font-mono text-xs tabular-nums ${h.irr >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                                    {h.irr.toFixed(2)}%
                                  </span>
                                ) : <span className="text-muted-foreground">—</span>}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                                {grand.current > 0 && h.currentValue != null ? `${((h.currentValue / grand.current) * 100).toFixed(2)}%` : "—"}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                                {h.quantity != null ? h.quantity.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground whitespace-nowrap" data-private>
                                {h.avgCost != null ? h.avgCost.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                <div className="font-mono text-xs tabular-nums" data-private>
                                  {h.marketPrice != null ? h.marketPrice.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                                </div>
                                {h.asOfDate && <div className="text-[10px] text-muted-foreground">({h.asOfDate})</div>}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-xs whitespace-nowrap text-muted-foreground" data-private>
                                {h.purchaseValue != null ? fmtHoldingVal(h.purchaseValue, h.currency) : "—"}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private data-testid={`text-lrs-value-${h.id}`}>
                                {h.currentValue != null ? fmtHoldingVal(h.currentValue, h.currency) : "—"}
                              </td>
                              <td className={`px-3 py-2 text-right font-mono text-xs whitespace-nowrap ${((h.gainValue ?? 0) >= 0) ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-private>
                                {h.gainValue != null ? fmtHoldingVal(h.gainValue, h.currency) : "—"}
                              </td>
                              <td className="px-3 py-2 text-right">
                                {h.gainPct != null ? (
                                  <span className={`font-mono text-xs tabular-nums ${h.gainPct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                                    {h.gainPct.toFixed(2)}%
                                  </span>
                                ) : <span className="text-muted-foreground">—</span>}
                              </td>
                            </tr>
                          ))}
                        </Fragment>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-border/60 bg-muted/40">
                      <td className="px-3 py-2.5 font-bold text-xs uppercase tracking-wider">Total</td>
                      <td /><td /><td /><td /><td />
                      <td className="px-3 py-2.5 text-right font-mono text-xs font-bold whitespace-nowrap" data-private>
                        {fmtHoldingVal(grand.invested, "INR")}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs font-bold whitespace-nowrap" data-private data-testid="text-lrs-list-total">
                        {fmtHoldingVal(grand.current, "INR")}
                      </td>
                      <td className={`px-3 py-2.5 text-right font-mono text-xs font-bold whitespace-nowrap ${grand.gain >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-private>
                        {fmtHoldingVal(grand.gain, "INR")}
                      </td>
                      <td className={`px-3 py-2.5 text-right font-mono text-xs font-bold tabular-nums ${grand.current >= grand.invested ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                        {grand.invested > 0 ? `${(((grand.current - grand.invested) / grand.invested) * 100).toFixed(2)}%` : "—"}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title="Are you sure you want to delete this portfolio?"
        description="This will permanently remove this portfolio and all its snapshots and holdings. This action cannot be undone."
        confirmLabel="Delete Portfolio"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />
    </div>
  );
}

function fmtHoldingVal(val: number, currency: string) {
  const cur = (currency || "INR").toUpperCase();
  if (cur === "INR") {
    if (Math.abs(val) >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (Math.abs(val) >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return `₹${Math.round(val).toLocaleString("en-IN")}`;
  }
  const sym = cur === "GBP" ? "£" : cur === "EUR" ? "€" : cur === "SGD" ? "S$" : "$";
  if (Math.abs(val) >= 1e6) return `${sym}${(val / 1e6).toFixed(2)}M`;
  if (Math.abs(val) >= 1e3) return `${sym}${(val / 1e3).toFixed(1)}K`;
  return `${sym}${val.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function ForeignCard({ portfolio, onDelete }: { portfolio: any; onDelete: () => void }) {
  const { data: summary } = useQuery({
    queryKey: ["/api/portfolios", portfolio.id, "summary"],
    queryFn: () => api.getPortfolioSummary(portfolio.id),
    staleTime: 60000,
  });

  const isInr = portfolio.currency === "INR";
  const currencySymbol = portfolio.currency === "GBP" ? "£" : portfolio.currency === "EUR" ? "€" : portfolio.currency === "SGD" ? "S$" : portfolio.currency === "INR" ? "₹" : "$";

  const formatVal = (val: number) => {
    if (isInr) {
      if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
      if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
      return `₹${val.toLocaleString("en-IN")}`;
    }
    if (val >= 1e9) return `${currencySymbol}${(val / 1e9).toFixed(0)}B`;
    if (val >= 1e6) return `${currencySymbol}${(val / 1e6).toFixed(0)}M`;
    if (val >= 1e3) return `${currencySymbol}${(val / 1e3).toFixed(0)}K`;
    return `${currencySymbol}${val.toLocaleString("en-US")}`;
  };

  return (
    <Card className="group hover:border-primary/30 transition-colors" data-testid={`card-foreign-${portfolio.id}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <div className="size-9 rounded-lg bg-blue-500/10 flex items-center justify-center">
              <Globe className="size-4 text-blue-500" />
            </div>
            <div>
              <CardTitle className="text-base">{portfolio.name}</CardTitle>
              {portfolio.entityName && <p className="text-xs text-muted-foreground">{portfolio.entityName}</p>}
              {portfolio.manager && <p className="text-[10px] text-muted-foreground/70">{portfolio.manager}</p>}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 opacity-0 group-hover:opacity-100 transition-opacity"
            onClick={(e) => { e.preventDefault(); onDelete(); }}
            data-testid={`button-delete-foreign-${portfolio.id}`}
          >
            <Trash2 className="size-3.5 text-destructive" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {portfolio.description && (
          <p className="text-xs text-muted-foreground line-clamp-2">{portfolio.description}</p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Value</p>
            <p className="text-sm font-semibold" data-testid={`text-foreign-value-${portfolio.id}`} data-private>
              {summary?.totalValue ? formatVal(summary.totalValue) : "--"}
            </p>
          </div>
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Stocks</p>
            <p className="text-sm font-semibold" data-testid={`text-foreign-stocks-${portfolio.id}`}>
              {summary?.uniqueCompanies || 0}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="bg-muted px-1.5 py-0.5 rounded">{portfolio.market || "US"}</span>
          <span className="bg-muted px-1.5 py-0.5 rounded">{portfolio.currency || "USD"}</span>
          {summary?.latestSnapshot && (
            <span className="ml-auto">as of {summary.latestSnapshot.asOfDate}</span>
          )}
        </div>

        <Link href={`/foreign-stocks/${portfolio.id}`}>
          <Button variant="outline" size="sm" className="w-full mt-2" data-testid={`button-view-foreign-${portfolio.id}`}>
            View Portfolio <ArrowRight className="size-3.5 ml-2" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}
