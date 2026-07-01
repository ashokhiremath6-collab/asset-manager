import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Plus, Briefcase, ArrowRight, Trash2, Search, ChevronUp, ChevronDown, IndianRupee, Pencil,
  Upload, Loader2,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";

// ─── Types ────────────────────────────────────────────────────────────────────
interface PmsItem {
  id: string;
  name: string;
  manager: string | null;
  description: string | null;
  currency: string;
  market: string;
  entityId: string | null;
  entityName: string | null;
  latestValue: number;
  holdingsCount: number;
  asOfDate: string | null;
}

type SortKey = "name" | "entityName" | "manager" | "latestValue" | "holdingsCount" | "asOfDate";

// ─── Helpers ──────────────────────────────────────────────────────────────────
function fmtValue(val: number, currency = "INR") {
  if (!val) return "—";
  const sym = currency === "INR" ? "₹" : currency === "USD" ? "$" : currency === "EUR" ? "€" : "";
  if (val >= 1e7) return `${sym}${(val / 1e7).toFixed(2)} Cr`;
  if (val >= 1e5) return `${sym}${(val / 1e5).toFixed(2)} L`;
  return `${sym}${val.toLocaleString("en-IN")}`;
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function PMS() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Filters
  const [entityFilter, setEntityFilter] = useState<string>("all");
  const [fundSearch, setFundSearch] = useState("");

  // Sort
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  // Delete confirm
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Edit entity dialog
  const [editEntityPms, setEditEntityPms] = useState<PmsItem | null>(null);
  const [editEntityId, setEditEntityId] = useState<string>("");

  // Add PMS dialog
  const [showCreate, setShowCreate] = useState(false);
  const [newPms, setNewPms] = useState({
    name: "", manager: "", description: "", market: "India", currency: "INR", entityId: "",
  });

  // Import PMS dialog
  const [showImport, setShowImport] = useState(false);
  const [importEntityId, setImportEntityId] = useState("");
  const [importName, setImportName] = useState("");
  const [importManager, setImportManager] = useState("");
  const [importMarket, setImportMarket] = useState("India");
  const [importCurrency, setImportCurrency] = useState("INR");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPassword, setImportPassword] = useState("");
  const [importPreview, setImportPreview] = useState<any>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);

  const resetImport = () => {
    setImportEntityId(""); setImportName(""); setImportManager("");
    setImportMarket("India"); setImportCurrency("INR");
    setImportFile(null); setImportPassword(""); setImportPreview(null);
    setParsing(false); setImporting(false);
  };

  const handleParse = async () => {
    if (!importFile) return;
    setParsing(true);
    try {
      const result = await api.uploadSnapshot(importFile, importPassword || undefined);
      setImportPreview(result);
      if (!importName.trim()) setImportName(importFile.name.replace(/\.[^.]+$/, ""));
    } catch (err: any) {
      if (err.code === "PASSWORD_REQUIRED") {
        toast({ title: "Password required", description: "This PDF is protected. Enter its password and parse again.", variant: "destructive" });
      } else {
        toast({ title: "Could not read file", description: err.message || "Parse failed", variant: "destructive" });
      }
    } finally {
      setParsing(false);
    }
  };

  const handleImport = async () => {
    if (!importPreview || !importEntityId || !(importPreview.totalHoldings > 0)) return;
    setImporting(true);
    let createdId: string | null = null;
    try {
      const portfolio = await api.createPortfolio({
        name: importName.trim() || "Imported PMS",
        manager: importManager.trim() || null,
        market: importMarket,
        currency: importCurrency,
        entityId: importEntityId,
        type: "PMS",
      });
      createdId = portfolio.id;
      await api.confirmSnapshot({
        holdings: importPreview.preview,
        asOfDate: importPreview.asOfDate,
        sourceName: importFile?.name || "PMS Import",
        portfolioId: portfolio.id,
      });
      queryClient.invalidateQueries({ queryKey: ["pms-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "PMS imported", description: `${importPreview.totalHoldings} holdings added` });
      const newId = portfolio.id;
      setShowImport(false);
      resetImport();
      window.location.href = `/pms/${newId}`;
    } catch (err: any) {
      // Confirm failed after the portfolio was created — clean up the orphaned empty portfolio.
      if (createdId) {
        try {
          await api.deletePortfolio(createdId);
        } catch { /* best-effort cleanup */ }
        queryClient.invalidateQueries({ queryKey: ["pms-list"] });
        queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      }
      toast({ title: "Import failed", description: err.message || "Could not import", variant: "destructive" });
      setImporting(false);
    }
  };

  // Data
  const { data: pmsList, isLoading } = useQuery<PmsItem[]>({
    queryKey: ["pms-list"],
    queryFn: () => fetch("/api/portfolios/pms-list").then(r => r.json()),
    staleTime: 60000,
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  // Summary stats
  const totalValue = (pmsList || []).reduce((s, p) => s + p.latestValue, 0);
  const totalStocks = (pmsList || []).reduce((s, p) => s + p.holdingsCount, 0);

  // Unique entities for filter pills
  const entityOptions = useMemo(() => {
    const names = [...new Set((pmsList || []).map(p => p.entityName).filter(Boolean))] as string[];
    return names.sort();
  }, [pmsList]);

  // Unique fund/manager names for fund filter
  const fundOptions = useMemo(() => {
    const names = [...new Set((pmsList || []).map(p => p.manager).filter(Boolean))] as string[];
    return names.sort();
  }, [pmsList]);

  // Filter + sort
  const filtered = useMemo(() => {
    let rows = pmsList || [];
    if (entityFilter !== "all") rows = rows.filter(p => p.entityName === entityFilter);
    if (fundSearch.trim()) {
      const q = fundSearch.trim().toLowerCase();
      rows = rows.filter(p =>
        p.name.toLowerCase().includes(q) ||
        (p.manager || "").toLowerCase().includes(q)
      );
    }
    return [...rows].sort((a, b) => {
      let av: any = a[sortKey];
      let bv: any = b[sortKey];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "string") av = av.toLowerCase();
      if (typeof bv === "string") bv = bv.toLowerCase();
      return sortDir === "asc" ? (av < bv ? -1 : av > bv ? 1 : 0) : (av > bv ? -1 : av < bv ? 1 : 0);
    });
  }, [pmsList, entityFilter, fundSearch, sortKey, sortDir]);

  const handleSort = (k: SortKey) => {
    if (k === sortKey) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(k); setSortDir("asc"); }
  };

  // Mutations
  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPortfolio({ ...data, type: "PMS" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      setShowCreate(false);
      setNewPms({ name: "", manager: "", description: "", market: "India", currency: "INR", entityId: "" });
      toast({ title: "PMS portfolio created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePortfolio(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      toast({ title: "PMS portfolio deleted" });
    },
  });

  const updateEntityMutation = useMutation({
    mutationFn: ({ id, entityId }: { id: string; entityId: string }) =>
      fetch(`/api/portfolios/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityId: entityId || null }),
      }).then(r => r.json()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      setEditEntityPms(null);
      toast({ title: "Entity updated" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const SortTh = ({ label, k, right }: { label: string; k: SortKey; right?: boolean }) => (
    <th
      className={cn(
        "px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wide cursor-pointer select-none hover:text-foreground transition-colors whitespace-nowrap",
        right ? "text-right" : "text-left"
      )}
      onClick={() => handleSort(k)}
    >
      <span className={cn("inline-flex items-center gap-0.5", right && "justify-end w-full")}>
        {label}
        {sortKey === k
          ? sortDir === "asc" ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />
          : <span className="size-3" />}
      </span>
    </th>
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="text-pms-title">
            PMS Portfolios
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            All your Portfolio Management Service investments in one view
          </p>
        </div>
        <div className="flex items-center gap-2">
        <Button variant="outline" onClick={() => setShowImport(true)} data-testid="button-import-pms">
          <Upload className="size-4 mr-2" /> Import PMS
        </Button>
        <Dialog open={showCreate} onOpenChange={setShowCreate}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-pms">
              <Plus className="size-4 mr-2" /> Add PMS
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add PMS Portfolio</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div>
                <Label>PMS Name *</Label>
                <Input
                  data-testid="input-pms-name"
                  placeholder="e.g., Marcellus CCP, Alchemy High Growth"
                  value={newPms.name}
                  onChange={e => setNewPms({ ...newPms, name: e.target.value })}
                />
              </div>
              <div>
                <Label>Investing Entity *</Label>
                <Select value={newPms.entityId} onValueChange={v => setNewPms({ ...newPms, entityId: v })}>
                  <SelectTrigger data-testid="select-pms-entity">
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
                <Label>Manager / Provider</Label>
                <Input
                  data-testid="input-pms-manager"
                  placeholder="e.g., Marcellus Investment Managers"
                  value={newPms.manager}
                  onChange={e => setNewPms({ ...newPms, manager: e.target.value })}
                />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea
                  data-testid="input-pms-description"
                  placeholder="Brief description of the PMS strategy"
                  value={newPms.description}
                  onChange={e => setNewPms({ ...newPms, description: e.target.value })}
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Market</Label>
                  <Select value={newPms.market} onValueChange={v => setNewPms({ ...newPms, market: v })}>
                    <SelectTrigger data-testid="select-pms-market"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="India">India</SelectItem>
                      <SelectItem value="US">US</SelectItem>
                      <SelectItem value="Global">Global</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Currency</Label>
                  <Select value={newPms.currency} onValueChange={v => setNewPms({ ...newPms, currency: v })}>
                    <SelectTrigger data-testid="select-pms-currency"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="INR">INR</SelectItem>
                      <SelectItem value="USD">USD</SelectItem>
                      <SelectItem value="EUR">EUR</SelectItem>
                      <SelectItem value="GBP">GBP</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button
                data-testid="button-create-pms"
                className="w-full"
                disabled={!newPms.name.trim() || !newPms.entityId || createMutation.isPending}
                onClick={() => createMutation.mutate(newPms)}
              >
                {createMutation.isPending ? "Creating..." : "Create PMS Portfolio"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      {/* Summary stats */}
      {!isLoading && (pmsList?.length ?? 0) > 0 && (
        <div className="grid grid-cols-3 gap-4" data-testid="pms-summary-banner">
          <Card className="border-border/60">
            <CardContent className="px-5 py-4">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total AUM</p>
              <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pms-total-value" data-private>
                {fmtValue(totalValue)}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">Across {pmsList?.length} portfolios</p>
            </CardContent>
          </Card>
          <Card className="border-border/60">
            <CardContent className="px-5 py-4">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Holdings</p>
              <p className="text-2xl font-bold tracking-tight mt-1.5" data-testid="text-pms-total-stocks">{totalStocks}</p>
              <p className="text-xs text-muted-foreground mt-0.5">Stock positions across all PMS</p>
            </CardContent>
          </Card>
          <Card className="border-border/60">
            <CardContent className="px-5 py-4">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Entities</p>
              <p className="text-2xl font-bold tracking-tight mt-1.5">{entityOptions.length}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{entityOptions.join(" · ") || "—"}</p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Filter bar */}
      {(pmsList?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          {/* Entity pills */}
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setEntityFilter("all")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border",
                entityFilter === "all"
                  ? "bg-primary text-primary-foreground border-primary"
                  : "border-border text-muted-foreground hover:text-foreground hover:border-border"
              )}
            >
              All Entities
            </button>
            {entityOptions.map(name => (
              <button
                key={name}
                onClick={() => setEntityFilter(entityFilter === name ? "all" : name)}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border",
                  entityFilter === name
                    ? "bg-primary text-primary-foreground border-primary"
                    : "border-border text-muted-foreground hover:text-foreground hover:border-border"
                )}
              >
                {name}
              </button>
            ))}
          </div>

          {/* Fund search */}
          <div className="relative ml-auto">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
            <Input
              placeholder="Search fund or manager…"
              value={fundSearch}
              onChange={e => setFundSearch(e.target.value)}
              className="pl-8 h-8 text-xs w-56"
            />
            {fundSearch && (
              <button
                onClick={() => setFundSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >×</button>
            )}
          </div>
        </div>
      )}

      {/* Table */}
      {isLoading ? (
        <Card>
          <CardContent className="p-0">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3 border-b border-border/40 last:border-0">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-4 w-24 ml-auto" />
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-4 w-20" />
              </div>
            ))}
          </CardContent>
        </Card>
      ) : (pmsList?.length ?? 0) === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Briefcase className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No PMS portfolios yet</h3>
            <p className="text-muted-foreground text-sm text-center max-w-md mb-4">
              Add your Portfolio Management Service holdings to track them alongside your direct equity portfolio.
            </p>
            <div className="flex items-center gap-2">
              <Button variant="outline" data-testid="button-import-pms-empty" onClick={() => setShowImport(true)}>
                <Upload className="size-4 mr-2" /> Import PMS File
              </Button>
              <Button data-testid="button-add-pms-empty" onClick={() => setShowCreate(true)}>
                <Plus className="size-4 mr-2" /> Add Your First PMS
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground text-sm">
            No portfolios match the current filters.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/60">
                    <SortTh label="Fund Name" k="name" />
                    <SortTh label="Entity" k="entityName" />
                    <SortTh label="Manager / Provider" k="manager" />
                    <SortTh label="Current Value" k="latestValue" right />
                    <SortTh label="Holdings" k="holdingsCount" right />
                    <SortTh label="As of Date" k="asOfDate" right />
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(pms => (
                    <tr
                      key={pms.id}
                      className="border-b border-border/30 last:border-0 hover:bg-muted/40 transition-colors group cursor-pointer"
                      data-testid={`row-pms-${pms.id}`}
                      onClick={() => window.location.href = `/pms/${pms.id}`}
                    >
                      {/* Fund name */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="size-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                            <Briefcase className="size-3.5 text-primary" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-sm truncate max-w-[200px]">{pms.name}</div>
                            {pms.description && (
                              <div className="text-xs text-muted-foreground truncate max-w-[200px]">{pms.description}</div>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Entity */}
                      <td className="px-4 py-3">
                        {pms.entityName
                          ? <Badge variant="outline" className="text-xs font-normal">{pms.entityName}</Badge>
                          : <Badge variant="outline" className="text-xs font-normal border-amber-500/50 text-amber-500 bg-amber-500/10">Not linked</Badge>}
                      </td>

                      {/* Manager */}
                      <td className="px-4 py-3 text-sm text-muted-foreground">
                        {pms.manager || <span className="text-muted-foreground/50">—</span>}
                      </td>

                      {/* Value */}
                      <td className="px-4 py-3 text-right" data-private>
                        <span className="font-mono font-semibold text-sm" data-testid={`text-pms-value-${pms.id}`}>
                          {fmtValue(pms.latestValue, pms.currency)}
                        </span>
                      </td>

                      {/* Holdings */}
                      <td className="px-4 py-3 text-right">
                        <span className="text-sm tabular-nums" data-testid={`text-pms-stocks-${pms.id}`}>
                          {pms.holdingsCount > 0 ? pms.holdingsCount : <span className="text-muted-foreground">—</span>}
                        </span>
                      </td>

                      {/* As of date */}
                      <td className="px-4 py-3 text-right text-xs text-muted-foreground whitespace-nowrap">
                        {pms.asOfDate || "—"}
                      </td>

                      {/* Actions */}
                      <td className="pr-3 py-3" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={e => { e.stopPropagation(); setConfirmDeleteId(pms.id); }}
                            className="p-1.5 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors opacity-0 group-hover:opacity-100"
                            data-testid={`button-delete-pms-${pms.id}`}
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                          <button
                            onClick={e => { e.stopPropagation(); setEditEntityPms(pms); setEditEntityId(pms.entityId || ""); }}
                            className="p-1.5 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors opacity-0 group-hover:opacity-100"
                            data-testid={`button-edit-entity-pms-${pms.id}`}
                            title="Change entity"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <Link href={`/pms/${pms.id}`}>
                            <button
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors whitespace-nowrap"
                              data-testid={`button-view-pms-${pms.id}`}
                              onClick={e => e.stopPropagation()}
                            >
                              View <ArrowRight className="size-3" />
                            </button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Footer */}
            <div className="px-4 py-2.5 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {filtered.length} of {pmsList?.length} portfolio{pmsList?.length !== 1 ? "s" : ""}
                {entityFilter !== "all" && ` · ${entityFilter}`}
              </span>
              {totalValue > 0 && (
                <span className="font-mono font-medium text-foreground">
                  Total: {fmtValue(
                    filtered.reduce((s, p) => s + p.latestValue, 0)
                  )}
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Import PMS Dialog */}
      <Dialog open={showImport} onOpenChange={o => { setShowImport(o); if (!o) resetImport(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Import PMS</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            <p className="text-xs text-muted-foreground">
              Upload a PMS holdings file from Asset Vantage or another source (Excel, CSV, or PDF).
              Each holding's entity is auto-detected where available — you can re-bucket entities after import.
            </p>

            <div>
              <Label>Investing Entity *</Label>
              <Select value={importEntityId} onValueChange={setImportEntityId}>
                <SelectTrigger data-testid="select-import-entity">
                  <SelectValue placeholder="Select entity..." />
                </SelectTrigger>
                <SelectContent>
                  {(entities || []).map((e: any) => (
                    <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Portfolio Name</Label>
                <Input
                  data-testid="input-import-name"
                  placeholder="e.g., All PMS Managers"
                  value={importName}
                  onChange={e => setImportName(e.target.value)}
                />
              </div>
              <div>
                <Label>Manager / Provider</Label>
                <Input
                  data-testid="input-import-manager"
                  placeholder="Optional"
                  value={importManager}
                  onChange={e => setImportManager(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Market</Label>
                <Select value={importMarket} onValueChange={setImportMarket}>
                  <SelectTrigger data-testid="select-import-market"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="India">India</SelectItem>
                    <SelectItem value="US">US</SelectItem>
                    <SelectItem value="Global">Global</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Currency</Label>
                <Select value={importCurrency} onValueChange={setImportCurrency}>
                  <SelectTrigger data-testid="select-import-currency"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="INR">INR</SelectItem>
                    <SelectItem value="USD">USD</SelectItem>
                    <SelectItem value="EUR">EUR</SelectItem>
                    <SelectItem value="GBP">GBP</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label>File (Excel, CSV, PDF)</Label>
              <Input
                type="file"
                accept=".xlsx,.xls,.csv,.pdf"
                data-testid="input-import-file"
                onChange={e => { setImportFile(e.target.files?.[0] || null); setImportPreview(null); }}
              />
            </div>

            {importFile && importFile.name.toLowerCase().endsWith(".pdf") && (
              <div>
                <Label>PDF Password (if protected)</Label>
                <Input
                  type="password"
                  data-testid="input-import-password"
                  placeholder="Leave blank if none"
                  value={importPassword}
                  onChange={e => setImportPassword(e.target.value)}
                />
              </div>
            )}

            {importPreview && (
              <div className="rounded-lg border border-border/60 bg-muted/30 p-3 space-y-2" data-testid="import-preview-summary">
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline">{importPreview.totalHoldings} holdings detected</Badge>
                  {importPreview.asOfDate && <Badge>As of: {importPreview.asOfDate}</Badge>}
                  {importPreview.errors?.length > 0 && (
                    <Badge variant="destructive">{importPreview.errors.length} warnings</Badge>
                  )}
                </div>
                <div className="max-h-40 overflow-y-auto text-xs">
                  {(importPreview.preview || []).slice(0, 20).map((h: any, i: number) => (
                    <div key={i} className="flex items-center justify-between gap-2 py-0.5 border-b border-border/30 last:border-0">
                      <span className="truncate">{h.companyName || h.name || "—"}</span>
                      <span className="text-muted-foreground shrink-0">{h.entityName || "—"}</span>
                    </div>
                  ))}
                  {(importPreview.preview?.length ?? 0) > 20 && (
                    <div className="text-muted-foreground pt-1">+{importPreview.preview.length - 20} more…</div>
                  )}
                </div>
              </div>
            )}

            <div className="flex gap-2 justify-end pt-1">
              <Button variant="outline" onClick={() => { setShowImport(false); resetImport(); }}>Cancel</Button>
              {!importPreview ? (
                <Button onClick={handleParse} disabled={!importFile || parsing} data-testid="button-parse-import">
                  {parsing ? <><Loader2 className="size-4 mr-2 animate-spin" />Reading…</> : "Parse File"}
                </Button>
              ) : (
                <Button onClick={handleImport} disabled={!importEntityId || importing || !(importPreview.totalHoldings > 0)} data-testid="button-confirm-import">
                  {importing ? <><Loader2 className="size-4 mr-2 animate-spin" />Importing…</> : `Import ${importPreview.totalHoldings} Holdings`}
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={open => { if (!open) setConfirmDeleteId(null); }}
        title="Delete this portfolio?"
        description="This will permanently remove this PMS portfolio and all its snapshots and holdings. This action cannot be undone."
        confirmLabel="Delete Portfolio"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />

      {/* Edit Entity Dialog */}
      <Dialog open={!!editEntityPms} onOpenChange={open => { if (!open) setEditEntityPms(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Change Entity</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <p className="text-sm text-muted-foreground mb-3">
                Reassign <span className="font-medium text-foreground">{editEntityPms?.name}</span> to a different entity.
              </p>
              <Label className="mb-2 block">Entity</Label>
              <Select value={editEntityId} onValueChange={setEditEntityId}>
                <SelectTrigger data-testid="select-edit-entity">
                  <SelectValue placeholder="Select entity…" />
                </SelectTrigger>
                <SelectContent>
                  {(entities || []).map((e: any) => (
                    <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setEditEntityPms(null)}>Cancel</Button>
              <Button
                disabled={!editEntityId || updateEntityMutation.isPending}
                onClick={() => editEntityPms && updateEntityMutation.mutate({ id: editEntityPms.id, entityId: editEntityId })}
                data-testid="button-confirm-edit-entity"
              >
                {updateEntityMutation.isPending ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
