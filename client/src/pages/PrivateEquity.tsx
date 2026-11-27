import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { currentPrivateEquityValue } from "@shared/current-asset-policy";
import { exactPeImportMatches, suggestedPeImportMatches } from "@shared/private-equity-import";
import { PrivateEquityEntryDate } from "@/components/PrivateEquityEntryDate";
import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { entityShortName } from "@/lib/entity-utils";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { useToast } from "@/hooks/use-toast";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { calculateBlendedPmsXirr } from "@shared/pms-xirr";
import {
  Plus, Pencil, TrendingUp,
  IndianRupee, ChevronDown, ChevronRight, CircleDollarSign,
  ArrowUpRight, Landmark, Briefcase, Upload, FileSpreadsheet,
  Loader2, Check, Image, List, LayoutGrid, Trash2
} from "lucide-react";
import { ActionsMenu } from "@/components/ActionsMenu";
import { ManualCashFlowEntryPanel } from "@/components/ManualCashFlowEntryPanel";
import { PrivateEquityHistoryPanel } from "@/components/PrivateEquityHistoryPanel";
import { PrivateEquityFundStatement } from "@/components/PrivateEquityFundStatement";
import { Link, useLocation } from "wouter";

const STRATEGIES = [
  "Buyout", "Growth Equity", "Venture Capital", "Distressed", "Mezzanine",
  "Real Estate", "Infrastructure", "Secondaries", "Fund of Funds", "Co-Investment", "Other"
];
const STATUSES = ["Active", "Fully Realized", "Partially Realized", "Committed"];
const CURRENCIES = ["INR", "USD", "EUR", "GBP", "SGD"];

const EMPTY_FORM = {
  fundName: "",
  entityId: "",
  fundManager: "",
  strategy: "",
  vintageYear: "",
  committedCapital: "",
  calledCapital: "",
  distributions: "",
  nav: "",
  irr: "",
  currency: "INR",
  status: "Active",
  investmentDate: "",
  maturityDate: "",
  notes: "",
};

function statusColor(status: string) {
  switch (status) {
    case "Active": return "bg-emerald-500/10 text-emerald-700 border-emerald-500/20";
    case "Committed": return "bg-blue-500/10 text-blue-600 border-blue-500/20";
    case "Partially Realized": return "bg-amber-500/10 text-amber-600 border-amber-500/20";
    case "Fully Realized": return "bg-violet-500/10 text-violet-600 border-violet-500/20";
    default: return "bg-muted text-muted-foreground";
  }
}

function fmtCurrency(val: number | null | undefined, currency: string = "INR") {
  if (val == null) return "—";
  return formatCurrency(val, currency as CurrencyCode);
}

function fmtMultiple(val: number | null | undefined) {
  if (val == null || val === 0) return "—";
  return `${val.toFixed(2)}x`;
}

function fmtPct(val: number | null | undefined) {
  if (val == null) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}

export default function PrivateEquity() {
  const [, setLocation] = useLocation();
  const globalEntityFilter = useEntityFilter();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOriginal, setEditingOriginal] = useState<Record<string, any>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState("");
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [expandedEntities, setExpandedEntities] = useState<Set<string>>(new Set(["all"]));
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"chevron" | "flat" | "fund-statement">("fund-statement");
  const [showImport, setShowImport] = useState(false);
  const [importParsing, setImportParsing] = useState(false);
  const [importData, setImportData] = useState<any>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPassword, setImportPassword] = useState("");
  const [importNeedsPassword, setImportNeedsPassword] = useState(false);
  const [importError, setImportError] = useState("");
  const [importSelected, setImportSelected] = useState<Set<number>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const screenshotInputRef = useRef<HTMLInputElement>(null);

  const { data: summary, isLoading } = useQuery({
    queryKey: ["private-equity-summary"],
    queryFn: api.getPrivateEquitySummary,
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const { data: allFunds } = useQuery({
    queryKey: ["private-equity"],
    queryFn: api.getPrivateEquityFunds,
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPrivateEquityFund(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["private-equity"] });
      queryClient.invalidateQueries({ queryKey: ["private-equity-summary"] });
      setShowCreate(false);
      setForm({ ...EMPTY_FORM });
      toast({ title: "Fund added" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => api.updatePrivateEquityFund(id, data, editingOriginal),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["private-equity"] });
      queryClient.invalidateQueries({ queryKey: ["private-equity-summary"] });
      queryClient.invalidateQueries({ queryKey: ["private-equity", editingId] });
      queryClient.invalidateQueries({ queryKey: ["pe-aif-statements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["family-summary"] });
      setShowCreate(false);
      setEditingId(null);
      setForm({ ...EMPTY_FORM });
      toast({ title: "Fund updated" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePrivateEquityFund(id),
    onSuccess: () => {
      queryClient.invalidateQueries();
      toast({ title: "Fund deleted" });
    },
    onError: (err: any) => toast({
      title: "Fund could not be deleted",
      description: err.message,
      variant: "destructive",
    }),
  });

  const requestDelete = (fund: any) => {
    setConfirmDeleteId(fund.id);
    setConfirmDeleteName(fund.fundName);
  };

  const importMutation = useMutation({
    mutationFn: ({ funds, asOfDate }: { funds: any[]; asOfDate: string | null }) =>
      api.bulkCreatePrivateEquityFunds(funds, asOfDate),
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["private-equity"] });
      queryClient.invalidateQueries({ queryKey: ["private-equity-summary"] });
      setShowImport(false);
      setImportData(null);
      setImportSelected(new Set());
      const updated = data.funds.filter((fund: any) => fund.action === "updated").length;
      toast({ title: `${updated} investments updated; ${data.imported - updated} new investments created` });
    },
    onError: (err: any) => toast({ title: "Import failed", description: err.message, variant: "destructive" }),
  });

  const readImportFile = async (file: File, password?: string) => {
    setImportParsing(true);
    setImportError("");
    setShowImport(true);
    try {
      const result = await api.importPrivateEquity(file, password);
      setImportData({ ...result, funds: result.funds.map((fund: any) => {
        const matches = exactPeImportMatches(fund, allFunds || []);
        return matches.length === 1
          ? { ...fund, importAction: "update", targetFundId: matches[0].id }
          : fund;
      }) });
      setImportSelected(new Set(result.funds.map((_: any, i: number) => i)));
      setImportFile(null);
      setImportPassword("");
      setImportNeedsPassword(false);
    } catch (err: any) {
      setImportError(err.message || "Could not read the statement. Retry the same file.");
      setImportNeedsPassword(err.code === "PASSWORD_REQUIRED");
    } finally {
      setImportParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (screenshotInputRef.current) screenshotInputRef.current.value = "";
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportData(null);
    setImportFile(file);
    setImportPassword("");
    setImportNeedsPassword(false);
    await readImportFile(file);
  };

  const handleConfirmImport = () => {
    if (!importData?.funds) return;
    const selectedRaw = importData.funds.filter((_: any, i: number) => importSelected.has(i));
    if (selectedRaw.some((fund: any) => !fund.importAction ||
      (fund.importAction === "update" && !fund.targetFundId) ||
      (fund.importAction === "create" && !fund.ownerReviewed))) {
      toast({ title: "Review each destination", description: "Choose the existing investment to update, or explicitly select a new investment and its owner.", variant: "destructive" });
      return;
    }
    const selected = selectedRaw.map((fund: any) => ({
      ...fund,
      investmentDate: fund.investmentDate ? assetDateToIso(fund.investmentDate) : null,
      maturityDate: fund.maturityDate ? assetDateToIso(fund.maturityDate) : null,
    }));
    const asOfDate = importData.asOfDate ? assetDateToIso(importData.asOfDate) : null;
    if (selected.length === 0) {
      toast({ title: "No funds selected", variant: "destructive" });
      return;
    }
    if (selected.some((fund: any, index: number) =>
      (selectedRaw[index].investmentDate && !fund.investmentDate) ||
      (selectedRaw[index].maturityDate && !fund.maturityDate)
    )) {
      toast({ title: "Invalid imported date", description: "Review the investment and maturity dates before saving.", variant: "destructive" });
      return;
    }
    if (selected.some((fund: any) => fund.nav != null) && !asOfDate) {
      toast({
        title: "Statement date required",
        description: "The imported NAV cannot be saved without its exact statement date.",
        variant: "destructive",
      });
      return;
    }
    importMutation.mutate({ funds: selected, asOfDate });
  };

  const toggleImportSelect = (idx: number) => {
    setImportSelected(prev => {
      const next = new Set(prev);
      next.has(idx) ? next.delete(idx) : next.add(idx);
      return next;
    });
  };

  const toggleAllImport = () => {
    if (!importData?.funds) return;
    if (importSelected.size === importData.funds.length) {
      setImportSelected(new Set());
    } else {
      setImportSelected(new Set(importData.funds.map((_: any, i: number) => i)));
    }
  };

  const filteredFunds = (allFunds || []).filter((f: any) =>
    (filterStatus === "all" || f.status === filterStatus) && globalEntityFilter.matchesId(f.entityId)
  );

  const entityGroups: Record<string, any[]> = {};
  for (const fund of filteredFunds) {
    const entity = entities?.find((e: any) => e.id === fund.entityId);
    const key = entity ? entity.id : "unassigned";
    if (!entityGroups[key]) entityGroups[key] = [];
    entityGroups[key].push(fund);
  }

  const toggleEntity = (key: string) => {
    setExpandedEntities(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const openEdit = (fund: any) => {
    setEditingOriginal({ ...fund });
    setForm({
      fundName: fund.fundName || "",
      entityId: fund.entityId || "",
      fundManager: fund.fundManager || "",
      strategy: fund.strategy || "",
      vintageYear: fund.vintageYear?.toString() || "",
      committedCapital: fund.committedCapital?.toString() || "",
      calledCapital: fund.calledCapital?.toString() || "",
      distributions: fund.distributions?.toString() || "",
      nav: fund.nav?.toString() || "",
      irr: fund.irr?.toString() || "",
      currency: fund.currency || "INR",
      status: fund.status || "Active",
      investmentDate: fund.investmentDate || "",
      maturityDate: fund.maturityDate || "",
      notes: fund.notes || "",
    });
    setEditingId(fund.id);
    setShowCreate(true);
  };

  const handleSubmit = () => {
    const investmentDate = form.investmentDate ? assetDateToIso(form.investmentDate) : null;
    const maturityDate = form.maturityDate ? assetDateToIso(form.maturityDate) : null;
    if ((form.investmentDate && !investmentDate) || (form.maturityDate && !maturityDate)) {
      toast({ title: "Invalid date", description: "Use DD-MM-YY.", variant: "destructive" });
      return;
    }
    const payload: any = {
      fundName: form.fundName.trim(),
      entityId: form.entityId || null,
      fundManager: form.fundManager.trim() || null,
      strategy: form.strategy || null,
      vintageYear: form.vintageYear ? parseInt(form.vintageYear) : null,
      committedCapital: form.committedCapital ? parseFloat(form.committedCapital) : null,
      calledCapital: form.calledCapital ? parseFloat(form.calledCapital) : null,
      distributions: form.distributions ? parseFloat(form.distributions) : null,
      nav: form.nav ? parseFloat(form.nav) : null,
      irr: form.irr ? parseFloat(form.irr) : null,
      currency: form.currency,
      status: form.status,
      investmentDate,
      maturityDate,
      notes: form.notes.trim() || null,
    };
    if (!payload.fundName) {
      toast({ title: "Fund name is required", variant: "destructive" });
      return;
    }
    if (editingId) {
      updateMutation.mutate({ id: editingId, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  // When the master entity filter is active, derive summary numbers from the
  // filtered fund list so cards match the visible rows.
  const globallyFilteredFunds = (allFunds || []).filter((f: any) => globalEntityFilter.matchesId(f.entityId));
  const currencySummaries = Array.from(globallyFilteredFunds.reduce((map: Map<string, any>, fund: any) => {
    const currency = /^[A-Z]{3}$/.test(String(fund.currency || "").toUpperCase())
      ? String(fund.currency).toUpperCase()
      : "INR";
    const totals = map.get(currency) || {
      currency, totalFunds: 0, totalCommitted: 0, totalCalled: 0, totalNav: 0, totalDistributed: 0, funds: [],
    };
    totals.totalFunds += 1;
    totals.totalCommitted += fund.committedCapital || 0;
    totals.totalCalled += fund.calledCapital || 0;
    totals.totalNav += currentPrivateEquityValue(fund);
    totals.totalDistributed += fund.distributions || 0;
    totals.funds.push(fund);
    map.set(currency, totals);
    return map;
  }, new Map<string, any>()).values()).map((totals: any) => ({
    ...totals,
    uncalledCapital: Math.max(totals.totalCommitted - totals.totalCalled, 0),
    overallTvpi: totals.totalCalled > 0 ? (totals.totalNav + totals.totalDistributed) / totals.totalCalled : null,
    overallDpi: totals.totalCalled > 0 ? totals.totalDistributed / totals.totalCalled : null,
    blendedXirr: calculateBlendedPmsXirr(
      totals.funds.map((fund: any) => ({ latestValue: fund.nav, irr: fund.irr })),
    ),
  }));
  const displaySummary = currencySummaries.length === 1
    ? currencySummaries[0]
    : { totalFunds: globallyFilteredFunds.length };
  const blendedXirr = currencySummaries.length === 1
    ? currencySummaries[0].blendedXirr
    : { xirr: null, includedPortfolios: 0 };

  const calledPct = displaySummary?.totalCommitted > 0
    ? ((displaySummary.totalCalled / displaySummary.totalCommitted) * 100)
    : 0;

  if (isLoading) {
    return (
      <div className="space-y-6 p-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-4 gap-4">
          {[1,2,3,4].map(i => <Skeleton key={i} className="h-28" />)}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6" data-testid="page-private-equity">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Private Equity</h1>
          <p className="text-sm text-muted-foreground mt-1">LP commitments to PE/VC funds</p>
        </div>
        <AssetEntryMenu>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.pdf"
            className="hidden"
            onChange={handleFileUpload}
            data-testid="input-pe-import-file"
          />
          <input
            ref={screenshotInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFileUpload}
            data-testid="input-pe-import-screenshot"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            data-testid="button-import-pe-excel"
          >
            <Upload className="size-4 mr-1.5" /> Import Excel/PDF
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => screenshotInputRef.current?.click()}
            data-testid="button-import-pe-screenshot"
          >
            <Image className="size-4 mr-1.5" /> Screenshot
          </Button>
          <DeleteAllButton endpoint="/api/private-equity" queryKey="private-equity" count={allFunds?.length ?? 0} itemLabel="fund" extraInvalidateKeys={["private-equity-summary"]} />
        <Dialog open={showCreate} onOpenChange={(open) => {
          if (!open) { setShowCreate(false); setEditingId(null); setForm({ ...EMPTY_FORM }); }
          else setShowCreate(true);
        }}>
          <DialogTrigger asChild>
            <Button size="sm" data-testid="button-add-pe-fund">
              <Plus className="size-4 mr-1.5" /> Add Fund
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingId ? "Edit Fund" : "Add PE Fund"}</DialogTitle>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-4 mt-4">
              <div className="col-span-2">
                <Label>Fund Name *</Label>
                <Input
                  value={form.fundName}
                  onChange={e => setForm(f => ({ ...f, fundName: e.target.value }))}
                  placeholder="e.g. India Value Fund V"
                  data-testid="input-pe-fund-name"
                />
              </div>
              <div>
                <Label>Entity</Label>
                <Select value={form.entityId} onValueChange={v => setForm(f => ({ ...f, entityId: v }))}>
                  <SelectTrigger data-testid="select-pe-entity"><SelectValue placeholder="Select entity" /></SelectTrigger>
                  <SelectContent>
                    {(entities || []).map((e: any) => (
                      <SelectItem key={e.id} value={e.id}>{entityShortName(e.name)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Fund Manager / GP</Label>
                <Input
                  value={form.fundManager}
                  onChange={e => setForm(f => ({ ...f, fundManager: e.target.value }))}
                  placeholder="e.g. KKR, Chrys Capital"
                  data-testid="input-pe-manager"
                />
              </div>
              <div>
                <Label>Strategy</Label>
                <Select value={form.strategy} onValueChange={v => setForm(f => ({ ...f, strategy: v }))}>
                  <SelectTrigger data-testid="select-pe-strategy"><SelectValue placeholder="Select strategy" /></SelectTrigger>
                  <SelectContent>
                    {STRATEGIES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Vintage Year</Label>
                <Input
                  type="number"
                  value={form.vintageYear}
                  onChange={e => setForm(f => ({ ...f, vintageYear: e.target.value }))}
                  placeholder="e.g. 2022"
                  data-testid="input-pe-vintage"
                />
              </div>
              <div>
                <Label>Committed Capital</Label>
                <Input
                  type="number"
                  value={form.committedCapital}
                  onChange={e => setForm(f => ({ ...f, committedCapital: e.target.value }))}
                  placeholder="Total commitment"
                  data-testid="input-pe-committed"
                />
              </div>
              <div>
                <Label>Called Capital (Drawn)</Label>
                <Input
                  type="number"
                  value={form.calledCapital}
                  onChange={e => setForm(f => ({ ...f, calledCapital: e.target.value }))}
                  placeholder="Capital called so far"
                  data-testid="input-pe-called"
                />
              </div>
              <div>
                <Label>Distributions</Label>
                <Input
                  type="number"
                  value={form.distributions}
                  onChange={e => setForm(f => ({ ...f, distributions: e.target.value }))}
                  placeholder="Total distributions received"
                  data-testid="input-pe-distributions"
                />
              </div>
              <div>
                <Label>NAV (Current Value)</Label>
                <Input
                  type="number"
                  value={form.nav}
                  onChange={e => setForm(f => ({ ...f, nav: e.target.value }))}
                  placeholder="Current fund NAV"
                  data-testid="input-pe-nav"
                />
              </div>
              <div>
                <Label>XIRR %</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={form.irr}
                  onChange={e => setForm(f => ({ ...f, irr: e.target.value }))}
                  placeholder="Fund-reported XIRR"
                  data-testid="input-pe-irr"
                />
              </div>
              <div>
                <Label>Currency</Label>
                <Select value={form.currency} onValueChange={v => setForm(f => ({ ...f, currency: v }))}>
                  <SelectTrigger data-testid="select-pe-currency"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Status</Label>
                <Select value={form.status} onValueChange={v => setForm(f => ({ ...f, status: v }))}>
                  <SelectTrigger data-testid="select-pe-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Investment Date</Label>
                <Input
                  type="text"
                  placeholder="DD-MM-YY"
                  value={assetDateInputValue(form.investmentDate)}
                  onChange={e => setForm(f => ({ ...f, investmentDate: e.target.value }))}
                  data-testid="input-pe-invest-date"
                />
              </div>
              <div>
                <Label>Maturity / End Date</Label>
                <Input
                  type="text"
                  placeholder="DD-MM-YY"
                  value={assetDateInputValue(form.maturityDate)}
                  onChange={e => setForm(f => ({ ...f, maturityDate: e.target.value }))}
                  data-testid="input-pe-maturity-date"
                />
              </div>
              <div className="col-span-2">
                <Label>Notes</Label>
                <Textarea
                  value={form.notes}
                  onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="Fund thesis, co-investors, key terms..."
                  rows={3}
                  data-testid="input-pe-notes"
                />
              </div>
            </div>
            <DialogFooter className="mt-4">
              <Button variant="outline" onClick={() => { setShowCreate(false); setEditingId(null); setForm({ ...EMPTY_FORM }); }}>
                Cancel
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={createMutation.isPending || updateMutation.isPending}
                data-testid="button-pe-submit"
              >
                {editingId ? "Update Fund" : "Add Fund"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </AssetEntryMenu>
      </div>

      <PrivateEquityHistoryPanel matches={id => globalEntityFilter.matchesId(id)} scopeLabel={globalEntityFilter.label} />
      <ManualCashFlowEntryPanel fundAccounting actionLabel="Enter transaction history" title="Private-equity transaction entry" targets={globallyFilteredFunds.map((fund: any) => ({ assetClass: "PRIVATE_EQUITY" as const, id: fund.id, entityId: fund.entityId, name: fund.fundName, currency: fund.currency || "INR" }))} />

      {/* Import Preview Dialog */}
      <Dialog open={showImport} onOpenChange={(open) => { if (!open) { setShowImport(false); setImportData(null); setImportSelected(new Set()); setImportFile(null); setImportPassword(""); setImportError(""); setImportNeedsPassword(false); } }}>
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="size-5" />
              Import PE Funds
            </DialogTitle>
          </DialogHeader>
          {importParsing ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <Loader2 className="size-8 animate-spin text-primary" />
              <p className="text-sm text-muted-foreground">Parsing file...</p>
            </div>
          ) : importError ? (
            <div className="space-y-4">
              <p role="alert" className="text-sm text-destructive">{importError}</p>
              {importNeedsPassword ? (
                <form className="space-y-3" onSubmit={event => {
                  event.preventDefault();
                  if (importFile && importPassword) void readImportFile(importFile, importPassword);
                }}>
                  <Label htmlFor="pe-statement-password">PDF password</Label>
                  <Input id="pe-statement-password" type="password" autoComplete="off"
                    value={importPassword} onChange={event => setImportPassword(event.target.value)} />
                  <Button type="submit" disabled={!importFile || !importPassword}>Unlock and read statement</Button>
                </form>
              ) : (
                <Button disabled={!importFile} onClick={() => {
                  if (importFile) void readImportFile(importFile, importPassword || undefined);
                }}>Retry reading the same file</Button>
              )}
              <p className="text-xs text-muted-foreground">Nothing has been imported. Your selected file is kept here until you close this dialog.</p>
            </div>
          ) : importData ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  Found <span className="font-semibold text-foreground">{importData.count}</span> PE funds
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
                          checked={importSelected.size === importData.funds.length}
                          onCheckedChange={toggleAllImport}
                          data-testid="checkbox-pe-import-all"
                        />
                      </TableHead>
                      <TableHead>Fund</TableHead>
                      <TableHead className="min-w-[260px]">Save destination</TableHead>
                      <TableHead>Manager</TableHead>
                      <TableHead>Strategy</TableHead>
                      <TableHead className="text-right">Committed</TableHead>
                      <TableHead className="text-right">Called</TableHead>
                      <TableHead className="text-right">NAV</TableHead>
                      <TableHead className="text-right">XIRR %</TableHead>
                      <TableHead>Currency</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {importData.funds.map((fund: any, idx: number) => (
                      <TableRow key={idx} className={importSelected.has(idx) ? "" : "opacity-40"}>
                        <TableCell className="pl-3">
                          <Checkbox
                            checked={importSelected.has(idx)}
                            onCheckedChange={() => toggleImportSelect(idx)}
                            data-testid={`checkbox-pe-import-${idx}`}
                          />
                        </TableCell>
                        <TableCell className="font-medium text-sm">{fund.fundName}</TableCell>
                        <TableCell className="min-w-[260px] space-y-2">
                          <Select value={fund.targetFundId || (fund.importAction === "create" ? "__new" : "")}
                            onValueChange={value => setImportData((previous: any) => ({
                              ...previous, funds: previous.funds.map((row: any, index: number) => index === idx
                                ? { ...row, importAction: value === "__new" ? "create" : "update",
                                  targetFundId: value === "__new" ? null : value, ownerReviewed: false } : row),
                            }))}>
                            <SelectTrigger data-testid={`select-pe-import-target-${idx}`}><SelectValue placeholder="Choose investment to update" /></SelectTrigger>
                            <SelectContent>
                              {(allFunds || []).filter((existing: any) => (existing.currency || "INR").toUpperCase() === (fund.currency || "INR").toUpperCase())
                                .map((existing: any) => <SelectItem key={existing.id} value={existing.id}>
                                  Update: {existing.fundName} — {(entities || []).find((owner: any) => owner.id === existing.entityId)?.name || "Unassigned"}
                                </SelectItem>)}
                              <SelectItem value="__new">Create a new investment</SelectItem>
                            </SelectContent>
                          </Select>
                          <p className="text-xs text-muted-foreground">Statement owner: {fund.entityName || "Not reported"}</p>
                          {suggestedPeImportMatches(fund, allFunds || []).length > 0 && !fund.targetFundId &&
                            <p className="text-xs text-amber-700">Possible existing investment: {suggestedPeImportMatches(fund, allFunds || [])
                              .map(existing => `${existing.fundName} — ${(entities || []).find((owner: any) => owner.id === existing.entityId)?.name || "Unassigned"}`).join("; ")}. Choose the correct update target above; a similar name is not a new investment.</p>}
                          {fund.importAction === "update" && <p className="text-xs text-muted-foreground">Updates the selected record. Its saved name and owner are retained.</p>}
                          {fund.importAction === "create" && <>
                            <Select value={fund.ownerReviewed ? fund.entityId || "__unassigned" : ""}
                              onValueChange={value => setImportData((previous: any) => ({
                                ...previous, funds: previous.funds.map((row: any, index: number) => index === idx
                                  ? { ...row, entityId: value === "__unassigned" ? null : value, ownerReviewed: true } : row),
                              }))}>
                              <SelectTrigger data-testid={`select-pe-import-owner-${idx}`}><SelectValue placeholder="Choose owner for new investment" /></SelectTrigger>
                              <SelectContent>
                                {(entities || []).map((owner: any) => <SelectItem key={owner.id} value={owner.id}>{owner.name}</SelectItem>)}
                                <SelectItem value="__unassigned">Unassigned</SelectItem>
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-amber-700">Creates a separate investment; it does not update an existing one.</p>
                          </>}
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{fund.fundManager || "—"}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{fund.strategy || "—"}</TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {fund.committedCapital != null ? <AmountWithTooltip value={fund.committedCapital} currency={fund.currency || "INR"} display={fmtCurrency(fund.committedCapital, fund.currency || "INR")} /> : "—"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {fund.calledCapital != null ? <AmountWithTooltip value={fund.calledCapital} currency={fund.currency || "INR"} display={fmtCurrency(fund.calledCapital, fund.currency || "INR")} /> : "—"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {fund.nav != null ? <AmountWithTooltip value={fund.nav} currency={fund.currency || "INR"} display={fmtCurrency(fund.nav, fund.currency || "INR")} /> : "Not extracted"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {fund.irr != null ? `${fund.irr.toFixed(2)}%` : "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">{fund.currency || "INR"}</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                Select the saved investment to update. Name or owner differences never create a new investment automatically.
                If no NAV is extracted, only the statement's capital details are updated; the existing current value is retained. Commitment and called capital are not NAV.
              </p>
              <DialogFooter>
                <Button variant="outline" onClick={() => { setShowImport(false); setImportData(null); }}>
                  Cancel
                </Button>
                <Button
                  onClick={handleConfirmImport}
                  disabled={importSelected.size === 0 || importMutation.isPending ||
                    importData.funds.some((fund: any, index: number) => importSelected.has(index) &&
                      (!fund.importAction || (fund.importAction === "update" && !fund.targetFundId) ||
                        (fund.importAction === "create" && !fund.ownerReviewed)))}
                  data-testid="button-pe-confirm-import"
                >
                  {importMutation.isPending ? (
                    <><Loader2 className="size-4 mr-2 animate-spin" /> Importing...</>
                  ) : (
                    <><Check className="size-4 mr-2" /> Save {importSelected.size} reviewed rows</>
                  )}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Summary Cards */}
      {currencySummaries.length > 1 && (
        <Card>
          <CardContent className="p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">Totals by currency</p>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-private>
              {currencySummaries.map((totals: any) => (
                <div key={totals.currency} className="rounded-md border p-3">
                  <p className="font-semibold">{totals.currency}</p>
                  <p className="mt-1 text-sm">Committed: {fmtCurrency(totals.totalCommitted, totals.currency)}</p>
                  <p className="text-sm">NAV: {fmtCurrency(totals.totalNav, totals.currency)}</p>
                  <p className="text-sm">Uncalled: {fmtCurrency(totals.uncalledCapital, totals.currency)}</p>
                  <p className="text-sm">Blended XIRR: {totals.blendedXirr.xirr == null ? "Unavailable" : `${totals.blendedXirr.xirr.toFixed(2)}%`}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4" data-private>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Committed</p>
                <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pe-committed">
                  {displaySummary?.totalCommitted != null
                    ? <AmountWithTooltip value={displaySummary.totalCommitted} display={fmtCurrency(displaySummary.totalCommitted)} />
                    : "—"}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">{displaySummary?.totalFunds || 0} funds</p>
              </div>
              <div className="size-9 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0 ml-3">
                <Briefcase className="size-4 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Blended XIRR</p>
                <p
                  className={`text-2xl font-bold font-mono tracking-tight mt-1.5 ${
                    blendedXirr.xirr == null
                      ? "text-muted-foreground"
                      : blendedXirr.xirr >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-red-600 dark:text-red-400"
                  }`}
                  data-testid="text-pe-blended-xirr"
                >
                  {currencySummaries.length > 1 ? "By currency" : blendedXirr.xirr == null ? "Unavailable" : `${blendedXirr.xirr.toFixed(2)}%`}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {currencySummaries.length > 1
                    ? "Currencies are never combined"
                    : `NAV-weighted across ${blendedXirr.includedPortfolios} of ${globallyFilteredFunds.length} funds`}
                </p>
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
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current NAV</p>
                <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pe-nav">
                  {displaySummary?.totalNav != null
                    ? <AmountWithTooltip value={displaySummary.totalNav} display={fmtCurrency(displaySummary.totalNav)} />
                    : "—"}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Called: {displaySummary?.totalCalled != null
                    ? <AmountWithTooltip value={displaySummary.totalCalled} display={fmtCurrency(displaySummary.totalCalled)} />
                    : "—"}
                  {calledPct > 0 && <span className="ml-1.5 text-blue-600">{calledPct.toFixed(2)}% drawn</span>}
                </p>
              </div>
              <div className="size-9 rounded-lg bg-emerald-500/10 flex items-center justify-center flex-shrink-0 ml-3">
                <IndianRupee className="size-4 text-emerald-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">TVPI / DPI</p>
                <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pe-tvpi">
                  {fmtMultiple(displaySummary?.overallTvpi)}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  DPI: {fmtMultiple(displaySummary?.overallDpi)}
                </p>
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
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Uncalled Capital</p>
                <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-pe-uncalled">
                  {displaySummary?.uncalledCapital != null
                    ? <AmountWithTooltip value={displaySummary.uncalledCapital} display={fmtCurrency(displaySummary.uncalledCapital)} />
                    : "—"}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Distributed: {displaySummary?.totalDistributed != null
                    ? <AmountWithTooltip value={displaySummary.totalDistributed} display={fmtCurrency(displaySummary.totalDistributed)} />
                    : "—"}
                </p>
              </div>
              <div className="size-9 rounded-lg bg-amber-500/10 flex items-center justify-center flex-shrink-0 ml-3">
                <ArrowUpRight className="size-4 text-amber-600" />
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
            data-testid={`button-filter-pe-${s.toLowerCase().replace(/\s+/g, "-")}`}
          >
            {s === "all" ? "All" : s}
          </Button>
        ))}
        <div className="ml-auto flex rounded-md border border-border overflow-hidden">
          <button
            className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
            onClick={() => setViewMode("chevron")}
            data-testid="button-pe-view-chevron"
          >
            <List className="size-3.5" /> Sections
          </button>
          <button
            className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
            onClick={() => setViewMode("flat")}
            data-testid="button-pe-view-flat"
          >
            <LayoutGrid className="size-3.5" /> Detailed
          </button>
          <button
            className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "fund-statement" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
            onClick={() => setViewMode("fund-statement")}
            aria-pressed={viewMode === "fund-statement"}
            data-testid="button-pe-view-fund-statement"
          >
            <FileSpreadsheet className="size-3.5" /> Fund Statement
          </button>
        </div>
      </div>

      {/* Funds — shared Fund Statement by default, with Sections and Detailed views retained. */}
      {filteredFunds.length > 0 && viewMode === "fund-statement" ? (
        <PrivateEquityFundStatement funds={filteredFunds} entities={entities || []} />
      ) : filteredFunds.length > 0 && viewMode === "chevron" ? (
        <Card>
          <CardContent className="p-0">
            <ChevronHoldingsTable
              testIdPrefix="pe"
              hideColumns={["quantity", "avgCost", "marketPrice"]}
              showStatementDate
              statementDateLabel="Latest Entry Date"
              renderStatementDate={row => <PrivateEquityEntryDate id={row.id} name={row.name} date={row.statementDate} />}
              rows={filteredFunds.map((fund: any): ChevronRow => {
                const entity = entities?.find((e: any) => e.id === fund.entityId);
                const purchase = fund.calledCapital ?? fund.committedCapital;
                const current = fund.nav;
                const gv = current != null && purchase != null ? current - purchase : null;
                const gp = purchase != null && purchase !== 0 && current != null
                  ? ((current - purchase) / purchase) * 100
                  : null;
                return {
                  id: fund.id,
                  name: fund.fundName,
                  onClick: () => setLocation(`/private-equity/${fund.id}`),
                  subLabel: entity ? entity.name : null,
                  groupId: fund.strategy || fund.fundManager || "Other",
                  groupLabel: fund.strategy || fund.fundManager || "Other",
                  irr: fund.irr ?? null,
                  purchaseDate: fund.investmentDate || null,
                  statementDate: fund.latestEntryDate ?? fund.lastStatementDate ?? null,
                  quantity: null,
                  avgCost: null,
                  marketPrice: null,
                  priceDate: null,
                  purchaseValue: purchase ?? null,
                  currentValue: current ?? null,
                  gainValue: gv,
                  gainPct: gp,
                  currency: fund.currency || "INR",
                  manualCashFlowTarget: { assetClass: "PRIVATE_EQUITY", id: fund.id, name: fund.fundName, currency: fund.currency || "INR" },
                  entityName: entity ? entity.name : null,
                  detailActions: [
                    { label: "Open fund page", onClick: () => { window.location.href = `/private-equity/${fund.id}`; } },
                    { label: "Edit investment", onClick: () => openEdit(fund) },
                  ],
                  menuActions: [
                    { label: "Delete fund", onClick: () => requestDelete(fund), destructive: true },
                  ],
                };
              })}
              purchaseDateEndpoint={(id) => `/api/private-equity/${id}`}
                      editEndpoint={(id) => `/api/private-equity/${id}`}
                      editMethod="PATCH"
                      correctionFamily="private_equity"
                      editNotice="This imported fund is corrected through an immutable audit overlay. The source record remains unchanged and commitments, NAV, and return totals may refresh."
              editFields={[{ key: "name", apiKey: "fundName", label: "Fund Name" }, { key: "irr", apiKey: "irr" }]}
            />
          </CardContent>
        </Card>
      ) : filteredFunds.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <Landmark className="size-12 mx-auto text-muted-foreground/40 mb-4" />
            <p className="text-muted-foreground font-medium">No PE fund commitments yet</p>
            <p className="text-sm text-muted-foreground mt-1">Click "Add Fund" to record your first LP commitment</p>
          </CardContent>
        </Card>
      ) : (
        Object.entries(entityGroups).map(([entityKey, funds]) => {
          const entity = entities?.find((e: any) => e.id === entityKey);
          const entityLabel = entity ? entityShortName(entity.name) : "Unassigned";
          const isExpanded = expandedEntities.has("all") || expandedEntities.has(entityKey);
          const entityCurrencyTotals = Array.from(funds.reduce((map: Map<string, any>, fund: any) => {
            const currency = /^[A-Z]{3}$/.test(String(fund.currency || "").toUpperCase())
              ? String(fund.currency).toUpperCase()
              : "INR";
            const totals = map.get(currency) || { currency, committed: 0, nav: 0 };
            totals.committed += fund.committedCapital || 0;
            totals.nav += currentPrivateEquityValue(fund);
            map.set(currency, totals);
            return map;
          }, new Map<string, any>()).values());

          return (
            <Card key={entityKey} data-testid={`card-pe-entity-${entityKey}`}>
              <div
                className="flex items-center gap-3 px-6 py-3 cursor-pointer hover:bg-muted/30 transition-colors"
                onClick={() => toggleEntity(entityKey)}
              >
                {isExpanded ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
                <span className="font-semibold text-sm">{entityLabel}</span>
                <Badge variant="outline" className="text-[10px]">{funds.length}</Badge>
                <div className="ml-auto flex items-center gap-6 text-xs text-muted-foreground" data-private>
                  {entityCurrencyTotals.map((totals: any) => (
                    <span key={totals.currency}>
                      {totals.currency}: <span className="font-mono font-medium text-foreground">{fmtCurrency(totals.committed, totals.currency)} committed · {fmtCurrency(totals.nav, totals.currency)} NAV</span>
                    </span>
                  ))}
                </div>
              </div>
              {isExpanded && (
                <div className="border-t overflow-auto max-h-[calc(100vh-280px)]">
                  <Table>
                    <TableHeader>
                      <TableRow className="text-xs">
                        <TableHead className="pl-6">S.No. / Fund</TableHead>
                        <TableHead>Strategy</TableHead>
                        <TableHead className="text-center">Vintage</TableHead>
                        <TableHead className="text-right">Committed</TableHead>
                        <TableHead className="text-right">Called</TableHead>
                        <TableHead className="text-right">NAV</TableHead>
                        <TableHead className="text-right">Distributions</TableHead>
                        <TableHead className="text-right">TVPI</TableHead>
                        <TableHead className="text-right">DPI</TableHead>
                        <TableHead className="text-right">XIRR %</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right pr-6">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody data-private>
                      {funds.map((fund: any, serialIndex: number) => (
                        <TableRow key={fund.id} data-testid={`row-pe-${fund.id}`}>
                          <TableCell className="pl-6">
                            <div>
                              <AssetSerialNumber number={serialIndex + 1} /><Link href={`/private-equity/${fund.id}`} className="font-medium text-sm underline-offset-4 hover:underline">{fund.fundName}</Link>
                              {fund.fundManager && <span className="text-[10px] text-muted-foreground ml-1.5">{fund.fundManager}</span>}
                            </div>
                            {fund.investmentDate && (
                              <span className="text-[10px] text-muted-foreground">{formatAssetDate(fund.investmentDate)}</span>
                            )}
                          </TableCell>
                          <TableCell>
                            {fund.strategy && <Badge variant="outline" className="text-[10px] font-normal">{fund.strategy}</Badge>}
                          </TableCell>
                          <TableCell className="text-center text-xs text-muted-foreground">{fund.vintageYear || "—"}</TableCell>
                          <TableCell className="text-right font-mono text-xs">
                            {fund.committedCapital != null
                              ? <AmountWithTooltip value={fund.committedCapital} currency={fund.currency} display={fmtCurrency(fund.committedCapital, fund.currency)} />
                              : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs">
                            {fund.calledCapital != null
                              ? <AmountWithTooltip value={fund.calledCapital} currency={fund.currency} display={fmtCurrency(fund.calledCapital, fund.currency)} />
                              : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs font-medium">
                            {fund.nav != null
                              ? <AmountWithTooltip value={fund.nav} currency={fund.currency} display={fmtCurrency(fund.nav, fund.currency)} />
                              : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs">
                            {fund.distributions != null
                              ? <AmountWithTooltip value={fund.distributions} currency={fund.currency} display={fmtCurrency(fund.distributions, fund.currency)} />
                              : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs font-medium">
                            {fmtMultiple(fund.tvpi)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs">
                            {fmtMultiple(fund.dpi)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs" data-testid={`text-pe-irr-${fund.id}`}>
                            {fund.irr != null ? (
                              <span className={fund.irr >= 0 ? "text-emerald-700 font-semibold" : "text-red-600"}>
                                {fmtPct(fund.irr)}
                              </span>
                            ) : "—"}
                          </TableCell>
                          <TableCell>
                            <Badge className={`text-[10px] ${statusColor(fund.status)} border`} variant="outline">
                              {fund.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right pr-6">
                            <ActionsMenu
                              triggerLabel={`${fund.fundName} actions`}
                              triggerTestId={`button-actions-pe-${fund.id}`}
                              items={[
                                {
                                  label: "Edit fund",
                                  onSelect: () => openEdit(fund),
                                  icon: <Pencil className="size-4" />,
                                  testId: `button-edit-pe-${fund.id}`,
                                },
                                {
                                  label: "Delete fund",
                                  onSelect: () => requestDelete(fund),
                                  icon: <Trash2 className="size-4" />,
                                  destructive: true,
                                  separatorBefore: true,
                                  testId: `button-delete-pe-${fund.id}`,
                                },
                              ]}
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </Card>
          );
        })
      )}

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title="Delete Fund"
        description={`Delete "${confirmDeleteName}"? This cannot be undone. Funds with cash-flow, valuation, or correction history cannot be deleted.`}
        onConfirm={() => {
          if (confirmDeleteId) {
            deleteMutation.mutate(confirmDeleteId);
            setConfirmDeleteId(null);
          }
        }}
      />
    </div>
  );
}
