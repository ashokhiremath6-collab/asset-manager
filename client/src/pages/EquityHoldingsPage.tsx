import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { Briefcase, Building2, Wallet, Clock, Plus, Trash2, Edit2, Loader2, Upload, FileText, TrendingUp, TrendingDown } from "lucide-react";
import type { EquityLineHolding } from "@shared/schema";

function fmtINR(val: number | null | undefined) {
  if (val == null) return "—";
  return "₹" + Math.round(val).toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

// Per-unit values (avg cost, market price) must NOT be rounded — keep their
// full stored precision, unlike whole-number monetary amounts.
function fmtUnit(val: number | null | undefined) {
  if (val == null) return "—";
  return "₹" + val.toLocaleString("en-IN", { maximumFractionDigits: 20 });
}

function fmtQty(val: number | null | undefined) {
  if (val == null) return "—";
  return val.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function gainPct(purchase?: number | null, current?: number | null): number | null {
  if (purchase == null || current == null || purchase === 0) return null;
  return ((current - purchase) / purchase) * 100;
}

interface BucketConfig {
  bucket: "PROMOTER" | "IIFL" | "CASH" | "STF";
  title: string;
  subtitle: string;
  apiBase: string;
  queryKey: string;
  icon: React.ComponentType<{ className?: string }>;
  itemLabel: string;
}

function EquityHoldingsPage({ config }: { config: BucketConfig }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const Icon = config.icon;

  const { data: holdings = [], isLoading } = useQuery<EquityLineHolding[]>({
    queryKey: [config.queryKey],
    queryFn: () => fetch(config.apiBase).then((r) => r.json()),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      fetch(`${config.apiBase}/${id}`, { method: "DELETE" }).then((r) => {
        if (!r.ok) throw new Error("Delete failed");
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [config.queryKey] });
      toast({ title: "Holding deleted" });
    },
  });

  const totalCurrent = holdings.reduce((s, h) => s + (h.currentValue || 0), 0);
  const totalPurchase = holdings.reduce((s, h) => s + (h.purchaseValue || 0), 0);
  const totalGain = totalCurrent - totalPurchase;
  const totalGainPct = totalPurchase > 0 ? (totalGain / totalPurchase) * 100 : null;

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6" data-testid={`page-equity-${config.bucket.toLowerCase()}`}>
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Icon className="h-6 w-6" />
            {config.title}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">{config.subtitle}</p>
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
                <DialogTitle>Import {config.title}</DialogTitle>
                <DialogDescription>
                  Upload the Wealth Register Excel (.xlsx) or a CSV. Review the extracted rows before importing.
                </DialogDescription>
              </DialogHeader>
              <ImportPanel
                config={config}
                onDone={() => {
                  setShowImport(false);
                  queryClient.invalidateQueries({ queryKey: [config.queryKey] });
                }}
              />
            </DialogContent>
          </Dialog>
          <DeleteAllButton endpoint={config.apiBase} queryKey={config.queryKey} count={holdings.length} itemLabel={config.itemLabel} />
          <Dialog open={showAdd} onOpenChange={setShowAdd}>
            <DialogTrigger asChild>
              <Button data-testid="button-add-holding">
                <Plus className="h-4 w-4 mr-2" />
                Add Holding
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>Add Holding</DialogTitle>
              </DialogHeader>
              <HoldingForm
                config={config}
                onSave={() => {
                  setShowAdd(false);
                  queryClient.invalidateQueries({ queryKey: [config.queryKey] });
                }}
              />
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Holdings</p>
            <p className="text-2xl font-bold tracking-tight mt-1.5" data-testid="text-total-holdings">{holdings.length}</p>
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

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : holdings.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Icon className="h-12 w-12 mx-auto text-muted-foreground/30 mb-3" />
            <p className="text-muted-foreground">No holdings yet.</p>
            <p className="text-sm text-muted-foreground mt-1">Add a holding manually or import from the Wealth Register Excel or a CSV file.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {holdings.map((h) => {
            const g = gainPct(h.purchaseValue, h.currentValue);
            return (
              <Card key={h.id} data-testid={`card-holding-${h.id}`}>
                <CardContent className="py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <h3 className="font-semibold truncate" data-testid={`text-holding-name-${h.id}`}>{h.name}</h3>
                        {h.entityName && <Badge variant="outline" className="text-xs">{h.entityName}</Badge>}
                      </div>
                      <div className="flex flex-wrap gap-x-6 gap-y-1 mt-2 text-xs text-muted-foreground" data-private>
                        {h.quantity != null && <span>Qty: {fmtQty(h.quantity)}</span>}
                        {h.avgCost != null && <span>Avg Cost: {fmtUnit(h.avgCost)}</span>}
                        {h.marketPrice != null && <span>Market Price: {fmtUnit(h.marketPrice)}</span>}
                        {h.source && <span className="italic">Source: {h.source}</span>}
                      </div>
                      {h.notes && <p className="text-xs text-muted-foreground mt-1.5 italic">{h.notes}</p>}
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-2.5" data-private>
                      <div className="flex items-start gap-6">
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Invested</div>
                          <div className="text-base font-semibold font-mono tabular-nums tracking-tight mt-0.5" data-testid={`text-holding-purchase-${h.id}`}>{fmtINR(h.purchaseValue)}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">IRR</div>
                          <div
                            className={`text-base font-semibold font-mono tabular-nums tracking-tight mt-0.5 ${h.irrPct == null ? "text-muted-foreground" : h.irrPct >= 0 ? "text-emerald-600" : "text-red-600"}`}
                            data-testid={`text-holding-irr-${h.id}`}
                          >
                            {h.irrPct == null ? "—" : `${h.irrPct >= 0 ? "+" : ""}${h.irrPct.toFixed(2)}%`}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current</div>
                          <div className="text-lg font-bold font-mono tabular-nums tracking-tight mt-0.5" data-testid={`text-holding-value-${h.id}`}>{fmtINR(h.currentValue)}</div>
                          {g != null && (
                            <div className={`text-xs font-mono tabular-nums flex items-center gap-1 justify-end mt-0.5 ${g >= 0 ? "text-emerald-600" : "text-red-600"}`} data-testid={`text-holding-gain-${h.id}`}>
                              {g >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                              {g >= 0 ? "+" : ""}{g.toFixed(2)}%
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-1 justify-end">
                        <Dialog>
                          <DialogTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-7 w-7" data-testid={`button-edit-${h.id}`}>
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                          </DialogTrigger>
                          <DialogContent className="max-w-lg">
                            <DialogHeader>
                              <DialogTitle>Edit Holding</DialogTitle>
                            </DialogHeader>
                            <HoldingForm
                              config={config}
                              holding={h}
                              onSave={() => queryClient.invalidateQueries({ queryKey: [config.queryKey] })}
                            />
                          </DialogContent>
                        </Dialog>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive"
                          onClick={() => {
                            if (confirm(`Delete "${h.name}"?`)) deleteMutation.mutate(h.id);
                          }}
                          data-testid={`button-delete-${h.id}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

type ParsedRow = {
  name: string;
  entityName?: string | null;
  quantity?: number | null;
  avgCost?: number | null;
  marketPrice?: number | null;
  purchaseValue?: number | null;
  currentValue?: number | null;
  irrPct?: number | null;
  purchaseDate?: string | null;
  notes?: string | null;
  source?: string | null;
};

function ImportPanel({ config, onDone }: { config: BucketConfig; onDone: () => void }) {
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
      const res = await fetch(`${config.apiBase}/parse`, { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not parse file");
      const parsed: ParsedRow[] = data.rows || [];
      if (parsed.length === 0) {
        toast({ title: "No holdings found", description: "Couldn't detect any holdings for this section in that file.", variant: "destructive" });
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
      const res = await fetch(`${config.apiBase}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Import failed");
      toast({ title: `Imported ${data.imported} ${data.imported === 1 ? config.itemLabel : config.itemLabel + "s"}` });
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
          accept=".xlsx,.xls,.csv"
          onChange={handleFile}
          className="hidden"
          data-testid="input-import-file"
        />
        <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={parsing} data-testid="button-choose-file">
          {parsing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <FileText className="h-4 w-4 mr-2" />}
          {fileName || "Choose Excel or CSV file"}
        </Button>
        <p className="text-xs text-muted-foreground mt-2">
          Wealth Register exports are detected automatically. For a plain CSV/Excel, use columns like Name, Entity, Quantity, Avg Cost, Market Price, Purchase Value, Current Value, IRR.
        </p>
      </div>

      {rows && rows.length > 0 && (
        <div className="space-y-3">
          <div className="border rounded-md max-h-72 overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr className="text-left">
                  <th className="px-2 py-1.5 font-semibold">Name</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Qty</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Invested</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Current</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t" data-testid={`row-preview-${i}`}>
                    <td className="px-2 py-1.5">
                      <div className="font-medium">{r.name}</div>
                      {r.entityName && <div className="text-muted-foreground">{r.entityName}</div>}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtQty(r.quantity)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtINR(r.purchaseValue)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtINR(r.currentValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button onClick={handleImport} disabled={importing} className="w-full" data-testid="button-confirm-import">
            {importing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Import {rows.length} {rows.length === 1 ? config.itemLabel : config.itemLabel + "s"}
          </Button>
        </div>
      )}
    </div>
  );
}

function HoldingForm({ config, holding, onSave }: { config: BucketConfig; holding?: EquityLineHolding; onSave: () => void }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: holding?.name || "",
    entityName: holding?.entityName || "",
    quantity: holding?.quantity?.toString() || "",
    avgCost: holding?.avgCost?.toString() || "",
    marketPrice: holding?.marketPrice?.toString() || "",
    purchaseValue: holding?.purchaseValue?.toString() || "",
    currentValue: holding?.currentValue?.toString() || "",
    irrPct: holding?.irrPct?.toString() || "",
    purchaseDate: holding?.purchaseDate || "",
    notes: holding?.notes || "",
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const num = (v: string) => (v ? parseFloat(v) : null);
      const body = {
        name: form.name,
        entityName: form.entityName || null,
        quantity: num(form.quantity),
        avgCost: num(form.avgCost),
        marketPrice: num(form.marketPrice),
        purchaseValue: num(form.purchaseValue),
        currentValue: num(form.currentValue),
        irrPct: num(form.irrPct),
        purchaseDate: form.purchaseDate || null,
        notes: form.notes || null,
      };
      const url = holding ? `${config.apiBase}/${holding.id}` : config.apiBase;
      const method = holding ? "PUT" : "POST";
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error("Save failed");
      toast({ title: holding ? "Holding updated" : "Holding added" });
      onSave();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <Label>Name *</Label>
          <Input value={form.name} onChange={set("name")} required data-testid="input-holding-name" />
        </div>
        <div className="col-span-2">
          <Label>Entity / Owner</Label>
          <Input value={form.entityName} onChange={set("entityName")} data-testid="input-holding-entity" />
        </div>
        <div>
          <Label>Quantity</Label>
          <Input type="number" step="any" value={form.quantity} onChange={set("quantity")} data-testid="input-holding-quantity" />
        </div>
        <div>
          <Label>IRR %</Label>
          <Input type="number" step="any" value={form.irrPct} onChange={set("irrPct")} data-testid="input-holding-irr" />
        </div>
        <div>
          <Label>Avg Cost (per unit)</Label>
          <Input type="number" step="any" value={form.avgCost} onChange={set("avgCost")} data-testid="input-holding-avgcost" />
        </div>
        <div>
          <Label>Market Price (per unit)</Label>
          <Input type="number" step="any" value={form.marketPrice} onChange={set("marketPrice")} data-testid="input-holding-marketprice" />
        </div>
        <div>
          <Label>Purchase Value</Label>
          <Input type="number" step="any" value={form.purchaseValue} onChange={set("purchaseValue")} data-testid="input-holding-purchase" />
        </div>
        <div>
          <Label>Current Value</Label>
          <Input type="number" step="any" value={form.currentValue} onChange={set("currentValue")} data-testid="input-holding-current" />
        </div>
        <div className="col-span-2">
          <Label>Valuation / Purchase Date</Label>
          <Input type="date" value={form.purchaseDate} onChange={set("purchaseDate")} data-testid="input-holding-date" />
        </div>
        <div className="col-span-2">
          <Label>Notes</Label>
          <Input value={form.notes} onChange={set("notes")} data-testid="input-holding-notes" />
        </div>
      </div>
      <Button type="submit" disabled={saving} className="w-full" data-testid="button-save-holding">
        {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        {holding ? "Update Holding" : "Add Holding"}
      </Button>
    </form>
  );
}

export function PromoterInvestments() {
  return (
    <EquityHoldingsPage
      config={{
        bucket: "PROMOTER",
        title: "Promoter Investments",
        subtitle: "Promoter and founder shareholdings in listed companies",
        apiBase: "/api/promoter-investments",
        queryKey: "/api/promoter-investments",
        icon: Briefcase,
        itemLabel: "holding",
      }}
    />
  );
}

export function IIFL() {
  return (
    <EquityHoldingsPage
      config={{
        bucket: "IIFL",
        title: "IIFL",
        subtitle: "IIFL / 360 ONE managed investments and holdings",
        apiBase: "/api/iifl-investments",
        queryKey: "/api/iifl-investments",
        icon: Building2,
        itemLabel: "holding",
      }}
    />
  );
}

export function BankCash() {
  return (
    <EquityHoldingsPage
      config={{
        bucket: "CASH",
        title: "Bank Cash",
        subtitle: "Bank account balances and cash equivalents",
        apiBase: "/api/bank-cash",
        queryKey: "/api/bank-cash",
        icon: Wallet,
        itemLabel: "account",
      }}
    />
  );
}

export function ShortTermFunds() {
  return (
    <EquityHoldingsPage
      config={{
        bucket: "STF",
        title: "Short Term Funds",
        subtitle: "Liquid, overnight and short duration fund parking",
        apiBase: "/api/short-term-funds",
        queryKey: "/api/short-term-funds",
        icon: Clock,
        itemLabel: "fund",
      }}
    />
  );
}
