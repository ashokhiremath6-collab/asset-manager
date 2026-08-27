import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { isFuturePurchaseDate, purchaseDateToIso } from "@/lib/purchaseDate";
import { assetDateInputValue, formatAssetDate } from "@shared/asset-date";
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { Home, Plus, Edit2, Loader2, Upload, FileText, TrendingUp, TrendingDown, List, LayoutGrid } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import type { RealEstateProperty } from "@shared/schema";

function fmtINR(val: number | null | undefined) {
  if (val == null) return "—";
  return "₹" + Math.round(val).toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

function gainPct(purchase?: number | null, current?: number | null): number | null {
  if (purchase == null || current == null || purchase === 0) return null;
  return ((current - purchase) / purchase) * 100;
}

// Annualized return (IRR / CAGR) for a single cash outflow at purchase and the
// current market value: (current / purchase)^(1/years) - 1.
function annualizedIRR(
  purchase?: number | null,
  current?: number | null,
  purchaseDate?: string | null,
): number | null {
  if (purchase == null || current == null || purchase <= 0 || current <= 0 || !purchaseDate) return null;
  const start = new Date(purchaseDate);
  if (isNaN(start.getTime())) return null;
  const years = (Date.now() - start.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  if (years <= 0) return null;
  // Annualizing a sub-1-year holding produces misleading spikes
  // (e.g. a +128% gain over 6 weeks annualizes to ~84,000%), so for
  // holdings under a year show the absolute (non-annualized) return.
  if (years < 1) return ((current - purchase) / purchase) * 100;
  return (Math.pow(current / purchase, 1 / years) - 1) * 100;
}

function fmtDate(d?: string | null) {
  return formatAssetDate(d);
}

export default function RealEstate() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");

  const { data: allProperties = [], isLoading } = useQuery<RealEstateProperty[]>({
    queryKey: ["/api/real-estate"],
    queryFn: () => fetch("/api/real-estate").then((r) => r.json()),
  });
  const globalEntityFilter = useEntityFilter();
  const properties = allProperties.filter((p) => globalEntityFilter.matchesId((p as any).entityId));

  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: () => fetch("/api/entities", { credentials: "include" }).then((r) => r.json()),
  });
  const entityMap = new Map(entities.map((e) => [e.id, e.name]));

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      fetch(`/api/real-estate/${id}`, { method: "DELETE" }).then((r) => {
        if (!r.ok) throw new Error("Delete failed");
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/real-estate"] });
      toast({ title: "Property deleted" });
    },
  });

  const totalCurrent = properties.reduce((s, p) => s + (p.currentValue || 0), 0);
  const totalPurchase = properties.reduce((s, p) => s + (p.purchasePrice || 0), 0);
  const totalLoan = properties.reduce((s, p) => s + (p.loanOutstanding || 0), 0);
  const totalGain = totalCurrent - totalPurchase;
  const totalGainPct = totalPurchase > 0 ? (totalGain / totalPurchase) * 100 : null;

  const chevronRows: ChevronRow[] = properties.map((p): ChevronRow => {
    const groupLabel = p.propertyType || "Other";
    const purchaseValue = p.purchasePrice ?? null;
    const gainValue = purchaseValue != null && p.currentValue != null ? p.currentValue - purchaseValue : null;
    const gainPctVal = gainPct(p.purchasePrice, p.currentValue);
    const irr = annualizedIRR(p.purchasePrice, p.currentValue, p.purchaseDate);
    return {
      id: p.id,
      name: p.propertyName,
      subLabel: (p as any).entityId ? (entityMap.get((p as any).entityId) ?? null) : null,
      groupId: groupLabel,
      groupLabel,
      irr,
      quantity: null,
      avgCost: null,
      marketPrice: null,
      priceDate: null,
      purchaseDate: p.purchaseDate ? fmtDate(p.purchaseDate) : null,
      purchaseValue,
      currentValue: p.currentValue ?? null,
      gainValue,
      gainPct: gainPctVal,
      currency: "INR",
    };
  });

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6" data-testid="page-real-estate">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Home className="h-6 w-6" />
            Real Estate
          </h1>
          <p className="text-muted-foreground text-sm mt-1">Track your property holdings with purchase and current values</p>
        </div>
        <div className="flex gap-2">
          <Dialog open={showImport} onOpenChange={setShowImport}>
            <DialogTrigger asChild>
              <Button variant="outline" data-testid="button-open-import">
                <Upload className="h-4 w-4 mr-2" />
                Import
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>Import Properties</DialogTitle>
                <DialogDescription>Upload a PDF, Excel (.xlsx), or CSV file. Review the extracted rows before importing.</DialogDescription>
              </DialogHeader>
              <ImportPanel
                onDone={() => {
                  setShowImport(false);
                  queryClient.invalidateQueries({ queryKey: ["/api/real-estate"] });
                }}
              />
            </DialogContent>
          </Dialog>
          <DeleteAllButton endpoint="/api/real-estate" queryKey="/api/real-estate" count={allProperties.length} itemLabel="property" />
          <Dialog open={showAdd} onOpenChange={setShowAdd}>
            <DialogTrigger asChild>
              <Button data-testid="button-add-property">
                <Plus className="h-4 w-4 mr-2" />
                Add Property
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>Add Property</DialogTitle>
              </DialogHeader>
              <PropertyForm
                onSave={() => {
                  setShowAdd(false);
                  queryClient.invalidateQueries({ queryKey: ["/api/real-estate"] });
                }}
              />
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Properties</p>
            <p className="text-2xl font-bold tracking-tight mt-1.5" data-testid="text-total-properties">{properties.length}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Invested</p>
            <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-total-purchase" data-private>{fmtINR(totalPurchase)}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current Value</p>
            <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-total-current" data-private>{fmtINR(totalCurrent)}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Unrealised Gain</p>
            <p className={`text-2xl font-bold font-mono tracking-tight mt-1.5 ${totalGain >= 0 ? "text-emerald-600" : "text-red-600"}`} data-testid="text-total-gain" data-private>
              {fmtINR(totalGain)}
            </p>
            {totalGainPct != null && (
              <p className={`text-xs mt-0.5 ${totalGain >= 0 ? "text-emerald-600" : "text-red-600"}`} data-testid="text-total-gain-pct">
                {totalGainPct >= 0 ? "+" : ""}{totalGainPct.toFixed(2)}%
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {totalLoan > 0 && (
        <p className="text-xs text-muted-foreground" data-private>
          Outstanding loans: <span className="font-mono">{fmtINR(totalLoan)}</span> · Net equity:{" "}
          <span className="font-mono font-semibold">{fmtINR(totalCurrent - totalLoan)}</span>
        </p>
      )}

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : properties.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Home className="h-12 w-12 mx-auto text-muted-foreground/30 mb-3" />
            <p className="text-muted-foreground">No properties yet.</p>
            <p className="text-sm text-muted-foreground mt-1">Add a property manually or import from a PDF, Excel, or CSV file.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          <div className="flex">
            <div className="ml-auto flex rounded-md border border-border overflow-hidden">
              <button
                className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                onClick={() => setViewMode("chevron")}
                data-testid="button-re-view-chevron"
              >
                <List className="size-3.5" /> Sections
              </button>
              <button
                className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                onClick={() => setViewMode("flat")}
                data-testid="button-re-view-flat"
              >
                <LayoutGrid className="size-3.5" /> Detailed
              </button>
            </div>
          </div>

          {viewMode === "chevron" ? (
            <Card>
              <CardContent className="p-0">
                <ChevronHoldingsTable testIdPrefix="re" rows={chevronRows} deleteEndpoint={(id) => `/api/real-estate/${id}`} editEndpoint={(id) => `/api/real-estate/${id}`} editMethod="PUT" editFields={[{ key: "name", apiKey: "propertyName", label: "Property Name" }, { key: "purchaseValue", apiKey: "purchasePrice", label: "Purchase Price" }, { key: "currentValue", apiKey: "currentValue" }]} />
              </CardContent>
            </Card>
          ) : (
          <>
          {properties.map((property) => {
            const g = gainPct(property.purchasePrice, property.currentValue);
            const irr = annualizedIRR(property.purchasePrice, property.currentValue, property.purchaseDate);
            return (
              <Card key={property.id} data-testid={`card-property-${property.id}`}>
                <CardContent className="py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <h3 className="font-semibold truncate" data-testid={`text-property-name-${property.id}`}>{property.propertyName}</h3>
                        {property.status && (
                          <Badge variant={property.status === "Sold" ? "secondary" : "default"} className="text-xs">{property.status}</Badge>
                        )}
                        {property.propertyType && <Badge variant="outline" className="text-xs">{property.propertyType}</Badge>}
                      </div>
                      <div className="text-sm text-muted-foreground">
                        {[property.address, property.city].filter(Boolean).join(", ") || "—"}
                      </div>
                      <div className="flex flex-wrap gap-x-6 gap-y-1 mt-2 text-xs text-muted-foreground" data-private>
                        {property.area && <span>Area: {property.area}</span>}
                        {(property as any).entityId && <span className="font-medium text-foreground">{entityMap.get((property as any).entityId) ?? (property as any).entityId}</span>}
                        {property.ownership && <span>Ownership: {property.ownership}</span>}
                        {property.rentalIncome != null && <span>Rent: {fmtINR(property.rentalIncome)}/mo</span>}
                        {property.loanOutstanding != null && <span>Loan: {fmtINR(property.loanOutstanding)}</span>}
                        {property.source && <span className="italic">Source: {property.source}</span>}
                      </div>
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-2.5" data-private>
                      <div className="flex items-start gap-6">
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Purchase Date</div>
                          <div className="text-base font-semibold font-mono tabular-nums tracking-tight mt-0.5" data-testid={`text-property-date-${property.id}`}>{fmtDate(property.purchaseDate)}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Purchase</div>
                          <div className="text-base font-semibold font-mono tabular-nums tracking-tight mt-0.5" data-testid={`text-property-purchase-${property.id}`}>{fmtINR(property.purchasePrice)}</div>
                        </div>
                        <div className="text-right">
                          <div
                            className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest cursor-help"
                            title="Annualized return (CAGR) for holdings ≥ 1 year; absolute return for holdings under 1 year."
                          >
                            XIRR
                          </div>
                          <div
                            className={`text-base font-semibold font-mono tabular-nums tracking-tight mt-0.5 ${irr == null ? "text-muted-foreground" : irr >= 0 ? "text-emerald-600" : "text-red-600"}`}
                            data-testid={`text-property-irr-${property.id}`}
                          >
                            {irr == null ? "—" : `${irr >= 0 ? "+" : ""}${irr.toFixed(2)}%`}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current</div>
                          <div className="text-lg font-bold font-mono tabular-nums tracking-tight mt-0.5" data-testid={`text-property-value-${property.id}`}>{fmtINR(property.currentValue)}</div>
                          {g != null && (
                            <div className={`text-xs font-mono tabular-nums flex items-center gap-1 justify-end mt-0.5 ${g >= 0 ? "text-emerald-600" : "text-red-600"}`} data-testid={`text-property-gain-${property.id}`}>
                              {g >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                              {g >= 0 ? "+" : ""}{g.toFixed(2)}%
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-1 justify-end">
                        <Dialog>
                          <DialogTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-7 w-7" data-testid={`button-edit-${property.id}`}>
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                          </DialogTrigger>
                          <DialogContent className="max-w-lg">
                            <DialogHeader>
                              <DialogTitle>Edit Property</DialogTitle>
                            </DialogHeader>
                            <PropertyForm
                              property={property}
                              onSave={() => queryClient.invalidateQueries({ queryKey: ["/api/real-estate"] })}
                            />
                          </DialogContent>
                        </Dialog>
                        <DeleteActionMenu
                          itemLabel="property"
                          triggerLabel={`${property.propertyName} actions`}
                          triggerTestId={`button-actions-${property.id}`}
                          menuItemTestId={`button-delete-${property.id}`}
                          onDelete={() => {
                            if (confirm(`Delete "${property.propertyName}"?`)) deleteMutation.mutate(property.id);
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
          </>
          )}
        </div>
      )}
    </div>
  );
}

type ParsedRow = {
  propertyName: string;
  propertyType?: string | null;
  address?: string | null;
  city?: string | null;
  purchasePrice?: number | null;
  currentValue?: number | null;
  purchaseDate?: string | null;
  area?: string | null;
  ownership?: string | null;
  rentalIncome?: number | null;
  loanOutstanding?: number | null;
  status?: string | null;
  notes?: string | null;
  source?: string | null;
};

function ImportPanel({ onDone }: { onDone: () => void }) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [rows, setRows] = useState<ParsedRow[] | null>(null);
  const [fileName, setFileName] = useState("");

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParsing(true);
    setRows(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/real-estate/parse", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not parse file");
      const parsed: ParsedRow[] = data.rows || [];
      if (parsed.length === 0) {
        toast({ title: "No properties found", description: "Couldn't detect any property rows in that file.", variant: "destructive" });
      }
      setRows(parsed);
    } catch (err: any) {
      toast({ title: "Parse failed", description: err.message, variant: "destructive" });
    } finally {
      setParsing(false);
    }
  };

  const handleImport = async () => {
    if (!rows || rows.length === 0) return;
    setImporting(true);
    try {
      const res = await fetch("/api/real-estate/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Import failed");
      toast({ title: `Imported ${data.imported} properties` });
      onDone();
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.xlsx,.xls,.csv"
          onChange={handleFile}
          className="hidden"
          data-testid="input-import-file"
        />
        <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={parsing} data-testid="button-choose-file">
          {parsing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <FileText className="h-4 w-4 mr-2" />}
          {fileName || "Choose PDF, Excel, or CSV file"}
        </Button>
        <p className="text-xs text-muted-foreground mt-2">
          For Excel/CSV, use columns like Property, Type, Address, City, Purchase Price, Current Value, Purchase Date, Area, Ownership.
        </p>
      </div>

      {rows && rows.length > 0 && (
        <div className="space-y-3">
          <div className="border rounded-md max-h-72 overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr className="text-left">
                  <th className="px-2 py-1.5 font-semibold">Property</th>
                  <th className="px-2 py-1.5 font-semibold">Type</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Purchase</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Current</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t" data-testid={`row-preview-${i}`}>
                    <td className="px-2 py-1.5">
                      <div className="font-medium">{r.propertyName}</div>
                      {(r.address || r.city) && <div className="text-muted-foreground">{[r.address, r.city].filter(Boolean).join(", ")}</div>}
                    </td>
                    <td className="px-2 py-1.5">{r.propertyType || "—"}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtINR(r.purchasePrice)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtINR(r.currentValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button onClick={handleImport} disabled={importing} className="w-full" data-testid="button-confirm-import">
            {importing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Import {rows.length} {rows.length === 1 ? "property" : "properties"}
          </Button>
        </div>
      )}
    </div>
  );
}

function PropertyForm({ property, onSave }: { property?: RealEstateProperty; onSave: () => void }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => { const r = await fetch("/api/entities", { credentials: "include" }); return r.json(); },
  });
  const [form, setForm] = useState({
    propertyName: property?.propertyName || "",
    propertyType: property?.propertyType || "",
    address: property?.address || "",
    city: property?.city || "",
    purchasePrice: property?.purchasePrice?.toString() || "",
    currentValue: property?.currentValue?.toString() || "",
    purchaseDate: property?.purchaseDate || "",
    area: property?.area || "",
    ownership: property?.ownership || "",
    rentalIncome: property?.rentalIncome?.toString() || "",
    loanOutstanding: property?.loanOutstanding?.toString() || "",
    status: property?.status || "Owned",
    notes: property?.notes || "",
    entityId: (property as any)?.entityId || "",
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const purchaseDateIso = purchaseDateToIso(form.purchaseDate);
    if (form.purchaseDate.trim() && !purchaseDateIso) {
      toast({ title: "Invalid purchase date", description: "Use DD-MM-YY.", variant: "destructive" });
      return;
    }
    if (isFuturePurchaseDate(form.purchaseDate)) {
      toast({ title: "Future date not allowed", description: "Purchase date cannot be in the future.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const body = {
        ...form,
        purchaseDate: purchaseDateIso,
        entityId: form.entityId || null,
        purchasePrice: form.purchasePrice ? parseFloat(form.purchasePrice) : null,
        currentValue: form.currentValue ? parseFloat(form.currentValue) : null,
        rentalIncome: form.rentalIncome ? parseFloat(form.rentalIncome) : null,
        loanOutstanding: form.loanOutstanding ? parseFloat(form.loanOutstanding) : null,
      };
      const url = property ? `/api/real-estate/${property.id}` : "/api/real-estate";
      const method = property ? "PUT" : "POST";
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error("Save failed");
      toast({ title: property ? "Property updated" : "Property added" });
      onSave();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <Label>Property Name *</Label>
          <Input value={form.propertyName} onChange={set("propertyName")} required data-testid="input-property-name" />
        </div>
        <div>
          <Label>Type</Label>
          <select className="w-full h-9 px-3 rounded-md border text-sm bg-background" value={form.propertyType} onChange={set("propertyType")} data-testid="select-property-type">
            <option value="">Select...</option>
            <option value="Residential">Residential</option>
            <option value="Commercial">Commercial</option>
            <option value="Land">Land</option>
            <option value="Plot">Plot</option>
            <option value="Agricultural">Agricultural</option>
            <option value="REIT">REIT</option>
            <option value="Other">Other</option>
          </select>
        </div>
        <div>
          <Label>Status</Label>
          <select className="w-full h-9 px-3 rounded-md border text-sm bg-background" value={form.status} onChange={set("status")} data-testid="select-status">
            <option value="Owned">Owned</option>
            <option value="Under Construction">Under Construction</option>
            <option value="Rented Out">Rented Out</option>
            <option value="Sold">Sold</option>
          </select>
        </div>
        <div>
          <Label>Address</Label>
          <Input value={form.address} onChange={set("address")} data-testid="input-address" />
        </div>
        <div>
          <Label>City</Label>
          <Input value={form.city} onChange={set("city")} data-testid="input-city" />
        </div>
        <div>
          <Label>Purchase Price</Label>
          <Input type="number" step="0.01" value={form.purchasePrice} onChange={set("purchasePrice")} data-testid="input-purchase-price" />
        </div>
        <div>
          <Label>Current Value</Label>
          <Input type="number" step="0.01" value={form.currentValue} onChange={set("currentValue")} data-testid="input-current-value" />
        </div>
        <div>
          <Label>Purchase Date</Label>
          <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.purchaseDate)} onChange={set("purchaseDate")} data-testid="input-purchase-date" />
          {form.purchaseDate.trim() && !purchaseDateToIso(form.purchaseDate) && <p className="mt-1 text-xs text-destructive">Enter a valid date as DD-MM-YY.</p>}
          {isFuturePurchaseDate(form.purchaseDate) && <p className="mt-1 text-xs text-destructive">Future date not allowed.</p>}
        </div>
        <div>
          <Label>Area</Label>
          <Input value={form.area} onChange={set("area")} placeholder="e.g. 1200 sqft" data-testid="input-area" />
        </div>
        <div>
          <Label>Ownership %</Label>
          <Input value={form.ownership} onChange={set("ownership")} placeholder="e.g. 100%" data-testid="input-ownership" />
        </div>
        <div>
          <Label>Entity / Owner</Label>
          <Select value={form.entityId || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, entityId: v === "__none__" ? "" : v }))}>
            <SelectTrigger data-testid="select-property-entity"><SelectValue placeholder="Select entity..." /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">— Unassigned —</SelectItem>
              {entities.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Monthly Rent</Label>
          <Input type="number" step="0.01" value={form.rentalIncome} onChange={set("rentalIncome")} data-testid="input-rental-income" />
        </div>
        <div className="col-span-2">
          <Label>Loan Outstanding</Label>
          <Input type="number" step="0.01" value={form.loanOutstanding} onChange={set("loanOutstanding")} data-testid="input-loan-outstanding" />
        </div>
      </div>
      <div>
        <Label>Notes</Label>
        <Input value={form.notes} onChange={set("notes")} data-testid="input-notes" />
      </div>
      <Button type="submit" disabled={saving || (!!form.purchaseDate.trim() && !purchaseDateToIso(form.purchaseDate)) || isFuturePurchaseDate(form.purchaseDate)} className="w-full" data-testid="button-save-property">
        {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        {property ? "Update Property" : "Add Property"}
      </Button>
    </form>
  );
}
