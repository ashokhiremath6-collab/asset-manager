import { useEffect, useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { normalizeAlternativeTransactionUnits } from "@shared/alternative-transaction-units";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { AssetEntryAction } from "@/components/AssetEntryMenu";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AifDistributionPanel } from "@/components/AifDistributionPanel";
import { InvitWorkbench } from "@/components/InvitWorkbench";

type FlowType = "INVESTMENT" | "TAX_PAYMENT" | "WITHDRAWAL" | "DISTRIBUTION" | "INTEREST" | "DIVIDEND" | "PRINCIPAL_REPAYMENT";
type EntryType = FlowType | "PRINCIPAL_INTEREST";
type AlternativeTarget = { id: string; name: string; entityId?: string | null; entityName?: string | null; currency: string; category?: string | null };
type Draft = { type: EntryType; date: string; amount: string; units: string; withholdingTax: string; description: string };
type Staged = { type: FlowType; date: string; amount: number; units?: number; grossAmount?: number; withholdingTax?: number; description?: string };
type Recorded = Omit<Staged, "grossAmount" | "withholdingTax" | "description"> & {
  id?: string; currency?: string; description?: string | null;
  grossAmount?: number | null; withholdingTax?: number | null;
  taxJurisdiction?: string | null; financialYear?: string | null;
  sourceType?: string | null; evidenceReference?: string | null;
  evidenceMetadata?: { units?: number } | null;
};

const types: { value: EntryType; label: string }[] = [
  { value: "INVESTMENT", label: "Investment" }, { value: "TAX_PAYMENT", label: "Tax payment" },
  { value: "WITHDRAWAL", label: "Withdrawal" }, { value: "DISTRIBUTION", label: "Distribution" },
  { value: "INTEREST", label: "Interest" }, { value: "DIVIDEND", label: "Dividend" },
  { value: "PRINCIPAL_REPAYMENT", label: "Principal repayment" },
  { value: "PRINCIPAL_INTEREST", label: "Principal + interest payment" },
];
const blank = (): Draft => ({ type: "INVESTMENT", date: "", amount: "", units: "", withholdingTax: "", description: "" });
const symbol = (currency: string) => ({ INR: "₹", USD: "$", EUR: "€", GBP: "£", SGD: "S$" }[currency.toUpperCase()] || `${currency} `);
const label = (type: string) => types.find((item) => item.value === type)?.label || type.replace(/_/g, " ");

export function AlternativeCashFlowEntryPanel({
  targets,
  requestedTargetId,
  onRequestHandled,
}: {
  targets: AlternativeTarget[];
  requestedTargetId?: string | null;
  onRequestHandled?: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [draft, setDraft] = useState<Draft>(blank);
  const [staged, setStaged] = useState<Staged[]>([]);
  const [invitBusy, setInvitBusy] = useState(false);
  const target = useMemo(() => targets.find((item) => item.id === targetId), [targetId, targets]);
  const isInvit = /^invits?$/i.test(target?.category || "");
  const dropdownTargets = useMemo(() => [...targets].sort((a, b) =>
    a.name.localeCompare(b.name) || (a.entityName || "").localeCompare(b.entityName || "")), [targets]);
  const income = draft.type === "INTEREST" || draft.type === "DIVIDEND";
  const distribution = draft.type === "DISTRIBUTION" || draft.type === "PRINCIPAL_INTEREST";
  const ledgerKey = ["pms-cash-flows", targetId];

  useEffect(() => {
    if (!target && targets[0] && !invitBusy) setTargetId(targets[0].id);
    if (!targets.length) setTargetId("");
  }, [target, targets, invitBusy]);

  useEffect(() => {
    if (!requestedTargetId || invitBusy) return;
    if (!targets.some((item) => item.id === requestedTargetId)) return;
    setTargetId(requestedTargetId);
    setStaged([]);
    setOpen(true);
    onRequestHandled?.();
  }, [onRequestHandled, requestedTargetId, targets, invitBusy]);

  const { data: historyData, isLoading: historyLoading, isError: historyError } = useQuery<Recorded[] | { entries?: Recorded[]; flows?: Recorded[] }>({
    queryKey: ledgerKey,
    queryFn: async () => (await apiRequest("GET", `/api/portfolios/${targetId}/cash-flows`)).json(),
    enabled: open && !!targetId && !isInvit,
  });
  const save = useMutation({
    mutationFn: async ({ portfolioId, entries }: { portfolioId: string; entries: Staged[]; single?: boolean }) => (await apiRequest("POST", `/api/portfolios/${portfolioId}/cash-flows/batch`, { entries })).json(),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["pms-cash-flows", variables.portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["pms-real-irr", variables.portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      if (variables.single) setDraft(blank());
      else setStaged([]);
      toast({ title: "Transaction history saved", description: variables.single ? "The transaction was saved to the investment ledger." : "All staged transactions were saved together." });
    },
    onError: (error: Error) => toast({ title: "Nothing was saved", description: error.message || "Review the staged entries and try again.", variant: "destructive" }),
  });
  const buildEntry = (): Staged | null => {
    if (isInvit) return null;
    if (draft.type === "DISTRIBUTION" || draft.type === "PRINCIPAL_INTEREST") return null;
    const date = assetDateToIso(draft.date);
    const gross = Number(draft.amount.replace(/,/g, ""));
    const tax = Number((draft.withholdingTax || "0").replace(/,/g, ""));
    if (!date) { toast({ title: "Enter a valid date", description: "Use DD-MM-YY.", variant: "destructive" }); return null; }
    if (!Number.isFinite(gross) || gross <= 0) { toast({ title: "Amount must be greater than zero", variant: "destructive" }); return null; }
    if (income && (!Number.isFinite(tax) || tax < 0 || tax >= gross)) { toast({ title: "Withholding tax must be less than gross income", variant: "destructive" }); return null; }
    let units: number | undefined;
    try { units = normalizeAlternativeTransactionUnits(draft.units); }
    catch (error) { toast({ title: (error as Error).message, variant: "destructive" }); return null; }
    return {
      type: draft.type, date, amount: income ? gross - tax : gross,
      ...(units !== undefined ? { units } : {}),
      ...(income ? { grossAmount: gross, withholdingTax: tax } : {}),
      ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
    };
  };
  const add = () => {
    const entry = buildEntry();
    if (!entry) return;
    setStaged((current) => [...current, entry]);
    setDraft(blank());
  };
  const saveSingle = () => {
    const entry = buildEntry();
    if (entry && targetId) save.mutate({ portfolioId: targetId, entries: [entry], single: true });
  };

  if (!open) return <AssetEntryAction><div className="flex justify-end">
    <Button type="button" variant="outline" onClick={() => setOpen(true)} disabled={!targets.length} data-testid="button-open-alternative-cash-flow-entry">
      <Plus className="mr-1.5 size-4" />Enter transaction history
    </Button>
  </div></AssetEntryAction>;

  const gross = Number(draft.amount.replace(/,/g, "")) || 0;
  const tax = Number(draft.withholdingTax.replace(/,/g, "")) || 0;
  const recorded = Array.isArray(historyData) ? historyData : historyData?.entries || historyData?.flows || [];
  return <Card className="border-primary/25" data-testid="alternative-cash-flow-entry-panel"><CardContent className="space-y-3 p-4 sm:p-5">
    <div className="flex items-start justify-between gap-3">
      <div><h2 className="text-base font-semibold">Transaction history</h2><p className="text-xs text-muted-foreground">Enter actual dated investments, withdrawals and payouts. Save one transaction or stage several to save together.</p></div>
      <Button type="button" size="sm" variant="ghost" disabled={save.isPending || invitBusy} onClick={() => setOpen(false)} data-testid="button-close-alternative-cash-flow-entry"><X className="mr-1 size-4" />Close</Button>
    </div>
    {!targets.length ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Add an alternative investment before recording its cash flows.</p> : <>
      <fieldset disabled={save.isPending || invitBusy} className="grid grid-cols-1 gap-3 border-y border-border/70 py-3 sm:grid-cols-2 lg:grid-cols-7">
        <div className="space-y-1 lg:col-span-2"><Label>Investment</Label><Select disabled={save.isPending || invitBusy} value={targetId} onValueChange={(value) => { setTargetId(value); setStaged([]); setDraft(blank()); }}><SelectTrigger data-testid="select-alternative-cash-flow-target"><SelectValue placeholder="Select investment" /></SelectTrigger><SelectContent>{dropdownTargets.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}{item.entityName ? ` · ${item.entityName}` : ""}</SelectItem>)}</SelectContent></Select></div>
        {!isInvit && <>
        <div className="space-y-1"><Label>Type</Label><Select value={draft.type} onValueChange={(type: EntryType) => setDraft((row) => ({ ...row, type, withholdingTax: "" }))}><SelectTrigger data-testid="select-alternative-cash-flow-type"><SelectValue /></SelectTrigger><SelectContent>{types.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></div>
        {!distribution && <>
        <div className="space-y-1"><Label>Date</Label><Input value={assetDateInputValue(draft.date)} onChange={(event) => setDraft((row) => ({ ...row, date: event.target.value }))} placeholder="DD-MM-YY" inputMode="numeric" data-testid="input-alternative-cash-flow-date" /></div>
        <div className="space-y-1"><Label>{income ? "Gross" : "Amount"} ({symbol(target?.currency || "INR")})</Label><Input value={draft.amount} onChange={(event) => setDraft((row) => ({ ...row, amount: event.target.value }))} inputMode="decimal" data-testid="input-alternative-cash-flow-amount" /></div>
        <div className="space-y-1"><Label htmlFor="alternative-cash-flow-units">Number of units</Label><Input id="alternative-cash-flow-units" value={draft.units} onChange={(event) => setDraft((row) => ({ ...row, units: event.target.value }))} placeholder="Optional" inputMode="decimal" data-testid="input-alternative-cash-flow-units" /></div>
        <div className="flex items-end"><Button type="button" className="w-full" onClick={add} data-testid="button-stage-alternative-cash-flow"><Plus className="mr-1 size-4" />Stage</Button></div>
        {income && <div className="space-y-1"><Label>Withholding tax ({symbol(target?.currency || "INR")})</Label><Input value={draft.withholdingTax} onChange={(event) => setDraft((row) => ({ ...row, withholdingTax: event.target.value }))} inputMode="decimal" data-testid="input-alternative-withholding-tax" /></div>}
        <div className={`space-y-1 ${income ? "lg:col-span-6" : "lg:col-span-7"}`}><Label>Description</Label><Input value={draft.description} onChange={(event) => setDraft((row) => ({ ...row, description: event.target.value }))} placeholder="Optional statement note" data-testid="input-alternative-cash-flow-description" /></div>
        </>}
        </>}
      </fieldset>
      {isInvit && target ? <InvitWorkbench key={target.id} targets={[{ ...target, entityId: target.entityId || null, entityName: target.entityName || null }]} embedded onBusyChange={setInvitBusy} />
        : distribution && target ? <AifDistributionPanel key={`${target.id}-${draft.type}`} portfolioId={target.id} entityId={target.entityId} lockFundSelection principalInterestPayment={draft.type === "PRINCIPAL_INTEREST"} paymentCurrency={target.currency} /> : <>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={save.isPending || !targetId} onClick={saveSingle} data-testid="button-save-alternative-transaction">{save.isPending ? "Saving…" : "Save transaction"}</Button>
        <p className="text-xs text-muted-foreground">For multiple transactions, use Stage above, then save the batch below.</p>
      </div>
      {income && <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md bg-muted/60 px-3 py-2 text-xs"><span data-testid="alternative-income-gross">Gross <b className="font-mono">{symbol(target?.currency || "INR")}{gross.toLocaleString("en-IN")}</b></span><span data-testid="alternative-income-tax">Tax <b className="font-mono">{symbol(target?.currency || "INR")}{tax.toLocaleString("en-IN")}</b></span><span data-testid="alternative-income-net">Net <b className="font-mono">{symbol(target?.currency || "INR")}{Math.max(0, gross - tax).toLocaleString("en-IN")}</b></span></div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <section><div className="mb-1 flex justify-between text-xs font-semibold"><span>Staged entries</span><span data-testid="alternative-staged-count">{staged.length}</span></div>{staged.length ? <div className="max-h-44 space-y-1 overflow-y-auto">{staged.map((entry, index) => <div className="flex items-center gap-2 rounded-md border px-2 py-2 text-xs" key={`${entry.date}-${index}`}><span className="min-w-0 flex-1 truncate"><b>{label(entry.type)}</b> · {formatAssetDate(entry.date)}{entry.units !== undefined ? ` · ${entry.units.toLocaleString("en-IN", { maximumFractionDigits: 8 })} units` : ""}{entry.description ? ` · ${entry.description}` : ""}</span><span className="font-mono">{symbol(target?.currency || "INR")}{entry.amount.toLocaleString("en-IN")}</span><Button type="button" variant="ghost" size="icon" className="size-7" disabled={save.isPending} aria-label={`Remove staged ${label(entry.type)}`} onClick={() => setStaged((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><X className="size-3.5" /></Button></div>)}</div> : <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">No entries staged.</p>}<Button type="button" className="mt-2 w-full" disabled={!staged.length || save.isPending} onClick={() => save.mutate({ portfolioId: targetId, entries: staged })} data-testid="button-save-alternative-cash-flow-batch">{save.isPending ? "Saving batch…" : `Save ${staged.length} ${staged.length === 1 ? "entry" : "entries"} together`}</Button></section>
        <section>
          <div className="mb-1 text-xs font-semibold">Recorded history</div>
          {historyLoading ? <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">Loading ledger…</p>
            : historyError ? <p role="alert" className="rounded-md border p-3 text-xs text-destructive">Recorded history could not be loaded. Close and reopen this panel to retry.</p>
            : !recorded.length ? <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">No ledger entries for this investment.</p>
            : <div key={targetId} className="max-h-96 space-y-1 overflow-y-auto">
              {recorded.map((entry, index) => <RecordedEntryDetails key={entry.id || index} entry={entry} target={target} />)}
            </div>}
        </section>
      </div>
      </>}
    </>}
  </CardContent></Card>;
}

function RecordedEntryDetails({ entry, target }: { entry: Recorded; target?: AlternativeTarget }) {
  const currency = (entry.currency || target?.currency || "INR").toUpperCase();
  const money = (amount: number | null | undefined) => amount == null || !Number.isFinite(Number(amount))
    ? "Not recorded"
    : `${symbol(currency)}${Number(amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const income = entry.type === "INTEREST" || entry.type === "DIVIDEND";
  const units = entry.units ?? entry.evidenceMetadata?.units;
  const fields = [
    ["Investment", target?.name || "Not available"],
    ["Owner", target?.entityName || "Unassigned"],
    ["Type", label(entry.type)],
    ["Date", formatAssetDate(entry.date)],
    ["Currency", currency],
    ["Number of units", units == null ? "Not recorded" : units.toLocaleString("en-IN", { maximumFractionDigits: 8 })],
    [income ? "Net amount received" : "Amount", money(entry.amount)],
    ...(income || entry.grossAmount != null || entry.withholdingTax != null
      ? [["Gross income", money(entry.grossAmount)], ["Tax withheld", money(entry.withholdingTax)]]
      : []),
    ...(entry.taxJurisdiction ? [["Tax jurisdiction", entry.taxJurisdiction]] : []),
    ...(entry.financialYear ? [["Financial year", entry.financialYear]] : []),
    ...(entry.sourceType ? [["Source", label(entry.sourceType)]] : []),
    ...(entry.evidenceReference ? [["Reference", entry.evidenceReference]] : []),
  ];
  return <details className="group rounded-md border" data-testid={`alternative-record-${entry.id}`}>
    <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2 py-2 text-xs hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="min-w-0 flex-1">{formatAssetDate(entry.date)} · {label(entry.type)}</span>
      {units != null && <span className="font-mono">{units.toLocaleString("en-IN", { maximumFractionDigits: 8 })} units</span>}
      <span className="font-mono">{money(entry.amount)}</span>
      <span className="text-primary underline underline-offset-2"><span className="group-open:hidden">View details</span><span className="hidden group-open:inline">Hide details</span></span>
    </summary>
    <div className="space-y-3 border-t bg-muted/20 p-3 text-xs">
      <p className="font-semibold">Saved entry · read-only</p>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-muted-foreground">{name}</dt><dd className="break-words font-medium">{value}</dd></div>)}
      </dl>
      <div><p className="text-muted-foreground">Description</p><p className="whitespace-pre-wrap break-words">{entry.description || "No description entered."}</p></div>
    </div>
  </details>;
}