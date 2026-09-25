import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { FixedIncomeHistoryPanel } from "@/components/FixedIncomeHistoryPanel";
import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { ValuationCoverageNotice, ValuationStatus, summarizeValuations } from "@/components/ValuationStatus";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { Scale, Plus, Pencil, Landmark, Calendar, Percent, FileSpreadsheet, Camera, Loader2, X, List, LayoutGrid, ArrowRightLeft } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { ManualCashFlowEntryPanel } from "@/components/ManualCashFlowEntryPanel";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";

interface FixedIncomeHolding {
  id: string;
  instrumentName: string;
  isin: string | null;
  instrumentType: string;
  quantity: number;
  faceValuePerUnit: number | null;
  purchasePrice: number | null;
  currentValue: number;
  couponRate: string | null;
  maturityDate: string | null;
  issuer: string | null;
  creditRating: string | null;
  interestFrequency: string | null;
  notes: string | null;
  purchaseDate: string | null;
  entityId: string | null;
  createdAt: string;
}

const INSTRUMENT_TYPES = [
  { value: "CORPORATE_BOND", label: "Corporate Bond" },
  { value: "GOVT_SECURITY", label: "Government Security" },
  { value: "SGB", label: "Sovereign Gold Bond" },
  { value: "NCD", label: "Non-Convertible Debenture" },
  { value: "ZERO_COUPON", label: "Zero Coupon Bond" },
  { value: "MONEY_MARKET", label: "Money Market" },
  { value: "SECURITISED", label: "Securitised Instrument" },
  { value: "PREFERENCE_SHARE", label: "Preference Share" },
  { value: "TAX_FREE_BOND", label: "Tax-Free Bond" },
  { value: "FIXED_DEPOSIT", label: "Fixed Deposit" },
  { value: "LOAN", label: "Loan" },
  { value: "PROVIDENT_FUND", label: "Provident Fund" },
  { value: "ALTERNATIVE", label: "Alternative" },
  { value: "OTHER", label: "Other" },
];

// Section (sub-heading) buckets for the chevron view. Every instrument type
// rolls up into one of five headings; unknown/other types land in Alternatives.
function fiBucket(type: string | null | undefined, name?: string | null): { id: string; label: string } {
  switch (type) {
    case "FIXED_DEPOSIT": return { id: "FIXED_DEPOSITS", label: "FDs" };
    case "LOAN": return { id: "LOANS", label: "Loans" };
    case "PROVIDENT_FUND": return { id: "PROVIDENT_FUND", label: "Provident Fund" };
    case "ALTERNATIVE":
    case "OTHER":
    case null:
    case undefined: {
      // Untyped rows: classify by instrument name keywords so imported holdings
      // split into Loans / FDs / Alternatives instead of one flat bucket.
      const n = (name || "").toLowerCase();
      if (/\bloan\b/.test(n)) return { id: "LOANS", label: "Loans" };
      if (/fixed deposit|term deposit|\bfd\b/.test(n)) return { id: "FIXED_DEPOSITS", label: "FDs" };
      // Bare bank names (e.g. "ICICI Bank-", "Axis Bank (Cuffe Parade)") are FDs,
      // but bank-issued bonds/NCDs must not be — require no bond-like keyword.
      if (/\bbank\b/.test(n) && !/\bbond|ncd|debenture|perpetual|\btier\b/.test(n)) return { id: "FIXED_DEPOSITS", label: "FDs" };
      return { id: "ALTERNATIVES", label: "Alternatives" };
    }
    default: return { id: "BONDS_DEBENTURES", label: "Bonds & Debentures" };
  }
}

function fmtINR(v: number | null | undefined): string {
  if (v == null) return "—";
  if (Math.abs(v) >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function getTypeColor(type: string): string {
  switch (type) {
    case "CORPORATE_BOND": return "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300";
    case "GOVT_SECURITY": return "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300";
    case "SGB": return "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300";
    case "NCD": return "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300";
    case "TAX_FREE_BOND": return "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300";
    default: return "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300";
  }
}

const emptyForm = {
  instrumentName: "",
  isin: "",
  instrumentType: "CORPORATE_BOND",
  quantity: "",
  faceValuePerUnit: "",
  purchasePrice: "",
  currentValue: "",
  couponRate: "",
  maturityDate: "",
  issuer: "",
  creditRating: "",
  interestFrequency: "",
  notes: "",
  entityId: "",
};

export default function FixedIncome() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");
  const [moveHolding, setMoveHolding] = useState<FixedIncomeHolding | null>(null);
  const [moveDate, setMoveDate] = useState(() => formatAssetDate(new Date().toLocaleDateString("en-CA")));

  const globalEntityFilter = useEntityFilter();
  const { data: allFiHoldings = [], isLoading } = useQuery<FixedIncomeHolding[]>({
    queryKey: ["/api/fixed-income"],
    queryFn: async () => {
      const res = await fetch("/api/fixed-income", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch");
      return res.json();
    },
    staleTime: 60_000,
  });
  const holdings = allFiHoldings.filter((h) => globalEntityFilter.matchesId((h as any).entityId));

  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => { const r = await fetch("/api/entities", { credentials: "include" }); return r.json(); },
  });
  const entityMap = new Map(entities.map((e) => [e.id, e.name]));

  const enrichedRef = useRef(false);
  useEffect(() => {
    if (enrichedRef.current || holdings.length === 0) return;
    const needsEnrich = holdings.some(h => !h.maturityDate || !h.faceValuePerUnit);
    if (!needsEnrich) return;
    enrichedRef.current = true;
    fetch("/api/fixed-income/enrich", { method: "POST", credentials: "include" })
      .then(() => queryClient.invalidateQueries({ queryKey: ["/api/fixed-income"] }))
      .catch(() => {});
  }, [holdings]);

  const createMut = useMutation({
    mutationFn: async (data: any) => {
      const res = await fetch("/api/fixed-income", { method: "POST", credentials: "include", body: JSON.stringify(data), headers: { "Content-Type": "application/json" } });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.message || "Failed"); }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/fixed-income"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] });
      setShowForm(false);
      setForm(emptyForm);
      toast({ title: "Added", description: "Fixed income holding added" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const updateMut = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const res = await fetch(`/api/fixed-income/${id}`, { method: "PUT", credentials: "include", body: JSON.stringify(data), headers: { "Content-Type": "application/json" } });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.message || "Failed"); }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/fixed-income"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] });
      setShowForm(false);
      setEditId(null);
      setForm(emptyForm);
      toast({ title: "Updated", description: "Holding updated" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/fixed-income/${id}`, { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error("Failed");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/fixed-income"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] });
      toast({ title: "Deleted" });
    },
  });

  const moveMut = useMutation({
    mutationFn: async ({ id, valuationDate }: { id: string; valuationDate: string }) => {
      const res = await fetch("/api/fixed-income/move-to-alternatives", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [id], valuationDate }),
      });
      if (!res.ok) { const error = await res.json().catch(() => ({})); throw new Error(error.message || "Transfer failed"); }
      return res.json();
    },
    onSuccess: () => {
      for (const queryKey of [["/api/fixed-income"], ["/api/fixed-income/history"], ["alternatives-list"], ["/api/portfolios"], ["/api/dashboard"]]) {
        queryClient.invalidateQueries({ queryKey });
      }
      setMoveHolding(null);
      toast({ title: "Moved to Alternatives", description: "The Fixed Income entry is now an Alternatives portfolio." });
    },
    onError: (error: any) => toast({ title: "Transfer failed", description: error.message, variant: "destructive" }),
  });

  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const screenshotInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [importPreview, setImportPreview] = useState<any>(null);
  const [showImportPreview, setShowImportPreview] = useState(false);

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", files[0]);
      const res = await fetch("/api/fixed-income/import-excel", { method: "POST", credentials: "include", body: formData });
      if (!res.ok) { const err = await res.json().catch(() => ({ message: "Upload failed" })); throw new Error(err.message); }
      const result = await res.json();
      setImportPreview(result);
      setShowImportPreview(true);
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message || "Could not parse file", variant: "destructive" });
    } finally {
      setUploading(false);
      if (excelInputRef.current) excelInputRef.current.value = "";
    }
  };

  const handleScreenshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const formData = new FormData();
      for (const f of Array.from(files)) formData.append("file", f);
      const res = await fetch("/api/fixed-income/import-screenshot", { method: "POST", credentials: "include", body: formData });
      if (!res.ok) { const err = await res.json().catch(() => ({ message: "Upload failed" })); throw new Error(err.message); }
      const result = await res.json();
      setImportPreview(result);
      setShowImportPreview(true);
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message || "Could not parse screenshots", variant: "destructive" });
    } finally {
      setUploading(false);
      if (screenshotInputRef.current) screenshotInputRef.current.value = "";
    }
  };

  const handleImportConfirm = async () => {
    if (!importPreview?.holdings?.length) return;
    const holdings = importPreview.holdings.map((holding: any) => ({
      ...holding,
      maturityDate: holding.maturityDate ? assetDateToIso(holding.maturityDate) : null,
    }));
    if (holdings.some((holding: any, index: number) => importPreview.holdings[index].maturityDate && !holding.maturityDate)) {
      toast({ title: "Invalid maturity date", description: "Review the imported dates before saving.", variant: "destructive" });
      return;
    }
    setConfirming(true);
    try {
      const res = await fetch("/api/fixed-income/import-confirm", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ holdings }) });
      if (!res.ok) { const e = await res.json().catch(() => ({ message: "Import failed" })); throw new Error(e.message); }
      const result = await res.json();
      queryClient.invalidateQueries({ queryKey: ["/api/fixed-income"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] });
      enrichedRef.current = false;
      toast({ title: "Import successful", description: `Imported ${result.created} of ${result.total} holdings` });
      setShowImportPreview(false);
      setImportPreview(null);
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setConfirming(false);
    }
  };

  const removeFromImportPreview = (index: number) => {
    if (!importPreview) return;
    const next = [...importPreview.holdings];
    next.splice(index, 1);
    setImportPreview({ ...importPreview, holdings: next, total: next.length });
  };

  const updateImportItem = (index: number, field: string, value: string) => {
    if (!importPreview) return;
    const next = [...importPreview.holdings];
    next[index] = { ...next[index], [field]: value };
    setImportPreview({ ...importPreview, holdings: next });
  };

  const totalValue = holdings.reduce((s, h) => s + h.currentValue, 0);
  const totalFaceValue = holdings.reduce((s, h) => s + (h.faceValuePerUnit || 0) * h.quantity, 0);
  const typeGroups: Record<string, FixedIncomeHolding[]> = {};
  for (const h of holdings) {
    (typeGroups[h.instrumentType] ||= []).push(h);
  }

  const chevronRows: ChevronRow[] = holdings.map((h): ChevronRow => {
    const typeLabel = INSTRUMENT_TYPES.find(t => t.value === h.instrumentType)?.label || (h.instrumentType || "Other").replace(/_/g, " ");
    const bucket = fiBucket(h.instrumentType, h.instrumentName);
    // "Purchase Price" is a single free-entry field: some rows hold a total
    // invested amount, others a per-unit price. Pick the interpretation whose
    // magnitude is closer to the (total) current value.
    let purchaseValue: number | null = h.purchasePrice ?? null;
    if (purchaseValue != null && h.quantity > 1 && h.currentValue) {
      const perUnitTotal = purchaseValue * h.quantity;
      const distTotal = Math.abs(Math.log(perUnitTotal / h.currentValue));
      const distAsIs = Math.abs(Math.log(purchaseValue / h.currentValue));
      if (distTotal < distAsIs) purchaseValue = perUnitTotal;
    }
    const gainValue = purchaseValue != null && h.currentValue != null ? h.currentValue - purchaseValue : null;
    const gainPctVal = purchaseValue != null && purchaseValue !== 0 && h.currentValue != null ? ((h.currentValue - purchaseValue) / purchaseValue) * 100 : null;
    return {
      id: h.id,
      entityId: h.entityId,
      name: h.instrumentName,
      ownerLabel: h.entityId ? entityMap.get(h.entityId) || "Assigned owner" : null,
      ownerEditable: true,
      subLabel: [(h as any).entityId ? entityMap.get((h as any).entityId) : null, typeLabel].filter(Boolean).join(" · ") || null,
      groupId: bucket.id,
      groupLabel: bucket.label,
      irr: null,
      purchaseDate: (h as any).purchaseDate ?? null,
      quantity: h.quantity ?? null,
      avgCost: null,
      marketPrice: null,
        valuation: (h as any).valuation ?? null,
        valuationSource: (h as any).valuationSource || "statement",
        priceDate: (h as any).valuation?.asOfDate || (h as any).asOfDate || null,
        priceStatus: (h as any).valuation?.status,
      purchaseValue,
      currentValue: h.currentValue ?? null,
      gainValue,
      gainPct: gainPctVal,
      currency: "INR",
      manualCashFlowTarget: { assetClass: "FIXED_INCOME", id: h.id, name: h.instrumentName, currency: "INR" },
      isin: (h as any).isin ?? null,
      extraFields: {
        Type: typeLabel,
        "Face Value / Unit": (h as any).faceValuePerUnit,
        "Interest Rate %": (h as any).interestRate,
        "Maturity Date": formatAssetDate((h as any).maturityDate),
        Notes: (h as any).notes,
      },
      detailActions: [{ label: "Move to Alternatives", onClick: () => {
        setMoveHolding(h);
        setMoveDate(new Date().toLocaleDateString("en-CA"));
      } }],
    };
  });

  function handleSubmit() {
    const maturityDate = form.maturityDate ? assetDateToIso(form.maturityDate) : null;
    if (form.maturityDate && !maturityDate) {
      toast({ title: "Invalid maturity date", description: "Use DD-MM-YY.", variant: "destructive" });
      return;
    }
    const payload = {
      instrumentName: form.instrumentName,
      isin: form.isin || null,
      instrumentType: form.instrumentType,
      quantity: parseFloat(form.quantity) || 0,
      faceValuePerUnit: form.faceValuePerUnit ? parseFloat(form.faceValuePerUnit) : null,
      purchasePrice: form.purchasePrice ? parseFloat(form.purchasePrice) : null,
      currentValue: parseFloat(form.currentValue) || 0,
      couponRate: form.couponRate || null,
      maturityDate,
      issuer: form.issuer || null,
      creditRating: form.creditRating || null,
      interestFrequency: form.interestFrequency || null,
      notes: form.notes || null,
      entityId: form.entityId || null,
    };
    if (editId) {
      updateMut.mutate({ id: editId, data: payload });
    } else {
      createMut.mutate(payload);
    }
  }

  function startEdit(h: FixedIncomeHolding) {
    setEditId(h.id);
    setForm({
      instrumentName: h.instrumentName,
      isin: h.isin || "",
      instrumentType: h.instrumentType,
      quantity: String(h.quantity),
      faceValuePerUnit: h.faceValuePerUnit ? String(h.faceValuePerUnit) : "",
      purchasePrice: h.purchasePrice ? String(h.purchasePrice) : "",
      currentValue: String(h.currentValue),
      couponRate: h.couponRate || "",
      maturityDate: h.maturityDate || "",
      issuer: h.issuer || "",
      creditRating: h.creditRating || "",
      interestFrequency: h.interestFrequency || "",
      notes: h.notes || "",
      entityId: (h as any).entityId || "",
    });
    setShowForm(true);
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      <Dialog open={!!moveHolding} onOpenChange={(open) => { if (!open && !moveMut.isPending) setMoveHolding(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move to Alternatives</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              This creates a separate Alternatives portfolio for <strong className="text-foreground">{moveHolding?.instrumentName}</strong> and removes it from Fixed Income. Values and ownership are preserved.
            </p>
            <div className="space-y-2">
              <Label htmlFor="fixed-income-transfer-date">Current value as of</Label>
              <Input id="fixed-income-transfer-date" type="text" value={assetDateInputValue(moveDate)}
                placeholder="DD-MM-YY" onChange={event => setMoveDate(event.target.value)}
                data-testid="input-fixed-income-transfer-date" />
              {moveDate && (!assetDateToIso(moveDate) || assetDateToIso(moveDate)! > new Date().toLocaleDateString("en-CA")) &&
                <p className="text-xs text-destructive">Enter a valid date that is not in the future.</p>}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMoveHolding(null)} disabled={moveMut.isPending}>Cancel</Button>
            <Button onClick={() => moveHolding && assetDateToIso(moveDate) && moveMut.mutate({ id: moveHolding.id, valuationDate: assetDateToIso(moveDate)! })}
              disabled={!assetDateToIso(moveDate) || assetDateToIso(moveDate)! > new Date().toLocaleDateString("en-CA") || moveMut.isPending} data-testid="button-confirm-fixed-income-transfer">
              {moveMut.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ArrowRightLeft className="h-4 w-4 mr-2" />}
              Move entry
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-fixed-income-title">
            <Scale className="h-6 w-6" />
            Fixed Income
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Corporate bonds, government securities, SGBs, and other fixed income instruments
          </p>
        </div>
        <AssetEntryMenu>
        <input ref={excelInputRef} type="file" accept=".xlsx,.xls,.csv,.pdf" className="hidden" onChange={handleExcelUpload} data-testid="input-fi-excel-upload" />
        <input ref={screenshotInputRef} type="file" accept=".png,.jpg,.jpeg,.webp" multiple className="hidden" onChange={handleScreenshotUpload} data-testid="input-fi-screenshot-upload" />
        <Button variant="outline" onClick={() => excelInputRef.current?.click()} disabled={uploading} data-testid="button-import-fi-excel">
          {uploading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Parsing...</> : <><FileSpreadsheet className="h-4 w-4 mr-2" /> Import Excel/PDF</>}
        </Button>
        <Button variant="outline" onClick={() => screenshotInputRef.current?.click()} disabled={uploading} data-testid="button-import-fi-screenshot">
          {uploading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Parsing...</> : <><Camera className="h-4 w-4 mr-2" /> Screenshot</>}
        </Button>
        <DeleteAllButton endpoint="/api/fixed-income" queryKey="/api/fixed-income" count={allFiHoldings.length} itemLabel="holding" />
        <Dialog open={showForm} onOpenChange={(open) => { setShowForm(open); if (!open) { setEditId(null); setForm(emptyForm); } }}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-fixed-income">
              <Plus className="h-4 w-4 mr-2" />
              Add Holding
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editId ? "Edit" : "Add"} Fixed Income Holding</DialogTitle>
            </DialogHeader>
            <div className="grid gap-3">
              <div>
                <Label>Instrument Name *</Label>
                <Input value={form.instrumentName} onChange={e => setForm({ ...form, instrumentName: e.target.value })} placeholder="e.g., TATA CAPITAL FINANCIAL SERVICES NCD" data-testid="input-fi-name" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Type</Label>
                  <Select value={form.instrumentType} onValueChange={v => setForm({ ...form, instrumentType: v })}>
                    <SelectTrigger data-testid="select-fi-type"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {INSTRUMENT_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>ISIN</Label>
                  <Input value={form.isin} onChange={e => setForm({ ...form, isin: e.target.value })} placeholder="INE..." data-testid="input-fi-isin" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Quantity *</Label>
                  <Input type="number" value={form.quantity} onChange={e => setForm({ ...form, quantity: e.target.value })} data-testid="input-fi-quantity" />
                </div>
                <div>
                  <Label>Face Value per Unit</Label>
                  <Input type="number" value={form.faceValuePerUnit} onChange={e => setForm({ ...form, faceValuePerUnit: e.target.value })} data-testid="input-fi-facevalue" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Current Value (₹) *</Label>
                  <Input type="number" value={form.currentValue} onChange={e => setForm({ ...form, currentValue: e.target.value })} data-testid="input-fi-value" />
                </div>
                <div>
                  <Label>Purchase Price</Label>
                  <Input type="number" value={form.purchasePrice} onChange={e => setForm({ ...form, purchasePrice: e.target.value })} data-testid="input-fi-purchase" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Coupon Rate</Label>
                  <Input value={form.couponRate} onChange={e => setForm({ ...form, couponRate: e.target.value })} placeholder="e.g., 8.5%" data-testid="input-fi-coupon" />
                </div>
                <div>
                  <Label>Maturity Date</Label>
                  <Input type="text" value={assetDateInputValue(form.maturityDate)} onChange={e => setForm({ ...form, maturityDate: e.target.value })} placeholder="DD-MM-YY" data-testid="input-fi-maturity" />
                  {form.maturityDate && !assetDateToIso(form.maturityDate) && <p className="mt-1 text-xs text-destructive">Enter a valid date as DD-MM-YY.</p>}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Issuer</Label>
                  <Input value={form.issuer} onChange={e => setForm({ ...form, issuer: e.target.value })} placeholder="e.g., Tata Capital" data-testid="input-fi-issuer" />
                </div>
                <div>
                  <Label>Credit Rating</Label>
                  <Input value={form.creditRating} onChange={e => setForm({ ...form, creditRating: e.target.value })} placeholder="e.g., AAA" data-testid="input-fi-rating" />
                </div>
              </div>
              <div>
                <Label>Interest Frequency</Label>
                <Select value={form.interestFrequency || "none"} onValueChange={v => setForm({ ...form, interestFrequency: v === "none" ? "" : v })}>
                  <SelectTrigger data-testid="select-fi-frequency"><SelectValue placeholder="Select..." /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not specified</SelectItem>
                    <SelectItem value="Monthly">Monthly</SelectItem>
                    <SelectItem value="Quarterly">Quarterly</SelectItem>
                    <SelectItem value="Semi-Annual">Semi-Annual</SelectItem>
                    <SelectItem value="Annual">Annual</SelectItem>
                    <SelectItem value="Cumulative">Cumulative</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Entity / Owner</Label>
                <Select value={form.entityId || "__none__"} onValueChange={v => setForm({ ...form, entityId: v === "__none__" ? "" : v })}>
                  <SelectTrigger data-testid="select-fi-entity"><SelectValue placeholder="Select entity..." /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— Unassigned —</SelectItem>
                    {entities.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Notes</Label>
                <Input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} data-testid="input-fi-notes" />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => { setShowForm(false); setEditId(null); setForm(emptyForm); }}>Cancel</Button>
              <Button onClick={handleSubmit} disabled={!form.instrumentName || !form.quantity || !form.currentValue || (!!form.maturityDate && !assetDateToIso(form.maturityDate))} data-testid="button-fi-save">
                {editId ? "Update" : "Add"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </AssetEntryMenu>
      </div>

      <FixedIncomeHistoryPanel matches={id => globalEntityFilter.matchesId(id)} scopeLabel={globalEntityFilter.label} />
      <ManualCashFlowEntryPanel title="Fixed-income cash-flow entry" targets={holdings.map((holding) => ({ assetClass: "FIXED_INCOME" as const, id: holding.id, name: holding.instrumentName, currency: "INR" }))} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="border-border/60">
          <CardContent className="px-5 py-3.5">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Holdings</p>
            <p className="text-2xl font-bold tracking-tight mt-1" data-testid="text-fi-count">{holdings.length}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-3.5">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current Value</p>
            <p className="text-2xl font-bold font-mono tracking-tight mt-1 text-emerald-600" data-testid="text-fi-value" data-private><AmountWithTooltip value={totalValue} display={fmtINR(totalValue)} /></p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-3.5">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Face Value</p>
            <p className="text-2xl font-bold font-mono tracking-tight mt-1" data-testid="text-fi-facevalue" data-private>{totalFaceValue > 0 ? <AmountWithTooltip value={totalFaceValue} display={fmtINR(totalFaceValue)} /> : "—"}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-3.5">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Instrument Types</p>
            <p className="text-2xl font-bold tracking-tight mt-1" data-testid="text-fi-types">{Object.keys(typeGroups).length}</p>
          </CardContent>
        </Card>
      </div>
      <ValuationCoverageNotice coverage={
        holdings.length > 0
          ? summarizeValuations(holdings)
          : (allFiHoldings as any)?.valuationCoverage || (allFiHoldings as any)?.coverage
      } />

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading...</div>
      ) : holdings.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <Scale className="h-12 w-12 mx-auto text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No Fixed Income Holdings Yet</h3>
            <p className="text-sm text-muted-foreground mb-4">
              Add corporate bonds, government securities, or other fixed income instruments to track
            </p>
            <Button onClick={() => setShowForm(true)} data-testid="button-add-first-fi">
              <Plus className="h-4 w-4 mr-2" />
              Add Your First Holding
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex">
            <div className="ml-auto flex rounded-md border border-border overflow-hidden">
              <button
                className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                onClick={() => setViewMode("chevron")}
                data-testid="button-fi-view-chevron"
              >
                <List className="size-3.5" /> Sections
              </button>
              <button
                className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                onClick={() => setViewMode("flat")}
                data-testid="button-fi-view-flat"
              >
                <LayoutGrid className="size-3.5" /> Detailed
              </button>
            </div>
          </div>

          {viewMode === "chevron" ? (
            <Card>
              <CardContent className="p-0">
                <ChevronHoldingsTable testIdPrefix="fi" rows={chevronRows} editEndpoint={(id) => `/api/fixed-income/${id}`} editMethod="POST" correctionFamily="fixed_income" editNotice="This imported holding is corrected as an immutable overlay. The source statement is retained and downstream value and return calculations will refresh." editFields={[{ key: "name", apiKey: "instrumentName" }, { key: "entityId", apiKey: "entityId", label: "Owner" }, { key: "quantity", apiKey: "quantity" }, { key: "currentValue", apiKey: "currentValue" }]} />
              </CardContent>
            </Card>
          ) : (
          <>
          {Object.entries(typeGroups).map(([type, items]) => {
            const typeLabel = INSTRUMENT_TYPES.find(t => t.value === type)?.label || type.replace(/_/g, " ");
            const groupTotal = items.reduce((s, h) => s + h.currentValue, 0);
            return (
              <Card key={type}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Badge className={getTypeColor(type)}>{typeLabel}</Badge>
                      <span className="text-muted-foreground font-normal text-sm">{items.length} holding{items.length > 1 ? "s" : ""}</span>
                    </CardTitle>
                    <span className="font-semibold text-sm" data-private><AmountWithTooltip value={groupTotal} display={fmtINR(groupTotal)} /></span>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="border rounded-md overflow-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 z-20 bg-muted">
                        <tr>
                          <th className="text-left p-2 font-medium">Instrument</th>
                          <th className="text-left p-2 font-medium">ISIN</th>
                          <th className="text-right p-2 font-medium">Qty</th>
                          <th className="text-right p-2 font-medium">Face Value</th>
                          <th className="text-left p-2 font-medium">Coupon</th>
                          <th className="text-left p-2 font-medium">Maturity</th>
                          <th className="text-left p-2 font-medium">Rating</th>
                          <th className="text-right p-2 font-medium">Value</th>
                          <th className="p-2 w-20"></th>
                        </tr>
                      </thead>
                      <tbody data-private>
                        {items.map((h, serialIndex) => (
                          <tr key={h.id} className="border-t hover:bg-muted/30" data-testid={`row-fi-${h.id}`}>
                            <td className="p-2 max-w-[220px]">
                              <div className="font-medium truncate" title={h.instrumentName}><AssetSerialNumber number={serialIndex + 1} />{h.instrumentName}</div>
                              {h.issuer && <div className="text-xs text-muted-foreground">{h.issuer}</div>}
                              {(h as any).entityId && <Badge variant="outline" className="text-[10px] mt-0.5">{entityMap.get((h as any).entityId) ?? (h as any).entityId}</Badge>}
                            </td>
                            <td className="p-2 font-mono text-xs text-muted-foreground">{h.isin || "—"}</td>
                            <td className="p-2 text-right">{h.quantity.toLocaleString()}</td>
                            <td className="p-2 text-right">{h.faceValuePerUnit ? `₹${h.faceValuePerUnit.toLocaleString()}` : "—"}</td>
                            <td className="p-2">
                              {h.couponRate ? (
                                <span className="flex items-center gap-1">
                                  <Percent className="h-3 w-3 text-muted-foreground" />
                                  {h.couponRate}
                                </span>
                              ) : "—"}
                            </td>
                            <td className="p-2">
                              {h.maturityDate ? (
                                <span className="flex items-center gap-1">
                                  <Calendar className="h-3 w-3 text-muted-foreground" />
                                  {formatAssetDate(h.maturityDate)}
                                </span>
                              ) : "—"}
                            </td>
                            <td className="p-2">
                              {h.creditRating ? (
                                <Badge variant="outline" className="text-xs">{h.creditRating}</Badge>
                              ) : "—"}
                            </td>
                            <td className="p-2 text-right font-semibold">
                              <AmountWithTooltip value={h.currentValue} display={fmtINR(h.currentValue)} />
                              <ValuationStatus
                                valuation={(h as any).valuation}
                                source={(h as any).valuationSource || "statement"}
                                asOfDate={(h as any).valuation?.asOfDate || (h as any).asOfDate}
                                compact
                              />
                            </td>
                            <td className="p-2">
                              <span className="text-[11px] text-muted-foreground">Use source correction</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            );
          })}

          {Object.keys(typeGroups).length > 1 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Allocation by Type</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {Object.entries(typeGroups).sort((a, b) => b[1].reduce((s, h) => s + h.currentValue, 0) - a[1].reduce((s, h) => s + h.currentValue, 0)).map(([type, items]) => {
                    const groupTotal = items.reduce((s, h) => s + h.currentValue, 0);
                    const pct = totalValue > 0 ? (groupTotal / totalValue) * 100 : 0;
                    const label = INSTRUMENT_TYPES.find(t => t.value === type)?.label || type.replace(/_/g, " ");
                    return (
                      <div key={type} className="flex items-center gap-3">
                        <div className="w-40 text-sm font-medium truncate">{label}</div>
                        <div className="flex-1 h-5 bg-muted rounded-full overflow-hidden">
                          <div className="h-full bg-primary/60 rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="w-20 text-right text-sm font-medium">{pct.toFixed(2)}%</div>
                        <div className="w-24 text-right text-sm text-muted-foreground"><AmountWithTooltip value={groupTotal} display={fmtINR(groupTotal)} /></div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}
          </>
          )}
        </div>
      )}

      <Dialog open={showImportPreview} onOpenChange={(open) => { setShowImportPreview(open); if (!open) setImportPreview(null); }}>
        <DialogContent className="max-w-5xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review Import ({importPreview?.holdings?.length || 0} instruments)</DialogTitle>
          </DialogHeader>
          {importPreview?.errors?.length > 0 && (
            <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 rounded p-2 space-y-1">
              {importPreview.errors.map((e: string, i: number) => <div key={i}>{e}</div>)}
            </div>
          )}
          {importPreview?.asOfDate && <p className="text-xs text-muted-foreground">As of: {formatAssetDate(importPreview.asOfDate)}</p>}
          <div className="border rounded-md overflow-x-auto md:overflow-x-visible">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-20 bg-muted">
                <tr className="text-left">
                  <th className="p-2 font-medium">Instrument</th>
                  <th className="p-2 font-medium">Type</th>
                  <th className="p-2 font-medium text-right">Qty</th>
                  <th className="p-2 font-medium text-right">Coupon</th>
                  <th className="p-2 font-medium text-right">Current Value</th>
                  <th className="p-2"></th>
                </tr>
              </thead>
              <tbody>
                {importPreview?.holdings?.map((h: any, i: number) => (
                  <tr key={i} className="border-t" data-testid={`row-fi-import-${i}`}>
                    <td className="p-2">
                      <Input value={h.instrumentName || ""} onChange={(e) => updateImportItem(i, "instrumentName", e.target.value)} className="h-8 min-w-[200px]" data-testid={`input-fi-import-name-${i}`} />
                    </td>
                    <td className="p-2">
                      <Select value={h.instrumentType || "OTHER"} onValueChange={(v) => updateImportItem(i, "instrumentType", v)}>
                        <SelectTrigger className="h-8 w-[150px]" data-testid={`select-fi-import-type-${i}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {INSTRUMENT_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="p-2">
                      <Input value={h.quantity ?? ""} onChange={(e) => updateImportItem(i, "quantity", e.target.value)} className="h-8 w-24 text-right" data-testid={`input-fi-import-qty-${i}`} />
                    </td>
                    <td className="p-2">
                      <Input value={h.couponRate ?? ""} onChange={(e) => updateImportItem(i, "couponRate", e.target.value)} className="h-8 w-20 text-right" data-testid={`input-fi-import-coupon-${i}`} />
                    </td>
                    <td className="p-2">
                      <Input value={h.currentValue ?? ""} onChange={(e) => updateImportItem(i, "currentValue", e.target.value)} className="h-8 w-32 text-right" data-testid={`input-fi-import-value-${i}`} />
                    </td>
                    <td className="p-2">
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500" onClick={() => removeFromImportPreview(i)} data-testid={`button-fi-import-remove-${i}`}>
                        <X className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowImportPreview(false); setImportPreview(null); }} data-testid="button-fi-import-cancel">Cancel</Button>
            <Button onClick={handleImportConfirm} disabled={confirming || !importPreview?.holdings?.length} data-testid="button-fi-import-confirm">
              {confirming ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Importing...</> : `Import ${importPreview?.holdings?.length || 0} Holdings`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
