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
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { Briefcase, Building2, Wallet, Clock, Plus, Trash2, Edit2, Loader2, Upload, FileText, TrendingUp, TrendingDown, List, LayoutGrid } from "lucide-react";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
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
  /** When set, the chevron view groups all rows under this single sub-heading (entity moves to the sub-label). */
  sectionLabel?: string;
}

function EquityHoldingsPage({ config }: { config: BucketConfig }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showContractNote, setShowContractNote] = useState(false);
  const [showStatement, setShowStatement] = useState(false);
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");
  const Icon = config.icon;

  const { data: allLineHoldings = [], isLoading } = useQuery<EquityLineHolding[]>({
    queryKey: [config.queryKey],
    queryFn: () => fetch(config.apiBase).then((r) => r.json()),
  });
  const globalEntityFilter = useEntityFilter();
  const holdings = allLineHoldings.filter((h) => globalEntityFilter.matchesName((h as any).entityName));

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
          {(config.bucket === "PROMOTER" || config.bucket === "IIFL") && (
          <Dialog open={showContractNote} onOpenChange={setShowContractNote}>
            <DialogTrigger asChild>
              <Button variant="outline" data-testid="button-open-contract-note">
                <FileText className="h-4 w-4 mr-2" />
                Contract Note
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl">
              <DialogHeader>
                <DialogTitle>Import Contract Note</DialogTitle>
                <DialogDescription>
                  Upload a broker contract note PDF. Review the extracted trades — on confirm, they are added to the trade ledger and these holdings are updated automatically.
                </DialogDescription>
              </DialogHeader>
              <ContractNotePanel
                config={config}
                onDone={() => {
                  setShowContractNote(false);
                  queryClient.invalidateQueries({ queryKey: [config.queryKey] });
                  queryClient.invalidateQueries({ queryKey: ["/api/trade-transactions"] });
                }}
              />
            </DialogContent>
          </Dialog>
          )}
          {config.bucket === "IIFL" && (
            <>
              <Button variant="outline" onClick={() => setShowStatement(true)} data-testid="button-add-statement">
                <FileText className="h-4 w-4 mr-2" />
                Add Statement
              </Button>
              <AddIiflStatementDialog
                open={showStatement}
                onOpenChange={setShowStatement}
                onDone={() => {
                  setShowStatement(false);
                  queryClient.invalidateQueries({ queryKey: [config.queryKey] });
                }}
              />
            </>
          )}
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

      {!isLoading && holdings.length > 0 && (
        <div className="flex justify-end">
          <div className="flex rounded-md border border-border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("chevron")}
              data-testid="button-eh-view-chevron"
            >
              <List className="size-3.5" /> Sections
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("flat")}
              data-testid="button-eh-view-flat"
            >
              <LayoutGrid className="size-3.5" /> Detailed
            </button>
          </div>
        </div>
      )}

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
      ) : viewMode === "chevron" ? (
        <Card>
          <CardContent className="p-0">
            <ChevronHoldingsTable
              testIdPrefix="eh"
              purchaseDateEndpoint={(id) => `${config.apiBase}/${id}`}
              deleteEndpoint={(id) => `${config.apiBase}/${id}`}
              editEndpoint={(id) => `${config.apiBase}/${id}`}
              editFields={[{ key: "name", apiKey: "name" }, { key: "quantity", apiKey: "quantity" }, { key: "avgCost", apiKey: "avgCost" }, { key: "purchaseValue", apiKey: "purchaseValue" }, { key: "currentValue", apiKey: "currentValue" }, { key: "irr", apiKey: "irrPct" }]}
              rows={holdings.map((h): ChevronRow => ({
                id: h.id,
                name: h.name,
                subLabel: config.sectionLabel ? (h.entityName || null) : null,
                groupId: config.sectionLabel || h.entityName || "Unassigned",
                groupLabel: config.sectionLabel || h.entityName || "Unassigned",
                irr: h.irrPct ?? null,
                quantity: h.quantity ?? null,
                avgCost: h.avgCost ?? null,
                marketPrice: h.marketPrice ?? null,
                priceDate: (h as any).asOfDate || null,
                purchaseDate: h.purchaseDate ?? null,
                purchaseValue: h.purchaseValue ?? null,
                currentValue: h.currentValue ?? null,
                gainValue: (h.currentValue != null && h.purchaseValue != null) ? h.currentValue - h.purchaseValue : null,
                gainPct: gainPct(h.purchaseValue, h.currentValue),
                currency: "INR",
                entityName: h.entityName || null,
                isin: (h as any).isin ?? (h as any).ticker ?? null,
                extraFields: (h as any).rawRowJson && typeof (h as any).rawRowJson === "object" ? (h as any).rawRowJson : undefined,
              }))}
            />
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

type ContractNoteTrade = {
  name: string;
  symbol: string | null;
  action: "BUY" | "SELL";
  quantity: number;
  price: number;
  netAmount: number;
};

type ContractNoteParse = {
  broker: string | null;
  noteNumber: string | null;
  tradeDate: string | null;
  clientName: string | null;
  trades: ContractNoteTrade[];
  warnings: string[];
  alreadyImported: boolean;
};

type RecentContractNote = {
  id: string;
  broker: string | null;
  noteNumber: string;
  tradeDate: string;
  bucket: string;
  entityName: string | null;
  tradesCount: number;
  createdAt: string;
};

// Recent contract-note imports for this bucket, each with a one-click Undo
// that reverses the holding mutations and removes the ledger rows + fingerprint.
function RecentContractNotes({ config }: { config: BucketConfig }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const recentKey = `/api/contract-notes/recent?bucket=${config.bucket}`;
  const { data: recent = [] } = useQuery<RecentContractNote[]>({
    queryKey: [recentKey],
    queryFn: () => fetch(recentKey, { credentials: "include" }).then((r) => r.json()),
  });
  const [undoingId, setUndoingId] = useState<string | null>(null);

  const undoMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/contract-notes/${id}/undo`, { method: "POST", credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Undo failed");
      return data;
    },
    onSuccess: (data) => {
      toast({ title: "Import undone", description: `Reversed ${data.reversed} trade${data.reversed === 1 ? "" : "s"} — holdings and ledger restored.` });
      queryClient.invalidateQueries({ queryKey: [recentKey] });
      queryClient.invalidateQueries({ queryKey: [config.queryKey] });
      queryClient.invalidateQueries({ queryKey: ["/api/trade-transactions"] });
    },
    onError: (err: any) => {
      toast({ title: "Cannot undo", description: err.message, variant: "destructive" });
    },
    onSettled: () => setUndoingId(null),
  });

  if (recent.length === 0) return null;
  return (
    <div className="space-y-2" data-testid="section-recent-contract-notes">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Recent imports</p>
      <div className="border rounded-md divide-y max-h-48 overflow-auto">
        {recent.map((n) => (
          <div key={n.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs" data-testid={`row-recent-note-${n.id}`}>
            <div className="min-w-0">
              <div className="font-medium truncate">
                Note {n.noteNumber} · {n.tradeDate}
                {n.broker && <span className="text-muted-foreground font-normal"> — {n.broker}</span>}
              </div>
              <div className="text-muted-foreground">
                {n.tradesCount} trade{n.tradesCount === 1 ? "" : "s"}
                {n.entityName ? ` · ${n.entityName}` : ""}
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 h-7 text-xs"
              disabled={undoMutation.isPending}
              onClick={() => {
                if (confirm(`Undo contract note ${n.noteNumber} (${n.tradeDate})? This reverses its holding changes and removes its ${n.tradesCount} ledger entr${n.tradesCount === 1 ? "y" : "ies"}.`)) {
                  setUndoingId(n.id);
                  undoMutation.mutate(n.id);
                }
              }}
              data-testid={`button-undo-note-${n.id}`}
            >
              {undoMutation.isPending && undoingId === n.id ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
              Undo
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ContractNotePanel({ config, onDone }: { config: BucketConfig; onDone: () => void }) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [password, setPassword] = useState("");
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [parsed, setParsed] = useState<ContractNoteParse | null>(null);
  const [selected, setSelected] = useState<boolean[]>([]);
  const [noteNumber, setNoteNumber] = useState("");
  const [tradeDate, setTradeDate] = useState("");
  const [entityName, setEntityName] = useState("");
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => { const r = await fetch("/api/entities", { credentials: "include" }); return r.json(); },
  });

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParsing(true);
    setParsed(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (password) fd.append("password", password);
      const res = await fetch("/api/contract-notes/parse", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not read the contract note");
      const p: ContractNoteParse = data;
      if (p.trades.length === 0) {
        toast({ title: "No trades found", description: "Couldn't detect any stock trades in that PDF.", variant: "destructive" });
      }
      setParsed(p);
      setSelected(p.trades.map(() => true));
      setNoteNumber(p.noteNumber || "");
      setTradeDate(p.tradeDate || "");
    } catch (err: any) {
      toast({ title: "Parse failed", description: err.message, variant: "destructive" });
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const chosen = parsed ? parsed.trades.filter((_, i) => selected[i]) : [];

  const handleImport = async () => {
    if (!parsed || chosen.length === 0) return;
    if (!noteNumber.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) {
      toast({ title: "Missing details", description: "Please fill the note number and trade date (YYYY-MM-DD).", variant: "destructive" });
      return;
    }
    setImporting(true);
    try {
      const res = await fetch("/api/contract-notes/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          broker: parsed.broker,
          noteNumber: noteNumber.trim(),
          tradeDate,
          bucket: config.bucket,
          entityName: entityName || null,
          trades: chosen,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Import failed");
      toast({ title: `Imported ${data.imported} trade${data.imported === 1 ? "" : "s"}`, description: "Ledger and holdings updated." });
      onDone();
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Contract note PDF</Label>
          <input ref={fileRef} type="file" accept=".pdf" onChange={handleFile} className="hidden" data-testid="input-contract-note-file" />
          <Button variant="outline" className="w-full justify-start" onClick={() => fileRef.current?.click()} disabled={parsing} data-testid="button-choose-contract-note">
            {parsing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Upload className="h-4 w-4 mr-2" />}
            {fileName || "Choose PDF"}
          </Button>
        </div>
        <div className="space-y-1.5">
          <Label>PDF password (if protected)</Label>
          <Input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Usually your PAN" data-testid="input-contract-note-password" />
        </div>
      </div>

      {parsed && parsed.trades.length > 0 && (
        <div className="space-y-3">
          {parsed.alreadyImported && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400" data-testid="text-already-imported">
              This contract note looks like it was already imported — confirming again will be blocked to prevent double-counting.
            </div>
          )}
          {parsed.warnings.map((w, i) => (
            <div key={i} className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{w}</div>
          ))}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label>Note number</Label>
              <Input value={noteNumber} onChange={(e) => setNoteNumber(e.target.value)} data-testid="input-note-number" />
            </div>
            <div className="space-y-1.5">
              <Label>Trade date</Label>
              <Input type="date" value={tradeDate} onChange={(e) => setTradeDate(e.target.value)} data-testid="input-trade-date" />
            </div>
            <div className="space-y-1.5">
              <Label>Family member (optional)</Label>
              <Select value={entityName || "__none__"} onValueChange={(v) => setEntityName(v === "__none__" ? "" : v)}>
                <SelectTrigger data-testid="select-entity"><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Not specified</SelectItem>
                  {entities.map((e) => <SelectItem key={e.id} value={e.name}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="text-xs text-muted-foreground">
            {parsed.broker && <span className="mr-3">Broker: <span className="font-medium text-foreground">{parsed.broker}</span></span>}
            {parsed.clientName && <span>Client: <span className="font-medium text-foreground">{parsed.clientName}</span></span>}
          </div>
          <div className="border rounded-md max-h-64 overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr className="text-left">
                  <th className="px-2 py-1.5 w-8"></th>
                  <th className="px-2 py-1.5 font-semibold">Stock</th>
                  <th className="px-2 py-1.5 font-semibold">Side</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Qty</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Price</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Net Amount</th>
                </tr>
              </thead>
              <tbody>
                {parsed.trades.map((t, i) => (
                  <tr key={i} className="border-t" data-testid={`row-cn-trade-${i}`}>
                    <td className="px-2 py-1.5">
                      <input type="checkbox" checked={selected[i]} onChange={(e) => setSelected((s) => s.map((v, j) => (j === i ? e.target.checked : v)))} data-testid={`checkbox-cn-trade-${i}`} />
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="font-medium">{t.name}</div>
                      {t.symbol && <div className="text-muted-foreground">{t.symbol}</div>}
                    </td>
                    <td className="px-2 py-1.5">
                      <Badge variant="outline" className={t.action === "BUY" ? "text-emerald-700 border-emerald-300" : "text-red-700 border-red-300"}>{t.action}</Badge>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtQty(t.quantity)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtUnit(t.price)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtINR(t.netAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button onClick={handleImport} disabled={importing || chosen.length === 0} className="w-full" data-testid="button-confirm-contract-note">
            {importing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Confirm {chosen.length} trade{chosen.length === 1 ? "" : "s"} — update ledger & holdings
          </Button>
        </div>
      )}

      <RecentContractNotes config={config} />
    </div>
  );
}

function HoldingForm({ config, holding, onSave }: { config: BucketConfig; holding?: EquityLineHolding; onSave: () => void }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => { const r = await fetch("/api/entities", { credentials: "include" }); return r.json(); },
  });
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
          <Select value={form.entityName || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, entityName: v === "__none__" ? "" : v }))}>
            <SelectTrigger data-testid="select-holding-entity"><SelectValue placeholder="Select entity..." /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">— Unassigned —</SelectItem>
              {entities.map((e) => <SelectItem key={e.id} value={e.name}>{e.name}</SelectItem>)}
            </SelectContent>
          </Select>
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

type IiflHoldingRow = {
  name: string;
  entityName?: string | null;
  quantity?: number | null;
  avgCost?: number | null;
  marketPrice?: number | null;
  purchaseValue?: number | null;
  currentValue?: number | null;
  irrPct?: number | null;
  asOfDate?: string | null;
};

function AddIiflStatementDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<"upload" | "review">("upload");
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fileName, setFileName] = useState("");
  const [asOfDate, setAsOfDate] = useState<string>("");
  const [rows, setRows] = useState<IiflHoldingRow[]>([]);
  const [errors, setErrors] = useState<string[]>([]);

  const reset = () => {
    setStep("upload");
    setParsing(false);
    setSaving(false);
    setFileName("");
    setAsOfDate("");
    setRows([]);
    setErrors([]);
    if (fileRef.current) fileRef.current.value = "";
  };

  const handleClose = (v: boolean) => {
    if (!v) reset();
    onOpenChange(v);
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParsing(true);
    setErrors([]);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/iifl-investments/statement/parse", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not parse statement");
      const parsed: IiflHoldingRow[] = data.holdings || [];
      if (parsed.length === 0 && (!data.errors || data.errors.length === 0)) {
        setErrors(["No holdings found in the statement — please check the file or add positions manually."]);
      } else {
        if (data.errors?.length) setErrors(data.errors);
        setRows(parsed);
        if (data.asOfDate) setAsOfDate(data.asOfDate);
        if (parsed.length > 0) setStep("review");
      }
    } catch (err: any) {
      setErrors([err.message || "Failed to parse statement"]);
      toast({ title: "Parse failed", description: err.message, variant: "destructive" });
    } finally {
      setParsing(false);
    }
  };

  const updateRow = (i: number, field: keyof IiflHoldingRow, value: string) => {
    setRows((prev) => {
      const next = [...prev];
      const num = ["quantity", "avgCost", "marketPrice", "purchaseValue", "currentValue", "irrPct"] as const;
      if ((num as readonly string[]).includes(field)) {
        const n = parseFloat(value);
        (next[i] as any)[field] = isFinite(n) ? n : null;
      } else {
        (next[i] as any)[field] = value || null;
      }
      return next;
    });
  };

  const removeRow = (i: number) => setRows((prev) => prev.filter((_, idx) => idx !== i));

  const handleSave = async () => {
    if (rows.length === 0) return;
    setSaving(true);
    try {
      const payload = rows.map((r) => ({ ...r, asOfDate: r.asOfDate || asOfDate || null }));
      const res = await fetch("/api/iifl-investments/statement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ holdings: payload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Save failed");
      toast({ title: `Saved ${data.imported} holding${data.imported === 1 ? "" : "s"} from statement` });
      reset();
      onDone();
    } catch (err: any) {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add IIFL Statement</DialogTitle>
          <DialogDescription>
            Upload an IIFL / 360 ONE account statement (PDF or screenshot). AI extracts all holdings for your review before saving.
          </DialogDescription>
        </DialogHeader>

        {step === "upload" && (
          <div className="space-y-4">
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              onChange={handleFile}
              className="hidden"
              data-testid="input-statement-file"
            />
            <div
              className="border-2 border-dashed border-border rounded-lg p-10 text-center cursor-pointer hover:border-primary/60 transition-colors"
              onClick={() => fileRef.current?.click()}
              data-testid="dropzone-statement"
            >
              {parsing ? (
                <div className="flex flex-col items-center gap-3">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                  <p className="text-sm text-muted-foreground">AI is reading your statement…</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  <Upload className="h-8 w-8 text-muted-foreground/50" />
                  <div>
                    <p className="font-medium">{fileName || "Drop your IIFL statement here"}</p>
                    <p className="text-sm text-muted-foreground mt-1">PDF or screenshot (PNG / JPG / WebP)</p>
                  </div>
                </div>
              )}
            </div>
            {errors.length > 0 && (
              <div className="space-y-1">
                {errors.map((e, i) => (
                  <p key={i} className="text-sm text-destructive" data-testid={`error-parse-${i}`}>{e}</p>
                ))}
              </div>
            )}
          </div>
        )}

        {step === "review" && (
          <div className="space-y-4">
            {errors.length > 0 && (
              <div className="space-y-1">
                {errors.map((e, i) => (
                  <p key={i} className="text-xs text-amber-600" data-testid={`warn-parse-${i}`}>{e}</p>
                ))}
              </div>
            )}
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-2">
                <label className="text-sm font-medium">Statement Date</label>
                <input
                  type="date"
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                  className="border rounded px-2 py-1 text-sm bg-background"
                  data-testid="input-statement-date"
                />
              </div>
              <p className="text-sm text-muted-foreground">{rows.length} holding{rows.length !== 1 ? "s" : ""} extracted — review and edit before saving.</p>
            </div>
            <div className="border rounded-md overflow-auto max-h-[50vh]">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 sticky top-0">
                  <tr className="text-left">
                    <th className="px-2 py-2 font-semibold min-w-[160px]">Security</th>
                    <th className="px-2 py-2 font-semibold text-right">Qty</th>
                    <th className="px-2 py-2 font-semibold text-right">Avg Cost</th>
                    <th className="px-2 py-2 font-semibold text-right">Mkt Price</th>
                    <th className="px-2 py-2 font-semibold text-right">Invested</th>
                    <th className="px-2 py-2 font-semibold text-right">Current</th>
                    <th className="px-2 py-2 font-semibold text-right">IRR %</th>
                    <th className="px-2 py-2 font-semibold text-right">As Of</th>
                    <th className="px-1 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-t hover:bg-muted/20" data-testid={`row-holding-${i}`}>
                      <td className="px-2 py-1.5">
                        <input
                          value={r.name}
                          onChange={(e) => updateRow(i, "name", e.target.value)}
                          className="w-full border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-primary rounded px-1 font-medium"
                          data-testid={`input-name-${i}`}
                        />
                        {r.entityName && <div className="text-muted-foreground text-[10px] px-1">{r.entityName}</div>}
                      </td>
                      {(["quantity", "avgCost", "marketPrice", "purchaseValue", "currentValue", "irrPct"] as const).map((field) => (
                        <td key={field} className="px-2 py-1.5 text-right">
                          <input
                            type="number"
                            step="any"
                            value={r[field] ?? ""}
                            onChange={(e) => updateRow(i, field, e.target.value)}
                            className="w-20 text-right border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-primary rounded px-1 font-mono"
                            data-testid={`input-${field}-${i}`}
                          />
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="date"
                          value={r.asOfDate || asOfDate || ""}
                          onChange={(e) => updateRow(i, "asOfDate", e.target.value)}
                          className="border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-primary rounded text-xs"
                          data-testid={`input-date-${i}`}
                        />
                      </td>
                      <td className="px-1 py-1.5 text-right">
                        <button
                          onClick={() => removeRow(i)}
                          className="text-destructive hover:text-destructive/80 p-1"
                          title="Remove"
                          data-testid={`button-remove-${i}`}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex gap-2 justify-between">
              <Button variant="outline" onClick={() => { setStep("upload"); setErrors([]); }} data-testid="button-back-upload">
                ← Re-upload
              </Button>
              <Button onClick={handleSave} disabled={saving || rows.length === 0} data-testid="button-confirm-statement">
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Save {rows.length} Holding{rows.length !== 1 ? "s" : ""}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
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
        sectionLabel: "Liquid Funds",
      }}
    />
  );
}
