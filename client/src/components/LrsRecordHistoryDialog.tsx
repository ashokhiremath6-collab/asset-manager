import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ActionsMenu } from "@/components/ActionsMenu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { lrsApi, type LrsHistoryRecord } from "@/lib/lrs-api";
import { useToast } from "@/hooks/use-toast";

type Props = { open: boolean; onOpenChange: (open: boolean) => void; holding?: any; onOpenSetup: () => void; onReopenCurrent: (holding: any) => void };
const empty = { action: "BUY" as const, tradeDate: "", quantity: "", price: "", fees: "0", currency: "USD", notes: "" };

export function LrsRecordHistoryDialog({ open, onOpenChange, holding, onOpenSetup, onReopenCurrent }: Props) {
  const qc = useQueryClient(); const { toast } = useToast();
  const [draft, setDraft] = useState<any>(empty); const [editing, setEditing] = useState<LrsHistoryRecord | null>(null);
  const [removing, setRemoving] = useState<LrsHistoryRecord | null>(null);
  const [conflict, setConflict] = useState<{ kind: "edit" | "delete"; recordId: string } | null>(null);
  const [reopening, setReopening] = useState(false);
  const query = useQuery({ queryKey: ["lrs-history", holding?.id], queryFn: () => lrsApi.history(holding.id), enabled: open && !!holding?.id });
  const summaryOnly = !!holding?.rawRowJson?.summaryOnly;
  const hasCurrentSuccessor = !!query.data?.currentHoldingId && query.data.currentHoldingId !== holding?.id;
  const ready = query.isSuccess && !!holding?.advisorId && !!holding?.investmentType && !summaryOnly && query.data?.isWritable !== false;
  useEffect(() => { if (open) { setDraft({ ...empty, currency: holding?.currency || "USD" }); setEditing(null); setConflict(null); } }, [open, holding?.id]);
  const mutation = useMutation({
    mutationFn: () => {
      const payload = { action: draft.action, tradeDate: draft.tradeDate, quantity: Number(draft.quantity), price: Number(draft.price), fees: Number(draft.fees || 0), currency: draft.currency, notes: draft.notes.trim() || null };
      return editing ? lrsApi.updateHistory(holding.id, editing.id, { ...payload, version: editing.version }) : lrsApi.addHistory(holding.id, payload);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["lrs-history", holding.id] }); setEditing(null); setDraft({ ...empty, currency: holding?.currency || "USD" }); toast({ title: "History recorded", description: "Current units and values were not changed." }); },
    onError: (e: any) => {
      const stale = String(e.message).startsWith("409:");
      if (stale) {
        // A create can conflict because the investment itself was revised.
        // Refresh its writability/successor even when no history row is edited.
        if (editing) setConflict({ kind: "edit", recordId: editing.id });
        qc.invalidateQueries({ queryKey: ["lrs-history", holding.id] });
      }
      toast({
        title: stale ? (editing ? "This record has a newer revision" : "Investment details changed") : "Could not save history",
        description: stale
          ? (editing ? "Review the latest revision before retrying. Your entered draft has been kept." : "Review the refreshed investment status before retrying. Your entered draft has been kept.")
          : e.message,
        variant: "destructive",
      });
    },
  });
  const remove = useMutation({
    mutationFn: (record: LrsHistoryRecord) => lrsApi.deleteHistory(holding.id, record.id, record.version),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["lrs-history", holding.id] }); setRemoving(null); toast({ title: "History record deleted", description: "Current units and values were not changed." }); },
    onError: (e: any, record) => { if (String(e.message).startsWith("409:")) { setConflict({ kind: "delete", recordId: record.id }); qc.invalidateQueries({ queryKey: ["lrs-history", holding.id] }); } toast({ title: String(e.message).startsWith("409:") ? "This record has a newer revision" : "Could not delete record", description: String(e.message).startsWith("409:") ? "Review the latest revision before choosing delete again." : e.message, variant: "destructive" }); },
  });
  const edit = (record: LrsHistoryRecord) => { setEditing(record); setDraft({ action: record.action, tradeDate: record.tradeDate, quantity: String(record.quantity), price: String(record.price), fees: String(record.fees ?? 0), currency: record.currency, notes: record.notes || "" }); };
  const valid = ready && !conflict && draft.tradeDate && draft.quantity !== "" && Number(draft.quantity) > 0 && draft.price !== "" && Number(draft.price) >= 0 && draft.fees !== "" && Number(draft.fees) >= 0 && draft.currency;
  const reviewLatest = () => {
    if (!conflict) return;
    const latest = query.data?.transactions.find(record => record.id === conflict.recordId);
    if (!latest) { setEditing(null); setRemoving(null); setConflict(null); toast({ title: "The record no longer exists" }); return; }
    if (conflict.kind === "edit") setEditing(latest);
    else { setRemoving(null); }
    setConflict(null);
  };
  const reopenCurrent = async () => {
    if (!query.data?.currentHoldingId) return;
    setReopening(true);
    try {
      const response = await fetch("/api/portfolios/lrs-holdings", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load current investments");
      const holdings = await response.json();
      const current = holdings.find((item: any) => item.id === query.data!.currentHoldingId);
      if (!current) throw new Error("The current investment could not be found");
      onReopenCurrent(current);
    } catch (e: any) { toast({ title: "Could not reopen current investment", description: e.message, variant: "destructive" }); }
    finally { setReopening(false); }
  };
  return <><Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
    <DialogHeader><DialogTitle>Purchase / sale history — {holding?.name || holding?.companyName}</DialogTitle></DialogHeader>
    <p className="text-sm text-muted-foreground"><strong>Record only:</strong> adding, editing, or deleting this history does not change current units, values, or performance.</p>
    {query.isSuccess && !ready && <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">{summaryOnly ? "This is an aggregate summary row, so purchase / sale history cannot be recorded against it." : query.data?.reason || "Choose an advisor and investment type in Investment setup before adding or editing history."} {!summaryOnly && !hasCurrentSuccessor && <Button variant="link" className="h-auto p-0" onClick={onOpenSetup}>Open setup</Button>} {hasCurrentSuccessor && <Button variant="link" className="h-auto p-0" disabled={reopening} onClick={reopenCurrent}>{reopening ? "Opening…" : "Reopen current investment"}</Button>}</div>}
    {conflict && <div role="alert" className="rounded-md border border-destructive p-3 text-sm"><strong>Version conflict:</strong> a fresh revision is shown in the table. Your draft has not been reset. <Button variant="outline" size="sm" className="ml-2" disabled={query.isFetching} onClick={reviewLatest}>{query.isFetching ? "Loading latest…" : "Review latest revision"}</Button></div>}
    <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm"><thead><tr className="border-b bg-muted/50 text-left"><th className="p-2">Date</th><th>Action</th><th>Quantity</th><th>Unit price</th><th>Charges</th><th>Currency</th><th>Gross / cash amount</th><th>Source</th><th /></tr></thead><tbody>
      {query.isLoading ? <tr><td className="p-3" colSpan={9}>Loading history…</td></tr> : query.isError ? <tr><td className="p-3 text-destructive" colSpan={9}>History could not be loaded: {(query.error as Error).message}</td></tr> : (query.data?.transactions || []).length === 0 ? <tr><td className="p-3 text-muted-foreground" colSpan={9}>No purchase or sale records yet.</td></tr> : (query.data?.transactions || []).map(record => <tr key={record.id} className="border-b"><td className="p-2">{record.tradeDate}</td><td>{record.action}</td><td>{record.quantity}</td><td>{record.price}</td><td>{record.fees ?? 0}</td><td>{record.currency}</td><td>{record.amount ?? Number(record.quantity) * Number(record.price) + Number(record.fees || 0)}</td><td>{record.source} · v{record.version}</td><td><ActionsMenu triggerLabel={`Actions for history ${record.id}`} items={[{ label: "Edit record", disabled: !ready, onSelect: () => edit(record) }, { label: "Delete record", destructive: true, disabled: !ready, onSelect: () => setRemoving(record) }]} /></td></tr>)}
    </tbody></table></div>
    <div className="grid gap-3 sm:grid-cols-3"><Field id="lrs-history-date" label="Date"><Input data-testid="lrs-history-date" id="lrs-history-date" type="date" value={draft.tradeDate} onChange={e => setDraft({ ...draft, tradeDate: e.target.value })} disabled={!ready} /></Field><Field id="lrs-history-action" label="Action"><Select disabled={!ready} value={draft.action} onValueChange={action => setDraft({ ...draft, action })}><SelectTrigger id="lrs-history-action" data-testid="lrs-history-action"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="BUY">Purchase</SelectItem><SelectItem value="SELL">Sale</SelectItem></SelectContent></Select></Field><Field id="lrs-history-quantity" label="Quantity"><Input data-testid="lrs-history-quantity" id="lrs-history-quantity" type="number" step="any" value={draft.quantity} onChange={e => setDraft({ ...draft, quantity: e.target.value })} disabled={!ready} /></Field><Field id="lrs-history-price" label="Unit price"><Input data-testid="lrs-history-price" id="lrs-history-price" type="number" step="any" value={draft.price} onChange={e => setDraft({ ...draft, price: e.target.value })} disabled={!ready} /></Field><Field id="lrs-history-fees" label="Charges"><Input data-testid="lrs-history-fees" id="lrs-history-fees" type="number" min="0" step="any" value={draft.fees} onChange={e => setDraft({ ...draft, fees: e.target.value })} disabled={!ready} /></Field><Field id="lrs-history-currency" label="Currency"><Input data-testid="lrs-history-currency" id="lrs-history-currency" value={draft.currency} onChange={e => setDraft({ ...draft, currency: e.target.value.toUpperCase() })} disabled={!ready} /></Field><div className="sm:col-span-3"><Field id="lrs-history-notes" label="Notes"><Textarea data-testid="lrs-history-notes" id="lrs-history-notes" value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} disabled={!ready} /></Field></div></div>
    <DialogFooter><Button data-testid="lrs-history-add" variant="outline" disabled={!ready} onClick={() => { setEditing(null); setDraft({ ...empty, currency: holding?.currency || "USD" }); }}>Add new</Button><Button data-testid="lrs-history-save" disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>{mutation.isPending ? "Saving…" : editing ? "Save correction" : "Record history"}</Button></DialogFooter>
  </DialogContent></Dialog><ConfirmDialog open={!!removing} onOpenChange={o => !o && setRemoving(null)} title="Delete history record?" description="This removes only the recorded history entry; current units and values remain unchanged." confirmLabel="Delete record" onConfirm={() => removing && remove.mutate(removing)} /></>;
}
function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) { return <div><Label htmlFor={id} className="mb-1 block">{label}</Label>{children}</div>; }