import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ExternalCashEvent, type ExternalCashEventInput, type ExternalCashEventType } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { currentIstIsoDate } from "@shared/ist-date";
import { normalizeTaxYearInput } from "@shared/reconciliation-ledger";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Pencil, RotateCcw } from "lucide-react";

type Props = {
  startDate: string;
  endDate: string;
  entityIds?: string[] | null;
  entities: Array<{ id: string; name: string }>;
};

const blank = (entityId = "") => ({
  entityId,
  eventDate: currentIstIsoDate(),
  amount: "",
  currency: "INR",
  type: "HOUSEHOLD_SPENDING" as ExternalCashEventType,
  month: currentIstIsoDate().slice(0, 7),
  taxYear: "",
  category: "",
  notes: "",
  evidenceReference: "",
});

export function ExternalCashEvents({ startDate, endDate, entityIds, entities }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(blank(entityIds?.length === 1 ? entityIds[0] : ""));
  const [correcting, setCorrecting] = useState<ExternalCashEvent | null>(null);
  const [reversing, setReversing] = useState<ExternalCashEvent | null>(null);
  const scopedEntities = useMemo(
    () => entityIds ? entities.filter((entity) => entityIds.includes(entity.id)) : entities,
    [entityIds, entities],
  );
  useEffect(() => {
    const defaultEntityId = entityIds?.length === 1 ? entityIds[0] : "";
    setCorrecting(null);
    setForm((current) => scopedEntities.some((entity) => entity.id === current.entityId)
      ? current
      : blank(defaultEntityId));
  }, [entityIds, scopedEntities]);
  const key = ["external-cash-events", startDate, endDate, (entityIds || []).join(",")];
  const events = useQuery({
    queryKey: key,
    queryFn: () => api.getExternalCashEvents({ startDate, endDate, entityIds }),
  });

  const finish = () => {
    queryClient.invalidateQueries({ queryKey: ["external-cash-events"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-bridge"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-activity"] });
    setCorrecting(null);
    setForm(blank(entityIds?.length === 1 ? entityIds[0] : ""));
  };
  const save = useMutation({
    mutationFn: (input: ExternalCashEventInput) => correcting
      ? api.correctExternalCashEvent(correcting.id, input)
      : api.createExternalCashEvent(input),
    onSuccess: () => {
      toast({ title: correcting ? "Audited correction recorded" : "External cash event recorded" });
      finish();
    },
    onError: (error: Error) => toast({ title: "Could not save event", description: error.message, variant: "destructive" }),
  });
  const reverse = useMutation({
    mutationFn: (event: ExternalCashEvent) => api.reverseExternalCashEvent(event.id, "Reversed from reconciliation review"),
    onSuccess: () => {
      toast({ title: "Audited reversal recorded" });
      setReversing(null);
      finish();
    },
    onError: (error: Error) => toast({ title: "Could not reverse event", description: error.message, variant: "destructive" }),
  });

  const dateIso = assetDateToIso(form.eventDate);
  const normalizedTaxYear = normalizeTaxYearInput(form.taxYear);
  const periodComplete = form.type === "HOUSEHOLD_SPENDING"
    ? !!form.month && !!dateIso && form.month === dateIso.slice(0, 7)
    : form.type === "TAX"
      ? !!normalizedTaxYear
      : true;
  const canSave = scopedEntities.some((entity) => entity.id === form.entityId)
    && !!dateIso && dateIso <= currentIstIsoDate() && Number(form.amount) > 0 && periodComplete && !save.isPending;
  const submit = () => {
    if (!canSave || !dateIso) return;
    save.mutate({
      entityId: form.entityId,
      eventDate: dateIso,
      amount: Number(form.amount),
      currency: form.currency,
      type: form.type,
      month: form.type === "HOUSEHOLD_SPENDING" ? form.month || null : null,
      taxYear: form.type === "TAX" ? normalizedTaxYear : null,
      category: form.type === "HOUSEHOLD_SPENDING" ? form.category || null : null,
      notes: form.notes || null,
      evidenceReference: form.evidenceReference || null,
    });
  };
  const beginCorrection = (event: ExternalCashEvent) => {
    setCorrecting(event);
    setForm({
      entityId: event.entityId,
      eventDate: event.eventDate,
      amount: String(event.amount),
      currency: event.currency,
      type: event.type,
      month: event.month || event.eventDate.slice(0, 7),
      taxYear: event.taxYear || "",
      category: event.category || "",
      notes: event.notes || "",
      evidenceReference: event.evidenceReference || "",
    });
  };

  return (
    <section className="rounded-xl border bg-card" data-testid="section-external-cash-events">
      <div className="border-b px-4 py-3">
        <h3 className="text-sm font-semibold">External cash events</h3>
        <p className="text-[11px] text-muted-foreground">Actual source records only. Corrections and reversals preserve the audit trail.</p>
      </div>
      <div className="grid gap-4 p-4 xl:grid-cols-[minmax(300px,.85fr)_minmax(420px,1.4fr)]">
        <div className="space-y-3 rounded-lg border bg-muted/15 p-3">
          {correcting && <Badge variant="outline">Correcting {formatAssetDate(correcting.eventDate)}</Badge>}
          <div className="grid grid-cols-2 gap-2">
            <div className="col-span-2"><Label className="text-xs">Entity *</Label><Select value={form.entityId} onValueChange={entityId => setForm({ ...form, entityId })}><SelectTrigger data-testid="select-cash-event-entity"><SelectValue placeholder="Select entity" /></SelectTrigger><SelectContent>{scopedEntities.map(entity => <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>)}</SelectContent></Select></div>
            <div><Label className="text-xs">Type *</Label><Select value={form.type} onValueChange={(type: ExternalCashEventType) => setForm({ ...form, type })}><SelectTrigger data-testid="select-cash-event-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="FRESH_INFUSION">Fresh infusion</SelectItem><SelectItem value="HOUSEHOLD_SPENDING">Household spending</SelectItem><SelectItem value="TAX">Tax paid</SelectItem></SelectContent></Select></div>
            <div><Label className="text-xs">Date *</Label><Input value={assetDateInputValue(form.eventDate)} onChange={e => setForm({ ...form, eventDate: e.target.value })} placeholder="DD-MM-YY" data-testid="input-cash-event-date" />{form.eventDate && (!dateIso || dateIso > currentIstIsoDate()) && <p className="mt-1 text-[10px] text-destructive">{dateIso ? "Future dates are not allowed." : "Use DD-MM-YY."}</p>}</div>
            <div><Label className="text-xs">Amount *</Label><Input inputMode="decimal" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} data-testid="input-cash-event-amount" /></div>
            <div><Label className="text-xs">Currency *</Label><Select value={form.currency} onValueChange={currency => setForm({ ...form, currency })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["INR", "USD", "EUR", "GBP"].map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
            {form.type === "HOUSEHOLD_SPENDING" && <div><Label className="text-xs">Month *</Label><Input type="month" value={form.month} onChange={e => setForm({ ...form, month: e.target.value })} />{dateIso && form.month && form.month !== dateIso.slice(0, 7) && <p className="mt-1 text-[10px] text-destructive">Month must match the event date.</p>}</div>}
            {form.type === "TAX" && <div><Label className="text-xs">Tax year *</Label><Input value={form.taxYear} onChange={e => setForm({ ...form, taxYear: e.target.value })} placeholder="e.g. FY 2025-26" />{form.taxYear && !normalizedTaxYear && <p className="mt-1 text-[10px] text-destructive">Use FY 2025-26, 2025-26, or 2025.</p>}</div>}
            <div className={form.type === "TAX" ? "" : "col-span-2"}><Label className="text-xs">Category</Label><Input value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} placeholder={form.type === "HOUSEHOLD_SPENDING" ? "Household total" : "Optional category"} /></div>
            <div className="col-span-2"><Label className="text-xs">Notes / evidence</Label><Input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="Reference or evidence note" /></div>
            <div className="col-span-2"><Label className="text-xs">Evidence reference</Label><Input value={form.evidenceReference} onChange={e => setForm({ ...form, evidenceReference: e.target.value })} placeholder="Receipt, statement, invoice, or document reference" /></div>
          </div>
          <div className="flex gap-2"><Button size="sm" disabled={!canSave} onClick={submit}>{save.isPending ? "Saving…" : correcting ? "Record correction" : "Add event"}</Button>{correcting && <Button size="sm" variant="outline" onClick={() => { setCorrecting(null); setForm(blank()); }}>Cancel</Button>}</div>
        </div>
        <div className="min-w-0">
          {events.isLoading ? <p className="p-4 text-sm text-muted-foreground">Loading event history…</p> : events.isError ? <p className="p-4 text-sm text-destructive">Event history could not be loaded.</p> : events.data?.length ? (
            <div className="max-h-72 divide-y overflow-y-auto rounded-lg border">
              {events.data.map(event => <div key={event.id} className="grid grid-cols-[78px_minmax(0,1fr)_auto_auto] items-center gap-2 px-3 py-2">
                <span className="text-[11px] text-muted-foreground">{formatAssetDate(event.eventDate)}</span>
                <div className="min-w-0"><p className="truncate text-xs font-medium">{event.type.replaceAll("_", " ")} · {event.entityName || entities.find(e => e.id === event.entityId)?.name}</p><p className="truncate text-[10px] text-muted-foreground">{[event.month, event.taxYear, event.category, event.notes, event.evidenceReference, event.status].filter(Boolean).join(" · ")}</p></div>
                <AmountWithTooltip value={Number(event.amount)} currency={event.currency} className="text-xs font-mono" />
                <div className="flex"><Button variant="ghost" size="icon" className="size-7" disabled={event.effective === false || event.entryKind === "REVERSAL"} onClick={() => beginCorrection(event)} title="Record audited correction"><Pencil className="size-3" /></Button><Button variant="ghost" size="icon" className="size-7 text-destructive" disabled={event.effective === false || event.entryKind === "REVERSAL"} onClick={() => setReversing(event)} title="Record audited reversal"><RotateCcw className="size-3" /></Button></div>
              </div>)}
            </div>
          ) : <div className="rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">No actual external cash events recorded in this period.</div>}
        </div>
      </div>
      <ConfirmDialog open={!!reversing} onOpenChange={open => { if (!open) setReversing(null); }} title="Reverse this source event?" description="A permanent reversal record will be added; the original will remain visible for audit." confirmLabel="Record reversal" onConfirm={() => reversing && reverse.mutate(reversing)} />
    </section>
  );
}