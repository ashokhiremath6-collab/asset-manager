import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { pmsHistoryNotices } from "@shared/pms-history-notices";
import PmsCapitalReview from "@/components/PmsCapitalReview";
import PmsPeriodReturns from "@/components/PmsPeriodReturns";
import { useState, useMemo, useRef, useEffect } from "react";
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
import {
  Plus, Briefcase, ArrowRight, Search, ChevronUp, ChevronDown, IndianRupee, Pencil,
  FileSpreadsheet, Loader2, Upload, List, LayoutGrid,
} from "lucide-react";
import { ActionsMenu } from "@/components/ActionsMenu";
import PmsMoveToAlternativesDialog from "@/components/PmsMoveToAlternativesDialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { PmsCapitalFlowsReview, type ExtractedCapitalFlow } from "@/components/PmsCapitalFlowsReview";
import { isPmsAwaitingFirstStatement, selectPmsDisplayReturn, summarizePmsReturns } from "@shared/pms-xirr";
import { PmsStatementVault } from "@/components/PmsStatementVault";
import { ImportDraftWorkspace } from "@/components/ImportDraftWorkspace";
import { PmsXirrReview } from "@/components/PmsXirrReview";
import type { PmsXirrEvidence } from "@shared/pms-xirr-review";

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
  latestValue: number | null;
  setupRequired?: boolean;
  contributionOnly?: boolean;
  holdingsCount: number;
  asOfDate: string | null;
  irr: number | null;
  calculatedXirrPct?: number | null;
  xirrReview?: PmsXirrEvidence[];
  calculationStatus?: string;
  calculationCurrency?: string;
  calculationAsOfDate?: string | null;
  unavailableReason?: string | null;
  calculationWarnings?: string[];
  xirrCashFlows?: Array<{ date: string; amount: number }>;
  latestReported?: { date: string | null; valuePct: number; label: string } | null;
  investedValue: number | null;
  gainValue: number | null;
  gainPct: number | null;
  purchaseDate: string | null;
}

type SortKey = "name" | "entityName" | "manager" | "latestValue" | "holdingsCount" | "irr" | "asOfDate";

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
  const globalEntityFilter = useEntityFilter();
  const [fundSearch, setFundSearch] = useState("");

  // Sort
  const [sortKey, setSortKey] = useState<SortKey>("entityName");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  // View mode: chevron (grouped sections) is default; flat is the classic table
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");

  // Delete confirm
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Edit entity dialog
  const [editEntityPms, setEditEntityPms] = useState<PmsItem | null>(null);
  const [editEntityId, setEditEntityId] = useState<string>("");

  // Import statement dialog
  const [statementPms, setStatementPms] = useState<PmsItem | null>(null);

  // Add PMS dialog
  const [showCreate, setShowCreate] = useState(false);
  const [newPms, setNewPms] = useState({
    name: "", manager: "", description: "", market: "India", currency: "INR", entityId: "",
    contributionAmount: "", contributionDate: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
  });

  // Import from Wealth Register (Asset Vantage) — one PMS portfolio per mandate
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [wrResult, setWrResult] = useState<any>(null); // { reportTitle, reportDate, mandates: [] }
  const [wrSelected, setWrSelected] = useState<Set<number>>(new Set());
  const [importingWr, setImportingWr] = useState(false);

  // Statement-file import (asset-manager PDF/image, AI-extracted)
  const [stmtImport, setStmtImport] = useState<{ parsed: any; file: File } | null>(null);
  const [movePms, setMovePms] = useState<PmsItem | null>(null);

  const handleWrFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file
    if (!file) return;
    setUploading(true);
    const isStatementFile = file.type === "application/pdf" || file.type.startsWith("image/") || /\.(pdf|png|jpe?g|webp|gif|bmp)$/i.test(file.name);
    try {
      if (isStatementFile) {
        // Asset-manager statement (PDF/screenshot) → AI extracts figures,
        // user then picks which fund it belongs to (or creates a new one).
        const parsed = await api.parsePmsStatementFile(file);
        if (parsed.documentType === "non_pms") {
          toast({ title: "Not a PMS statement", description: parsed.errors?.join(" ") || "This file doesn't look like a PMS statement.", variant: "destructive" });
        } else {
          if (parsed.errors?.length) {
            toast({ title: "Review needed", description: parsed.errors.join(" "), variant: "destructive" });
          }
          setStmtImport({ parsed, file });
        }
      } else {
        const result = await api.uploadPmsWealthRegister(file);
        setWrResult(result);
        setWrSelected(new Set(result.mandates.map((_: any, i: number) => i)));
      }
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
    prev.size === (wrResult?.mandates.length ?? 0)
      ? new Set()
      : new Set((wrResult?.mandates || []).map((_: any, i: number) => i))
  );

  const closeWr = () => { setWrResult(null); setWrSelected(new Set()); setImportingWr(false); };

  const handleWrImport = async () => {
    if (!wrResult) return;
    const selected = wrResult.mandates.filter((_: any, i: number) => wrSelected.has(i));
    if (selected.length === 0) return;
    setImportingWr(true);
    try {
      const res = await api.confirmPmsWealthRegister({
        mandates: selected,
        reportDate: assetDateToIso(wrResult.reportDate),
      });
      queryClient.invalidateQueries({ queryKey: ["pms-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "PMS imported", description: `${res.created?.length ?? selected.length} PMS portfolio${(res.created?.length ?? selected.length) !== 1 ? "s" : ""} created` });
      closeWr();
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message || "Could not import", variant: "destructive" });
      setImportingWr(false);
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
  const globalBase = (pmsList || []).filter(p => globalEntityFilter.matchesName(p.entityName))
    .map(p => ({ ...p, irr: selectPmsDisplayReturn(p).value }));
  const totalValue = globalBase.reduce((s, p) => s + (p.latestValue ?? 0), 0);
  const totalStocks = globalBase.reduce((s, p) => s + p.holdingsCount, 0);
  const blendedXirr = summarizePmsReturns(globalBase);
  const globalPortfolioCount = new Set(globalBase.map(p => p.id)).size;

  // Unique entities for filter pills
  const entityOptions = useMemo(() => {
    // Only offer entities visible under the sidebar (master) filter — offering
    // an excluded entity's chip just yields a confusing empty result list.
    const names = [...new Set(globalBase.map(p => p.entityName).filter(Boolean))] as string[];
    return names.sort();
  }, [pmsList, globalEntityFilter]);

  // If the sidebar (master) filter changes and the locally selected entity is
  // no longer offered, reset to "all" instead of showing an unexplained empty list.
  useEffect(() => {
    if (entityFilter !== "all" && !entityOptions.includes(entityFilter)) setEntityFilter("all");
  }, [entityOptions, entityFilter]);

  // Unique fund/manager names for fund filter
  const fundOptions = useMemo(() => {
    const names = [...new Set((pmsList || []).map(p => p.manager).filter(Boolean))] as string[];
    return names.sort();
  }, [pmsList]);

  // Filter + sort
  const filtered = useMemo(() => {
    let rows = (pmsList || []).filter(p => globalEntityFilter.matchesName(p.entityName))
      .map(p => ({ ...p, irr: selectPmsDisplayReturn(p).value }));
    if (entityFilter !== "all") rows = rows.filter(p => p.entityName === entityFilter);
    if (fundSearch.trim()) {
      const q = fundSearch.trim().toLowerCase();
      rows = rows.filter(p =>
        p.name.toLowerCase().includes(q) ||
        (p.manager || "").toLowerCase().includes(q)
      );
    }
    const cmp = (a: PmsItem, b: PmsItem, key: SortKey, dir: "asc" | "desc") => {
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
      // When grouping by entity, keep each entity's funds ordered by name.
      if (primary === 0 && sortKey === "entityName") return cmp(a, b, "name", "asc");
      return primary;
    });
  }, [pmsList, entityFilter, fundSearch, sortKey, sortDir, globalEntityFilter]);

  const handleSort = (k: SortKey) => {
    if (k === sortKey) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(k); setSortDir("asc"); }
  };

  // Mutations
  const createMutation = useMutation({
    mutationFn: (data: typeof newPms) => {
      const { contributionAmount, contributionDate, ...portfolio } = data;
      return api.createPortfolio({ ...portfolio, type: "PMS",
        ...(contributionAmount.trim() ? { initialContribution: { amount: Number(contributionAmount), date: contributionDate } } : {}),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      setShowCreate(false);
      setNewPms({ name: "", manager: "", description: "", market: "India", currency: "INR", entityId: "",
        contributionAmount: "", contributionDate: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) });
      toast({ title: "PMS portfolio created", description: newPms.contributionAmount.trim()
        ? "Initial contribution recorded. The fund is shown at contributed capital until a statement provides a valuation."
        : "Saved as Setup required. Open the fund and use Add Investment to record the initial contribution; no statement is required." });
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
        <PmsStatementVault />
        <AssetEntryMenu>
        <input ref={excelInputRef} type="file" accept=".xlsx,.xls,.csv,.pdf,image/*" className="hidden" onChange={handleWrFile} data-testid="input-import-pms-excel" />
        <Button variant="outline" onClick={() => excelInputRef.current?.click()} disabled={uploading} data-testid="button-import-pms">
          {uploading ? <><Loader2 className="size-4 mr-2 animate-spin" /> Parsing…</> : <><FileSpreadsheet className="size-4 mr-2" /> Import Excel/PDF</>}
        </Button>
        <Dialog open={showCreate} onOpenChange={setShowCreate}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-pms">
              <Plus className="size-4 mr-2" /> Add PMS
            </Button>
          </DialogTrigger>
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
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
              <div className="rounded-md border p-3 space-y-3">
                <p className="font-medium text-sm">Initial contribution</p>
                <p className="text-xs text-muted-foreground">No statement is needed. Until one arrives, the value is based on contributed capital, not a statement valuation. Leave the amount blank to save the registration only.</p>
                <div>
                  <Label htmlFor="pms-opening-amount">Amount ({newPms.currency})</Label>
                  <Input id="pms-opening-amount" data-testid="input-pms-opening-amount" type="number" min="0.01" step="0.01"
                    value={newPms.contributionAmount} onChange={e => setNewPms({ ...newPms, contributionAmount: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="pms-opening-date">Contribution date</Label>
                  <Input id="pms-opening-date" data-testid="input-pms-opening-date" type="date"
                    value={newPms.contributionDate} onChange={e => setNewPms({ ...newPms, contributionDate: e.target.value })} />
                </div>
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
                disabled={!newPms.name.trim() || !newPms.entityId || createMutation.isPending ||
                  (!!newPms.contributionAmount.trim() && (!(Number(newPms.contributionAmount) > 0) || !newPms.contributionDate))}
                onClick={() => createMutation.mutate(newPms)}
              >
                {createMutation.isPending ? "Creating..." : "Create PMS Portfolio"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        </AssetEntryMenu>
        </div>
      </div>

      <ImportDraftWorkspace />

      {/* Summary stats */}
      {!isLoading && (pmsList?.length ?? 0) > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4" data-testid="pms-summary-banner">
          <Card className="border-border/60">
            <CardContent className="px-5 py-4">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">{globalBase.some(p => p.latestValue == null) ? "Known AUM subtotal" : "Total AUM"}</p>
              <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pms-total-value" data-private>
                <AmountWithTooltip value={totalValue} display={fmtValue(totalValue)} />
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">Across {globalPortfolioCount} portfolios</p>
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

      {!isLoading && (
        <Card className="border-border/60" data-testid="pms-xirr-summary">
          <CardContent className="px-5 py-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold">PMS Portfolio XIRR</h2>
                <p className="text-xs text-muted-foreground mt-1">{blendedXirr.label}</p>
                <p className="text-xs text-muted-foreground mt-1" data-testid="pms-xirr-coverage">
                  Cash-flow history available for {blendedXirr.includedPortfolios} of {globalPortfolioCount} portfolios in the sidebar scope.
                </p>
              </div>
              <p
                className={cn(
                  "text-2xl font-bold font-mono tracking-tight sm:text-right",
                  blendedXirr.xirr == null
                    ? "text-muted-foreground"
                    : blendedXirr.xirr >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-red-600 dark:text-red-400",
                )}
                data-testid="text-pms-blended-xirr"
              >
                {blendedXirr.xirr == null ? "Unavailable" : `${blendedXirr.xirr.toFixed(2)}%`}
              </p>
            </div>
            <p className="text-xs text-muted-foreground mt-3">
              {blendedXirr.reason || blendedXirr.description}
            </p>
          </CardContent>
        </Card>
      )}

      {!isLoading && globalBase.length > 0 && <>
        {blendedXirr.exclusionNote && (
          <div role="note" className="rounded-md border border-amber-300 bg-amber-50/60 p-3 text-sm dark:bg-amber-950/20" data-testid="pms-performance-exclusions">
            {blendedXirr.exclusionNote}
          </div>
        )}
        <p className="text-xs text-muted-foreground" data-testid="pms-reporting-basis">
          XIRR uses the approved month-end reporting basis, including Clearview’s assumed 31 August valuation. Actual cash-flow dates are unchanged; later contributions are excluded until a later valuation. Current AUM may include those later contributions.
        </p>
        <PmsXirrReview rows={globalBase.filter(p => !isPmsAwaitingFirstStatement(p))} exclusionNote={blendedXirr.exclusionNote} />
        {globalBase.filter(p => p.calculationWarnings?.length || p.unavailableReason).map(p => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-sm">
            <span>{p.name} · {p.entityName || "Unassigned"} — {pmsHistoryNotices(p.calculationWarnings, p.unavailableReason).needsReview ? "History needs review." : "Contributions matched — no action needed."}</span>
            <Link className="underline" href={`/pms/${p.id}#resolve-discrepancy`}>{pmsHistoryNotices(p.calculationWarnings, p.unavailableReason).needsReview ? "Review history" : "View matching details"}</Link>
          </div>
        ))}
      </>}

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

          {/* View toggle */}
          <div className="flex rounded-md border border-border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("chevron")}
              data-testid="button-pms-view-chevron"
            >
              <List className="size-3.5" /> Sections
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("flat")}
              data-testid="button-pms-view-flat"
            >
              <LayoutGrid className="size-3.5" /> Detailed
            </button>
          </div>
        </div>
      )}

      <PmsPeriodReturns entityName={entityFilter} search={fundSearch} />
      <PmsMoveToAlternativesDialog portfolio={movePms} onClose={() => setMovePms(null)} onMoved={() => {
        void queryClient.invalidateQueries();
        toast({ title: "Investment moved to Alternatives", description: "Documents and financial history have been retained." });
      }} />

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
              <Button variant="outline" data-testid="button-import-pms-empty" onClick={() => excelInputRef.current?.click()} disabled={uploading}>
                {uploading ? <><Loader2 className="size-4 mr-2 animate-spin" /> Parsing…</> : <><FileSpreadsheet className="size-4 mr-2" /> Import Excel/PDF</>}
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
      ) : viewMode === "chevron" ? (
        <Card>
          <CardContent className="p-0">
            {filtered.filter(p => p.setupRequired).map(p => (
              <div key={p.id} className="mb-3 rounded-md border border-amber-500/40 p-3 text-sm" data-testid={`pms-setup-${p.id}`}>
                <p className="font-semibold">{p.name} — Setup required</p>
                <p className="text-muted-foreground">{p.entityName || "Unassigned"} · Saved successfully. No statement or valuation has been recorded; this fund adds no amount to the total yet.</p>
                <p className="mt-1">Open the fund, then use Add / update → Add Investment to record the initial contribution. A statement is not required. Do not create the fund again.</p>
                <Link href={`/pms/${p.id}`}><Button variant="outline" size="sm" className="mt-2">Complete setup</Button></Link>
              </div>
            ))}
            <ChevronHoldingsTable
              testIdPrefix="pms"
              requireCompleteFinancialTotals
              xirrLabel="XIRR / return %"
              groupXirr={Object.fromEntries(Array.from(new Set(filtered.map(p => p.entityName || "Unassigned"))).map(group => {
                const result = summarizePmsReturns(filtered.filter(p => (p.entityName || "Unassigned") === group));
                return [group, { status: result.xirr == null ? "unavailable" as const : "calculated" as const,
                  value: result.xirr, reason: result.reason, label: result.xirr == null ? "Unavailable" : undefined,
                  partial: result.excludedPortfolios > 0, positionCount: result.includedPortfolios,
                  totalPositionCount: filtered.filter(p => (p.entityName || "Unassigned") === group).length,
                  description: `${result.label}: ${result.description} ${result.exclusionNote || ""}` }];
              }))}
              rows={filtered.map((pms): ChevronRow => ({
                id: `${pms.id}:${pms.entityId || "unassigned"}`,
                name: pms.name,
                subLabel: [pms.entityName, pms.contributionOnly ? "Recorded contribution · awaiting first statement" : null,
                  `${selectPmsDisplayReturn(pms).label} · ${formatAssetDate(selectPmsDisplayReturn(pms).date)}`,
                  pms.calculationStatus === "ok" && pms.latestReported ? `${pms.latestReported.label}: ${pms.latestReported.valuePct.toFixed(2)}% (${formatAssetDate(pms.latestReported.date)})` : null,
                  pms.irr == null ? pms.unavailableReason : null,
                  ...(pms.calculationWarnings || [])].filter(Boolean).join(" · "),
                groupId: pms.entityName || "Unassigned",
                groupLabel: pms.entityName || "Unassigned",
                irr: pms.irr ?? null,
                purchaseDate: pms.purchaseDate || null,
                quantity: null,
                avgCost: null,
                marketPrice: null,
                priceDate: pms.asOfDate || null,
                purchaseValue: pms.investedValue ?? null,
                currentValue: pms.latestValue ?? null,
                gainValue: pms.gainValue ?? null,
                gainPct: pms.gainPct ?? null,
                excludeFromGainTotals: isPmsAwaitingFirstStatement(pms),
                currency: pms.currency,
                entityName: pms.entityName || null,
                performanceEndpoint: `/api/portfolios/${pms.id}/real-irr`,
                detailActions: [
                  { label: pms.setupRequired ? "Complete setup" : "Reconstruct history", onClick: () => { window.location.href = `/pms/${pms.id}`; } },
                  { label: "Open fund page", onClick: () => { window.location.href = `/pms/${pms.id}`; } },
                ],
                menuActions: [{ label: "Move to Alternatives", onClick: () => setMovePms(pms) }],
              }))}
              editNotice="PMS values are statement-derived. Open the fund page to correct the underlying statement or contribution history; this consolidated row is read-only."
              purchaseDateLabel="Date of Inception"
              hideColumns={["quantity", "avgCost", "marketPrice"]}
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
                    <SortTh label="Fund Name" k="name" />
                    <SortTh label="Entity" k="entityName" />
                    <SortTh label="Manager / Provider" k="manager" />
                    <SortTh label="Current Value" k="latestValue" right />
                    <SortTh label="Holdings" k="holdingsCount" right />
                    <SortTh label="XIRR / return" k="irr" right />
                    <th className="px-4 py-3 text-right">Statement return</th>
                    <SortTh label="As of Date" k="asOfDate" right />
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((pms, serialIndex) => (
                    <tr
                      key={`${pms.id}:${pms.entityId || "unassigned"}`}
                      className="border-b border-border/30 last:border-0 hover:bg-muted/40 transition-colors group cursor-pointer"
                      data-testid={`row-pms-${pms.id}`}
                      onClick={() => window.location.href = `/pms/${pms.id}`}
                    >
                      {/* Fund name */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <AssetSerialNumber number={serialIndex + 1} />
                          <div className="size-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                            <Briefcase className="size-3.5 text-primary" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-sm truncate max-w-[200px]">{pms.name}</div>
                            {pms.setupRequired && <Badge variant="outline">Setup required</Badge>}
                            {pms.contributionOnly && <div className="text-xs text-muted-foreground">Recorded contribution · awaiting first statement</div>}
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
                          {pms.latestValue == null ? <span>Not recorded</span> : <AmountWithTooltip value={pms.latestValue} currency={pms.currency} display={fmtValue(pms.latestValue, pms.currency)} />}
                        </span>
                      </td>

                      {/* Holdings */}
                      <td className="px-4 py-3 text-right">
                        <span className="text-sm tabular-nums" data-testid={`text-pms-stocks-${pms.id}`}>
                          {pms.holdingsCount > 0 ? pms.holdingsCount : <span className="text-muted-foreground">—</span>}
                        </span>
                      </td>

                      {/* IRR */}
                      <td className="px-4 py-3 text-right">
                        {pms.irr != null ? (
                          <span
                            className={cn("font-mono text-sm tabular-nums", pms.irr >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}
                            data-testid={`text-pms-irr-${pms.id}`}
                          >
                            {pms.irr.toFixed(2)}%
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right text-xs">
                        <div className="text-muted-foreground">{selectPmsDisplayReturn(pms).label} · {formatAssetDate(selectPmsDisplayReturn(pms).date)}</div>
                        {pms.latestReported ? <><div>{pms.latestReported.valuePct.toFixed(2)}%</div><div className="text-muted-foreground">{pms.latestReported.label} · {formatAssetDate(pms.latestReported.date)}</div></> : "—"}
                      </td>
                      {/* As of date */}
                      <td className="px-4 py-3 text-right text-xs text-muted-foreground whitespace-nowrap">
                        {formatAssetDate(pms.asOfDate)}
                      </td>

                      {/* Actions */}
                      <td className="pr-3 py-3" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={e => { e.stopPropagation(); setStatementPms(pms); }}
                            className="p-1.5 rounded text-emerald-500 hover:bg-emerald-500/10 transition-colors"
                            data-testid={`button-import-statement-pms-${pms.id}`}
                            title="Import statement"
                          >
                            <Upload className="size-3.5" />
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
                          <ActionsMenu triggerLabel={`${pms.name} actions`} items={[
                            { label: "Move to Alternatives", onSelect: () => setMovePms(pms) },
                          ]} />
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
                  Total: <AmountWithTooltip
                    value={filtered.reduce((s, p) => s + (p.latestValue ?? 0), 0)}
                    display={fmtValue(filtered.reduce((s, p) => s + (p.latestValue ?? 0), 0))}
                  />
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Import PMS from Wealth Register — mandate selection */}
      <Dialog open={!!wrResult} onOpenChange={o => { if (!o) closeWr(); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import PMS from Wealth Register</DialogTitle>
          </DialogHeader>
          {wrResult && (
            <div className="space-y-3 mt-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="outline">{wrResult.mandates.length} PMS mandate{wrResult.mandates.length !== 1 ? "s" : ""} found</Badge>
                {wrResult.reportDate && <Badge>Report date: {formatAssetDate(wrResult.reportDate)}</Badge>}
                <span className="text-muted-foreground">Each selected mandate becomes its own PMS portfolio.</span>
              </div>

              <div className="rounded-lg border border-border/60 overflow-hidden">
                <div className="max-h-[22rem] overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-20 bg-muted text-[11px] uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-left w-8">
                          <input
                            type="checkbox"
                            checked={wrSelected.size === wrResult.mandates.length && wrResult.mandates.length > 0}
                            onChange={toggleWrAll}
                            data-testid="checkbox-wr-select-all"
                          />
                        </th>
                        <th className="px-3 py-2 text-left">PMS</th>
                        <th className="px-3 py-2 text-left">Entity</th>
                        <th className="px-3 py-2 text-right">Invested</th>
                        <th className="px-3 py-2 text-right">Current</th>
                        <th className="px-3 py-2 text-right">XIRR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wrResult.mandates.map((m: any, i: number) => (
                        <tr key={i} className="border-t border-border/40 hover:bg-muted/30" data-testid={`row-wr-mandate-${i}`}>
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={wrSelected.has(i)}
                              onChange={() => toggleWr(i)}
                              data-testid={`checkbox-wr-mandate-${i}`}
                            />
                          </td>
                          <td className="px-3 py-2 font-medium">{m.name}</td>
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
                <Button onClick={handleWrImport} disabled={wrSelected.size === 0 || importingWr} data-testid="button-confirm-wr-import">
                  {importingWr
                    ? <><Loader2 className="size-4 mr-2 animate-spin" />Importing…</>
                    : `Import ${wrSelected.size} PMS`}
                </Button>
              </div>
            </div>
          )}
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

      {/* Import Statement Dialog */}
      <ImportStatementDialog
        pms={statementPms}
        onClose={() => setStatementPms(null)}
      />

      {/* Statement-file import (asset-manager PDF/screenshot from the top Import button) */}
      <StatementFileImportDialog
        data={stmtImport}
        pmsList={pmsList || []}
        entities={entities || []}
        onClose={() => setStmtImport(null)}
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

// ─── Statement-file Import Dialog ─────────────────────────────────────────────
// Opened when the top "Import Excel/PDF" button receives an asset-manager
// statement PDF/screenshot. Figures are AI-extracted; the user picks which
// PMS portfolio the statement belongs to (or creates a new one), reviews the
// figures, and saves — creating a dated snapshot just like the per-fund flow.
function StatementFileImportDialog({ data, pmsList, entities, onClose }: {
  data: { parsed: any; file: File } | null;
  pmsList: PmsItem[];
  entities: any[];
  onClose: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Suggest an existing portfolio whose name/manager shares a meaningful word
  // with the extracted fund name (e.g. "Wallfort Ameya Fund" → "Wallfort PMS").
  const suggestedId = useMemo(() => {
    const fundName = (data?.parsed?.fundName || data?.file.name || "").toLowerCase();
    const stop = new Set(["pms", "fund", "the", "and", "ltd", "llp", "equity", "growth", "management", "advisors", "capital", "portfolio", "strategy", "multicap"]);
    const tokens = fundName.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((t: string) => t.length > 2 && !stop.has(t));
    if (!tokens.length) return null;
    // Prefer the portfolio with the newest data among name-token matches.
    const matches = pmsList.filter(p => {
      const hay = `${p.name} ${p.manager || ""}`.toLowerCase();
      return tokens.some((t: string) => hay.includes(t));
    });
    if (!matches.length) return null;
    return [...matches].sort((a, b) => (b.latestValue || 0) - (a.latestValue || 0))[0].id;
  }, [data, pmsList]);

  const [targetId, setTargetId] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [newEntityId, setNewEntityId] = useState("");
  const [form, setForm] = useState({ asOfDate: "", invested: "", currentValue: "", irrPct: "" });
  const [capitalFlows, setCapitalFlows] = useState<ExtractedCapitalFlow[]>([]);
  const [flowsSelected, setFlowsSelected] = useState<boolean[]>([]);
  const [saving, setSaving] = useState(false);
  const userTouchedTarget = useRef(false);

  // Initialize form whenever a new parse result arrives
  useEffect(() => {
    if (!data) return;
    const p = data.parsed || {};
    userTouchedTarget.current = false;
    setTargetId(suggestedId || "__new__");
    setNewName(p.fundName || "");
    setNewEntityId("");
    setForm({
      asOfDate: p.asOfDate || "",
      invested: p.invested != null ? String(p.invested) : "",
      currentValue: p.currentValue != null ? String(p.currentValue) : "",
      irrPct: p.irrPct != null ? String(p.irrPct) : "",
    });
    const flows: ExtractedCapitalFlow[] = Array.isArray(p.capitalFlows) ? p.capitalFlows : [];
    setCapitalFlows(flows);
    setFlowsSelected(flows.map(() => true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.file]);

  // If the portfolio list finishes loading after the dialog opened, apply the
  // suggested match — unless the user has already chosen a target themselves.
  useEffect(() => {
    if (data && suggestedId && !userTouchedTarget.current && targetId === "__new__") {
      setTargetId(suggestedId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestedId]);

  const handleSave = async () => {
    if (!data) return;
    const asOfDateIso = assetDateToIso(form.asOfDate);
    if (!asOfDateIso) {
      toast({ title: "Invalid statement date", description: "Use DD-MM-YY.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const figures = {
        statementReceipt: data.parsed?.statementReceipt,
        asOfDate: asOfDateIso,
        invested: form.invested === "" ? null : Number(form.invested),
        currentValue: Number(form.currentValue),
        irrPct: form.irrPct === "" ? null : Number(form.irrPct),
        rSI: data.parsed?.rSI ?? null,
        capitalFlows: capitalFlows.filter((_, i) => flowsSelected[i]),
        file: data.file,
      };
      let label = pmsList.find(p => p.id === targetId)?.name || "";
      let capitalBasis: string | undefined;
      if (targetId === "__new__") {
        // Atomic server-side create: portfolio + first statement in one
        // transaction, so a failure never leaves an empty portfolio behind.
        const created = await api.importNewPmsStatement({
          name: newName.trim(),
          entityId: newEntityId || undefined,
          ...figures,
        });
        label = created.portfolioName || newName.trim();
        capitalBasis = created.capitalBasis;
      } else {
        capitalBasis = (await api.addPmsStatement(targetId, figures)).capitalBasis;
      }
      queryClient.invalidateQueries({ queryKey: ["pms-list"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "Statement saved", description: `${label} updated as on ${formatAssetDate(asOfDateIso)}.${capitalBasis === "legacy_unverified" ? " Previous capital was preserved but is unverified. Import a statement explicitly showing initial investment to confirm it." : ""}` });
      onClose();
    } catch (err: any) {
      toast({ title: "Error saving statement", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const canSave =
    form.currentValue !== "" && Number(form.currentValue) > 0 &&
    (!data?.file || !!data?.parsed?.statementReceipt) &&
    !!assetDateToIso(form.asOfDate) &&
    (targetId !== "__new__" ? !!targetId : (newName.trim() !== "" && !!newEntityId));

  return (
    <Dialog open={!!data} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import PMS Statement</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Read from <span className="font-medium text-foreground">{data?.file.name}</span>
            {data?.parsed?.fundName ? <> — looks like <span className="font-medium text-foreground">{data.parsed.fundName}</span></> : null}.
            Review the figures and choose which fund this statement belongs to.
          </p>

          <div className="space-y-1">
            <Label className="text-xs">Fund / portfolio</Label>
            <Select value={targetId} onValueChange={v => { userTouchedTarget.current = true; setTargetId(v); }}>
              <SelectTrigger data-testid="select-stmt-import-target">
                <SelectValue placeholder="Choose fund…" />
              </SelectTrigger>
              <SelectContent>
                {[...pmsList].sort((a, b) => a.name.localeCompare(b.name)).map(p => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}{p.entityName ? ` — ${p.entityName}` : ""}
                  </SelectItem>
                ))}
                <SelectItem value="__new__">+ Create new PMS portfolio…</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {targetId === "__new__" && (
            <div className="grid grid-cols-1 gap-3 rounded-md border border-border/60 p-3">
              <div className="space-y-1">
                <Label className="text-xs">New portfolio name *</Label>
                <Input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. Wallfort Ameya Fund" data-testid="input-stmt-import-newname" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Investing entity *</Label>
                <Select value={newEntityId} onValueChange={setNewEntityId}>
                  <SelectTrigger data-testid="select-stmt-import-entity">
                    <SelectValue placeholder="Select entity…" />
                  </SelectTrigger>
                  <SelectContent>
                    {entities.map((e: any) => (
                      <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1 col-span-2">
              <Label className="text-xs">Statement date</Label>
              <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.asOfDate)} onChange={e => setForm({ ...form, asOfDate: e.target.value })} data-testid="input-stmt-import-asofdate" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Initial investment (₹)</Label>
              <Input readOnly={!!data?.file} inputMode="decimal" placeholder="Unavailable — existing capital preserved" value={form.invested} onChange={e => setForm({ ...form, invested: e.target.value })} data-testid="input-stmt-import-invested" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Current value (₹)</Label>
              <Input inputMode="decimal" placeholder="0" value={form.currentValue} onChange={e => setForm({ ...form, currentValue: e.target.value })} data-testid="input-stmt-import-current" />
            </div>
            <div className="space-y-1 col-span-2">
              <Label className="text-xs">Statement XIRR (%)</Label>
              <Input inputMode="decimal" placeholder="e.g. 13.14" value={form.irrPct} onChange={e => setForm({ ...form, irrPct: e.target.value })} data-testid="input-stmt-import-irr" />
            </div>
          </div>

          <PmsCapitalReview evidence={data?.parsed?.capitalEvidence} />
          <PmsCapitalFlowsReview
            flows={capitalFlows}
            selected={flowsSelected}
            onToggle={(i, checked) => setFlowsSelected(prev => prev.map((v, idx) => idx === i ? checked : v))}
            currencySymbol="₹"
          />

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={onClose} data-testid="button-cancel-stmt-import">Cancel</Button>
            <Button size="sm" disabled={!canSave || saving} onClick={handleSave} data-testid="button-save-stmt-import">
              {saving ? <><Loader2 className="size-3.5 mr-1.5 animate-spin" />Saving…</> : "Save statement"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Import Statement Dialog ──────────────────────────────────────────────────
// Reuses the same parse + save routes as PMSDetail's AddPmsStatementDialog.
// Surfaced here so users can upload statements directly from the list view.
function ImportStatementDialog({ pms, onClose }: { pms: PmsItem | null; onClose: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [parsing, setParsing] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [statementReview, setStatementReview] = useState<any>(null);
  const parseGeneration = useRef(0);
  const [form, setForm] = useState({ asOfDate: "", invested: "", currentValue: "", irrPct: "" });
  const [capitalFlows, setCapitalFlows] = useState<ExtractedCapitalFlow[]>([]);
  const [flowsSelected, setFlowsSelected] = useState<boolean[]>([]);

  const sym = !pms ? "₹" : pms.currency === "USD" ? "$" : pms.currency === "EUR" ? "€" : pms.currency === "GBP" ? "£" : "₹";

  const reset = () => {
    parseGeneration.current++;
    setStatementReview(null);
    setFileName(null);
    setUploadedFile(null);
    setParsing(false);
    setForm({ asOfDate: "", invested: "", currentValue: "", irrPct: "" });
    setCapitalFlows([]);
    setFlowsSelected([]);
  };

  const handleClose = () => { onClose(); reset(); };

  const handleFile = async (file: File | undefined | null) => {
    if (!file || !pms) return;
    const generation = ++parseGeneration.current;
    setStatementReview(null);
    setFileName(file.name);
    setUploadedFile(file);
    setParsing(true);
    try {
      const r = await api.parsePmsStatement(pms.id, file);
      if (generation !== parseGeneration.current) return;
      setStatementReview(r);
      setForm({
        asOfDate: r.asOfDate || "",
        invested: r.invested != null ? String(r.invested) : "",
        currentValue: r.currentValue != null ? String(r.currentValue) : "",
        irrPct: r.irrPct != null ? String(r.irrPct) : "",
      });
      const flows: ExtractedCapitalFlow[] = Array.isArray(r.capitalFlows) ? r.capitalFlows : [];
      setCapitalFlows(flows);
      setFlowsSelected(flows.map(() => true));
      if (r.errors?.length) {
        toast({ title: "Review needed", description: r.errors.join(" "), variant: "destructive" });
      } else {
        toast({ title: "Extracted", description: "Review the figures below, then save." });
      }
    } catch (err: any) {
      if (generation !== parseGeneration.current) return;
      toast({ title: "Could not read statement", description: err.message, variant: "destructive" });
    } finally {
      if (generation === parseGeneration.current) setParsing(false);
    }
  };

  const saveMutation = useMutation({
    mutationFn: () => api.addPmsStatement(pms!.id, {
      statementReceipt: statementReview?.statementReceipt,
      asOfDate: assetDateToIso(form.asOfDate)!,
      invested: form.invested === "" ? null : Number(form.invested),
      currentValue: Number(form.currentValue),
      irrPct: form.irrPct === "" ? null : Number(form.irrPct),
      capitalFlows: capitalFlows.filter((_, i) => flowsSelected[i]),
      file: uploadedFile,
    }),
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/pms"] });
      queryClient.invalidateQueries({ predicate: (q) => {
        const k = q.queryKey?.[0];
        return typeof k === "string" && (k.includes("snapshot") || k.includes("scorecard") || k.includes("portfolio") || k.includes("pms"));
      }});
      toast({ title: "Statement saved", description: `${pms?.name} updated.${data?.capitalBasis === "legacy_unverified" ? " Previous capital remains unverified; confirm it with an account-performance statement." : ""}` });
      handleClose();
    },
    onError: (err: any) => toast({ title: "Error saving statement", description: err.message, variant: "destructive" }),
  });

  const canSave = form.currentValue !== "" && Number(form.currentValue) > 0 && !!assetDateToIso(form.asOfDate) && !parsing
    && (!uploadedFile || !!statementReview?.statementReceipt);

  return (
    <Dialog open={!!pms} onOpenChange={open => { if (!open) handleClose(); }}>
      <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import Statement — {pms?.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Upload the statement PDF or screenshot. We'll extract the headline figures — review and edit before saving. This feeds the Performance Scorecard.
          </p>

          <label
            className="flex flex-col items-center justify-center gap-1 rounded-md border border-dashed border-input px-4 py-6 text-center cursor-pointer hover:bg-muted/50 transition-colors"
            data-testid="dropzone-pms-statement-list"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); handleFile(e.dataTransfer.files?.[0]); }}
          >
            <input
              type="file"
              accept=".pdf,image/*"
              className="hidden"
              data-testid="input-pms-statement-file-list"
              onClick={(e) => { e.currentTarget.value = ""; }}
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            {parsing
              ? <><Loader2 className="size-5 animate-spin text-muted-foreground mb-1" /><span className="text-sm text-muted-foreground">Reading statement…</span></>
              : <><Upload className="size-5 text-muted-foreground mb-1" /><span className="text-sm font-medium">{fileName ? fileName : "Drop statement or click to upload"}</span><span className="text-[11px] text-muted-foreground">PDF, PNG or JPG</span></>
            }
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1 col-span-2">
              <Label className="text-xs" htmlFor="stmt-asofdate">Statement date</Label>
              <Input
                id="stmt-asofdate"
                type="text"
                placeholder="DD-MM-YY"
                value={assetDateInputValue(form.asOfDate)}
                onChange={(e) => setForm({ ...form, asOfDate: e.target.value })}
                data-testid="input-stmt-asofdate"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="stmt-invested">Initial investment ({sym})</Label>
              <Input
                id="stmt-invested"
                readOnly={!!uploadedFile}
                inputMode="decimal"
                placeholder="0"
                value={form.invested}
                onChange={(e) => setForm({ ...form, invested: e.target.value })}
                data-testid="input-stmt-invested"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="stmt-current">Current value ({sym})</Label>
              <Input
                id="stmt-current"
                inputMode="decimal"
                placeholder="0"
                value={form.currentValue}
                onChange={(e) => setForm({ ...form, currentValue: e.target.value })}
                data-testid="input-stmt-current"
              />
            </div>
            <div className="space-y-1 col-span-2">
              <Label className="text-xs" htmlFor="stmt-irr">Statement XIRR (%)</Label>
              <Input
                id="stmt-irr"
                inputMode="decimal"
                placeholder="e.g. 18.42"
                value={form.irrPct}
                onChange={(e) => setForm({ ...form, irrPct: e.target.value })}
                data-testid="input-stmt-irr"
              />
            </div>
          </div>

          <PmsCapitalReview evidence={statementReview?.capitalEvidence} />
          <PmsCapitalFlowsReview
            flows={capitalFlows}
            selected={flowsSelected}
            onToggle={(i, checked) => setFlowsSelected(prev => prev.map((v, idx) => idx === i ? checked : v))}
            currencySymbol={sym}
          />

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={handleClose} data-testid="button-cancel-stmt">Cancel</Button>
            <Button
              size="sm"
              disabled={!canSave || saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              data-testid="button-save-stmt"
            >
              {saveMutation.isPending ? <><Loader2 className="size-3.5 mr-1.5 animate-spin" />Saving…</> : "Save statement"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
