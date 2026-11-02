import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { currentRealEstateValue } from "@shared/current-asset-policy";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { isFuturePurchaseDate, purchaseDateToIso } from "@/lib/purchaseDate";
import { assetDateInputValue, formatAssetDate } from "@shared/asset-date";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { Home, Plus, Edit2, Loader2, TrendingUp, TrendingDown, List, LayoutGrid } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { PropertyDocumentVault } from "@/components/PropertyDocumentVault";
import { usePropertyDocumentCounts, propertyDocumentsLabel } from "@/hooks/usePropertyDocumentCounts";
import { ManualCashFlowEntryPanel } from "@/components/ManualCashFlowEntryPanel";
import { RealEstateHistoryPanel } from "@/components/RealEstateHistoryPanel";
import type { RealEstateProperty } from "@shared/schema";
import type { AssetPerformanceComparison } from "@shared/asset-performance";
import { calculateXIRR } from "@shared/xirr";

type PropertyWithPerformance = RealEstateProperty & {
  irrPct?: number | null;
  performance?: AssetPerformanceComparison;
  xirrCashFlows?: { date: string; amount: number }[];
};

function fmtINR(val: number | null | undefined) {
  if (val == null) return "—";
  return "₹" + Math.round(val).toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

function gainPct(purchase?: number | null, current?: number | null): number | null {
  if (purchase == null || current == null || purchase === 0) return null;
  return ((current - purchase) / purchase) * 100;
}

function fmtDate(d?: string | null) {
  return formatAssetDate(d);
}

export default function RealEstate() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");
  const [vaultProperty, setVaultProperty] = useState<RealEstateProperty | null>(null);
  const { data: documentCounts } = usePropertyDocumentCounts();
  const documentCount = (id: string) => documentCounts ? (documentCounts[id] ?? 0) : undefined;

  const { data: allProperties = [], isLoading } = useQuery<PropertyWithPerformance[]>({
    queryKey: ["/api/real-estate"],
    queryFn: () => fetch("/api/real-estate").then((r) => r.json()),
    refetchInterval: 60_000,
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

  const totalCurrent = properties.reduce((s, p) => s + currentRealEstateValue(p), 0);
  const totalPurchase = properties.reduce((s, p) => s + (p.purchasePrice || 0), 0);
  const totalLoan = properties.reduce((s, p) => s + (p.loanOutstanding || 0), 0);
  const totalGain = totalCurrent - totalPurchase;
  const totalGainPct = totalPurchase > 0 ? (totalGain / totalPurchase) * 100 : null;

  const chevronRows: ChevronRow[] = properties.map((p): ChevronRow => {
    const groupLabel = p.propertyType || "Other";
    const purchaseValue = p.purchasePrice ?? null;
    const gainValue = purchaseValue != null && p.currentValue != null ? p.currentValue - purchaseValue : null;
    const gainPctVal = gainPct(p.purchasePrice, p.currentValue);
    return {
      id: p.id,
      name: p.propertyName,
      subLabel: (p as any).entityId ? (entityMap.get((p as any).entityId) ?? null) : null,
      groupId: groupLabel,
      groupLabel,
      irr: p.irrPct ?? null,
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
      manualCashFlowTarget: { assetClass: "REAL_ESTATE", id: p.id, name: p.propertyName, currency: "INR" },
      performance: p.performance ?? {
        reportedXirr: null,
        calculatedXirr: null,
        calculationStatus: "incomplete",
        unavailableReason: "A valid purchase date, purchase value and current property value are required for XIRR.",
      },
      rowActions: [{ label: propertyDocumentsLabel(documentCount(p.id)), onClick: () => setVaultProperty(p) }],
    };
  });
  const groupXirr = Object.fromEntries([...new Set(chevronRows.map(row => row.groupId))].map(groupId => {
    const ids = new Set(chevronRows.filter(row => row.groupId === groupId).map(row => row.id));
    const members = properties.filter(property => ids.has(property.id));
    const complete = members.every(property => property.performance?.calculationStatus === "ok")
      && new Set(members.map(property => property.performance?.asOfDate)).size === 1;
    const rate = complete ? calculateXIRR(members.flatMap(property => (property.xirrCashFlows || [])
      .map(flow => ({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount })))) : null;
    return [groupId, { status: rate == null ? "unavailable" as const : "calculated" as const,
      value: rate == null ? null : rate * 100,
      reason: rate == null ? "Every property needs a valid purchase date, purchase value and current value." : null }];
  }));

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
        <AssetEntryMenu>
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
        </AssetEntryMenu>
      </div>

      <RealEstateHistoryPanel matches={id => globalEntityFilter.matchesId(id)} scopeLabel={globalEntityFilter.label} />
      <ManualCashFlowEntryPanel title="Property transactions & dated valuations" actionLabel="Record transaction / dated valuation" targets={properties.map((property) => ({ assetClass: "REAL_ESTATE" as const, id: property.id, name: property.propertyName, currency: "INR" }))} />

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
            <p className="text-sm text-muted-foreground mt-1">Add a property to begin tracking its value and legal documents.</p>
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
                <ChevronHoldingsTable testIdPrefix="re" rows={chevronRows} groupXirr={groupXirr} hideColumns={["quantity", "avgCost", "marketPrice"]} editEndpoint={(id) => `/api/real-estate/${id}`} editMethod="POST" correctionFamily="real_estate" editNotice="This holding is corrected through an audited overlay. The source record remains intact and purchase basis, valuation, and return totals may change." editFields={[{ key: "name", apiKey: "propertyName", label: "Property Name" }, { key: "purchaseDate", apiKey: "purchaseDate", label: "Purchase Date" }, { key: "purchaseValue", apiKey: "purchasePrice", label: "Purchase Price" }, { key: "currentValue", apiKey: "currentValue" }]} />
              </CardContent>
            </Card>
          ) : (
          <>
          {properties.map((property, serialIndex) => {
            const g = gainPct(property.purchasePrice, property.currentValue);
            const irr = property.irrPct ?? null;
            return (
              <Card key={property.id} data-testid={`card-property-${property.id}`}>
                <CardContent className="py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <AssetSerialNumber number={serialIndex + 1} /><h3 className="font-semibold truncate" data-testid={`text-property-name-${property.id}`}>{property.propertyName}</h3>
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
                            title={property.performance?.unavailableReason || property.performance?.calculationBasis || undefined}
                          >
                            {irr == null ? "Unavailable" : `${irr >= 0 ? "+" : ""}${irr.toFixed(2)}%`}
                          </div>
                          {irr == null && property.performance?.unavailableReason && (
                            <div className="mt-1 max-w-xs text-xs text-muted-foreground">
                              {property.performance.unavailableReason}
                            </div>
                          )}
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
                        <PropertyDocumentVault property={property} documentCount={documentCount(property.id)} />
                        <span className="text-[11px] text-muted-foreground">Use source correction</span>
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
      {vaultProperty && (
        <PropertyDocumentVault
          property={vaultProperty}
          open
          onOpenChange={(nextOpen) => { if (!nextOpen) setVaultProperty(null); }}
          hideTrigger
        />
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
