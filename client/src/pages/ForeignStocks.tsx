import { useEntityFilter, resolveEntitySelection } from "@/contexts/EntityFilterContext";
import { useState, useRef, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "@/lib/api";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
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
import { Plus, Globe, ArrowRight, TrendingUp, Upload, FileSpreadsheet, CheckCircle, Users, LayoutGrid, List, Search, RefreshCw } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ManualTradeDialog } from "@/components/ManualTradeDialog";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";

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
  const [fundToMap, setFundToMap] = useState<any | null>(null);
  const [fundSearch, setFundSearch] = useState("");
  const [fundSearchResults, setFundSearchResults] = useState<any[]>([]);
  const [selectedFundResult, setSelectedFundResult] = useState<any | null>(null);
  const [listedToMap, setListedToMap] = useState<any | null>(null);
  const [listedSearch, setListedSearch] = useState("");
  const [listedSearchResults, setListedSearchResults] = useState<any[]>([]);
  const [selectedListedResult, setSelectedListedResult] = useState<any | null>(null);
  const [listedForm, setListedForm] = useState({
    symbol: "", exchange: "", nativeCurrency: "", isin: "", securityType: "ORDINARY_SHARE",
  });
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
  const lrsFundCandidates = useMemo(
    () => filteredHoldings.filter((holding: any) => holding.internationalFundCandidate),
    [filteredHoldings],
  );
  const lrsListedCandidates = useMemo(
    () => filteredHoldings.filter((holding: any) => holding.listedSecurityCandidate),
    [filteredHoldings],
  );
  const automaticallyResolvedListed = useMemo(
    () => filteredHoldings.filter((holding: any) =>
      holding.pricingReviewPrimary && holding.listedPriceMapping?.automatic),
    [filteredHoldings],
  );
  const automaticallyResolvedFunds = useMemo(
    () => filteredHoldings.filter((holding: any) =>
      holding.pricingReviewPrimary && holding.fundPriceMapping?.automatic),
    [filteredHoldings],
  );
  const lrsExcludedPricing = useMemo(
    () => filteredHoldings.filter((holding: any) =>
      holding.pricingReviewPrimary
      && ["NON_PRICEABLE", "REVIEW"].includes(holding.pricingClassification)
      && !/(?:\b(?:bank|cash) balance\b|\bsavings\b|\bELN\b|equity[ -]?linked note|fixed[ -]?coupon note|coupon note|^DBS[- ]BANK\b)/i.test(holding.name || "")),
    [filteredHoldings],
  );
  const pricingExclusionGroups = useMemo(() => {
    const groups = new Map<string, { reason: string; names: string[] }>();
    for (const holding of lrsExcludedPricing) {
      const reason = holding.pricingClassificationReason || "Not eligible for automatic exchange pricing.";
      const group = groups.get(reason) || { reason, names: [] };
      if (!group.names.includes(holding.name)) group.names.push(holding.name);
      groups.set(reason, group);
    }
    return Array.from(groups.values());
  }, [lrsExcludedPricing]);

  // Chevron view: map filtered holdings to the shared ChevronHoldingsTable rows.
  const chevronRows = useMemo<ChevronRow[]>(() => {
    return (filteredHoldings || []).map((h: any) => ({
      id: h.id,
      name: h.name,
      subLabel: h.entityName ?? null,
      groupId: h.portfolioId,
      groupLabel: String(h.portfolioName || "").replace(/^LRS\s*[–-]\s*/, ""),
      irr: h.irr ?? null,
      quantity: h.quantity ?? null,
      avgCost: h.avgCost ?? null,
      marketPrice: h.marketPrice ?? null,
      priceDate: h.livePriced ? (h.priceDate ?? null) : null,
      priceEvidenceLabel: h.livePriced
        ? `${h.priceSource || "Daily price"}${h.priceDate ? ` · ${formatAssetDate(h.priceDate)}` : ""}`
        : `Statement price · ${formatAssetDate(h.asOfDate)}`,
      purchaseDate: h.purchaseDate ?? null,
      purchaseValue: h.purchaseValue ?? null,
      currentValue: h.currentValue ?? null,
      gainValue: h.gainValue ?? null,
      gainPct: h.gainPct ?? null,
      currency: h.currency ?? null,
      entityName: h.entityName ?? null,
      isin: h.rawRowJson?.ISIN ?? h.ticker ?? null,
      folio: h.accountId ?? null,
      folioEditable: true,
      extraFields: h.rawRowJson && typeof h.rawRowJson === "object" ? h.rawRowJson : undefined,
      detailActions: [{ label: "Open portfolio", onClick: () => { window.location.href = `/foreign-stocks/${h.portfolioId}`; } }],
    }));
  }, [filteredHoldings]);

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

  const fundSearchMutation = useMutation({
    mutationFn: async (query: string) => {
      const res = await fetch(`/api/portfolios/lrs-fund-price-search?q=${encodeURIComponent(query)}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Could not search the price provider");
      return res.json();
    },
    onSuccess: (items: any[]) => {
      setFundSearchResults(items);
      setSelectedFundResult(null);
    },
    onError: (err: any) => toast({ title: "Search failed", description: err.message, variant: "destructive" }),
  });

  const saveFundMappingMutation = useMutation({
    mutationFn: async ({ holding, result }: { holding: any; result: any }) => {
      const res = await fetch("/api/portfolios/lrs-fund-price-mappings", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portfolioId: holding.portfolioId,
          holdingId: holding.id,
          holdingName: holding.name,
          sourceCurrency: holding.currency,
          providerSymbol: result.symbol,
          provider: result.provider || "YAHOO",
          nativeCurrency: result.currency,
          providerDisplayName: result.name,
          exchange: result.exchange || null,
          isin: result.isin || null,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || "Could not save the mapping");
      return body;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["lrs-holdings"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "Daily fund pricing enabled", description: "The exact share class and native currency were confirmed." });
      setFundToMap(null);
      setFundSearchResults([]);
      setSelectedFundResult(null);
    },
    onError: (err: any) => toast({ title: "Mapping not saved", description: err.message, variant: "destructive" }),
  });

  function openFundMapping(holding: any) {
    const suggestedQuery = holding.fundResearch?.suggestedQuery || holding.name;
    setFundToMap(holding);
    setFundSearch(suggestedQuery);
    setFundSearchResults([]);
    setSelectedFundResult(null);
    fundSearchMutation.mutate(suggestedQuery);
  }

  const listedSearchMutation = useMutation({
    mutationFn: async (query: string) => {
      const res = await fetch(`/api/portfolios/lrs-listed-price-search?q=${encodeURIComponent(query)}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Could not search listed securities");
      return res.json();
    },
    onSuccess: (items: any[]) => {
      setListedSearchResults(items);
      setSelectedListedResult(null);
    },
    onError: (err: any) => toast({ title: "Search failed", description: err.message, variant: "destructive" }),
  });

  const saveListedMappingMutation = useMutation({
    mutationFn: async ({ holding, form, result }: { holding: any; form: any; result: any }) => {
      const res = await fetch("/api/portfolios/lrs-listed-price-mappings", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portfolioId: holding.portfolioId,
          holdingId: holding.id,
          holdingName: holding.name,
          sourceCurrency: holding.currency,
          providerSymbol: form.symbol,
          providerDisplayName: result.name,
          exchange: form.exchange,
          nativeCurrency: form.nativeCurrency,
          isin: form.isin.trim() || null,
          securityType: form.securityType,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || "Could not save the listed-security mapping");
      return body;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["lrs-holdings"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "Daily stock pricing enabled", description: "The exact listed security, native price, and FX evidence were verified." });
      setListedToMap(null);
      setListedSearchResults([]);
      setSelectedListedResult(null);
    },
    onError: (err: any) => toast({ title: "Mapping not saved", description: err.message, variant: "destructive" }),
  });

  function selectListedResult(result: any) {
    setSelectedListedResult(result);
    setListedForm((current) => ({
      ...current,
      symbol: result.symbol || "",
      exchange: result.exchange || "",
      nativeCurrency: result.currency || "",
      securityType: result.securityType || "ORDINARY_SHARE",
    }));
  }

  function openListedMapping(holding: any) {
    const mapping = holding.listedPriceMapping;
    const statementIsin = holding.rawRowJson?.ISIN || holding.rawRowJson?.isin || "";
    setListedToMap(holding);
    setListedSearch(mapping?.symbol || holding.ticker || holding.name);
    setListedSearchResults([]);
    setSelectedListedResult(mapping ? {
      name: mapping.providerDisplayName || holding.name,
      symbol: mapping.symbol,
      exchange: mapping.exchange,
      currency: mapping.nativeCurrency,
      securityType: mapping.securityType,
    } : null);
    setListedForm({
      symbol: mapping?.symbol || holding.ticker || "",
      exchange: mapping?.exchange || "",
      nativeCurrency: mapping?.nativeCurrency || "",
      isin: mapping?.isin || statementIsin,
      securityType: mapping?.securityType || "ORDINARY_SHARE",
    });
    if (!mapping) listedSearchMutation.mutate(holding.ticker || holding.name);
  }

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
          reportDate: assetDateToIso(wealthParsed.reportDate),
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
          <ManualTradeDialog
            portfolios={(foreignPortfolios as any[]).map((p: any) => ({ id: p.id, name: p.name }))}
            nameLabel="Stock name"
            testIdPrefix="lrs-trade"
          />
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
                {wealthParsed.reportDate && <span className="ml-2">· {formatAssetDate(wealthParsed.reportDate)}</span>}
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

      <Dialog open={!!listedToMap} onOpenChange={(open) => {
        if (!open) {
          setListedToMap(null);
          setListedSearchResults([]);
          setSelectedListedResult(null);
        }
      }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Confirm listed security</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">Statement holding</p>
              <p className="font-medium">{listedToMap?.name}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Search by company, ticker, or ISIN. Select the exact exchange listing; similar names are never accepted automatically.
              </p>
            </div>
            <div className="flex gap-2">
              <Input
                value={listedSearch}
                onChange={(event) => setListedSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && listedSearch.trim()) {
                    listedSearchMutation.mutate(listedSearch.trim());
                  }
                }}
                placeholder="e.g. MSFT, Microsoft, D05.SI, or an ISIN"
                data-testid="input-lrs-listed-search"
              />
              <Button
                variant="outline"
                disabled={!listedSearch.trim() || listedSearchMutation.isPending}
                onClick={() => listedSearchMutation.mutate(listedSearch.trim())}
                data-testid="button-lrs-listed-search"
              >
                {listedSearchMutation.isPending ? <RefreshCw className="size-4 animate-spin" /> : <Search className="size-4" />}
                <span className="ml-2">Search</span>
              </Button>
            </div>
            {listedSearchResults.length > 0 ? (
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1" data-testid="list-lrs-listed-results">
                {listedSearchResults.map((result: any) => {
                  const selected = selectedListedResult?.symbol === result.symbol;
                  return (
                    <button
                      type="button"
                      key={`${result.exchange}:${result.symbol}`}
                      onClick={() => selectListedResult(result)}
                      className={`w-full rounded-md border p-3 text-left transition-colors ${
                        selected ? "border-primary bg-primary/5" : "hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium">{result.name}</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {result.symbol} · {result.exchange || "Exchange not supplied"} · {result.securityType === "ETF" ? "ETF" : "Listed share"}
                          </p>
                        </div>
                        <Badge variant={selected ? "default" : "outline"}>{result.currency || "Currency?"}</Badge>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="py-3 text-center text-sm text-muted-foreground">
                Ninad should search and select the exact Nasdaq, NYSE, or SGX listing before enabling prices.
              </p>
            )}
            {selectedListedResult && (
              <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
                <div>
                  <Label>Exact ticker</Label>
                  <Input
                    value={listedForm.symbol}
                    onChange={(event) => setListedForm({ ...listedForm, symbol: event.target.value.toUpperCase() })}
                    placeholder="MSFT or D05.SI"
                    data-testid="input-lrs-listed-symbol"
                  />
                </div>
                <div>
                  <Label>Exchange</Label>
                  <Input
                    value={listedForm.exchange}
                    onChange={(event) => setListedForm({ ...listedForm, exchange: event.target.value.toUpperCase() })}
                    placeholder="NASDAQ, NYSE, or SGX"
                    data-testid="input-lrs-listed-exchange"
                  />
                </div>
                <div>
                  <Label>Native trading currency</Label>
                  <Select value={listedForm.nativeCurrency} onValueChange={(value) => setListedForm({ ...listedForm, nativeCurrency: value })}>
                    <SelectTrigger data-testid="select-lrs-listed-currency"><SelectValue placeholder="Select currency" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="USD">USD</SelectItem>
                      <SelectItem value="SGD">SGD</SelectItem>
                      <SelectItem value="EUR">EUR</SelectItem>
                      <SelectItem value="GBP">GBP</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Security type</Label>
                  <Select value={listedForm.securityType} onValueChange={(value) => setListedForm({ ...listedForm, securityType: value })}>
                    <SelectTrigger data-testid="select-lrs-listed-type"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ORDINARY_SHARE">Ordinary share</SelectItem>
                      <SelectItem value="ADR">ADR</SelectItem>
                      <SelectItem value="ETF">ETF</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <Label>ISIN <span className="font-normal text-muted-foreground">(preferred, if available)</span></Label>
                  <Input
                    value={listedForm.isin}
                    onChange={(event) => setListedForm({ ...listedForm, isin: event.target.value.toUpperCase().replace(/\s/g, "") })}
                    placeholder="12-character ISIN"
                    maxLength={12}
                    data-testid="input-lrs-listed-isin"
                  />
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setListedToMap(null)}>Cancel</Button>
            <Button
              disabled={
                !listedToMap
                || !selectedListedResult
                || !listedForm.symbol.trim()
                || !listedForm.exchange.trim()
                || !listedForm.nativeCurrency
                || (!!listedForm.isin && !/^[A-Z]{2}[A-Z0-9]{10}$/.test(listedForm.isin))
                || saveListedMappingMutation.isPending
              }
              onClick={() => saveListedMappingMutation.mutate({
                holding: listedToMap, form: listedForm, result: selectedListedResult,
              })}
              data-testid="button-confirm-lrs-listed-mapping"
            >
              {saveListedMappingMutation.isPending ? "Verifying…" : "Verify and enable"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!fundToMap} onOpenChange={(open) => {
        if (!open) {
          setFundToMap(null);
          setFundSearchResults([]);
          setSelectedFundResult(null);
        }
      }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Choose the exact fund share class</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">Statement holding</p>
              <p className="font-medium">{fundToMap?.name}</p>
              <p className="mt-2 text-sm font-medium">What information is needed?</p>
              <p className="mt-1 text-xs text-muted-foreground">
                The ISIN or full share-class name, including currency and whether it is Accumulation or Distribution. You can find this on the statement or fund factsheet.
              </p>
              {fundToMap?.fundResearch?.message && (
                <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
                  Why this is unresolved: {fundToMap.fundResearch.message}
                </p>
              )}
              {fundToMap?.fundResearch?.evidenceDetails && (
                <p className="mt-1 text-xs font-medium text-foreground">
                  Evidence supplied: {fundToMap.fundResearch.evidenceDetails}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <Input
                value={fundSearch}
                onChange={(event) => setFundSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && fundSearch.trim().length >= 2) {
                    fundSearchMutation.mutate(fundSearch.trim());
                  }
                }}
                placeholder="Search by exact fund name or provider symbol"
                data-testid="input-lrs-fund-search"
              />
              <Button
                variant="outline"
                disabled={fundSearch.trim().length < 2 || fundSearchMutation.isPending}
                onClick={() => fundSearchMutation.mutate(fundSearch.trim())}
                data-testid="button-lrs-fund-search"
              >
                {fundSearchMutation.isPending ? <RefreshCw className="size-4 animate-spin" /> : <Search className="size-4" />}
                <span className="ml-2">Search</span>
              </Button>
            </div>
            {fundSearchResults.length > 0 ? (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1" data-testid="list-lrs-fund-results">
                {fundSearchResults.map((result: any) => {
                  const selected = selectedFundResult?.symbol === result.symbol
                    && selectedFundResult?.provider === result.provider;
                  return (
                    <button
                      type="button"
                      key={`${result.provider || "YAHOO"}:${result.symbol}`}
                      onClick={() => setSelectedFundResult(result)}
                      className={`w-full rounded-md border p-3 text-left transition-colors ${
                        selected ? "border-primary bg-primary/5" : "hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium">{result.name}</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {result.symbol} · {result.exchange || (result.provider === "FT_FUNDS" ? "FT Funds" : "Yahoo")}
                            {result.isin ? ` · ISIN ${result.isin}` : ""}
                          </p>
                        </div>
                        <Badge variant={selected ? "default" : "outline"}>{result.currency}</Badge>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : fundSearchMutation.isPending ? (
              <p className="py-5 text-center text-sm text-muted-foreground">
                Looking for matching public share classes…
              </p>
            ) : fundSearchMutation.isSuccess ? (
              <p className="py-5 text-center text-sm text-muted-foreground">
                No exact public match was found. Keep the statement value unless you can provide the ISIN or full share-class name.
              </p>
            ) : (
              <p className="py-5 text-center text-sm text-muted-foreground">
                Public results will appear here. Select only the class shown on your statement.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFundToMap(null)}>Keep statement value</Button>
            <Button
              disabled={!fundToMap || !selectedFundResult || saveFundMappingMutation.isPending}
              onClick={() => saveFundMappingMutation.mutate({ holding: fundToMap, result: selectedFundResult })}
              data-testid="button-confirm-lrs-fund-mapping"
            >
              {saveFundMappingMutation.isPending ? "Verifying…" : "Use selected share class"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {foreignSummary && foreignSummary.totalValueInr > 0 && (
        <div className="grid grid-cols-3 gap-4" data-testid="foreign-summary-banner">
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Total Value (INR)</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-total-value" data-private><AmountWithTooltip value={foreignSummary.totalValueInr} display={fmtCr(foreignSummary.totalValueInr)} /></p>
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

      {(lrsListedCandidates.length > 0 || automaticallyResolvedListed.length > 0) && (
        <Card data-testid="card-lrs-listed-pricing">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">Listed security daily prices</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  Public issuer identities are researched automatically. Only genuinely uncertain Nasdaq, NYSE, or SGX listings appear below.
                </p>
              </div>
              <Badge variant="outline">
                {automaticallyResolvedListed.length} identified automatically
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {lrsListedCandidates.map((holding: any) => (
              <div key={holding.id} className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{holding.name}</p>
                  {holding.listedPriceMapping ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {holding.listedPriceMapping.symbol} · {holding.listedPriceMapping.exchange} · {holding.listedPriceMapping.nativeCurrency}
                      {holding.priceDate ? ` · close ${formatAssetDate(holding.priceDate)}` : ""}
                      {!holding.livePriced ? holding.priceStale ? " · stale evidence, statement fallback" : " · FX/price unavailable, statement fallback" : ""}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                      {holding.pricingClassificationReason || "Exact listing still needs review"}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant={holding.livePriced ? "secondary" : "outline"}>
                    {holding.livePriced ? "Daily price active" : holding.listedPriceMapping ? "Price unavailable" : "Genuine ambiguity"}
                  </Badge>
                  <Button size="sm" variant="outline" onClick={() => openListedMapping(holding)}>
                    {holding.listedPriceMapping ? "Review mapping" : "Review researched matches"}
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {(lrsFundCandidates.length > 0 || automaticallyResolvedFunds.length > 0) && (
        <Card data-testid="card-lrs-fund-pricing">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">International fund daily prices</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  Public fund sources are searched automatically when opened. Only exact share-class uncertainty remains for review.
                </p>
              </div>
              <Badge variant="outline">
                {automaticallyResolvedFunds.length} identified automatically · {lrsFundCandidates.length} need review
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {lrsFundCandidates.map((holding: any) => (
              <div key={holding.id} className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{holding.name}</p>
                  {holding.fundPriceMapping ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {holding.fundPriceMapping.symbol} · {holding.fundPriceMapping.nativeCurrency}
                      {holding.priceDate ? ` · price ${formatAssetDate(holding.priceDate)}` : ""}
                      {!holding.livePriced ? holding.priceStale ? " · stale price, statement fallback" : " · statement fallback" : ""}
                    </p>
                  ) : (
                    <>
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                        Exact currency/share class still needs confirmation; statement value is preserved
                      </p>
                      {holding.fundResearch?.message && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Public research: {holding.fundResearch.message}
                        </p>
                      )}
                    </>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant={holding.livePriced ? "secondary" : "outline"}>
                    {holding.livePriced ? "Daily price active" : holding.fundPriceMapping ? "Price unavailable" : "Needs mapping"}
                  </Badge>
                  <Button size="sm" variant="outline" onClick={() => openFundMapping(holding)}>
                    {holding.fundPriceMapping ? "Review mapping" : "Map fund"}
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {lrsExcludedPricing.length > 0 && (
        <Card data-testid="card-lrs-pricing-exclusions">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">Not sent for exchange pricing</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  These balances remain in the portfolio at statement value, but are not ordinary exchange-priced shares or public fund classes.
                </p>
              </div>
              <Badge variant="outline">{lrsExcludedPricing.length} excluded</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {pricingExclusionGroups.map((group) => (
              <div key={group.reason} className="rounded-md border px-3 py-2">
                <p className="text-sm font-medium">{group.reason}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {group.names.slice(0, 3).join(" · ")}
                  {group.names.length > 3 ? ` · and ${group.names.length - 3} more` : ""}
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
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
            ) : (
              <ChevronHoldingsTable rows={chevronRows} testIdPrefix="lrs" editEndpoint={(id) => `/api/holding-corrections/equity_holding/${id}`} editMethod="POST" correctionFamily="equity_holding" editNotice="The imported statement remains unchanged. This creates an audited correction overlay for the holding." editSaveLabel="Record correction" editFields={[{ key: "name", apiKey: "companyName" }, { key: "quantity", apiKey: "quantity" }, { key: "purchaseValue", apiKey: "purchaseValue" }, { key: "currentValue", apiKey: "currentValue" }, { key: "purchaseDate", apiKey: "purchaseDate", label: "Purchase Date" }]} />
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
          <span className="text-[11px] text-muted-foreground">Use source correction</span>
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
              {summary?.totalValue ? (
                <AmountWithTooltip
                  value={summary.totalValue}
                  currency={portfolio.currency}
                  display={formatVal(summary.totalValue)}
                />
              ) : "--"}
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
            <span className="ml-auto">as of {formatAssetDate(summary.latestSnapshot.asOfDate)}</span>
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
