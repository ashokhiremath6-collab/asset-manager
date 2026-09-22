import { useState, type ReactNode } from "react";
import { MoreVertical, Plus, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { apiRequest } from "@/lib/queryClient";
import { manualCashFlowEndpoint } from "@/lib/manualCashFlowEndpoint";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type ManualAssetClass =
  | "PROMOTER"
  | "IIFL"
  | "DEBT_FUND"
  | "FIXED_INCOME"
  | "REAL_ESTATE"
  | "PRIVATE_EQUITY"
  | "PRIVATE_INVESTMENT"
  | "INSURANCE_INVESTMENT";

export interface ManualCashFlowTarget {
  assetClass: ManualAssetClass;
  id: string;
  name: string;
  currency?: string | null;
}

type FlowType =
  | "INVESTMENT"
  | "WITHDRAWAL"
  | "DISTRIBUTION"
  | "INTEREST"
  | "DIVIDEND"
  | "PRINCIPAL_REPAYMENT"
  | "TAX_PAYMENT"
  | "TERMINAL_VALUATION";

type Draft = {
  type: FlowType;
  date: string;
  amount: string;
  withholdingTax: string;
  description: string;
  evidenceReference: string;
};

type CashFlowEntry = {
  id?: string;
  kind: "FLOW" | "VALUATION";
  date: string;
  amount: number;
  type?: string | null;
  grossAmount?: number | null;
  withholdingTax?: number | null;
  description?: string | null;
  evidenceReference?: string | null;
  valuationDate?: string | null;
  entryKind?: "ORIGINAL" | "CORRECTION" | "REVERSAL";
  supersedesId?: string | null;
};

const TYPES: Array<{ value: FlowType; label: string }> = [
  { value: "INVESTMENT", label: "Investment / contribution" },
  { value: "WITHDRAWAL", label: "Withdrawal" },
  { value: "DISTRIBUTION", label: "Distribution" },
  { value: "INTEREST", label: "Interest" },
  { value: "DIVIDEND", label: "Dividend" },
  { value: "PRINCIPAL_REPAYMENT", label: "Principal repayment" },
  { value: "TAX_PAYMENT", label: "Tax payment" },
  { value: "TERMINAL_VALUATION", label: "Terminal valuation" },
];

const typeLabel = (value?: string | null, kind?: string) =>
  kind === "VALUATION"
    ? "Terminal valuation"
    : TYPES.find((item) => item.value === value)?.label || String(value || "Cash flow").replace(/_/g, " ");

function emptyDraft(): Draft {
  return { type: "INVESTMENT", date: "", amount: "", withholdingTax: "", description: "", evidenceReference: "" };
}

function symbol(currency?: string | null) {
  switch ((currency || "INR").toUpperCase()) {
    case "INR": return "₹";
    case "USD": return "$";
    case "GBP": return "£";
    case "EUR": return "€";
    case "SGD": return "S$";
    default: return `${currency} `;
  }
}

export function ManualCashFlowDialog({ target, trigger }: { target: ManualCashFlowTarget; trigger?: ReactNode }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [staged, setStaged] = useState<CashFlowEntry[]>([]);
  const [editingParent, setEditingParent] = useState<{ entry: CashFlowEntry; entryKind: "CORRECTION" } | null>(null);
  const flowsEndpoint = manualCashFlowEndpoint(target, "cash-flows");
  const performanceEndpoint = manualCashFlowEndpoint(target, "performance");
  const { data, isLoading } = useQuery<CashFlowEntry[] | { entries?: CashFlowEntry[]; history?: CashFlowEntry[]; flows?: CashFlowEntry[]; valuations?: CashFlowEntry[] }>({
    queryKey: ["manual-cash-flows", target.assetClass, target.id],
    queryFn: async () => (await apiRequest("GET", flowsEndpoint)).json(),
    enabled: open,
  });
  const recorded = (Array.isArray(data)
    ? data
    : data?.entries || data?.history || [
      ...(data?.flows || []).map((entry) => ({ ...entry, kind: "FLOW" as const, date: entry.date })),
      ...(data?.valuations || []).map((entry) => ({ ...entry, kind: "VALUATION" as const, date: entry.date || entry.valuationDate || "" })),
    ])
    .filter((entry) => !!entry.date)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const entryStatus = (entry: CashFlowEntry) => {
    if (entry.entryKind === "REVERSAL") return "Reversal";
    if (entry.id && recorded.some((candidate) => candidate.supersedesId === entry.id)) return "Superseded";
    return "Active";
  };
  const hasPendingReplacement = (entry: CashFlowEntry) =>
    !!entry.id && staged.some((candidate) => candidate.supersedesId === entry.id);
  const saveMutation = useMutation({
    mutationFn: async () =>
      (await apiRequest("POST", manualCashFlowEndpoint(target, "cash-flows/batch"), { entries: staged })).json(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["manual-cash-flows", target.assetClass, target.id] });
      queryClient.invalidateQueries({ queryKey: ["asset-performance", performanceEndpoint] });
      setStaged([]);
      setOpen(false);
      toast({ title: "Cash-flow history saved", description: "All staged entries were recorded together." });
    },
    onError: (error: any) => toast({
      title: "Could not save cash-flow history",
      description: String(error?.message || error),
      variant: "destructive",
    }),
  });

  const addDraft = () => {
    const date = assetDateToIso(draft.date);
    const gross = Number(draft.amount.replace(/,/g, ""));
    const tax = Number((draft.withholdingTax || "0").replace(/,/g, ""));
    const hasWithholding = draft.type === "INTEREST" || draft.type === "DIVIDEND";
    const isValuation = draft.type === "TERMINAL_VALUATION";
    if (!date) {
      toast({ title: "Enter a valid date", description: "Use DD-MM-YY.", variant: "destructive" });
      return;
    }
    if (!Number.isFinite(gross) || gross < 0 || (!isValuation && gross === 0)) {
      toast({
        title: isValuation ? "Valuation cannot be negative" : "Amount must be greater than zero",
        variant: "destructive",
      });
      return;
    }
    if (hasWithholding && (!Number.isFinite(tax) || tax < 0 || tax >= gross)) {
      toast({ title: "Withholding tax must be less than the gross amount", variant: "destructive" });
      return;
    }
    setStaged((rows) => [...rows, {
      kind: isValuation ? "VALUATION" : "FLOW",
      date,
      amount: hasWithholding ? gross - tax : gross,
      ...(!isValuation ? { type: draft.type } : {}),
      ...(hasWithholding ? { grossAmount: gross, withholdingTax: tax } : {}),
      ...(!isValuation && draft.description.trim() ? { description: draft.description.trim() } : {}),
      ...(draft.evidenceReference.trim() ? { evidenceReference: draft.evidenceReference.trim() } : {}),
      ...(editingParent ? { entryKind: editingParent.entryKind, supersedesId: editingParent.entry.id } : {}),
    }]);
    setDraft(emptyDraft());
    setEditingParent(null);
  };

  const startCorrection = (entry: CashFlowEntry) => {
    const isValuation = entry.kind === "VALUATION";
    const isIncome = entry.type === "INTEREST" || entry.type === "DIVIDEND";
    setDraft({
      type: isValuation ? "TERMINAL_VALUATION" : (entry.type as FlowType) || "INVESTMENT",
      date: entry.date,
      amount: String(isIncome ? entry.grossAmount ?? entry.amount : entry.amount),
      withholdingTax: isIncome ? String(entry.withholdingTax ?? 0) : "",
      description: isValuation ? "" : entry.description || "",
      evidenceReference: entry.evidenceReference || "",
    });
    setEditingParent({ entry, entryKind: "CORRECTION" });
  };

  const stageReversal = (entry: CashFlowEntry) => {
    if (!entry.id) return;
    const isValuation = entry.kind === "VALUATION";
    setStaged((rows) => [...rows, {
      kind: entry.kind,
      date: entry.date,
      amount: Number(entry.amount),
      ...(!isValuation ? { type: entry.type } : {}),
      ...(!isValuation && entry.grossAmount != null ? { grossAmount: Number(entry.grossAmount), withholdingTax: Number(entry.withholdingTax || 0) } : {}),
      ...(!isValuation && entry.description ? { description: entry.description } : {}),
      ...(entry.evidenceReference ? { evidenceReference: entry.evidenceReference } : {}),
      entryKind: "REVERSAL",
      supersedesId: entry.id,
    }]);
  };

  const sym = symbol(target.currency);
  const supportsWithholding = draft.type === "INTEREST" || draft.type === "DIVIDEND";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger || <Button variant="outline" size="sm" data-testid={`button-cash-flows-${target.id}`}>Record cash flows</Button>}
      </DialogTrigger>
      <DialogContent
        className="max-h-[92dvh] overflow-y-auto p-4 sm:p-6"
        style={{ width: "calc(100vw - 1rem)", maxWidth: "42rem" }}
        data-testid="dialog-manual-cash-flow"
      >
        <DialogHeader>
          <DialogTitle className="pr-6">Cash-flow history — {target.name}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          Stage the complete dated history, review it below, then save the batch atomically.
        </p>
        {editingParent && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
            <span>Correcting {typeLabel(editingParent.entry.type, editingParent.entry.kind)} from {formatAssetDate(editingParent.entry.date)}. The original remains in the ledger.</span>
            <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 px-2" onClick={() => { setEditingParent(null); setDraft(emptyDraft()); }} data-testid="button-cancel-cash-flow-correction">Cancel</Button>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label>Entry type</Label>
            <Select value={draft.type} disabled={!!editingParent} onValueChange={(type: FlowType) => setDraft((row) => ({ ...row, type, withholdingTax: "" }))}>
              <SelectTrigger data-testid="select-cash-flow-type"><SelectValue /></SelectTrigger>
              <SelectContent>{TYPES.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Date</Label>
            <Input value={assetDateInputValue(draft.date)} onChange={(e) => setDraft((row) => ({ ...row, date: e.target.value }))} placeholder="DD-MM-YY" inputMode="numeric" data-testid="input-cash-flow-date" />
          </div>
          <div className="space-y-1">
            <Label>{supportsWithholding ? "Gross amount" : "Amount"} ({sym})</Label>
            <Input value={draft.amount} onChange={(e) => setDraft((row) => ({ ...row, amount: e.target.value }))} inputMode="decimal" data-testid="input-cash-flow-amount" />
          </div>
          {supportsWithholding && (
            <div className="space-y-1">
              <Label>Withholding tax ({sym})</Label>
              <Input value={draft.withholdingTax} onChange={(e) => setDraft((row) => ({ ...row, withholdingTax: e.target.value }))} inputMode="decimal" data-testid="input-cash-flow-tax" />
            </div>
          )}
          {draft.type !== "TERMINAL_VALUATION" && (
            <div className={`space-y-1 ${supportsWithholding ? "" : "sm:col-span-2"}`}>
              <Label>Description (optional)</Label>
              <Input value={draft.description} onChange={(e) => setDraft((row) => ({ ...row, description: e.target.value }))} data-testid="input-cash-flow-description" />
            </div>
          )}
          <div className="space-y-1 sm:col-span-2">
            <Label>Evidence / reference (optional)</Label>
            <Input value={draft.evidenceReference} onChange={(e) => setDraft((row) => ({ ...row, evidenceReference: e.target.value }))} placeholder="Statement, receipt, folio, or document reference" data-testid="input-cash-flow-evidence-reference" />
          </div>
          <Button type="button" variant="secondary" className="sm:col-span-2" onClick={addDraft} data-testid="button-stage-cash-flow">
            <Plus className="mr-1.5 size-4" /> {editingParent ? "Stage correction" : "Add to batch"}
          </Button>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Staged entries</h3><span className="text-xs text-muted-foreground">{staged.length}</span></div>
          {staged.length === 0 ? <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">No entries staged yet.</p> : (
            <div className="max-h-48 space-y-2 overflow-y-auto" data-testid="list-staged-cash-flows">
              {staged.map((entry, index) => (
                <div key={`${entry.date}-${index}`} className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{typeLabel(entry.type, entry.kind)}</p>
                    <p className="truncate text-muted-foreground">{formatAssetDate(entry.date)}{entry.description ? ` · ${entry.description}` : ""}</p>
                    {entry.supersedesId && <p className="mt-0.5 text-muted-foreground">Lineage: {entry.entryKind === "REVERSAL" ? "reverses" : "corrects"} recorded entry {entry.supersedesId}</p>}
                    {entry.grossAmount != null && (
                      <p className="mt-0.5 font-mono text-muted-foreground" data-private>
                        Gross {sym}{Number(entry.grossAmount).toLocaleString("en-IN")} · tax {sym}{Number(entry.withholdingTax || 0).toLocaleString("en-IN")} · net {sym}{Number(entry.amount).toLocaleString("en-IN")}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 font-mono font-semibold" data-private>{sym}{entry.amount.toLocaleString("en-IN")}</span>
                  <Button variant="ghost" size="icon" className="size-8 shrink-0" onClick={() => setStaged((rows) => rows.filter((_, i) => i !== index))} aria-label={`Remove ${typeLabel(entry.type, entry.kind)}`} data-testid={`button-remove-staged-${index}`}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
        <Button className="w-full" disabled={staged.length === 0 || saveMutation.isPending} onClick={() => saveMutation.mutate()} data-testid="button-save-cash-flow-batch">
          {saveMutation.isPending ? "Saving…" : `Save ${staged.length || ""} ${staged.length === 1 ? "entry" : "entries"}`}
        </Button>

        <div className="border-t pt-3">
          <h3 className="mb-2 text-sm font-semibold">Recorded history</h3>
          {isLoading ? <p className="text-xs text-muted-foreground">Loading…</p> : recorded.length === 0 ? <p className="text-xs text-muted-foreground">No ledger entries recorded yet.</p> : (
            <div className="max-h-36 space-y-1 overflow-y-auto">
              {recorded.map((entry, index) => (
                <div key={entry.id || `${entry.date}-${index}`} className="flex items-center gap-2 rounded border px-2 py-1.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <p>{formatAssetDate(entry.date)} · {typeLabel(entry.type, entry.kind)}{entry.evidenceReference ? ` · ${entry.evidenceReference}` : ""}</p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      <span className={entryStatus(entry) === "Active" ? "text-emerald-700 dark:text-emerald-400" : ""}>{entryStatus(entry)}</span>
                      {entry.supersedesId && ` · ${entry.entryKind === "REVERSAL" ? "Reverses" : "Corrects"} ${entry.supersedesId}`}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono" data-private>{sym}{Number(entry.amount).toLocaleString("en-IN")}</span>
                  {entryStatus(entry) === "Active" && entry.id && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={`Actions for ${typeLabel(entry.type, entry.kind)}`} data-testid={`button-recorded-cash-flow-actions-${entry.id}`}>
                          <MoreVertical className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {hasPendingReplacement(entry) ? (
                          <DropdownMenuItem disabled>Replacement staged</DropdownMenuItem>
                        ) : (
                          <>
                            <DropdownMenuItem onClick={() => startCorrection(entry)} data-testid={`menu-correct-cash-flow-${entry.id}`}>Correct entry</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => stageReversal(entry)} data-testid={`menu-reverse-cash-flow-${entry.id}`}>Record reversal</DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}