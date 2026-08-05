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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Plus, Building2, ArrowRight, Trash2, Upload, Camera, CheckCircle, Users, ChevronDown, ChevronRight, AlertTriangle, FileSpreadsheet, Layers, List, LayoutGrid } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export default function MutualFunds() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const globalEntityFilter = useEntityFilter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [newFund, setNewFund] = useState({
    name: "",
    manager: "",
    description: "",
    market: "India",
    currency: "INR",
    entityId: "",
  });

  const [uploading, setUploading] = useState(false);
  const [bulkPreview, setBulkPreview] = useState<any>(null);
  const [showBulkPreview, setShowBulkPreview] = useState(false);
  const [expandedEntities, setExpandedEntities] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [importSource, setImportSource] = useState<string>("MF Import");

  const { data: allPortfolios, isLoading } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const mfPortfoliosRaw = (allPortfolios || []).filter((p: any) =>
    p.type === "MUTUAL_FUND" && (globalEntityFilter.matchesId(p.entityId) || globalEntityFilter.matchesName(p.entityName)));
  // Deduplicate by name — when the same portfolio name exists across shared-group users,
  // keep only the most recently created one (array is ordered by createdAt ASC, so last wins)
  const mfPortfolios = Object.values(
    mfPortfoliosRaw.reduce((acc: Record<string, any>, p: any) => {
      acc[p.name] = p;
      return acc;
    }, {})
  );

  // ── List view state (mirrors the LRS page) ─────────────────────────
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

  const { data: mfConsolidated, isLoading: holdingsLoading } = useQuery({
    queryKey: ["mf-consolidated"],
    queryFn: () => api.getMfConsolidated(),
    staleTime: 60000,
  });

  const localFilter = useMemo(
    () => resolveEntitySelection(localScope, entities || [], fgGroups, fg?.members || []),
    [localScope, entities, fgGroups, fg],
  );

  const filteredHoldings = useMemo(() => {
    return (mfConsolidated?.holdings || []).filter((h: any) =>
      (globalEntityFilter.matchesId(h.entityId) || globalEntityFilter.matchesName(h.entityName)) &&
      (localFilter.matchesId(h.entityId) || localFilter.matchesName(h.entityName)));
  }, [mfConsolidated, globalEntityFilter, localFilter]);

  // Chevron view: group by portfolio (section), with per-group subtotals.
  const { groups: holdingGroups, grand } = useMemo(() => {
    const byPortfolio = new Map<string, any>();
    for (const h of filteredHoldings) {
      let g = byPortfolio.get(h.portfolioId);
      if (!g) {
        g = {
          portfolioId: h.portfolioId,
          label: h.portfolioName || "Unassigned",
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

  const fmtInr = (val: number) => {
    if (Math.abs(val) >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (Math.abs(val) >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return `₹${Math.round(val).toLocaleString("en-IN")}`;
  };

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPortfolio({ ...data, type: "MUTUAL_FUND" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] });
      setShowCreate(false);
      setNewFund({ name: "", manager: "", description: "", market: "India", currency: "INR", entityId: "" });
      toast({ title: "Mutual fund portfolio created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePortfolio(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] });
      toast({ title: "Mutual fund portfolio deleted" });
    },
  });

  const markDefaultExclusions = (result: any) => {
    if (result?.entityGroups) {
      for (const key of Object.keys(result.entityGroups)) {
        result.entityGroups[key] = (result.entityGroups[key] || []).map((h: any) => ({
          ...h,
          excluded: !!h.likelyStock,
        }));
      }
    }
    return result;
  };

  const handleScreenshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const allFiles = Array.from(files);
    setUploading(true);
    try {
      const result = markDefaultExclusions(await api.bulkMfImport(allFiles));
      setBulkPreview(result);
      setShowBulkPreview(true);
      setImportSource("MF Screenshot Import");
      const allKeys = new Set<string>(Object.keys(result.entityGroups || {}));
      setExpandedEntities(allKeys);
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message || "Could not parse screenshots", variant: "destructive" });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const result = markDefaultExclusions(await api.bulkMfImportExcel(files[0]));
      setBulkPreview(result);
      setShowBulkPreview(true);
      setImportSource("MF Excel Import");
      const allKeys = new Set<string>(Object.keys(result.entityGroups || {}));
      setExpandedEntities(allKeys);
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message || "Could not parse file", variant: "destructive" });
    } finally {
      setUploading(false);
      if (excelInputRef.current) excelInputRef.current.value = "";
    }
  };

  const handleBulkConfirm = async () => {
    if (!bulkPreview) return;
    setConfirming(true);
    try {
      const cleanedGroups: Record<string, any[]> = {};
      let savedCount = 0;
      for (const [key, hs] of Object.entries(bulkPreview.entityGroups || {})) {
        const active = (hs as any[]).filter((h) => !h.excluded);
        if (active.length > 0) {
          cleanedGroups[key] = active;
          savedCount += active.length;
        }
      }
      const result = await api.bulkMfConfirm({
        entityGroups: cleanedGroups,
        asOfDate: bulkPreview.asOfDate,
        sourceName: importSource,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({
        title: "Import successful",
        description: `Created ${result.totalPortfolios} portfolio(s) with ${savedCount} fund schemes`,
      });
      setShowBulkPreview(false);
      setBulkPreview(null);
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setConfirming(false);
    }
  };

  const removeHoldingFromPreview = (entityName: string, holdingIndex: number) => {
    if (!bulkPreview) return;
    const newEntityGroups = { ...bulkPreview.entityGroups };
    const entityHoldings = [...(newEntityGroups[entityName] || [])];
    entityHoldings.splice(holdingIndex, 1);

    if (entityHoldings.length === 0) {
      delete newEntityGroups[entityName];
    } else {
      newEntityGroups[entityName] = entityHoldings;
    }

    const allHoldings = Object.values(newEntityGroups).flat() as any[];
    const newTotalHoldings = allHoldings.length;
    const newParsedValue = allHoldings.reduce((sum: number, h: any) => { const v = Number(h.currentValue); return sum + (Number.isFinite(v) ? v : 0); }, 0);

    const newVerification = bulkPreview.verification ? {
      ...bulkPreview.verification,
      parsedTotalValue: newParsedValue,
      parsedTotalCount: newTotalHoldings,
      valueDifference: bulkPreview.verification.sourceTotalValue != null
        ? newParsedValue - bulkPreview.verification.sourceTotalValue : null,
      countDifference: bulkPreview.verification.sourceTotalCount != null
        ? newTotalHoldings - bulkPreview.verification.sourceTotalCount : null,
    } : null;

    setBulkPreview({
      ...bulkPreview,
      entityGroups: newEntityGroups,
      totalHoldings: newTotalHoldings,
      entityCount: Object.keys(newEntityGroups).length,
      verification: newVerification,
    });
  };

  const toggleExcludeHolding = (entityName: string, holdingIndex: number) => {
    if (!bulkPreview) return;
    const newEntityGroups = { ...bulkPreview.entityGroups };
    const entityHoldings = [...(newEntityGroups[entityName] || [])];
    if (!entityHoldings[holdingIndex]) return;
    const nextExcluded = !entityHoldings[holdingIndex].excluded;
    entityHoldings[holdingIndex] = {
      ...entityHoldings[holdingIndex],
      excluded: nextExcluded,
      // Explicit user override so the server keeps a flagged row when re-included.
      forceInclude: entityHoldings[holdingIndex].likelyStock ? !nextExcluded : undefined,
    };
    newEntityGroups[entityName] = entityHoldings;
    setBulkPreview({ ...bulkPreview, entityGroups: newEntityGroups });
  };

  const toggleEntity = (name: string) => {
    setExpandedEntities(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const formatCurrency = (val: number | null | undefined) => {
    if (val == null) return "--";
    if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return `₹${val.toLocaleString("en-IN")}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-mf-title">Mutual Funds</h1>
          <p className="text-muted-foreground text-sm mt-1">Track and analyze your mutual fund investments</p>
        </div>
        <div className="flex gap-2">
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.pdf"
            className="hidden"
            onChange={handleExcelUpload}
            data-testid="input-mf-excel-upload"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp"
            multiple
            className="hidden"
            onChange={handleScreenshotUpload}
            data-testid="input-mf-screenshot-upload"
          />
          <Button
            variant="outline"
            onClick={() => excelInputRef.current?.click()}
            disabled={uploading}
            data-testid="button-import-mf-excel"
          >
            {uploading ? (
              <>
                <div className="size-4 mr-2 border-2 border-current border-t-transparent rounded-full animate-spin" />
                Parsing...
              </>
            ) : (
              <>
                <FileSpreadsheet className="size-4 mr-2" /> Import Excel/PDF
              </>
            )}
          </Button>
          <Button
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            data-testid="button-import-mf-screenshots"
          >
            {uploading ? (
              <>
                <div className="size-4 mr-2 border-2 border-current border-t-transparent rounded-full animate-spin" />
                Parsing...
              </>
            ) : (
              <>
                <Camera className="size-4 mr-2" /> Import Screenshots
              </>
            )}
          </Button>
          <Dialog open={showCreate} onOpenChange={setShowCreate}>
            <DialogTrigger asChild>
              <Button data-testid="button-add-mf">
                <Plus className="size-4 mr-2" /> Add Fund
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Add Mutual Fund Portfolio</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 mt-4">
                <div>
                  <Label>Portfolio Name *</Label>
                  <Input
                    data-testid="input-mf-name"
                    placeholder="e.g., PPFAS Flexi Cap, Axis Small Cap"
                    value={newFund.name}
                    onChange={(e) => setNewFund({ ...newFund, name: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Investing Entity *</Label>
                  <Select value={newFund.entityId} onValueChange={(v) => setNewFund({ ...newFund, entityId: v })}>
                    <SelectTrigger data-testid="select-mf-entity">
                      <SelectValue placeholder="Select entity..." />
                    </SelectTrigger>
                    <SelectContent>
                      {(entities || []).map((e: any) => (
                        <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>AMC / Fund House</Label>
                  <Input
                    data-testid="input-mf-manager"
                    placeholder="e.g., PPFAS Asset Management, Axis AMC"
                    value={newFund.manager}
                    onChange={(e) => setNewFund({ ...newFund, manager: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Description</Label>
                  <Textarea
                    data-testid="input-mf-description"
                    placeholder="Brief description of the fund strategy"
                    value={newFund.description}
                    onChange={(e) => setNewFund({ ...newFund, description: e.target.value })}
                    rows={2}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Market</Label>
                    <Select value={newFund.market} onValueChange={(v) => setNewFund({ ...newFund, market: v })}>
                      <SelectTrigger data-testid="select-mf-market">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="India">India</SelectItem>
                        <SelectItem value="US">US</SelectItem>
                        <SelectItem value="Global">Global</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Currency</Label>
                    <Select value={newFund.currency} onValueChange={(v) => setNewFund({ ...newFund, currency: v })}>
                      <SelectTrigger data-testid="select-mf-currency">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="INR">INR</SelectItem>
                        <SelectItem value="USD">USD</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <Button
                  data-testid="button-create-mf"
                  className="w-full"
                  disabled={!newFund.name.trim() || !newFund.entityId || createMutation.isPending}
                  onClick={() => createMutation.mutate(newFund)}
                >
                  {createMutation.isPending ? "Creating..." : "Create Mutual Fund Portfolio"}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {mfPortfolios.length > 0 && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-muted-foreground" />
            <Select value={localScope} onValueChange={setLocalScope}>
              <SelectTrigger className="w-[240px]" data-testid="select-mf-scope">
                <SelectValue placeholder="View as..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Whole family — everything</SelectItem>
                {fgGroups.map((g: any) => (
                  <SelectItem key={g.id} value={`group:${g.id}`}>{g.name}</SelectItem>
                ))}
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
              data-testid="button-mf-view-list"
            >
              <List className="size-3.5" /> List
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "cards" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("cards")}
              data-testid="button-mf-view-cards"
            >
              <LayoutGrid className="size-3.5" /> Portfolios
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading portfolios...</div>
      ) : mfPortfolios.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Building2 className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No mutual fund portfolios yet</h3>
            <p className="text-muted-foreground text-sm text-center max-w-md mb-4">
              Add your mutual fund holdings to track them alongside your other investments.
              You can import holdings from screenshots or add them manually.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => excelInputRef.current?.click()} disabled={uploading} data-testid="button-import-mf-excel-empty">
                <FileSpreadsheet className="size-4 mr-2" /> Import Excel/PDF
              </Button>
              <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={uploading} data-testid="button-import-mf-empty">
                <Camera className="size-4 mr-2" /> Import Screenshots
              </Button>
              <Button data-testid="button-add-mf-empty" onClick={() => setShowCreate(true)}>
                <Plus className="size-4 mr-2" /> Add Manually
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : viewMode === "cards" ? (
        <>
          {mfPortfolios.length > 1 && (
            <ConsolidatedMFCard />
          )}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {mfPortfolios.map((mf: any) => (
              <MFCard key={mf.id} fund={mf} onDelete={() => setConfirmDeleteId(mf.id)} />
            ))}
          </div>
        </>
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
                            data-testid={`row-mf-group-${g.portfolioId}`}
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
                              {fmtInr(g.invested)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private>
                              {fmtInr(g.current)}
                            </td>
                            <td className={`px-3 py-2.5 text-right font-mono text-xs font-semibold whitespace-nowrap ${g.gain >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-private>
                              {fmtInr(g.gain)}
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
                              data-testid={`row-mf-holding-${h.id}`}
                              onClick={() => { if (h.portfolioId) window.location.href = `/mutual-funds/${h.portfolioId}`; }}
                            >
                              <td className="px-3 py-2 pl-9">
                                <div className="font-medium leading-tight max-w-[340px]">{h.companyName}</div>
                                {h.entityName && h.entityName !== "Unknown" && (
                                  <div className="text-[11px] text-muted-foreground lowercase mt-0.5">{h.entityName.toLowerCase()}</div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right">
                                {h.irr != null ? (
                                  <span className={`font-mono text-xs tabular-nums ${h.irr >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-testid={`text-mf-irr-${h.id}`}>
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
                                {h.purchaseValue != null ? fmtInr(h.purchaseValue) : "—"}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private data-testid={`text-mf-value-${h.id}`}>
                                {h.currentValue != null ? fmtInr(h.currentValue) : "—"}
                              </td>
                              <td className={`px-3 py-2 text-right font-mono text-xs whitespace-nowrap ${((h.gainValue ?? 0) >= 0) ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-private>
                                {h.gainValue != null ? fmtInr(h.gainValue) : "—"}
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
                        {fmtInr(grand.invested)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs font-bold whitespace-nowrap" data-private data-testid="text-mf-list-total">
                        {fmtInr(grand.current)}
                      </td>
                      <td className={`px-3 py-2.5 text-right font-mono text-xs font-bold whitespace-nowrap ${grand.gain >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-private>
                        {fmtInr(grand.gain)}
                      </td>
                      <td className={`px-3 py-2.5 text-right font-mono text-xs font-bold tabular-nums ${grand.invested > 0 && grand.current >= grand.invested ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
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
        title="Are you sure you want to delete this fund portfolio?"
        description="This will permanently remove this mutual fund portfolio and all its snapshots and holdings. This action cannot be undone."
        confirmLabel="Delete Portfolio"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />

      <Dialog open={showBulkPreview} onOpenChange={(open) => { if (!open) { setShowBulkPreview(false); setBulkPreview(null); } }}>
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="size-5" />
              Mutual Fund Import Preview
            </DialogTitle>
          </DialogHeader>

          {bulkPreview && (
            <div className="space-y-4">
              {bulkPreview.verification && (() => {
                const activeAll = (Object.values(bulkPreview.entityGroups || {}).flat() as any[]).filter((h: any) => !h.excluded);
                const effParsedValue = activeAll.reduce((s: number, h: any) => { const v = Number(h.currentValue); return s + (Number.isFinite(v) ? v : 0); }, 0);
                const effParsedCount = activeAll.length;
                const src = bulkPreview.verification;
                const verification = {
                  ...src,
                  parsedTotalValue: effParsedValue,
                  parsedTotalCount: effParsedCount,
                  valueDifference: src.sourceTotalValue != null ? effParsedValue - src.sourceTotalValue : null,
                  countDifference: src.sourceTotalCount != null ? effParsedCount - src.sourceTotalCount : null,
                };
                return (
                <Card className="border-2" data-testid="card-verification">
                  <CardContent className="pt-4 pb-3">
                    <div className="flex items-center gap-2 mb-3">
                      <CheckCircle className="size-4 text-blue-500" />
                      <h3 className="font-semibold text-sm">Cross-Verification</h3>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                      <div className="bg-muted/50 rounded-lg p-2.5">
                        <p className="text-muted-foreground uppercase tracking-wider text-[10px]">Source Total</p>
                        <p className="font-bold text-sm mt-0.5" data-testid="text-source-total">
                          {verification.sourceTotalValue != null
                            ? formatCurrency(verification.sourceTotalValue)
                            : "Not detected"}
                        </p>
                      </div>
                      <div className="bg-muted/50 rounded-lg p-2.5">
                        <p className="text-muted-foreground uppercase tracking-wider text-[10px]">Parsed Total</p>
                        <p className="font-bold text-sm mt-0.5" data-testid="text-parsed-total">
                          {formatCurrency(verification.parsedTotalValue)}
                        </p>
                      </div>
                      <div className="bg-muted/50 rounded-lg p-2.5">
                        <p className="text-muted-foreground uppercase tracking-wider text-[10px]">Source Count</p>
                        <p className="font-bold text-sm mt-0.5" data-testid="text-source-count">
                          {verification.sourceTotalCount ?? "Not detected"}
                        </p>
                      </div>
                      <div className="bg-muted/50 rounded-lg p-2.5">
                        <p className="text-muted-foreground uppercase tracking-wider text-[10px]">Parsed Count</p>
                        <p className="font-bold text-sm mt-0.5" data-testid="text-parsed-count">
                          {verification.parsedTotalCount}
                        </p>
                      </div>
                    </div>

                    {(() => {
                      const v = verification;
                      const hasSourceValue = v.sourceTotalValue != null && v.sourceTotalValue > 0;
                      const hasSourceCount = v.sourceTotalCount != null && v.sourceTotalCount > 0;
                      const valuePctDiff = hasSourceValue ? Math.abs(v.valueDifference!) / v.sourceTotalValue! : 0;
                      const hasValueIssue = hasSourceValue && Math.abs(v.valueDifference!) > 1000;
                      const hasCountIssue = hasSourceCount && v.countDifference !== 0;
                      const allGood = hasSourceValue && hasSourceCount && !hasValueIssue && !hasCountIssue;

                      if (!hasSourceValue && !hasSourceCount) {
                        return (
                          <div className="mt-3 flex items-center gap-2 text-xs px-2 py-1.5 rounded bg-muted text-muted-foreground">
                            <AlertTriangle className="size-3.5 shrink-0" />
                            <span>Source totals could not be detected from screenshots. Please verify the data manually before confirming.</span>
                          </div>
                        );
                      }

                      return (
                        <div className="mt-3 space-y-1">
                          {hasValueIssue && (
                            <div className={`flex items-center gap-2 text-xs px-2 py-1.5 rounded ${
                              valuePctDiff > 0.05
                                ? "bg-red-500/10 text-red-600 dark:text-red-400"
                                : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                            }`}>
                              <AlertTriangle className="size-3.5 shrink-0" />
                              <span>
                                Value difference: {v.valueDifference! > 0 ? "+" : ""}
                                {formatCurrency(Math.abs(v.valueDifference!))}
                                {" "}({(valuePctDiff * 100).toFixed(2)}%)
                                {valuePctDiff > 0.05
                                  ? " — significant discrepancy, please review individual holdings below"
                                  : " — minor, likely rounding"}
                              </span>
                            </div>
                          )}
                          {hasCountIssue && (
                            <div className="flex items-center gap-2 text-xs px-2 py-1.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400">
                              <AlertTriangle className="size-3.5 shrink-0" />
                              <span>
                                Count difference: {v.countDifference! > 0 ? "+" : ""}
                                {v.countDifference} schemes
                                {v.countDifference! < 0
                                  ? " — some holdings may not have been captured"
                                  : " — some extra entries may have been parsed"}
                              </span>
                            </div>
                          )}
                          {allGood && (
                            <div className="flex items-center gap-2 text-xs px-2 py-1.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-700 font-semibold">
                              <CheckCircle className="size-3.5 shrink-0" />
                              <span>Verification passed — totals and count match the source</span>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </CardContent>
                </Card>
                );
              })()}

              <div className="flex items-center gap-4 text-sm">
                <Badge variant="outline" className="gap-1">
                  <Users className="size-3" />
                  {bulkPreview.entityCount} {bulkPreview.entityCount === 1 ? "entity" : "entities"}
                </Badge>
                <Badge variant="outline">
                  {(Object.values(bulkPreview.entityGroups || {}).flat() as any[]).filter((h: any) => !h.excluded).length} fund schemes
                </Badge>
                {bulkPreview.asOfDate && (
                  <Badge variant="secondary">As of {bulkPreview.asOfDate}</Badge>
                )}
              </div>

              {bulkPreview.errors && bulkPreview.errors.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 text-sm text-amber-700 dark:text-amber-400">
                  {bulkPreview.errors.join(", ")}
                </div>
              )}

              {(() => {
                const allHoldings = Object.values(bulkPreview.entityGroups || {}).flat() as any[];
                const flagged = allHoldings.filter((h) => h.likelyStock);
                const excludedFlagged = flagged.filter((h) => h.excluded);
                if (flagged.length === 0) return null;
                return (
                  <div
                    className="bg-red-500/10 border border-red-500/30 rounded-lg p-3 text-sm text-red-700 dark:text-red-400 space-y-1"
                    data-testid="banner-likely-stocks"
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="size-4 shrink-0" />
                      <span>
                        {flagged.length} row{flagged.length === 1 ? "" : "s"} look like direct equity stocks, not mutual funds
                        {excludedFlagged.length > 0 ? ` — ${excludedFlagged.length} excluded by default` : ""}
                      </span>
                    </div>
                    <p className="text-xs text-red-700/80 dark:text-red-400/80">
                      These are marked in red below and won't be imported into the fund portfolio. If any is genuinely a fund, click "Include" on that row to add it back.
                    </p>
                  </div>
                );
              })()}

              <p className="text-sm text-muted-foreground">
                A separate mutual fund portfolio will be created for each entity below. Review the extracted data and confirm to import.
              </p>

              <div className="space-y-3">
                {Object.entries(bulkPreview.entityGroups || {}).map(([entityName, holdings]: [string, any]) => {
                  const isExpanded = expandedEntities.has(entityName);
                  const activeHoldings = (holdings as any[]).filter((h: any) => !h.excluded);
                  const totalValue = activeHoldings.reduce((sum: number, h: any) => { const v = Number(h.currentValue); return sum + (Number.isFinite(v) ? v : 0); }, 0);
                  const totalPurchase = activeHoldings.reduce((sum: number, h: any) => { const v = Number(h.purchaseValue); return sum + (Number.isFinite(v) ? v : 0); }, 0);
                  const totalGain = totalValue - totalPurchase;
                  const gainPct = totalPurchase > 0 ? ((totalGain / totalPurchase) * 100) : 0;

                  return (
                    <Card key={entityName} className="overflow-hidden">
                      <div
                        className="flex items-center justify-between p-4 cursor-pointer hover:bg-muted/30 transition-colors"
                        onClick={() => toggleEntity(entityName)}
                        data-testid={`toggle-entity-${entityName}`}
                      >
                        <div className="flex items-center gap-3">
                          {isExpanded ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
                          <div>
                            <h3 className="font-semibold text-sm">{entityName}</h3>
                            <p className="text-xs text-muted-foreground">
                              {activeHoldings.length} schemes
                              {activeHoldings.length !== (holdings as any[]).length
                                ? ` · ${(holdings as any[]).length - activeHoldings.length} excluded`
                                : ""}
                            </p>
                          </div>
                        </div>
                        <div className="text-right" data-private>
                          <p className="font-semibold text-sm">{formatCurrency(totalValue)}</p>
                          <p className={`text-xs ${totalGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                            {totalGain >= 0 ? "+" : ""}{formatCurrency(totalGain)} ({gainPct.toFixed(2)}%)
                          </p>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t">
                          <div className="overflow-auto max-h-[calc(100vh-280px)]">
                            <Table>
                              <TableHeader>
                                <TableRow className="text-xs">
                                  <TableHead className="w-8"></TableHead>
                                  <TableHead className="min-w-[220px]">Scheme</TableHead>
                                  <TableHead className="text-right">Qty</TableHead>
                                  <TableHead className="text-right">Avg Cost</TableHead>
                                  <TableHead className="text-right">NAV</TableHead>
                                  <TableHead className="text-right">Purchase</TableHead>
                                  <TableHead className="text-right">Value</TableHead>
                                  <TableHead className="text-right">Gain/Loss</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody data-private>
                                {(holdings as any[]).map((h: any, i: number) => (
                                  <TableRow
                                    key={i}
                                    className={`text-xs group ${h.excluded ? "opacity-50 bg-red-500/5" : ""}`}
                                    data-testid={`row-preview-holding-${i}`}
                                  >
                                    <TableCell className="p-1">
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="size-6 opacity-30 group-hover:opacity-100 transition-opacity"
                                        onClick={() => removeHoldingFromPreview(entityName, i)}
                                        data-testid={`button-remove-holding-${i}`}
                                      >
                                        <Trash2 className="size-3 text-destructive" />
                                      </Button>
                                    </TableCell>
                                    <TableCell className="font-medium max-w-[260px]">
                                      <div className={`truncate ${h.excluded ? "line-through" : ""}`} title={h.companyName}>
                                        {h.companyName}
                                      </div>
                                      {h.likelyStock && (
                                        <div className="flex items-center gap-2 mt-1">
                                          <Badge
                                            variant="outline"
                                            className="gap-1 border-red-500/40 text-red-600 dark:text-red-400 text-[10px] py-0"
                                          >
                                            <AlertTriangle className="size-2.5" />
                                            Likely stock
                                          </Badge>
                                          <button
                                            type="button"
                                            className="text-[10px] underline text-muted-foreground hover:text-foreground"
                                            onClick={() => toggleExcludeHolding(entityName, i)}
                                            data-testid={`button-toggle-exclude-${i}`}
                                          >
                                            {h.excluded ? "Include" : "Exclude"}
                                          </button>
                                        </div>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      {h.quantity != null ? Number(h.quantity).toFixed(h.quantity % 1 ? 3 : 0) : "--"}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      {h.avgCost != null ? `₹${Number(h.avgCost).toFixed(2)}` : "--"}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      {h.marketPrice != null ? `₹${Number(h.marketPrice).toFixed(2)}` : "--"}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      {formatCurrency(h.purchaseValue)}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      {formatCurrency(h.currentValue)}
                                    </TableCell>
                                    <TableCell className={`text-right font-mono ${(h.gainPct || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                                      {h.gainPct != null ? `${h.gainPct >= 0 ? "+" : ""}${Number(h.gainPct).toFixed(2)}%` : "--"}
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => { setShowBulkPreview(false); setBulkPreview(null); }}>
              Cancel
            </Button>
            <Button onClick={handleBulkConfirm} disabled={confirming} data-testid="button-confirm-mf-import">
              {confirming ? (
                <>
                  <div className="size-4 mr-2 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  Importing...
                </>
              ) : (
                <>
                  <CheckCircle className="size-4 mr-2" />
                  Confirm Import ({(Object.values(bulkPreview?.entityGroups || {}).flat() as any[]).filter((h: any) => !h.excluded).length} schemes)
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MFCard({ fund, onDelete }: { fund: any; onDelete: () => void }) {
  const { data: summary } = useQuery({
    queryKey: ["/api/portfolios", fund.id, "summary"],
    queryFn: () => api.getPortfolioSummary(fund.id),
    staleTime: 60000,
  });

  const formatCurrency = (val: number) => {
    if (val >= 1e7) return `${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `${(val / 1e5).toFixed(2)} L`;
    return val.toLocaleString("en-IN");
  };

  return (
    <Card className="group hover:border-primary/30 transition-colors" data-testid={`card-mf-${fund.id}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <div className="size-9 rounded-lg bg-amber-500/10 flex items-center justify-center">
              <Building2 className="size-4 text-amber-500" />
            </div>
            <div>
              <CardTitle className="text-base">{fund.name}</CardTitle>
              {fund.entityName && <p className="text-xs text-muted-foreground">{fund.entityName}</p>}
              {fund.manager && <p className="text-[10px] text-muted-foreground/70">{fund.manager}</p>}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 opacity-0 group-hover:opacity-100 transition-opacity"
            onClick={(e) => { e.preventDefault(); onDelete(); }}
            data-testid={`button-delete-mf-${fund.id}`}
          >
            <Trash2 className="size-3.5 text-destructive" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {fund.description && (
          <p className="text-xs text-muted-foreground line-clamp-2">{fund.description}</p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Value</p>
            <p className="text-sm font-semibold" data-testid={`text-mf-value-${fund.id}`} data-private>
              {summary?.totalValue ? `₹${formatCurrency(summary.totalValue)}` : "--"}
            </p>
          </div>
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Schemes</p>
            <p className="text-sm font-semibold" data-testid={`text-mf-schemes-${fund.id}`}>
              {summary?.uniqueCompanies || 0}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="bg-muted px-1.5 py-0.5 rounded">{fund.market || "India"}</span>
          <span className="bg-muted px-1.5 py-0.5 rounded">{fund.currency || "INR"}</span>
          {summary?.latestSnapshot && (
            <span className="ml-auto">as of {summary.latestSnapshot.asOfDate}</span>
          )}
        </div>

        <Link href={`/mutual-funds/${fund.id}`}>
          <Button variant="outline" size="sm" className="w-full mt-2" data-testid={`button-view-mf-${fund.id}`}>
            View Portfolio <ArrowRight className="size-3.5 ml-2" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}

function ConsolidatedMFCard() {
  const { data: consolidated } = useQuery({
    queryKey: ["mf-consolidated"],
    queryFn: () => api.getMfConsolidated(),
    staleTime: 60000,
  });

  const formatCurrency = (val: number) => {
    if (val >= 1e7) return `${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `${(val / 1e5).toFixed(2)} L`;
    return val.toLocaleString("en-IN");
  };

  if (!consolidated || consolidated.totalSchemes === 0) return null;

  return (
    <Card className="mb-4 border-primary/20 bg-gradient-to-r from-primary/5 to-transparent" data-testid="card-mf-consolidated">
      <CardContent className="p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center">
              <Layers className="size-5 text-primary" />
            </div>
            <div>
              <h3 className="font-semibold text-base">All Mutual Funds — Consolidated</h3>
              <p className="text-xs text-muted-foreground">
                {consolidated.portfolioCount} portfolios · {consolidated.totalSchemes} schemes · as of {consolidated.asOfDate}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-6">
            <div className="text-right">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Total Value</p>
              <p className="text-lg font-bold" data-private>₹{formatCurrency(consolidated.totalValue)}</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Entities</p>
              <p className="text-lg font-bold">{Object.keys(consolidated.entityBreakdown || {}).length}</p>
            </div>
            <Link href="/mutual-funds/consolidated">
              <Button size="sm" data-testid="button-view-consolidated-mf">
                View All <ArrowRight className="size-3.5 ml-2" />
              </Button>
            </Link>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
