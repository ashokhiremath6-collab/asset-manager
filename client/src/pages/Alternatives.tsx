import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { useState, useMemo, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AlternativesHistoryPanel } from "@/components/AlternativesHistoryPanel";
import {
  Plus, Layers, ArrowRight, Search, ChevronUp, ChevronDown, Pencil,
  Loader2, Upload, FileSpreadsheet, List, LayoutGrid, Download, ReceiptText,
} from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { ValuationCoverageNotice, ValuationStatus, summarizeValuations } from "@/components/ValuationStatus";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { AlternativeCashFlowEntryPanel } from "@/components/AlternativeCashFlowEntryPanel";
import { AlternativeUnitsDialog } from "@/components/AlternativeUnitsDialog";
import { ActionsMenu } from "@/components/ActionsMenu";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { combineAlternativePerformance, type AlternativePerformanceInput } from "@shared/alternative-performance";
import type { AssetPerformanceComparison } from "@/components/AssetPerformanceComparison";
import { selectAlternativeSection } from "@shared/art-section";

// ─── Types ────────────────────────────────────────────────────────────────────
interface AltItem {
  id: string;
  holdingId: string | null;
  name: string;
  category: string | null;
  manager: string | null;
  description: string | null;
  currency: string;
  market: string;
  entityId: string | null;
  entityName: string | null;
  latestValue: number;
  holdingsCount: number;
  asOfDate: string | null;
  irr: number | null;
  purchaseDate: string | null;
  purchaseValue: number | null;
  quantity: number | null;
  avgCost: number | null;
  marketPrice: number | null;
  gainValue: number | null;
  gainPct: number | null;
  statedIrr: number | null;
  paymentCount: number;
  performance: AssetPerformanceComparison & AlternativePerformanceInput["performance"];
}

type SortKey = "name" | "entityName" | "category" | "manager" | "latestValue" | "irr" | "asOfDate";

const ALT_CATEGORIES = ["Commodity", "Debentures", "Insurance/Pension", "Invits", "Jewellery", "Other"];

// ─── Helpers ──────────────────────────────────────────────────────────────────
function fmtValue(val: number, currency = "INR") {
  if (!val) return "—";
  const sym = currency === "INR" ? "₹" : currency === "USD" ? "$" : currency === "EUR" ? "€" : "";
  if (val >= 1e7) return `${sym}${(val / 1e7).toFixed(2)} Cr`;
  if (val >= 1e5) return `${sym}${(val / 1e5).toFixed(2)} L`;
  return `${sym}${val.toLocaleString("en-IN")}`;
}

// ─── Main page ────────────────────────────────────────────────────────────────
export function Art() {
  return <Alternatives section="art" />;
}

export default function Alternatives({ section = "alternatives" }: { section?: "alternatives" | "art" }) {
  const isArt = section === "art";
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Filters
  const [entityFilter, setEntityFilter] = useState<string>("all");
  const globalEntityFilter = useEntityFilter();
  const [fundSearch, setFundSearch] = useState("");

  // Sort
  const [sortKey, setSortKey] = useState<SortKey>("entityName");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  // View mode: chevron (grouped sections) is default; flat is the classic table
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");

  // Delete confirm
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [correctUnitsAlt, setCorrectUnitsAlt] = useState<{ holdingId: string; name: string } | null>(null);

  // Edit entity dialog
  const [editEntityAlt, setEditEntityAlt] = useState<AltItem | null>(null);
  const [editEntityId, setEditEntityId] = useState<string>("");

  // Upload statement dialog
  const [statementAlt, setStatementAlt] = useState<AltItem | null>(null);
  const [chooseValuationFund, setChooseValuationFund] = useState(false);
  const [cashFlowTargetId, setCashFlowTargetId] = useState<string | null>(() => new URLSearchParams(window.location.search).get("transaction"));

  // Add dialog
  const [showCreate, setShowCreate] = useState(false);
  const [newAlt, setNewAlt] = useState({
    name: "", category: isArt ? "Art" : "", manager: "", description: "", market: "India", currency: "INR", entityId: "",
  });

  // Import from Wealth Register — one ALTERNATIVES portfolio per line
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [wrResult, setWrResult] = useState<any>(null); // { reportTitle, reportDate, items: [] }
  const [wrSelected, setWrSelected] = useState<Set<number>>(new Set());
  const [importingWr, setImportingWr] = useState(false);

  const handleWrFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const result = await api.uploadAlternativesWealthRegister(file);
      setWrResult(result);
      setWrSelected(new Set(result.items.map((_: any, i: number) => i)));
    } catch (err: any) {
      toast({ title: "Could not read file", description: err.message || "Parse failed", variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const toggleWr = (i: number) => setWrSelected(prev => {
    const n = new Set(prev);
    if (n.has(i)) n.delete(i); else n.add(i);
    return n;
  });

  const toggleWrAll = () => setWrSelected(prev =>
    prev.size === (wrResult?.items.length ?? 0)
      ? new Set()
      : new Set<number>((wrResult?.items || []).map((_: any, i: number) => i))
  );

  const closeWr = () => { setWrResult(null); setWrSelected(new Set()); setImportingWr(false); };

  const handleWrImport = async () => {
    if (!wrResult) return;
    const selected = wrResult.items.filter((_: any, i: number) => wrSelected.has(i));
    if (selected.length === 0) return;
    setImportingWr(true);
    try {
      const res = await api.confirmAlternativesWealthRegister({
        items: selected,
        reportDate: assetDateToIso(wrResult.reportDate),
      });
      queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      const nCreated = res.created?.length ?? selected.length;
      const nSkipped = res.skipped?.length ?? 0;
      toast({
        title: "Alternatives imported",
        description: `${nCreated} investment${nCreated !== 1 ? "s" : ""} created${nSkipped ? `, ${nSkipped} skipped (already imported)` : ""}`,
      });
      closeWr();
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message || "Could not import", variant: "destructive" });
      setImportingWr(false);
    }
  };

  // Data
  const { data: altList, isLoading } = useQuery<AltItem[]>({
    queryKey: ["alternatives-list"],
    queryFn: async () => {
      const response = await fetch("/api/portfolios/alternatives-list");
      if (!response.ok) throw new Error("Alternative investment performance could not be loaded");
      const rows: AltItem[] = await response.json();
      return rows.map(row => ({
        ...row,
        irr: row.performance?.calculationStatus === "ok" && row.performance.calculatedPostTaxXirr != null
          ? row.performance.calculatedPostTaxXirr * 100 : null,
      }));
    },
    staleTime: 60000,
    select: rows => selectAlternativeSection(rows, section),
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  // Summary stats
  const globalBase = (altList || []).filter(p => globalEntityFilter.matchesName(p.entityName));
  const totalValue = globalBase.reduce((s, p) => s + p.latestValue, 0);
  const combinedXirr = combineAlternativePerformance(globalBase);
  const valuationCoverage = useMemo(() => summarizeValuations(globalBase), [globalBase]);

  // Unique entities for filter pills
  const entityOptions = useMemo(() => {
    const names = Array.from(new Set((altList || []).map(p => p.entityName).filter(Boolean))) as string[];
    return names.sort();
  }, [altList]);

  // Filter + sort
  const filtered = useMemo(() => {
    let rows = (altList || []).filter(p => globalEntityFilter.matchesName(p.entityName));
    if (entityFilter !== "all") rows = rows.filter(p => p.entityName === entityFilter);
    if (fundSearch.trim()) {
      const q = fundSearch.trim().toLowerCase();
      rows = rows.filter(p =>
        p.name.toLowerCase().includes(q) ||
        (p.manager || "").toLowerCase().includes(q)
      );
    }
    const cmp = (a: AltItem, b: AltItem, key: SortKey, dir: "asc" | "desc") => {
      let av: any = a[key];
      let bv: any = b[key];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "string") av = av.toLowerCase();
      if (typeof bv === "string") bv = bv.toLowerCase();
      return dir === "asc" ? (av < bv ? -1 : av > bv ? 1 : 0) : (av > bv ? -1 : av < bv ? 1 : 0);
    };
    return [...rows].sort((a, b) => {
      const primary = cmp(a, b, sortKey, sortDir);
      if (primary === 0 && sortKey === "entityName") return cmp(a, b, "name", "asc");
      return primary;
    });
  }, [altList, entityFilter, fundSearch, sortKey, sortDir, globalEntityFilter]);

  const groupXirr = Object.fromEntries(
    Array.from(new Set(filtered.map(alt => alt.category || "Other"))).map(category => [
      category, combineAlternativePerformance(filtered.filter(alt => (alt.category || "Other") === category)),
    ]),
  );

  const handleSort = (k: SortKey) => {
    if (k === sortKey) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(k); setSortDir("asc"); }
  };

  // Mutations
  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPortfolio({ ...data, ...(isArt ? { category: "Art" } : {}), type: "ALTERNATIVES" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      setShowCreate(false);
      setNewAlt({ name: "", category: isArt ? "Art" : "", manager: "", description: "", market: "India", currency: "INR", entityId: "" });
      toast({ title: isArt ? "Artwork created" : "Alternative investment created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePortfolio(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      toast({ title: "Alternative investment deleted" });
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
      queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      setEditEntityAlt(null);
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
          <h1 className="text-3xl font-bold tracking-tight" data-testid={isArt ? "text-art-title" : "text-alternatives-title"}>
            {isArt ? "Art" : "Alternatives"}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            {isArt ? "Track artworks, ownership, purchase history and recorded valuations" : "AIFs, venture funds, structured products and other alternative investments"}
          </p>
        </div>
        <div className="flex items-center gap-2">
        {!isArt && <WithholdingTaxStatement />}
        <AssetEntryMenu>
        <Button variant="outline" disabled={!filtered.length} onClick={() => setChooseValuationFund(true)} data-testid="button-alternative-valuation">
          <Upload className="size-4 mr-2" /> Upload statement / enter valuation
        </Button>
        <input ref={excelInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleWrFile} data-testid="input-import-alternatives-excel" />
        {!isArt && <Button variant="outline" onClick={() => excelInputRef.current?.click()} disabled={uploading} data-testid="button-import-alternatives">
          {uploading ? <><Loader2 className="size-4 mr-2 animate-spin" /> Parsing…</> : <><FileSpreadsheet className="size-4 mr-2" /> Import from Wealth Register</>}
        </Button>}
        <Dialog open={showCreate} onOpenChange={setShowCreate}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-alternative">
              <Plus className="size-4 mr-2" /> {isArt ? "Add artwork" : "Add Alternative"}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{isArt ? "Add artwork" : "Add Alternative Investment"}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div>
                <Label>Name *</Label>
                <Input
                  data-testid="input-alternative-name"
                  placeholder="e.g., Avendus Structured Credit Fund II"
                  value={newAlt.name}
                  onChange={e => setNewAlt({ ...newAlt, name: e.target.value })}
                />
              </div>
              <div>
                <Label>Investing Entity *</Label>
                <Select value={newAlt.entityId} onValueChange={v => setNewAlt({ ...newAlt, entityId: v })}>
                  <SelectTrigger data-testid="select-alternative-entity">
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
                <Label>Category</Label>
                <Select value={newAlt.category} disabled={isArt} onValueChange={v => setNewAlt({ ...newAlt, category: v })}>
                  <SelectTrigger data-testid="select-alternative-category">
                    <SelectValue placeholder="Select category..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(isArt ? ["Art"] : ALT_CATEGORIES).map(c => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{isArt ? "Artist" : "Manager / Provider"}</Label>
                <Input
                  data-testid="input-alternative-manager"
                  placeholder={isArt ? "Artist name (optional)" : "e.g., Avendus, Edelweiss Alternatives"}
                  value={newAlt.manager}
                  onChange={e => setNewAlt({ ...newAlt, manager: e.target.value })}
                />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea
                  data-testid="input-alternative-description"
                  placeholder="e.g., Category II AIF, private credit strategy"
                  value={newAlt.description}
                  onChange={e => setNewAlt({ ...newAlt, description: e.target.value })}
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Market</Label>
                  <Select value={newAlt.market} onValueChange={v => setNewAlt({ ...newAlt, market: v })}>
                    <SelectTrigger data-testid="select-alternative-market"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="India">India</SelectItem>
                      <SelectItem value="US">US</SelectItem>
                      <SelectItem value="Global">Global</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Currency</Label>
                  <Select value={newAlt.currency} onValueChange={v => setNewAlt({ ...newAlt, currency: v })}>
                    <SelectTrigger data-testid="select-alternative-currency"><SelectValue /></SelectTrigger>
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
                data-testid="button-create-alternative"
                className="w-full"
                disabled={!newAlt.name.trim() || !newAlt.entityId || createMutation.isPending}
                onClick={() => createMutation.mutate(newAlt)}
              >
                {createMutation.isPending ? "Creating..." : isArt ? "Create artwork" : "Create Alternative Investment"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        </AssetEntryMenu>
        </div>
      </div>
      <AlternativeCashFlowEntryPanel
        targets={filtered.map(({ id, name, entityId, entityName, currency }) => ({ id, name, entityId, entityName, currency }))}
        requestedTargetId={cashFlowTargetId}
        onRequestHandled={() => setCashFlowTargetId(null)}
      />

      <AlternativesHistoryPanel scopeLabel={globalEntityFilter.label}
        matches={name => globalEntityFilter.matchesName(name) && (entityFilter === "all" || entityFilter === name)} />
      {/* Summary stats */}
      {!isLoading && (altList?.length ?? 0) > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="alternatives-summary-banner">
          <Card className="border-border/60">
            <CardContent className="px-5 py-4">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Value</p>
              <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-alternatives-total-value" data-private>
                <AmountWithTooltip value={totalValue} display={fmtValue(totalValue)} />
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">Across {altList?.length} investments</p>
            </CardContent>
          </Card>
          <Card className="border-border/60">
            <CardContent className="px-5 py-4">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Combined XIRR (net)</p>
              <p
                className={cn(
                  "text-2xl font-bold font-mono tracking-tight mt-1.5",
                  combinedXirr.value == null
                    ? "text-muted-foreground"
                    : combinedXirr.value >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-red-600 dark:text-red-400",
                )}
                data-testid="text-alternatives-blended-xirr"
              >
                {combinedXirr.value == null ? "Unavailable" : `${combinedXirr.value.toFixed(2)}%`}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {combinedXirr.reason || combinedXirr.description}
              </p>
            </CardContent>
          </Card>
          <Card className="border-border/60">
            <CardContent className="px-5 py-4">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Investments</p>
              <p className="text-2xl font-bold tracking-tight mt-1.5">{altList?.length}</p>
              <p className="text-xs text-muted-foreground mt-0.5">Alternative investments tracked</p>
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
      {!isLoading && globalBase.length > 0 && <ValuationCoverageNotice coverage={valuationCoverage} />}

      {/* Filter bar */}
      {(altList?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-3">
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

          <div className="relative ml-auto">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
            <Input
              placeholder="Search name or manager…"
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

          {/* View toggle */}
          <div className="flex rounded-md border border-border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("chevron")}
              data-testid="button-alt-view-chevron"
            >
              <List className="size-3.5" /> Sections
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("flat")}
              data-testid="button-alt-view-flat"
            >
              <LayoutGrid className="size-3.5" /> Detailed
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <p className="text-xs text-muted-foreground" data-testid="alternative-xirr-basis">
        XIRRs use recorded net payouts and the remaining investment value at its statement date.
        {" "}Where disclosed, a single saved dated purchase supplies the opening investment without creating another ledger entry.
        Later payouts wait for a newer valuation. Missing payouts are not inferred.
        Statement-reported returns are labelled separately on each holding, never substituted for calculated XIRR.
        Purchase values come from saved statements; unrealized gains exclude payouts.
      </p>
      {isLoading ? (
        <Card>
          <CardContent className="p-0">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3 border-b border-border/40 last:border-0">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-4 w-24 ml-auto" />
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-4 w-20" />
              </div>
            ))}
          </CardContent>
        </Card>
      ) : (altList?.length ?? 0) === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Layers className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No alternative investments yet</h3>
            <p className="text-muted-foreground text-sm text-center max-w-md mb-4">
              Track AIFs, venture funds, structured products and other alternatives alongside the rest of the family portfolio. Each investment is tagged to an entity, then upload statements to keep values current.
            </p>
            <Button data-testid="button-add-alternative-empty" onClick={() => setShowCreate(true)}>
              <Plus className="size-4 mr-2" /> Add Your First Alternative
            </Button>
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground text-sm">
            No investments match the current filters.
          </CardContent>
        </Card>
      ) : viewMode === "chevron" ? (
        <Card>
          <CardContent className="p-0">
            <ChevronHoldingsTable
              testIdPrefix="alt"
              groupXirr={groupXirr}
              purchaseDateEndpoint={(id) => `/api/portfolios/${id}`}
              deleteConfirmText="This permanently removes this portfolio and all its statements. This action cannot be undone."
              rows={filtered.map((alt): ChevronRow => ({
                id: alt.id,
                name: alt.name,
                menuActions: alt.holdingId ? [
                  { label: "Correct units", onClick: () => setCorrectUnitsAlt({ holdingId: alt.holdingId!, name: alt.name }) },
                ] : [],
                nameCaption: [
                  alt.statedIrr != null ? `${alt.performance?.reportedReturnLabel || "Statement-reported XIRR"}: ${alt.statedIrr.toFixed(2)}% (not independently verified)` : null,
                  alt.performance?.historyReviewNote ? "Calculated XIRR: based on recorded cash flows and entered dates." : null,
                ].filter(Boolean).join(" · ") || null,
                subLabel: alt.entityName || null,
                subLabelTitle: "Holder",
                groupId: alt.category || "Other",
                groupLabel: alt.category || "Other",
                purchaseDate: alt.purchaseDate ?? null,
                irr: alt.performance?.calculatedPostTaxXirr != null ? alt.performance.calculatedPostTaxXirr * 100 : null,
                quantity: alt.quantity ?? null,
                avgCost: alt.avgCost ?? null,
                marketPrice: alt.marketPrice ?? null,
                 valuation: (alt as any).valuation ?? null,
                 valuationSource: (alt as any).valuationSource || "statement",
                 priceDate: (alt as any).valuation?.asOfDate || alt.asOfDate || null,
                 priceStatus: (alt as any).valuation?.status,
                purchaseValue: alt.purchaseValue ?? null,
                currentValue: alt.latestValue ?? null,
                gainValue: alt.gainValue ?? null,
                gainPct: alt.gainPct ?? null,
                currency: alt.currency,
                entityName: alt.entityName || null,
                performance: alt.performance,
                extraFields: {
                  "XIRR basis": "Recorded net payouts and dated remaining investment value. Statement-reported returns are shown separately in the comparison.",
                  "XIRR unavailable reason": alt.performance?.unavailableReason,
                },
                detailActions: [
                  { label: "Reconstruct history", onClick: () => { window.location.href = `/alternatives/${alt.id}`; } },
                  { label: "Upload statement / enter valuation", onClick: () => setStatementAlt(alt) },
                  { label: "Open fund page", onClick: () => { window.location.href = `/alternatives/${alt.id}`; } },
                ],
              }))}
            />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto md:overflow-x-visible">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-20 bg-card">
                  <tr className="border-b border-border/60">
                    <SortTh label="S.No. / Name" k="name" />
                    <SortTh label="Category" k="category" />
                    <SortTh label="Holder" k="entityName" />
                    <SortTh label="Manager / Provider" k="manager" />
                    <th className="px-4 py-3 text-right">Purchase Date</th>
                    <th className="px-4 py-3 text-right">Purchase Value</th>
                    <SortTh label="Current Value" k="latestValue" right />
                    <th className="px-4 py-3 text-right">Unrealized Gain/Loss</th>
                    <SortTh label="Calculated XIRR" k="irr" right />
                    <SortTh label="As of Date" k="asOfDate" right />
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((alt, serialIndex) => (
                    <tr
                      key={alt.id}
                      className="border-b border-border/30 last:border-0 hover:bg-muted/40 transition-colors group cursor-pointer"
                      data-testid={`row-alternative-${alt.id}`}
                      onClick={() => window.location.href = `/alternatives/${alt.id}`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <AssetSerialNumber number={serialIndex + 1} />
                          <div className="size-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                            <Layers className="size-3.5 text-primary" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-sm truncate max-w-[240px]">{alt.name}</div>
                            {alt.statedIrr != null && <div className="text-xs text-muted-foreground" data-testid={`text-alternative-reported-xirr-${alt.id}`}>
                              {alt.performance?.reportedReturnLabel || "Statement-reported XIRR"}: {alt.statedIrr.toFixed(2)}% (not independently verified)
                            </div>}
                            {alt.performance?.historyReviewNote && <p className="text-xs text-muted-foreground">Calculated XIRR: based on recorded cash flows and entered dates.</p>}
                            {alt.description && (
                              <div className="text-xs text-muted-foreground truncate max-w-[240px]">{alt.description}</div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        {alt.category
                          ? <Badge variant="secondary" className="text-xs font-normal">{alt.category}</Badge>
                          : <span className="text-muted-foreground/50 text-xs">—</span>}
                      </td>

                      <td className="px-4 py-3">
                        {alt.entityName
                          ? <Badge variant="outline" className="text-xs font-normal">{alt.entityName}</Badge>
                          : <Badge variant="outline" className="text-xs font-normal border-amber-500/50 text-amber-500 bg-amber-500/10">Not linked</Badge>}
                      </td>

                      <td className="px-4 py-3 text-sm text-muted-foreground">
                        {alt.manager || <span className="text-muted-foreground/50">—</span>}
                      </td>

                      <td className="px-4 py-3 text-right" data-private>
                        <span data-testid={`text-alternative-purchase-date-${alt.id}`}>{formatAssetDate(alt.purchaseDate)}</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono" data-private data-testid={`text-alternative-purchase-value-${alt.id}`}>
                        {alt.purchaseValue != null ? <AmountWithTooltip value={alt.purchaseValue} currency={alt.currency} /> : "—"}
                      </td>
                      <td className="px-4 py-3 text-right" data-private>
                        <span className="font-mono font-semibold text-sm" data-testid={`text-alternative-value-${alt.id}`}>
                          <AmountWithTooltip value={alt.latestValue} currency={alt.currency} display={fmtValue(alt.latestValue, alt.currency)} />
                        </span>
                      </td>

                      <td className="px-4 py-3 text-right font-mono" data-private data-testid={`text-alternative-gain-${alt.id}`}>
                        {alt.gainValue != null ? <AmountWithTooltip value={alt.gainValue} currency={alt.currency} /> : "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {alt.irr != null ? (
                          <span
                            className={`font-mono text-sm tabular-nums ${alt.irr >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}
                            data-testid={`text-alternative-irr-${alt.id}`}
                          >
                            {alt.irr.toFixed(1)}%
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right text-xs text-muted-foreground whitespace-nowrap">
                        <span className="inline-flex flex-col items-end gap-0.5">
                          {formatAssetDate((alt as any).valuation?.asOfDate || alt.asOfDate)}
                          <ValuationStatus valuation={(alt as any).valuation} source={(alt as any).valuationSource || "statement"} asOfDate={alt.asOfDate} compact />
                        </span>
                      </td>

                      <td className="pr-3 py-3" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                           <span className="text-[11px] text-muted-foreground">Constituent source required</span>
                          {alt.holdingId && (
                            <ActionsMenu
                              triggerLabel={`${alt.name} actions`}
                              triggerTestId={`button-alternative-actions-${alt.id}`}
                              items={[{
                                label: "Correct units",
                                onSelect: () => setCorrectUnitsAlt({ holdingId: alt.holdingId!, name: alt.name }),
                                testId: `menuitem-correct-alternative-units-${alt.id}`,
                              }]}
                            />
                          )}
                          <button
                            onClick={e => { e.stopPropagation(); setStatementAlt(alt); }}
                            className="p-1.5 rounded text-emerald-500 hover:bg-emerald-500/10 transition-colors"
                            data-testid={`button-upload-statement-alternative-${alt.id}`}
                            title="Upload statement"
                          >
                            <Upload className="size-3.5" />
                          </button>
                          <Link href={`/alternatives/${alt.id}`}>
                            <button
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors whitespace-nowrap"
                              data-testid={`button-view-alternative-${alt.id}`}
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
                {filtered.length} of {altList?.length} investment{altList?.length !== 1 ? "s" : ""}
                {entityFilter !== "all" && ` · ${entityFilter}`}
              </span>
              {totalValue > 0 && (
                <span className="font-mono font-medium text-foreground">
                  Total: <AmountWithTooltip
                    value={filtered.reduce((s, p) => s + p.latestValue, 0)}
                    display={fmtValue(filtered.reduce((s, p) => s + p.latestValue, 0))}
                  />
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {correctUnitsAlt && (
        <AlternativeUnitsDialog
          holdingId={correctUnitsAlt.holdingId}
          name={correctUnitsAlt.name}
          onClose={() => setCorrectUnitsAlt(null)}
        />
      )}

      {/* Import Alternatives from Wealth Register — line selection */}
      <Dialog open={!!wrResult} onOpenChange={o => { if (!o) closeWr(); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import Alternatives from Wealth Register</DialogTitle>
          </DialogHeader>
          {wrResult && (
            <div className="space-y-3 mt-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="outline">{wrResult.items.length} investment{wrResult.items.length !== 1 ? "s" : ""} found</Badge>
                {wrResult.reportDate && <Badge>Report date: {formatAssetDate(wrResult.reportDate)}</Badge>}
                <span className="text-muted-foreground">Each selected line becomes its own investment, tagged with its category and entity.</span>
              </div>

              <div className="rounded-lg border border-border/60 overflow-hidden">
                <div className="max-h-[22rem] overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-20 bg-muted text-[11px] uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-left w-8">
                          <input
                            type="checkbox"
                            checked={wrSelected.size === wrResult.items.length && wrResult.items.length > 0}
                            onChange={toggleWrAll}
                            data-testid="checkbox-alt-wr-select-all"
                          />
                        </th>
                        <th className="px-3 py-2 text-left">Investment</th>
                        <th className="px-3 py-2 text-left">Category</th>
                        <th className="px-3 py-2 text-left">Entity</th>
                        <th className="px-3 py-2 text-right">Invested</th>
                        <th className="px-3 py-2 text-right">Current</th>
                        <th className="px-3 py-2 text-right">XIRR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wrResult.items.map((m: any, i: number) => (
                        <tr key={i} className="border-t border-border/40 hover:bg-muted/30" data-testid={`row-alt-wr-item-${i}`}>
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={wrSelected.has(i)}
                              onChange={() => toggleWr(i)}
                              data-testid={`checkbox-alt-wr-item-${i}`}
                            />
                          </td>
                          <td className="px-3 py-2 font-medium">{m.name}</td>
                          <td className="px-3 py-2 text-muted-foreground">{m.subcategory || "—"}</td>
                          <td className="px-3 py-2 text-muted-foreground">{m.entityName || "—"}</td>
                          <td className="px-3 py-2 text-right font-mono" data-private><AmountWithTooltip value={m.invested || 0} display={fmtValue(m.invested || 0)} /></td>
                          <td className="px-3 py-2 text-right font-mono" data-private><AmountWithTooltip value={m.currentValue || 0} display={fmtValue(m.currentValue || 0)} /></td>
                          <td className="px-3 py-2 text-right font-mono">{m.irrPct != null ? `${m.irrPct.toFixed(2)}%` : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex gap-2 justify-end pt-1">
                <Button variant="outline" onClick={closeWr}>Cancel</Button>
                <Button onClick={handleWrImport} disabled={wrSelected.size === 0 || importingWr} data-testid="button-confirm-alt-wr-import">
                  {importingWr
                    ? <><Loader2 className="size-4 mr-2 animate-spin" />Importing…</>
                    : `Import ${wrSelected.size} investment${wrSelected.size !== 1 ? "s" : ""}`}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={open => { if (!open) setConfirmDeleteId(null); }}
        title="Delete this investment?"
        description="This will permanently remove this alternative investment and all its statements. This action cannot be undone."
        confirmLabel="Delete Investment"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />

      {/* Upload Statement Dialog */}
      <Dialog open={chooseValuationFund} onOpenChange={setChooseValuationFund}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Choose an alternative investment</DialogTitle></DialogHeader>
          <div className="max-h-80 overflow-y-auto space-y-2">
            {filtered.map(alt => <Button key={alt.id} variant="outline" className="w-full h-auto whitespace-normal justify-start text-left" onClick={() => { setChooseValuationFund(false); setStatementAlt(alt); }}>
              {alt.name}{alt.entityName ? ` — ${alt.entityName}` : ""}
            </Button>)}
          </div>
        </DialogContent>
      </Dialog>
      <UploadStatementDialog
        alt={statementAlt}
        onClose={() => setStatementAlt(null)}
      />

      {/* Edit Entity Dialog */}
      <Dialog open={!!editEntityAlt} onOpenChange={open => { if (!open) setEditEntityAlt(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Change Entity</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <p className="text-sm text-muted-foreground mb-3">
                Reassign <span className="font-medium text-foreground">{editEntityAlt?.name}</span> to a different entity.
              </p>
              <Label className="mb-2 block">Entity</Label>
              <Select value={editEntityId} onValueChange={setEditEntityId}>
                <SelectTrigger data-testid="select-edit-entity-alternative">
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
              <Button variant="outline" onClick={() => setEditEntityAlt(null)}>Cancel</Button>
              <Button
                disabled={!editEntityId || updateEntityMutation.isPending}
                onClick={() => editEntityAlt && updateEntityMutation.mutate({ id: editEntityAlt.id, entityId: editEntityId })}
                data-testid="button-confirm-edit-entity-alternative"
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

type WithholdingTaxRow = {
  id: string;
  financialYear: string;
  paymentDate: string;
  entityName: string | null;
  investmentName: string;
  paymentType: string;
  currency: string;
  grossIncome: number;
  withholdingTax: number;
  netCashReceived: number;
  withholdingRatePct: number | null;
  taxJurisdiction: string;
};

function WithholdingTaxStatement() {
  const [open, setOpen] = useState(false);
  const [financialYear, setFinancialYear] = useState("all");
  const { data, isLoading, isError, refetch } = useQuery<{ rows: WithholdingTaxRow[]; totalsByCurrency: any[] }>({
    queryKey: ["/api/reports/withholding-tax"],
    queryFn: async () => {
      const response = await fetch("/api/reports/withholding-tax");
      if (!response.ok) throw new Error("Could not load withholding-tax statement");
      return response.json();
    },
    enabled: open,
  });
  const rows = data?.rows || [];
  const financialYears = Array.from(new Set(rows.map((row) => row.financialYear))).sort().reverse();
  const visibleRows = financialYear === "all" ? rows : rows.filter((row) => row.financialYear === financialYear);
  const totals = Array.from(visibleRows.reduce((map, row) => {
    const item = map.get(row.currency) || { currency: row.currency, gross: 0, tax: 0, net: 0 };
    item.gross += row.grossIncome;
    item.tax += row.withholdingTax;
    item.net += row.netCashReceived;
    map.set(row.currency, item);
    return map;
  }, new Map<string, { currency: string; gross: number; tax: number; net: number }>()).values());
  const downloadUrl = `/api/reports/withholding-tax?format=csv${financialYear === "all" ? "" : `&financialYear=${encodeURIComponent(financialYear)}`}`;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" data-testid="button-withholding-tax-statement">
          <ReceiptText className="mr-2 size-4" /> Withholding Tax
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[88vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Withholding Tax Statement</DialogTitle>
        </DialogHeader>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-48 space-y-1">
            <Label>Financial year</Label>
            <Select value={financialYear} onValueChange={setFinancialYear}>
              <SelectTrigger data-testid="select-withholding-tax-fy"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All financial years</SelectItem>
                {financialYears.map((fy) => <SelectItem key={fy} value={fy}>{fy}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button variant="outline" asChild disabled={visibleRows.length === 0}>
            <a href={downloadUrl} data-testid="download-withholding-tax-csv"><Download className="mr-2 size-4" /> Download CSV</a>
          </Button>
        </div>
        {isLoading ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Loading statement…</p>
        ) : isError ? (
          <div className="py-10 text-center">
            <p className="font-medium">Statement could not be loaded</p>
            <Button variant="outline" className="mt-3" onClick={() => refetch()}>Try again</Button>
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="py-10 text-center">
            <ReceiptText className="mx-auto mb-3 size-9 text-muted-foreground" />
            <p className="font-medium">No withholding tax recorded</p>
            <p className="mt-1 text-sm text-muted-foreground">Add tax withheld when recording an interest or dividend payment.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {totals.map((total) => (
                <Card key={total.currency}>
                  <CardContent className="p-4">
                    <p className="text-xs font-medium text-muted-foreground">{total.currency}</p>
                    <p className="mt-1 text-lg font-bold font-mono" data-private>Tax {total.tax.toLocaleString("en-IN")}</p>
                    <p className="text-xs text-muted-foreground" data-private>
                      Gross {total.gross.toLocaleString("en-IN")} · Net {total.net.toLocaleString("en-IN")}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-[850px] text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">Date</th>
                    <th className="px-3 py-2 text-left">Entity / Investment</th>
                    <th className="px-3 py-2 text-left">Type</th>
                    <th className="px-3 py-2 text-right">Gross</th>
                    <th className="px-3 py-2 text-right">Tax withheld</th>
                    <th className="px-3 py-2 text-right">Net received</th>
                    <th className="px-3 py-2 text-right">Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {visibleRows.map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-2 whitespace-nowrap">{formatAssetDate(row.paymentDate)}</td>
                      <td className="px-3 py-2"><p className="font-medium">{row.investmentName}</p><p className="text-xs text-muted-foreground">{row.entityName || "Unassigned"} · {row.financialYear}</p></td>
                      <td className="px-3 py-2">{row.paymentType === "INTEREST" ? "Interest" : "Dividend"}<p className="text-xs text-muted-foreground">{row.taxJurisdiction}</p></td>
                      <td className="px-3 py-2 text-right font-mono" data-private>{row.currency} {row.grossIncome.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2 text-right font-mono" data-private>{row.currency} {row.withholdingTax.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2 text-right font-mono" data-private>{row.currency} {row.netCashReceived.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2 text-right font-mono">{row.withholdingRatePct?.toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function IncomeDistributionDialog({ alt, onClose }: { alt: AltItem | null; onClose: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    date: new Date().toISOString().split("T")[0],
    amount: "",
    withholdingTax: "",
    type: "INTEREST",
    description: "",
  });
  const { data: flows = [], isLoading: flowsLoading } = useQuery<any[]>({
    queryKey: ["pms-cash-flows", alt?.id],
    queryFn: () => api.getPmsCashFlows(alt!.id),
    enabled: !!alt,
  });
  const payments = flows
    .filter((flow) => ["INTEREST", "DIVIDEND", "PRINCIPAL_REPAYMENT"].includes(flow.type))
    .sort((a, b) => b.date.localeCompare(a.date));

  const resetAndClose = () => {
    setForm({ date: new Date().toISOString().split("T")[0], amount: "", withholdingTax: "", type: "INTEREST", description: "" });
    onClose();
  };

  const mutation = useMutation({
    mutationFn: () => api.createPmsCashFlow(alt!.id, {
      date: assetDateToIso(form.date)!,
      grossAmount: Number(form.amount),
      withholdingTax: form.type === "INTEREST" || form.type === "DIVIDEND" ? Number(form.withholdingTax || 0) : 0,
      taxJurisdiction: form.withholdingTax ? "Singapore" : null,
      type: form.type,
      financialYear: null,
      description: form.description.trim() || null,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-cash-flows", alt?.id] });
      queryClient.invalidateQueries({ queryKey: ["pms-real-irr", alt?.id] });
      queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      toast({ title: "Cash flow recorded", description: `${alt?.name} entry was added to its XIRR cash-flow history.` });
      resetAndClose();
    },
    onError: (err: any) => toast({
      title: "Could not record payment",
      description: err.message || "Please check the details and try again.",
      variant: "destructive",
    }),
  });

  const sym = alt?.currency === "INR" ? "₹"
    : alt?.currency === "USD" ? "$"
    : alt?.currency === "EUR" ? "€"
      : alt?.currency === "GBP" ? "£"
        : alt?.currency || "₹";
  const canSave = !!assetDateToIso(form.date)
    && Number.isFinite(Number(form.amount))
    && Number(form.amount) > 0
    && Number.isFinite(Number(form.withholdingTax || 0))
    && Number(form.withholdingTax || 0) >= 0
    && Number(form.withholdingTax || 0) < Number(form.amount)
    && !mutation.isPending;
  const supportsWithholding = form.type === "INTEREST" || form.type === "DIVIDEND";
  const netReceived = Number(form.amount || 0) - (supportsWithholding ? Number(form.withholdingTax || 0) : 0);

  return (
    <Dialog open={!!alt} onOpenChange={(open) => { if (!open) resetAndClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Record Cash Flow — {alt?.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Record every dated investment and investor receipt. A calculated XIRR becomes available only when the complete history is present.
          </p>
          <div className="space-y-1">
            <Label>Payment type</Label>
            <Select value={form.type} onValueChange={(type) => setForm({ ...form, type })}>
              <SelectTrigger data-testid="select-alternative-payment-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="INVESTMENT">Investment / contribution</SelectItem>
                <SelectItem value="WITHDRAWAL">Withdrawal</SelectItem>
                <SelectItem value="DISTRIBUTION">Distribution</SelectItem>
                <SelectItem value="INTEREST">Interest payment</SelectItem>
                <SelectItem value="DIVIDEND">Dividend payment</SelectItem>
                <SelectItem value="PRINCIPAL_REPAYMENT">Principal repayment</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="invit-income-date">Date</Label>
              <Input
                id="invit-income-date"
                type="text"
                placeholder="DD-MM-YY"
                value={assetDateInputValue(form.date)}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                data-testid="input-invit-income-date"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="invit-income-amount">{supportsWithholding ? "Gross amount" : "Amount"} ({sym})</Label>
              <Input
                id="invit-income-amount"
                type="number"
                min="0"
                step="any"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                data-testid="input-invit-income-amount"
              />
            </div>
          </div>
          {supportsWithholding && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="alternative-withholding-tax">Singapore withholding tax ({sym})</Label>
                <Input
                  id="alternative-withholding-tax"
                  type="number"
                  min="0"
                  step="any"
                  value={form.withholdingTax}
                  onChange={(e) => setForm({ ...form, withholdingTax: e.target.value })}
                  data-testid="input-alternative-withholding-tax"
                />
              </div>
              <div className="rounded-md border bg-muted/20 p-3">
                <p className="text-xs text-muted-foreground">Net cash received</p>
                <p className="mt-1 font-mono font-semibold" data-private>{sym}{Math.max(netReceived, 0).toLocaleString("en-IN")}</p>
              </div>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="invit-income-description">Description (optional)</Label>
            <Input
              id="invit-income-description"
              placeholder="e.g. Q2 interest or partial principal repayment"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              data-testid="input-invit-income-description"
            />
          </div>
          <Button
            className="w-full"
            disabled={!canSave}
            onClick={() => mutation.mutate()}
            data-testid="button-save-invit-income"
          >
            {mutation.isPending ? "Saving…" : "Save Payment"}
          </Button>
          <div className="border-t pt-4">
            <p className="mb-2 text-sm font-medium">Recorded payments</p>
            {flowsLoading ? (
              <p className="text-xs text-muted-foreground">Loading payments…</p>
            ) : payments.length === 0 ? (
              <p className="text-xs text-muted-foreground">No interest, dividend, or principal payments recorded yet.</p>
            ) : (
              <div className="max-h-40 space-y-2 overflow-y-auto">
                {payments.map((payment) => (
                  <div key={payment.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium">
                        {payment.type === "INTEREST" ? "Interest" : payment.type === "DIVIDEND" ? "Dividend" : "Principal repayment"}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{formatAssetDate(payment.date)}{payment.description ? ` · ${payment.description}` : ""}</p>
                      {Number(payment.withholdingTax || 0) > 0 && (
                        <p className="text-xs text-muted-foreground">
                          Gross {sym}{Number(payment.grossAmount).toLocaleString("en-IN")} · tax {sym}{Number(payment.withholdingTax).toLocaleString("en-IN")} · net {sym}{Number(payment.amount).toLocaleString("en-IN")}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 font-mono font-medium" data-private>{sym}{Number(payment.amount).toLocaleString("en-IN")}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Upload Statement Dialog ──────────────────────────────────────────────────
// Reuses the PMS statement parse + save routes (they accept ALTERNATIVES portfolios).
export function UploadStatementDialog({ alt, onClose }: { alt: Pick<AltItem, "id" | "name" | "currency"> | null; onClose: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [parsing, setParsing] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [form, setForm] = useState({ asOfDate: "", invested: "", currentValue: "", irrPct: "", rSI: "" });

  const sym = !alt ? "₹" : alt.currency === "USD" ? "$" : alt.currency === "EUR" ? "€" : alt.currency === "GBP" ? "£" : "₹";

  const reset = () => {
    setFileName(null);
    setUploadedFile(null);
    setParsing(false);
    setForm({ asOfDate: "", invested: "", currentValue: "", irrPct: "", rSI: "" });
  };

  const handleClose = () => { onClose(); reset(); };

  const handleFile = async (file: File | undefined | null) => {
    if (!file || !alt) return;
    setFileName(file.name);
    setUploadedFile(file);
    setParsing(true);
    try {
      const r = await api.parsePmsStatement(alt.id, file);
      setForm({
        asOfDate: r.asOfDate || "",
        invested: r.invested != null ? String(r.invested) : "",
        currentValue: r.currentValue != null ? String(r.currentValue) : "",
        irrPct: r.irrPct != null ? String(r.irrPct) : "",
        rSI: r.rSI != null ? String(r.rSI) : "",
      });
      if (r.errors?.length) {
        toast({ title: "Review needed", description: r.errors.join(" "), variant: "destructive" });
      } else {
        toast({ title: "Extracted", description: "Review the figures below, then save." });
      }
    } catch (err: any) {
      toast({ title: "Could not read statement", description: err.message, variant: "destructive" });
    } finally {
      setParsing(false);
    }
  };

  const saveMutation = useMutation({
    mutationFn: () => api.addPmsStatement(alt!.id, {
      asOfDate: assetDateToIso(form.asOfDate)!,
      invested: form.invested === "" ? null : Number(form.invested),
      currentValue: Number(form.currentValue),
      irrPct: form.irrPct === "" ? null : Number(form.irrPct),
      rSI: form.rSI === "" ? null : Number(form.rSI),
      file: uploadedFile,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      queryClient.invalidateQueries({ queryKey: ["pms-statements", alt?.id] });
      queryClient.invalidateQueries({ queryKey: ["pms-real-irr", alt?.id] });
      queryClient.invalidateQueries({ predicate: (q) => {
        const k = q.queryKey?.[0];
        return typeof k === "string" && (k.includes("snapshot") || k.includes("scorecard") || k.includes("portfolio") || k.includes("dashboard"));
      }});
      toast({ title: "Statement saved", description: `${alt?.name} updated.` });
      handleClose();
    },
    onError: (err: any) => toast({ title: "Error saving statement", description: err.message, variant: "destructive" }),
  });

  const canSave = form.currentValue.trim() !== "" && Number.isFinite(Number(form.currentValue)) && Number(form.currentValue) >= 0
    && (form.invested === "" || (Number.isFinite(Number(form.invested)) && Number(form.invested) >= 0))
    && (form.irrPct === "" || Number.isFinite(Number(form.irrPct)))
    && !!assetDateToIso(form.asOfDate) && !parsing;

  return (
    <Dialog open={!!alt} onOpenChange={open => { if (!open) handleClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Update valuation — {alt?.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Enter the dated valuation manually, or upload a statement PDF or screenshot to extract the figures. Review before saving; no upload is required for manual entry.
          </p>

          <label
            className="flex flex-col items-center justify-center gap-1 rounded-md border border-dashed border-input px-4 py-6 text-center cursor-pointer hover:bg-muted/50 transition-colors"
            data-testid="dropzone-alternative-statement"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); handleFile(e.dataTransfer.files?.[0]); }}
          >
            <input
              type="file"
              accept=".pdf,image/*"
              className="hidden"
              data-testid="input-alternative-statement-file"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            {parsing
              ? <><Loader2 className="size-5 animate-spin text-muted-foreground mb-1" /><span className="text-sm text-muted-foreground">Reading statement…</span></>
              : <><Upload className="size-5 text-muted-foreground mb-1" /><span className="text-sm font-medium">{fileName ? fileName : "Drop statement or click to upload"}</span><span className="text-[11px] text-muted-foreground">PDF, PNG or JPG</span></>
            }
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1 col-span-2">
              <Label className="text-xs" htmlFor="alt-stmt-asofdate">Statement date</Label>
              <Input
                id="alt-stmt-asofdate"
                type="text"
                placeholder="DD-MM-YY"
                value={assetDateInputValue(form.asOfDate)}
                onChange={(e) => setForm({ ...form, asOfDate: e.target.value })}
                data-testid="input-alt-stmt-asofdate"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="alt-stmt-invested">Invested / purchase cost ({sym})</Label>
              <Input
                id="alt-stmt-invested"
                inputMode="decimal"
                placeholder="Not extracted"
                value={form.invested}
                onChange={(e) => setForm({ ...form, invested: e.target.value })}
                data-testid="input-alt-stmt-invested"
              />
              {form.invested !== "" && Number.isFinite(Number(form.invested)) && (
                <p className="text-xs text-muted-foreground" data-testid="alt-stmt-invested-formatted">{sym}{Number(form.invested).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</p>
              )}
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="alt-stmt-current">Current value ({sym})</Label>
              <Input
                id="alt-stmt-current"
                inputMode="decimal"
                placeholder="0"
                value={form.currentValue}
                onChange={(e) => setForm({ ...form, currentValue: e.target.value })}
                data-testid="input-alt-stmt-current"
              />
              {form.currentValue !== "" && Number.isFinite(Number(form.currentValue)) && (
                <p className="text-xs text-muted-foreground" data-testid="alt-stmt-current-formatted">{sym}{Number(form.currentValue).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</p>
              )}
            </div>
            <div className="space-y-1 col-span-2">
              <Label className="text-xs" htmlFor="alt-stmt-irr">Stated XIRR (%)</Label>
              <Input
                id="alt-stmt-irr"
                inputMode="decimal"
                placeholder="e.g. 14.5"
                value={form.irrPct}
                onChange={(e) => setForm({ ...form, irrPct: e.target.value })}
                data-testid="input-alt-stmt-irr"
              />
            </div>
            <div className="space-y-1 col-span-2">
              <Label className="text-xs" htmlFor="alt-stmt-reported-return">Statement-reported annualized return / CAGR (%)</Label>
              <Input id="alt-stmt-reported-return" inputMode="decimal" placeholder="Not reported"
                value={form.rSI} onChange={(e) => setForm({ ...form, rSI: e.target.value })}
                data-testid="input-alt-stmt-reported-return" />
              <p className="text-xs text-muted-foreground">Kept separately from XIRR. Summary income does not create dated payouts.</p>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={handleClose} data-testid="button-cancel-alt-stmt">Cancel</Button>
            <Button
              size="sm"
              disabled={!canSave || saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              data-testid="button-save-alt-stmt"
            >
              {saveMutation.isPending ? <><Loader2 className="size-3.5 mr-1.5 animate-spin" />Saving…</> : "Save statement"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
