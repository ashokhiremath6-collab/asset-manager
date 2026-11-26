import { useEffect, useState } from "react";
import { MoreVertical, Plus, Trash2, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { apiRequest } from "@/lib/queryClient";
import { manualCashFlowEndpoint } from "@/lib/manualCashFlowEndpoint";
import { useToast } from "@/hooks/use-toast";
import type { ManualCashFlowTarget } from "@/components/ManualCashFlowDialog";
import { Button } from "@/components/ui/button";
import { AssetEntryAction } from "@/components/AssetEntryMenu";
import { AifDistributionPanel } from "@/components/AifDistributionPanel";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type FlowType = "INVESTMENT" | "WITHDRAWAL" | "DISTRIBUTION" | "INTEREST" | "DIVIDEND" | "PRINCIPAL_REPAYMENT" | "TAX_PAYMENT" | "TERMINAL_VALUATION" | "PRINCIPAL_INTEREST" | "FUND_ACCOUNTING";
type Draft = { type: FlowType; date: string; amount: string; withholdingTax: string; description: string; evidenceReference: string };
type CashFlowEntry = { id?: string; kind: "FLOW" | "VALUATION"; date: string; amount: number; units?: number; sourceType?: string; type?: string | null; grossAmount?: number | null; withholdingTax?: number | null; description?: string | null; evidenceReference?: string | null; valuationDate?: string | null; entryKind?: "ORIGINAL" | "CORRECTION" | "REVERSAL"; supersedesId?: string | null };

const TYPES: Array<{ value: FlowType; label: string }> = [
  { value: "INVESTMENT", label: "Investment / contribution" }, { value: "WITHDRAWAL", label: "Withdrawal" },
  { value: "DISTRIBUTION", label: "Distribution" }, { value: "INTEREST", label: "Interest" }, { value: "DIVIDEND", label: "Dividend" },
  { value: "PRINCIPAL_REPAYMENT", label: "Principal repayment" }, { value: "TAX_PAYMENT", label: "Tax payment" }, { value: "TERMINAL_VALUATION", label: "Dated market valuation / revaluation (no cash movement)" },
];
const emptyDraft = (): Draft => ({ type: "INVESTMENT", date: "", amount: "", withholdingTax: "", description: "", evidenceReference: "" });
const typeLabel = (value?: string | null, kind?: string) => kind === "VALUATION" ? "Dated market valuation / revaluation" : TYPES.find((item) => item.value === value)?.label || String(value || "Cash flow").replace(/_/g, " ");
const symbol = (currency?: string | null) => ({ INR: "₹", USD: "$", GBP: "£", EUR: "€", SGD: "S$" }[(currency || "INR").toUpperCase()] || `${currency} `);

export function ManualCashFlowEntryPanel({ targets, title = "Cash-flow entry", actionLabel = "Record cash flow / valuation", fundAccounting = false }: { targets: (ManualCashFlowTarget & { entityId?: string | null })[]; title?: string; actionLabel?: string; fundAccounting?: boolean }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const [targetId, setTargetId] = useState(targets[0]?.id || "");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [units, setUnits] = useState("");
  const [staged, setStaged] = useState<CashFlowEntry[]>([]);
  const [editingParent, setEditingParent] = useState<CashFlowEntry | null>(null);
  const target = targets.find((item) => item.id === targetId);
  const detailed = fundAccounting && ["DISTRIBUTION", "PRINCIPAL_INTEREST", "FUND_ACCOUNTING"].includes(draft.type);
  const entryTypes = fundAccounting ? [...TYPES, { value: "PRINCIPAL_INTEREST" as const, label: "Principal + interest payment" },
    { value: "FUND_ACCOUNTING" as const, label: "Capital setup / annual tax allocations" }] : TYPES;
  useEffect(() => {
    if (target) return;
    setTargetId(targets[0]?.id || "");
    setStaged([]);
    setEditingParent(null);
    setUnits("");
  }, [target, targets]);
  const flowsEndpoint = target ? manualCashFlowEndpoint(target, "cash-flows") : "";
  const performanceEndpoint = target ? manualCashFlowEndpoint(target, "performance") : "";
  const { data, isLoading } = useQuery<CashFlowEntry[] | { entries?: CashFlowEntry[]; history?: CashFlowEntry[]; flows?: CashFlowEntry[]; valuations?: CashFlowEntry[] }>({
    queryKey: ["manual-cash-flows", target?.assetClass, target?.id], queryFn: async () => (await apiRequest("GET", flowsEndpoint)).json(), enabled: isOpen && !!target,
  });
  const recorded = (Array.isArray(data) ? data : data?.entries || data?.history || [...(data?.flows || []).map((entry) => ({ ...entry, kind: "FLOW" as const })), ...(data?.valuations || []).map((entry) => ({ ...entry, kind: "VALUATION" as const, date: entry.date || entry.valuationDate || "" }))]).filter((entry) => !!entry.date).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const entryStatus = (entry: CashFlowEntry) => entry.entryKind === "REVERSAL" ? "Reversal" : entry.id && recorded.some((item) => item.supersedesId === entry.id) ? "Superseded" : entry.sourceType && entry.sourceType !== "MANUAL" ? "Fund accounting" : "Active";
  const hasPendingReplacement = (entry: CashFlowEntry) => !!entry.id && staged.some((item) => item.supersedesId === entry.id);
  const hasWithholding = draft.type === "INTEREST" || draft.type === "DIVIDEND";
  const sym = symbol(target?.currency);
  const saveMutation = useMutation({
    mutationFn: async (entries: CashFlowEntry[] | void) => (await apiRequest("POST", manualCashFlowEndpoint(target!, "cash-flows/batch"), { entries: entries || staged })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["manual-cash-flows", target?.assetClass, target?.id] }); queryClient.invalidateQueries({ queryKey: ["pe-aif-statements"] }); queryClient.invalidateQueries({ queryKey: ["aif-distributions"] }); queryClient.invalidateQueries({ queryKey: ["asset-performance", performanceEndpoint] }); if (target?.assetClass === "IIFL" || target?.assetClass === "PROMOTER") queryClient.invalidateQueries({ queryKey: [target.assetClass === "IIFL" ? "/api/iifl-investments/history" : "/api/promoter-investments/history"] }); queryClient.invalidateQueries({ queryKey: ["dashboard-bridge"] }); setStaged([]); toast({ title: "Cash-flow history saved", description: "All staged entries were recorded together." }); },
    onError: (error: Error) => toast({ title: "Could not save cash-flow history", description: error.message, variant: "destructive" }),
  });
  const buildDraft = (): CashFlowEntry | null => {
    if (detailed) return null;
    const date = assetDateToIso(draft.date), gross = Number(draft.amount.replace(/,/g, "")), tax = Number((draft.withholdingTax || "0").replace(/,/g, "")), isValuation = draft.type === "TERMINAL_VALUATION";
    if (!date) { toast({ title: "Enter a valid date", description: "Use DD-MM-YY.", variant: "destructive" }); return null; }
    if (!Number.isFinite(gross) || gross < 0 || (!isValuation && gross === 0)) { toast({ title: isValuation ? "Valuation cannot be negative" : "Amount must be greater than zero", variant: "destructive" }); return null; }
    if (hasWithholding && (!Number.isFinite(tax) || tax < 0 || tax >= gross)) { toast({ title: "Withholding tax must be less than the gross amount", variant: "destructive" }); return null; }
    const unitValue = units.trim() ? Number(units.replace(/,/g, "")) : editingParent?.units;
    if (unitValue != null && (!Number.isFinite(Number(unitValue)) || Number(unitValue) <= 0)) { toast({ title: "Enter positive units or leave blank", variant: "destructive" }); return null; }
    return { kind: isValuation ? "VALUATION" : "FLOW", date, amount: hasWithholding ? gross - tax : gross,
      ...(!isValuation ? { type: draft.type } : {}), ...(fundAccounting && !isValuation && unitValue != null ? { units: Number(unitValue) } : {}),
      ...(hasWithholding ? { grossAmount: gross, withholdingTax: tax } : {}),
      ...(!isValuation && draft.description.trim() ? { description: draft.description.trim() } : {}),
      ...(draft.evidenceReference.trim() ? { evidenceReference: draft.evidenceReference.trim() } : {}),
      ...(editingParent ? { entryKind: "CORRECTION" as const, supersedesId: editingParent.id } : {}) };
  };
  const addDraft = () => {
    const entry = buildDraft();
    if (!entry) return;
    setStaged(rows => [...rows, entry]);
    setDraft(emptyDraft()); setEditingParent(null); setUnits("");
  };
  if (!isOpen) return <AssetEntryAction><div className="flex flex-wrap items-center justify-end gap-2">
    {!targets.length && <span className="text-xs text-muted-foreground">Add an eligible holding before recording cash flows.</span>}
    <Button
      type="button"
      variant="outline"
      disabled={!targets.length}
      aria-expanded="false"
      onClick={() => setIsOpen(true)}
      data-testid="button-open-manual-cash-flow-entry"
    >
      <Plus className="mr-1.5 size-4" />
      {actionLabel}
    </Button>
  </div></AssetEntryAction>;
  return <Card className="border-primary/20 bg-card" data-testid="manual-cash-flow-entry-panel"><CardContent className="space-y-3 p-4 sm:p-5">
    {targets.some(item => item.assetClass === "REAL_ESTATE" || item.assetClass === "PRIVATE_INVESTMENT") &&
      <p className="text-xs text-muted-foreground" data-testid="dated-revaluation-help">
        To record a deemed market-price change, choose “Dated market valuation / revaluation”, enter its effective date and the total asset value (not the increase), then save the entries. This records a valuation, not an investment, withdrawal or cash receipt.
      </p>}
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-sm font-bold tracking-tight">{title}</h2><p className="text-xs text-muted-foreground">Stage dated entries, review the ledger, then save the complete batch together.</p></div><Button type="button" variant="ghost" size="sm" onClick={() => setIsOpen(false)} data-testid="button-close-manual-cash-flow-entry"><X className="mr-1 size-4" />Close</Button></div>
    <div className="grid grid-cols-1 gap-3 border-y border-border/70 py-3 md:grid-cols-6">
      <div className="space-y-1 md:col-span-2"><Label>Holding</Label><Select value={targetId} onValueChange={(value) => { setTargetId(value); setStaged([]); setEditingParent(null); setUnits(""); setDraft(emptyDraft()); }}><SelectTrigger data-testid="select-cash-flow-target"><SelectValue /></SelectTrigger><SelectContent>{targets.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label>Entry type</Label><Select value={draft.type} disabled={!!editingParent} onValueChange={(type: FlowType) => setDraft((row) => ({ ...row, type, withholdingTax: "" }))}><SelectTrigger data-testid="select-inline-cash-flow-type"><SelectValue /></SelectTrigger><SelectContent>{entryTypes.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></div>
      {!detailed && <>
      {fundAccounting && draft.type !== "TERMINAL_VALUATION" && <div className="space-y-1"><Label>Number of units</Label><Input value={units} onChange={e => setUnits(e.target.value)} placeholder={editingParent?.units != null ? String(editingParent.units) : "Optional"} inputMode="decimal" data-testid="input-pe-cash-flow-units" /></div>}
      <div className="space-y-1"><Label>Date</Label><Input value={assetDateInputValue(draft.date)} onChange={(e) => setDraft((row) => ({ ...row, date: e.target.value }))} placeholder="DD-MM-YY" inputMode="numeric" data-testid="input-inline-cash-flow-date" /></div>
      <div className="space-y-1"><Label>{hasWithholding ? "Gross" : "Amount"} ({sym})</Label><Input value={draft.amount} onChange={(e) => setDraft((row) => ({ ...row, amount: e.target.value }))} inputMode="decimal" data-testid="input-inline-cash-flow-amount" /></div>
      <div className="flex items-end"><Button type="button" className="w-full" onClick={addDraft} data-testid="button-stage-inline-cash-flow"><Plus className="mr-1.5 size-4" />{editingParent ? "Correct" : "Stage"}</Button></div>
      {hasWithholding && <div className="space-y-1"><Label>Tax ({sym})</Label><Input value={draft.withholdingTax} onChange={(e) => setDraft((row) => ({ ...row, withholdingTax: e.target.value }))} inputMode="decimal" /></div>}
      {draft.type !== "TERMINAL_VALUATION" && <div className={`space-y-1 ${hasWithholding ? "md:col-span-2" : "md:col-span-3"}`}><Label>Description</Label><Input value={draft.description} onChange={(e) => setDraft((row) => ({ ...row, description: e.target.value }))} /></div>}
      <div className={`space-y-1 ${hasWithholding ? "md:col-span-3" : "md:col-span-3"}`}><Label>Evidence / reference</Label><Input value={draft.evidenceReference} onChange={(e) => setDraft((row) => ({ ...row, evidenceReference: e.target.value }))} placeholder="Statement, receipt, folio, or document reference" /></div>
      </>}
    </div>
    {detailed && target && <div className="space-y-2">
      {!target.entityId ? <p role="alert" className="text-sm text-destructive">Assign the fund's owner before entering distributions or tax allocations.</p>
        : <AifDistributionPanel key={`${target.id}-${draft.type}`} portfolioId={target.id} entityId={target.entityId}
          apiBase="/api/pe-aif" lockFundSelection paymentCurrency={target.currency || "INR"}
          principalInterestPayment={draft.type === "PRINCIPAL_INTEREST"} allowNewDistributions={draft.type !== "FUND_ACCOUNTING"} />}
    </div>}
    <div className={detailed ? "hidden" : undefined}>
    {fundAccounting && <Button type="button" disabled={saveMutation.isPending || !!staged.length} data-testid="button-save-pe-transaction" onClick={() => {
      const entry = buildDraft();
      if (entry) saveMutation.mutate([entry], { onSuccess: () => { setDraft(emptyDraft()); setUnits(""); setEditingParent(null); } });
    }}>Save transaction</Button>}
    {editingParent && <div className="flex items-center justify-between rounded border border-primary/30 bg-primary/5 px-3 py-2 text-xs">Correcting {typeLabel(editingParent.type, editingParent.kind)} from {formatAssetDate(editingParent.date)}.<Button variant="ghost" size="sm" onClick={() => { setEditingParent(null); setDraft(emptyDraft()); }}>Cancel</Button></div>}
    <div className="grid gap-3 lg:grid-cols-[1fr_1fr]"><div><div className="mb-1 flex justify-between text-xs font-semibold"><span>Staged entries</span><span>{staged.length}</span></div>{staged.length === 0 ? <p className="rounded border border-dashed p-3 text-xs text-muted-foreground">No entries staged yet.</p> : <div className="max-h-36 space-y-1 overflow-y-auto">{staged.map((entry, index) => <div key={`${entry.date}-${index}`} className="flex items-center gap-2 rounded border px-2 py-1.5 text-xs"><div className="min-w-0 flex-1"><b>{typeLabel(entry.type, entry.kind)}</b> · {formatAssetDate(entry.date)}{entry.evidenceReference ? ` · ${entry.evidenceReference}` : ""}</div><span className="font-mono" data-private>{sym}{entry.amount.toLocaleString("en-IN")}</span><Button variant="ghost" size="icon" className="size-7" onClick={() => setStaged((rows) => rows.filter((_, itemIndex) => itemIndex !== index))}><Trash2 className="size-3.5" /></Button></div>)}</div>}<Button className="mt-2 w-full" disabled={!staged.length || saveMutation.isPending} onClick={() => saveMutation.mutate()} data-testid="button-save-inline-cash-flow-batch">{saveMutation.isPending ? "Saving…" : `Save ${staged.length || ""} ${staged.length === 1 ? "entry" : "entries"}`}</Button></div>
    <div><div className="mb-1 text-xs font-semibold">Recorded history</div>{isLoading ? <p className="p-3 text-xs text-muted-foreground">Loading ledger…</p> : recorded.length === 0 ? <p className="rounded border border-dashed p-3 text-xs text-muted-foreground">No ledger entries recorded yet.</p> : <div className="max-h-48 space-y-1 overflow-y-auto">{recorded.map((entry, index) => <div key={entry.id || index} className="flex items-center gap-1 rounded border px-2 py-1.5 text-xs"><div className="min-w-0 flex-1">{formatAssetDate(entry.date)} · {typeLabel(entry.type, entry.kind)} <span className="text-muted-foreground">· {entryStatus(entry)}</span></div><span className="font-mono" data-private>{sym}{Number(entry.amount).toLocaleString("en-IN")}</span>{entryStatus(entry) === "Active" && entry.id && <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-7" aria-label={`Actions for ${typeLabel(entry.type, entry.kind)}`}><MoreVertical className="size-3.5" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end">{hasPendingReplacement(entry) ? <DropdownMenuItem disabled>Replacement staged</DropdownMenuItem> : <><DropdownMenuItem onClick={() => { setDraft({ type: entry.kind === "VALUATION" ? "TERMINAL_VALUATION" : (entry.type as FlowType), date: entry.date, amount: String(entry.grossAmount ?? entry.amount), withholdingTax: entry.withholdingTax != null ? String(entry.withholdingTax) : "", description: entry.description || "", evidenceReference: entry.evidenceReference || "" }); setEditingParent(entry); }}>Correct entry</DropdownMenuItem><DropdownMenuItem onClick={() => setStaged((rows) => [...rows, { kind: entry.kind, date: entry.date, amount: Number(entry.amount), ...(entry.kind === "FLOW" && entry.type ? { type: entry.type } : {}), ...(entry.grossAmount != null ? { grossAmount: Number(entry.grossAmount), withholdingTax: Number(entry.withholdingTax || 0) } : {}), ...(entry.description ? { description: entry.description } : {}), ...(entry.evidenceReference ? { evidenceReference: entry.evidenceReference } : {}), entryKind: "REVERSAL", supersedesId: entry.id }])}>Record reversal</DropdownMenuItem></>}</DropdownMenuContent></DropdownMenu>}</div>)}</div>}</div></div>
    </div>
  </CardContent></Card>;
}