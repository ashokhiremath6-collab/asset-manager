import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { entityShortName } from "@/lib/entity-utils";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { Checkbox } from "@/components/ui/checkbox";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { useToast } from "@/hooks/use-toast";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import {
  Plus, Landmark, Pencil, TrendingUp, TrendingDown,
  IndianRupee, ChevronDown, ChevronRight, Building2, CircleDollarSign,
  ArrowUpRight, ArrowDownRight, AlertTriangle, Upload, FileSpreadsheet,
  Loader2, Check, List, LayoutGrid
} from "lucide-react";
import { ActionsMenu } from "@/components/ActionsMenu";
import { ManualCashFlowEntryPanel } from "@/components/ManualCashFlowEntryPanel";
import { PrivateInvestmentHistoryPanel } from "@/components/PrivateInvestmentHistoryPanel";

const STAGES = ["Pre-Seed", "Seed", "Series A", "Series B", "Series C", "Series D+", "Pre-IPO", "Growth", "Buyout", "Other"];
const INSTRUMENTS = ["Equity", "CCPS", "CCD", "SAFE", "Convertible Note", "Preference Shares", "Warrants", "Other"];
const STATUSES = ["Active", "Partially Exited", "Exited", "Written Off"];
const SECTORS = [
  "Technology", "Fintech", "Healthcare", "Consumer", "E-commerce", "SaaS",
  "EdTech", "AgriTech", "CleanTech", "Logistics", "Real Estate", "Manufacturing",
  "D2C", "Media", "Deep Tech", "AI/ML", "Crypto/Web3", "Other"
];

const EMPTY_FORM = {
  companyName: "",
  entityId: "",
  sector: "",
  stage: "",
  instrumentType: "Equity",
  investmentDate: "",
  quantity: "",
  avgCost: "",
  marketPrice: "",
  amountInvested: "",
  currentValuation: "",
  stakePct: "",
  currency: "INR",
  status: "Active",
  exitDate: "",
  exitAmount: "",
  notes: "",
  contactPerson: "",
};

function statusColor(status: string) {
  switch (status) {
    case "Active": return "bg-emerald-500/10 text-emerald-700 border-emerald-500/20";
    case "Partially Exited": return "bg-blue-500/10 text-blue-600 border-blue-500/20";
    case "Exited": return "bg-amber-500/10 text-amber-600 border-amber-500/20";
    case "Written Off": return "bg-red-500/10 text-red-600 border-red-500/20";
    default: return "bg-muted text-muted-foreground";
  }
}

function fmtCurrency(val: number | null | undefined, currency: string = "INR") {
  if (val == null) return "—";
  return formatCurrency(val, currency as CurrencyCode);
}

function fmtMoic(val: number | null | undefined) {
  if (val == null) return "—";
  return `${val.toFixed(2)}x`;
}

function fmtPct(val: number | null | undefined) {
  if (val == null) return "—";
  return `${val.toFixed(2)}%`;
}

function gainPct(invested: number | null | undefined, current: number | null | undefined) {
  if (!invested || !current || invested === 0) return null;
  return ((current - invested) / invested) * 100;
}

export default function PrivateInvestments() {
  const globalEntityFilter = useEntityFilter();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState("");
  const [moveToPeInvestment, setMoveToPeInvestment] = useState<any | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [expandedEntities, setExpandedEntities] = useState<Set<string>>(new Set(["all"]));
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");
  const [showImport, setShowImport] = useState(false);
  const [importParsing, setImportParsing] = useState(false);
  const [importData, setImportData] = useState<any>(null);
  const [importSelected, setImportSelected] = useState<Set<number>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: summary, isLoading } = useQuery({
    queryKey: ["private-investments-summary"],
    queryFn: api.getPrivateInvestmentsSummary,
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const { data: allInvestments } = useQuery({
    queryKey: ["private-investments"],
    queryFn: api.getPrivateInvestments,
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPrivateInvestment(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["private-investments"] });
      queryClient.invalidateQueries({ queryKey: ["private-investments-summary"] });
      setShowCreate(false);
      setForm({ ...EMPTY_FORM });
      toast({ title: "Investment added" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => api.updatePrivateInvestment(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["private-investments"] });
      queryClient.invalidateQueries({ queryKey: ["private-investments-summary"] });
      setShowCreate(false);
      setEditingId(null);
      setForm({ ...EMPTY_FORM });
      toast({ title: "Investment updated" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePrivateInvestment(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["private-investments"] });
      queryClient.invalidateQueries({ queryKey: ["private-investments-summary"] });
      toast({ title: "Investment deleted" });
    },
  });

  const moveToPeMutation = useMutation({
    mutationFn: (id: string) => api.movePrivateInvestmentToPrivateEquity(id),
    onSuccess: () => {
      queryClient.invalidateQueries();
      setMoveToPeInvestment(null);
      toast({ title: "Moved to Private Equity" });
    },
    onError: (err: any) => {
      toast({ title: "Could not move investment", description: err.message, variant: "destructive" });
    },
  });

  const importMutation = useMutation({
    mutationFn: (investments: any[]) => api.bulkCreatePrivateInvestments(investments),
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["private-investments"] });
      queryClient.invalidateQueries({ queryKey: ["private-investments-summary"] });
      setShowImport(false);
      setImportData(null);
      setImportSelected(new Set());
      toast({
        title: `Imported ${data.imported} investments`,
        description: data.skippedManual
          ? `${data.skippedManual} manual investment${data.skippedManual === 1 ? "" : "s"} skipped to preserve manual entries.`
          : undefined,
      });
    },
    onError: (err: any) => toast({ title: "Import failed", description: err.message, variant: "destructive" }),
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportParsing(true);
    setShowImport(true);
    try {
      const result = await api.importPrivateInvestmentsExcel(file);
      setImportData(result);
      setImportSelected(new Set(result.investments.map((_: any, i: number) => i)));
    } catch (err: any) {
      toast({ title: "Parse failed", description: err.message, variant: "destructive" });
      setShowImport(false);
    } finally {
      setImportParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleConfirmImport = () => {
    if (!importData?.investments) return;
    const selectedRaw = importData.investments.filter((_: any, i: number) => importSelected.has(i));
    const selected = selectedRaw.map((investment: any) => ({
      ...investment,
      investmentDate: investment.investmentDate ? assetDateToIso(investment.investmentDate) : null,
      exitDate: investment.exitDate ? assetDateToIso(investment.exitDate) : null,
    }));
    if (selected.length === 0) {
      toast({ title: "No investments selected", variant: "destructive" });
      return;
    }
    if (selected.some((investment: any, index: number) =>
      (selectedRaw[index].investmentDate && !investment.investmentDate) ||
      (selectedRaw[index].exitDate && !investment.exitDate)
    )) {
      toast({ title: "Invalid imported date", description: "Review the investment and exit dates before saving.", variant: "destructive" });
      return;
    }
    importMutation.mutate(selected);
  };

  const toggleImportSelect = (idx: number) => {
    setImportSelected(prev => {
      const next = new Set(prev);
      next.has(idx) ? next.delete(idx) : next.add(idx);
      return next;
    });
  };

  const toggleAllImport = () => {
    if (!importData?.investments) return;
    if (importSelected.size === importData.investments.length) {
      setImportSelected(new Set());
    } else {
      setImportSelected(new Set(importData.investments.map((_: any, i: number) => i)));
    }
  };

  const handleSubmit = () => {
    const investmentDate = form.investmentDate ? assetDateToIso(form.investmentDate) : null;
    const exitDate = form.exitDate ? assetDateToIso(form.exitDate) : null;
    if ((form.investmentDate && !investmentDate) || (form.exitDate && !exitDate)) {
      toast({ title: "Invalid date", description: "Use DD-MM-YY.", variant: "destructive" });
      return;
    }
    const numericValue = (raw: string, label: string) => {
      if (!raw.trim()) return null;
      const value = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(value) || value < 0) throw new Error(`${label} must be a nonnegative finite number`);
      return value;
    };
    let payload: any;
    try {
      payload = {
        companyName: form.companyName,
        entityId: form.entityId || null,
        sector: form.sector || null,
        stage: form.stage || null,
        instrumentType: form.instrumentType || null,
        investmentDate,
        quantity: numericValue(form.quantity, "Quantity / Units"),
        avgCost: numericValue(form.avgCost, "Average Cost"),
        marketPrice: numericValue(form.marketPrice, "Current Market Price"),
        amountInvested: numericValue(form.amountInvested, "Amount Invested"),
        currentValuation: numericValue(form.currentValuation, "Current Valuation"),
        stakePct: numericValue(form.stakePct, "Stake %"),
        currency: form.currency || "INR",
        status: form.status || "Active",
        exitDate,
        exitAmount: numericValue(form.exitAmount, "Exit Amount"),
        notes: form.notes || null,
        contactPerson: form.contactPerson || null,
      };
    } catch (error: any) {
      toast({ title: "Invalid amount", description: error.message, variant: "destructive" });
      return;
    }
    if (editingId) {
      updateMutation.mutate({ id: editingId, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const openEdit = (inv: any) => {
    setForm({
      companyName: inv.companyName || "",
      entityId: inv.entityId || "",
      sector: inv.sector || "",
      stage: inv.stage || "",
      instrumentType: inv.instrumentType || "Equity",
      investmentDate: inv.investmentDate || "",
      quantity: inv.quantity?.toString() ?? "",
      avgCost: inv.avgCost?.toString() ?? "",
      marketPrice: inv.marketPrice?.toString() ?? "",
      amountInvested: inv.amountInvested?.toString() || "",
      currentValuation: inv.currentValuation?.toString() || "",
      stakePct: inv.stakePct?.toString() || "",
      currency: inv.currency || "INR",
      status: inv.status || "Active",
      exitDate: inv.exitDate || "",
      exitAmount: inv.exitAmount?.toString() || "",
      notes: inv.notes || "",
      contactPerson: inv.contactPerson || "",
    });
    setEditingId(inv.id);
    setShowCreate(true);
  };

  const toggleEntity = (name: string) => {
    setExpandedEntities(prev => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  };

  const filteredInvestments = (allInvestments || []).filter((i: any) =>
    (filterStatus === "all" || i.status === filterStatus) && globalEntityFilter.matchesId(i.entityId)
  );

  const entityMap = Object.fromEntries((entities || []).map((e: any) => [e.id, e.name]));
  const groupedByEntity: Record<string, any[]> = {};
  for (const inv of filteredInvestments) {
    const entityName = inv.entityId ? entityMap[inv.entityId] || "Unassigned" : "Unassigned";
    if (!groupedByEntity[entityName]) groupedByEntity[entityName] = [];
    groupedByEntity[entityName].push(inv);
  }

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-28 rounded-lg" />)}
        </div>
        <Skeleton className="h-[400px] w-full rounded-lg" />
      </div>
    );
  }

  // When the master entity filter is active, derive summary numbers from the
  // filtered investment list so cards match the visible rows.
  const globallyFiltered = (allInvestments || []).filter((i: any) => globalEntityFilter.matchesId(i.entityId));
  const derivedSummary = (() => {
    const invested = globallyFiltered.reduce((s: number, i: any) => s + (i.amountInvested || 0), 0);
    const current = globallyFiltered.reduce((s: number, i: any) => s + (i.status === "Active" ? (i.currentValuation || 0) : 0), 0);
    const proceeds = globallyFiltered.reduce((s: number, i: any) => s + (i.exitAmount || 0), 0);
    return {
      totalInvestments: globallyFiltered.length,
      activeCount: globallyFiltered.filter((i: any) => i.status === "Active").length,
      exitedCount: globallyFiltered.filter((i: any) => i.status === "Exited").length,
      writtenOffCount: globallyFiltered.filter((i: any) => i.status === "Written Off").length,
      totalInvested: invested,
      totalCurrentValue: current,
      totalExitProceeds: proceeds,
      overallMoic: invested > 0 ? (current + proceeds) / invested : 0,
    } as any;
  })();
  const displaySummary = globalEntityFilter.isActive ? derivedSummary : summary;

  const totalUnrealizedGainPct = displaySummary?.totalInvested > 0
    ? ((displaySummary.totalCurrentValue - displaySummary.totalInvested) / displaySummary.totalInvested) * 100
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-pi-title">Private Investments</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Track unlisted, pre-IPO, and startup investments
          </p>
        </div>
        <AssetEntryMenu>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={handleFileUpload}
            data-testid="input-pi-import-file"
          />
          <Button
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            data-testid="button-import-pi"
          >
            <Upload className="size-4 mr-2" /> Import Excel
          </Button>
          <DeleteAllButton endpoint="/api/private-investments" queryKey="private-investments" count={allInvestments?.length ?? 0} itemLabel="investment" extraInvalidateKeys={["private-investments-summary"]} />
        <Dialog open={showCreate} onOpenChange={(open) => { setShowCreate(open); if (!open) { setEditingId(null); setForm({ ...EMPTY_FORM }); } }}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-pi">
              <Plus className="size-4 mr-2" /> Add Investment
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingId ? "Edit Investment" : "Add Private Investment"}</DialogTitle>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-4 mt-4">
              <div className="col-span-2">
                <Label>Company / Fund Name *</Label>
                <Input
                  data-testid="input-pi-company"
                  placeholder="e.g., Acme Corp, XYZ Fund"
                  value={form.companyName}
                  onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                />
              </div>
              <div>
                <Label>Investing Entity</Label>
                <Select value={form.entityId} onValueChange={(v) => setForm({ ...form, entityId: v })}>
                  <SelectTrigger data-testid="select-pi-entity">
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
                <Label>Sector</Label>
                <Select value={form.sector} onValueChange={(v) => setForm({ ...form, sector: v })}>
                  <SelectTrigger data-testid="select-pi-sector">
                    <SelectValue placeholder="Select sector..." />
                  </SelectTrigger>
                  <SelectContent>
                    {SECTORS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Stage</Label>
                <Select value={form.stage} onValueChange={(v) => setForm({ ...form, stage: v })}>
                  <SelectTrigger data-testid="select-pi-stage">
                    <SelectValue placeholder="Select stage..." />
                  </SelectTrigger>
                  <SelectContent>
                    {STAGES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Instrument Type</Label>
                <Select value={form.instrumentType} onValueChange={(v) => setForm({ ...form, instrumentType: v })}>
                  <SelectTrigger data-testid="select-pi-instrument">
                    <SelectValue placeholder="Select instrument..." />
                  </SelectTrigger>
                  <SelectContent>
                    {INSTRUMENTS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Investment Date</Label>
                <Input
                  data-testid="input-pi-date"
                  type="text"
                  placeholder="DD-MM-YY"
                  value={assetDateInputValue(form.investmentDate)}
                  onChange={(e) => setForm({ ...form, investmentDate: e.target.value })}
                />
              </div>
              <div>
                <Label>Quantity / Units</Label>
                <Input
                  data-testid="input-pi-quantity"
                  type="number"
                  min="0"
                  step="any"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                />
              </div>
              <div>
                <Label>Average Cost</Label>
                <Input
                  data-testid="input-pi-avg-cost"
                  type="number"
                  min="0"
                  step="any"
                  value={form.avgCost}
                  onChange={(e) => setForm({ ...form, avgCost: e.target.value })}
                />
              </div>
              <div>
                <Label>Current Market Price</Label>
                <Input
                  data-testid="input-pi-market-price"
                  type="number"
                  min="0"
                  step="any"
                  value={form.marketPrice}
                  onChange={(e) => setForm({ ...form, marketPrice: e.target.value })}
                />
              </div>
              <div>
                <Label>Amount Invested</Label>
                <Input
                  data-testid="input-pi-amount"
                  type="number"
                  min="0"
                  placeholder="e.g., 5000000"
                  value={form.amountInvested}
                  onChange={(e) => setForm({ ...form, amountInvested: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">Changing this total updates average cost when units are available. Current valuation stays separate.</p>
              </div>
              <div>
                <Label>Current Valuation</Label>
                <Input
                  data-testid="input-pi-valuation"
                  type="number"
                  min="0"
                  placeholder="e.g., 15000000"
                  value={form.currentValuation}
                  onChange={(e) => setForm({ ...form, currentValuation: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">Changing this total updates market price when units are available.</p>
              </div>
              <div>
                <Label>Stake %</Label>
                <Input
                  data-testid="input-pi-stake"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="e.g., 2.5"
                  value={form.stakePct}
                  onChange={(e) => setForm({ ...form, stakePct: e.target.value })}
                />
              </div>
              <div>
                <Label>Currency</Label>
                <Select value={form.currency} onValueChange={(v) => setForm({ ...form, currency: v })}>
                  <SelectTrigger data-testid="select-pi-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="INR">INR</SelectItem>
                    <SelectItem value="USD">USD</SelectItem>
                    <SelectItem value="EUR">EUR</SelectItem>
                    <SelectItem value="GBP">GBP</SelectItem>
                    <SelectItem value="SGD">SGD</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Status</Label>
                <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                  <SelectTrigger data-testid="select-pi-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {(form.status === "Exited" || form.status === "Partially Exited") && (
                <>
                  <div>
                    <Label>Exit Date</Label>
                    <Input
                      data-testid="input-pi-exit-date"
                      type="text"
                      placeholder="DD-MM-YY"
                      value={assetDateInputValue(form.exitDate)}
                      onChange={(e) => setForm({ ...form, exitDate: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label>Exit Amount</Label>
                    <Input
                      data-testid="input-pi-exit-amount"
                      type="number"
                      min="0"
                      placeholder="Exit proceeds"
                      value={form.exitAmount}
                      onChange={(e) => setForm({ ...form, exitAmount: e.target.value })}
                    />
                  </div>
                </>
              )}
              <div>
                <Label>Contact Person</Label>
                <Input
                  data-testid="input-pi-contact"
                  placeholder="Key contact"
                  value={form.contactPerson}
                  onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Label>Notes / Thesis</Label>
                <Textarea
                  data-testid="input-pi-notes"
                  placeholder="Investment thesis, key risks, upcoming milestones..."
                  rows={3}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>
            </div>
            <DialogFooter className="mt-4">
              <Button
                data-testid="button-save-pi"
                onClick={handleSubmit}
                disabled={!form.companyName || createMutation.isPending || updateMutation.isPending}
              >
                {editingId ? "Update" : "Add Investment"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </AssetEntryMenu>
      </div>

      <PrivateInvestmentHistoryPanel matches={id => globalEntityFilter.matchesId(id)} scopeLabel={globalEntityFilter.label} />
      <ManualCashFlowEntryPanel title="Private investment transactions & dated valuations" actionLabel="Record transaction / dated valuation" targets={filteredInvestments.map((investment: any) => ({ assetClass: "PRIVATE_INVESTMENT" as const, id: investment.id, name: investment.companyName, currency: investment.currency || "INR" }))} />

      {/* Import Preview Dialog */}
      <Dialog open={showImport} onOpenChange={(open) => { if (!open) { setShowImport(false); setImportData(null); setImportSelected(new Set()); } }}>
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="size-5" />
              Import Private Investments
            </DialogTitle>
          </DialogHeader>
          {importParsing ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <Loader2 className="size-8 animate-spin text-primary" />
              <p className="text-sm text-muted-foreground">Parsing Excel file...</p>
            </div>
          ) : importData ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  Found <span className="font-semibold text-foreground">{importData.count}</span> private investments
                  {importData.asOfDate && <span> as of {formatAssetDate(importData.asOfDate)}</span>}
                </p>
                <p className="text-sm text-muted-foreground">
                  {importSelected.size} of {importData.count} selected
                </p>
              </div>
              <div className="border rounded-lg overflow-auto max-h-[calc(100vh-280px)]">
                <Table>
                  <TableHeader>
                    <TableRow className="text-xs">
                      <TableHead className="w-10 pl-3">
                        <Checkbox
                          checked={importSelected.size === importData.investments.length}
                          onCheckedChange={toggleAllImport}
                          data-testid="checkbox-import-all"
                        />
                      </TableHead>
                      <TableHead>Company</TableHead>
                      <TableHead>Entity</TableHead>
                      <TableHead className="text-right">Quantity / Units</TableHead>
                      <TableHead className="text-right">Average Cost</TableHead>
                      <TableHead className="text-right">Current Market Price</TableHead>
                      <TableHead className="text-right">Invested</TableHead>
                      <TableHead className="text-right">Current Valuation</TableHead>
                      <TableHead className="text-right">MOIC</TableHead>
                      <TableHead className="text-right">XIRR %</TableHead>
                      <TableHead>Currency</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {importData.investments.map((inv: any, idx: number) => (
                      <TableRow key={idx} className={importSelected.has(idx) ? "" : "opacity-40"}>
                        <TableCell className="pl-3">
                          <Checkbox
                            checked={importSelected.has(idx)}
                            onCheckedChange={() => toggleImportSelect(idx)}
                            data-testid={`checkbox-import-${idx}`}
                          />
                        </TableCell>
                        <TableCell className="font-medium text-sm">{inv.companyName}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{inv.entityName || "—"}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{inv.quantity != null ? inv.quantity.toLocaleString("en-IN", { maximumFractionDigits: 4 }) : "—"}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{inv.avgCost != null ? fmtCurrency(inv.avgCost, inv.currency || "INR") : "—"}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{inv.marketPrice != null ? fmtCurrency(inv.marketPrice, inv.currency || "INR") : "—"}</TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {inv.amountInvested != null ? <AmountWithTooltip value={inv.amountInvested} currency={inv.currency || "INR"} display={fmtCurrency(inv.amountInvested, inv.currency || "INR")} /> : "—"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {inv.currentValuation != null ? <AmountWithTooltip value={inv.currentValuation} currency={inv.currency || "INR"} display={fmtCurrency(inv.currentValuation, inv.currency || "INR")} /> : "—"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {inv.moic != null ? `${inv.moic.toFixed(2)}x` : "—"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {inv.irr != null ? `${inv.irr.toFixed(2)}%` : "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">{inv.currency || "INR"}</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                Existing investments with matching company name and entity will be updated with latest valuations.
              </p>
              <DialogFooter>
                <Button variant="outline" onClick={() => { setShowImport(false); setImportData(null); }}>
                  Cancel
                </Button>
                <Button
                  onClick={handleConfirmImport}
                  disabled={importSelected.size === 0 || importMutation.isPending}
                  data-testid="button-confirm-import"
                >
                  {importMutation.isPending ? (
                    <><Loader2 className="size-4 mr-2 animate-spin" /> Importing...</>
                  ) : (
                    <><Check className="size-4 mr-2" /> Import {importSelected.size} Investments</>
                  )}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4" data-private>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Invested</p>
                <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pi-total-invested">
                  {displaySummary?.totalInvested != null
                    ? <AmountWithTooltip value={displaySummary.totalInvested} display={fmtCurrency(displaySummary.totalInvested)} />
                    : "—"}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">{displaySummary?.totalInvestments || 0} investments</p>
              </div>
              <div className="size-9 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0 ml-3">
                <IndianRupee className="size-4 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current Value (Active)</p>
                <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pi-current-value">
                  {displaySummary?.totalCurrentValue != null
                    ? <AmountWithTooltip value={displaySummary.totalCurrentValue} display={fmtCurrency(displaySummary.totalCurrentValue)} />
                    : "—"}
                </p>
                {totalUnrealizedGainPct !== 0 && (
                  <p className={`text-xs mt-0.5 flex items-center gap-0.5 ${totalUnrealizedGainPct >= 0 ? "text-emerald-600 font-semibold" : "text-red-600"}`}>
                    {totalUnrealizedGainPct >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                    {Math.abs(totalUnrealizedGainPct).toFixed(2)}% unrealized
                  </p>
                )}
              </div>
              <div className="size-9 rounded-lg bg-emerald-500/10 flex items-center justify-center flex-shrink-0 ml-3">
                <TrendingUp className="size-4 text-emerald-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Overall MOIC</p>
                <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pi-moic">
                  {fmtMoic(displaySummary?.overallMoic)}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">{displaySummary?.activeCount || 0} active</p>
              </div>
              <div className="size-9 rounded-lg bg-violet-500/10 flex items-center justify-center flex-shrink-0 ml-3">
                <CircleDollarSign className="size-4 text-violet-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Exits / Write-offs</p>
                <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pi-exits">
                  {displaySummary?.exitedCount || 0} / {displaySummary?.writtenOffCount || 0}
                </p>
                {(displaySummary?.totalExitProceeds || 0) > 0 && (
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Proceeds: <AmountWithTooltip value={displaySummary.totalExitProceeds} display={fmtCurrency(displaySummary.totalExitProceeds)} />
                  </p>
                )}
              </div>
              <div className="size-9 rounded-lg bg-amber-500/10 flex items-center justify-center flex-shrink-0 ml-3">
                <Landmark className="size-4 text-amber-600" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-muted-foreground">Filter:</span>
        {["all", ...STATUSES].map(s => (
          <Button
            key={s}
            size="sm"
            variant={filterStatus === s ? "default" : "outline"}
            className="h-7 text-xs"
            onClick={() => setFilterStatus(s)}
            data-testid={`button-filter-${s.toLowerCase().replace(/\s+/g, "-")}`}
          >
            {s === "all" ? "All" : s}
          </Button>
        ))}
        <div className="ml-auto flex rounded-md border border-border overflow-hidden">
          <button
            className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
            onClick={() => setViewMode("chevron")}
            data-testid="button-pi-view-chevron"
          >
            <List className="size-3.5" /> Sections
          </button>
          <button
            className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
            onClick={() => setViewMode("flat")}
            data-testid="button-pi-view-flat"
          >
            <LayoutGrid className="size-3.5" /> Detailed
          </button>
        </div>
      </div>

      {/* Investments — Chevron (default) or Detailed by Entity */}
      {filteredInvestments.length > 0 && viewMode === "chevron" ? (
        <Card>
          <CardContent className="p-0">
            <ChevronHoldingsTable
              testIdPrefix="pi"
              rows={filteredInvestments.map((inv: any): ChevronRow => {
                const current = inv.status === "Exited" ? inv.exitAmount : inv.currentValuation;
                const purchase = inv.amountInvested;
                const gv = current != null && purchase != null ? current - purchase : null;
                const gp = gainPct(purchase, current);
                return {
                  id: inv.id,
                  name: inv.companyName,
                  subLabel: inv.entityId ? entityMap[inv.entityId] || null : null,
                  groupId: inv.sector || "Other",
                  groupLabel: inv.sector || "Other",
                  irr: inv.irr ?? null,
                  purchaseDate: inv.investmentDate || null,
                  quantity: inv.quantity ?? null,
                  avgCost: inv.avgCost ?? null,
                  marketPrice: inv.marketPrice ?? null,
                  priceDate: null,
                  purchaseValue: purchase ?? null,
                  currentValue: current ?? null,
                  gainValue: gv,
                  gainPct: gp,
                  currency: inv.currency || "INR",
                  manualCashFlowTarget: { assetClass: "PRIVATE_INVESTMENT", id: inv.id, name: inv.companyName, currency: inv.currency || "INR" },
                  entityName: inv.entityId ? entityMap[inv.entityId] || null : null,
                  menuActions: [
                    {
                      label: "Move to Private Equity",
                      onClick: () => setMoveToPeInvestment(inv),
                    },
                    ...(inv.source === "Manual" && !inv.correction ? [{
                      label: "Delete entry",
                      destructive: true,
                      onClick: () => {
                        setConfirmDeleteId(inv.id);
                        setConfirmDeleteName(inv.companyName);
                      },
                    }] : []),
                  ],
                };
              })}
              editEndpoint={(id) => `/api/holding-corrections/private_investment/${id}`}
              editNotice="Corrections retain the original evidence. Changing Amount Invested updates average cost; changing Current Valuation updates market price when units are available. These two totals remain separate."
              editMethod="POST"
              correctionFamily="private_investment"
              editSaveLabel="Record correction"
              editFields={[{ key: "name", apiKey: "companyName", label: "Company Name" }, { key: "quantity", apiKey: "quantity", label: "Quantity / Units" }, { key: "avgCost", apiKey: "avgCost", label: "Average Cost" }, { key: "marketPrice", apiKey: "marketPrice", label: "Current Market Price" }, { key: "purchaseValue", apiKey: "amountInvested", label: "Amount Invested" }, { key: "currentValue", apiKey: "currentValuation", label: "Current Valuation" }, { key: "purchaseDate", apiKey: "investmentDate", label: "Investment Date" }]}
            />
          </CardContent>
        </Card>
      ) : filteredInvestments.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <Landmark className="size-12 text-muted-foreground/30 mx-auto mb-4" />
            <h3 className="font-semibold text-lg">No private investments yet</h3>
            <p className="text-muted-foreground text-sm mt-1">
              Add your first private or unlisted investment to get started.
            </p>
          </CardContent>
        </Card>
      ) : (
        Object.entries(groupedByEntity).map(([entityName, investments]) => {
          const isExpanded = expandedEntities.has("all") || expandedEntities.has(entityName);
          const entityTotal = investments.reduce((s: number, i: any) => s + (i.amountInvested || 0), 0);
          const entityCurrentVal = investments.filter((i: any) => i.status === "Active").reduce((s: number, i: any) => s + (i.currentValuation || 0), 0);

          return (
            <Card key={entityName}>
              <CardHeader
                className="cursor-pointer hover:bg-muted/50 transition-colors py-4"
                onClick={() => toggleEntity(entityName)}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {isExpanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                    <Building2 className="size-4 text-muted-foreground" />
                    <CardTitle className="text-base">{entityShortName(entityName)}</CardTitle>
                    <Badge variant="secondary" className="text-xs">{investments.length}</Badge>
                  </div>
                  <div className="flex items-center gap-4 text-sm" data-private>
                    <span className="text-muted-foreground">
                      Invested: <span className="font-mono font-medium text-foreground"><AmountWithTooltip value={entityTotal} display={fmtCurrency(entityTotal)} /></span>
                    </span>
                    <span className="text-muted-foreground">
                      Current: <span className="font-mono font-medium text-foreground"><AmountWithTooltip value={entityCurrentVal} display={fmtCurrency(entityCurrentVal)} /></span>
                    </span>
                  </div>
                </div>
              </CardHeader>
              {isExpanded && (
                <CardContent className="pt-0 px-0 overflow-auto max-h-[calc(100vh-280px)]">
                  <Table>
                    <TableHeader>
                      <TableRow className="text-xs">
                        <TableHead className="pl-6">S.No. / Company</TableHead>
                        <TableHead>Stage</TableHead>
                        <TableHead>Instrument</TableHead>
                        <TableHead className="text-right">Quantity / Units</TableHead>
                        <TableHead className="text-right">Average Cost</TableHead>
                        <TableHead className="text-right">Current Market Price</TableHead>
                        <TableHead className="text-right">Invested</TableHead>
                        <TableHead className="text-right">Current Valuation</TableHead>
                        <TableHead className="text-right">MOIC</TableHead>
                        <TableHead className="text-right">Gain %</TableHead>
                        <TableHead className="text-right">XIRR %</TableHead>
                        <TableHead className="text-right">Stake %</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right pr-6">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody data-private>
                      {investments.map((inv: any, serialIndex: number) => {
                        const gPct = gainPct(inv.amountInvested, inv.status === "Exited" ? inv.exitAmount : inv.currentValuation);
                        return (
                          <TableRow key={inv.id} data-testid={`row-pi-${inv.id}`}>
                            <TableCell className="pl-6">
                              <div>
                                <AssetSerialNumber number={serialIndex + 1} /><span className="font-medium text-sm">{inv.companyName}</span>
                                {inv.sector && <span className="text-[10px] text-muted-foreground ml-1.5">{inv.sector}</span>}
                              </div>
                              {inv.investmentDate && (
                                <span className="text-[10px] text-muted-foreground">{formatAssetDate(inv.investmentDate)}</span>
                              )}
                            </TableCell>
                            <TableCell>
                              {inv.stage && <Badge variant="outline" className="text-[10px] font-normal">{inv.stage}</Badge>}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">{inv.instrumentType || "—"}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{inv.quantity != null ? inv.quantity.toLocaleString("en-IN", { maximumFractionDigits: 4 }) : "—"}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{inv.avgCost != null ? fmtCurrency(inv.avgCost, inv.currency) : "—"}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{inv.marketPrice != null ? fmtCurrency(inv.marketPrice, inv.currency) : "—"}</TableCell>
                            <TableCell className="text-right font-mono text-xs">
                              {inv.amountInvested != null
                                ? <AmountWithTooltip value={inv.amountInvested} currency={inv.currency} display={fmtCurrency(inv.amountInvested, inv.currency)} />
                                : "—"}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs">
                              {inv.status === "Exited"
                                ? inv.exitAmount != null
                                  ? <AmountWithTooltip value={inv.exitAmount} currency={inv.currency} display={fmtCurrency(inv.exitAmount, inv.currency)} />
                                  : "—"
                                : inv.currentValuation != null
                                  ? <AmountWithTooltip value={inv.currentValuation} currency={inv.currency} display={fmtCurrency(inv.currentValuation, inv.currency)} />
                                  : "—"}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs font-medium">
                              {fmtMoic(inv.moic)}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs">
                              {gPct !== null ? (
                                <span className={gPct >= 0 ? "text-emerald-700 font-semibold" : "text-red-600"}>
                                  {gPct >= 0 ? "+" : ""}{gPct.toFixed(2)}%
                                </span>
                              ) : "—"}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs" data-testid={`text-pi-irr-${inv.id}`}>
                              {inv.irr != null ? (
                                <span className={inv.irr >= 0 ? "text-emerald-700 font-semibold" : "text-red-600"}>
                                  {inv.irr >= 0 ? "+" : ""}{inv.irr.toFixed(2)}%
                                </span>
                              ) : "—"}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs">
                              {fmtPct(inv.stakePct)}
                            </TableCell>
                            <TableCell>
                              <Badge className={`text-[10px] ${statusColor(inv.status)} border`} variant="outline">
                                {inv.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right pr-6">
                              <ActionsMenu
                                triggerLabel={`${inv.companyName} actions`}
                                triggerTestId={`button-pi-actions-${inv.id}`}
                                items={[
                                  {
                                    label: "Move to Private Equity",
                                    onSelect: () => setMoveToPeInvestment(inv),
                                    testId: `menuitem-pi-move-${inv.id}`,
                                  },
                                  ...(inv.source === "Manual" && !inv.correction ? [{
                                    label: "Delete entry",
                                    destructive: true,
                                    separatorBefore: true,
                                    onSelect: () => {
                                      setConfirmDeleteId(inv.id);
                                      setConfirmDeleteName(inv.companyName);
                                    },
                                    testId: `menuitem-pi-delete-${inv.id}`,
                                  }] : []),
                                ]}
                              />
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </CardContent>
              )}
            </Card>
          );
        })
      )}

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) { setConfirmDeleteId(null); setConfirmDeleteName(""); } }}
        title={`Are you sure you want to delete "${confirmDeleteName}"?`}
        description="This will permanently remove this private investment record. This action cannot be undone."
        confirmLabel="Delete Investment"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />
      <ConfirmDialog
        open={!!moveToPeInvestment}
        onOpenChange={(open) => { if (!open) setMoveToPeInvestment(null); }}
        title={`Move “${moveToPeInvestment?.companyName || "investment"}” to Private Equity?`}
        description="This creates a Private Equity fund using the current corrected owner, invested amount, valuation, date, currency, and XIRR, then removes the Private Investments entry in the same transaction so it is not counted twice."
        confirmLabel={moveToPeMutation.isPending ? "Moving…" : "Move to Private Equity"}
        variant="default"
        onConfirm={() => moveToPeInvestment && moveToPeMutation.mutate(moveToPeInvestment.id)}
      />
    </div>
  );
}
