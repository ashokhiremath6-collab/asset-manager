import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { formatAssetDate } from "@shared/asset-date";
import { checkMfHistoryUnits, mfHistoryNeedsDecision } from "@shared/mf-history-review";

type Decision = "KEEP" | "REVERSE" | "SKIP" | "";
type Review = {
  receipt: string; date: string; holdingName: string; currentUnits: number; statementUnits: number; projectedUnits: number;
  laterTransactions: { id: string; action: string; date: string; quantity: number }[];
  transactions: { id: string; name: string; action: string; date: string; quantity: number;
    amount: number | null; linked: boolean; alreadyHistory: boolean }[];
};
const units = (n: number) => Number(n).toLocaleString("en-IN", { maximumFractionDigits: 4 });

export function MfStatementHistoryReview({ holdingId, onReconciled }: { holdingId: string; onReconciled?: () => void }) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Record<string, Decision>>({});
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const client = useQueryClient();
  const { toast } = useToast();
  const endpoint = `/api/mf-statement-history/${encodeURIComponent(holdingId)}`;
  const review = useQuery<Review>({
    queryKey: ["mf-statement-history", holdingId], enabled: open, retry: false,
    queryFn: async () => (await apiRequest("GET", endpoint)).json(),
  });
  const decision = (t: Review["transactions"][number]) => choices[t.id] ?? (t.linked ? "KEEP" : "");
  const save = useMutation({
    mutationFn: async () => {
      if (!review.data) throw new Error("Load the statement review first.");
      return (await apiRequest("POST", endpoint, { receipt: review.data.receipt, reason,
        decisions: review.data.transactions.filter(t => decision(t)).map(t => ({ id: t.id, decision: decision(t) })),
      })).json();
    },
    onSuccess: async (result) => {
      setOpen(false);
      await client.invalidateQueries();
      onReconciled?.();
      toast({ title: `Reviewed balance saved: ${units(result.quantity)} units`,
        description: "Statement history and later transactions remain in the audit trail. Returns have been refreshed." });
    },
  });
  const unitCheck = checkMfHistoryUnits(
    review.data?.transactions.filter(t => decision(t) === "KEEP") ?? [], review.data?.statementUnits ?? 0);
  const ledgerUnits = unitCheck.netUnits;
  const undecided = review.data?.transactions.filter(t =>
    mfHistoryNeedsDecision(t, review.data!.holdingName) && !decision(t)).length ?? 0;
  return <>
    <Button size="sm" variant="outline" data-testid="review-mf-statement-history" onClick={() => {
      setChoices({}); setReason(""); setConfirmed(false); save.reset(); setOpen(true);
    }}>Reconcile history with statement</Button>
    <Dialog open={open} onOpenChange={value => { if (!save.isPending) setOpen(value); }}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Reconcile fund history</DialogTitle><DialogDescription>
          Restore the applied MF Central closing balance, keep earlier transactions as history,
          and retain verified later transactions in the current balance. No audit evidence is deleted.
        </DialogDescription></DialogHeader>
        {review.isLoading && <p>Loading statement evidence…</p>}
        {review.error && <p role="alert" className="text-sm text-destructive">{review.error.message}</p>}
        {review.data && <>
          <div className="rounded border p-3 text-sm space-y-1">
            <p className="font-semibold">{review.data.holdingName}</p>
            <p>Statement: {formatAssetDate(review.data.date)} · Closing units: <strong>{units(review.data.statementUnits)}</strong></p>
            <p>Currently saved: {units(review.data.currentUnits)} units</p>
            <p>Expected now after later transactions: <strong>{units(review.data.projectedUnits)}</strong> units</p>
            <p>Selected transaction balance: {units(ledgerUnits)} units · Difference from statement: {units(ledgerUnits - review.data.statementUnits)}</p>
          </div>
          <p role="status" className={`rounded border p-3 text-sm ${unitCheck.complete ? "border-green-600" : "border-amber-600"}`}>
            {unitCheck.message || "Selected history matches the statement units within the existing rounding tolerance."}
          </p>
          {undecided > 0 && <p role="alert" className="text-sm font-medium text-amber-700">
            {undecided} same-name unlinked {undecided === 1 ? "entry needs" : "entries need"} your decision before saving. They are not included automatically.
          </p>}
          <p className="text-sm">Linked entries are kept without deducting units again. For unlinked entries, explicitly choose which belong to this fund and which are erroneous or duplicated. Leave other funds unchanged.</p>
          {review.data.laterTransactions.length > 0 && <section className="rounded border p-3 text-sm space-y-1">
            <h3 className="font-semibold">After the statement — preserved in the current balance</h3>
            {review.data.laterTransactions.map(t => <p key={t.id}>
              {formatAssetDate(t.date)} · {t.action} · {units(t.quantity)} units
            </p>)}
            <p className="text-xs text-muted-foreground">These entries are not part of the statement-date history review and will not be reversed.</p>
          </section>}
          {[false, true].map(linked => <section key={String(linked)} className="space-y-2">
            <h3 className="font-semibold text-sm">{linked ? "Already linked to this holding" : "Unlinked entries — choose which belong to this fund"}</h3>
            {!linked && <p className="text-xs text-muted-foreground">A matching name is only a suggestion. Confirm the owner, fund and folio before choosing Keep.</p>}
            {review.data!.transactions.filter(t => t.linked === linked)
              .sort((a, b) => Number(mfHistoryNeedsDecision(b, review.data!.holdingName)) - Number(mfHistoryNeedsDecision(a, review.data!.holdingName)))
              .map(t => <div key={t.id} className="rounded border p-3 text-sm space-y-2">
              <div className="font-medium">{t.name}</div>
              <p>{formatAssetDate(t.date)} · {t.action} · {units(t.quantity)} units · {t.amount == null ? "Amount unavailable" : `₹${units(t.amount)}`}</p>
              <p className="text-xs text-muted-foreground">{t.linked ? "Linked to this holding" : "Unlinked legacy entry — confirm its identity"} · {t.id}</p>
              <select aria-label={`Decision for ${t.name} ${t.date} ${t.id}`} className="w-full border rounded p-2 bg-background"
                disabled={save.isPending} value={decision(t)} onChange={e => { setConfirmed(false); setChoices({ ...choices, [t.id]: e.target.value as Decision }); }}>
                {!t.linked && <option value="">Choose a decision — not included yet</option>}
                {!t.linked && <option value="SKIP">Not this fund — leave unchanged</option>}
                <option value="KEEP">Keep in this fund’s history (no balance deduction)</option>
                <option value="REVERSE">Reverse erroneous / duplicate entry</option>
              </select>
            </div>)}
          </section>)}
          <label className="text-sm space-y-1 block">Reason for correction
            <textarea className="block w-full rounded border bg-background p-2" maxLength={500}
              value={reason} disabled={save.isPending} onChange={e => setReason(e.target.value)}
              placeholder="Explain which entries were duplicated or incorrectly applied." />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={confirmed} disabled={save.isPending} onChange={e => setConfirmed(e.target.checked)} />
            I reviewed these entries against this owner, fund and folio. Restore the statement-date balance, retain later transactions, and apply my history corrections.
          </label>
          {save.error && <p role="alert" className="text-sm text-destructive">{save.error.message} No partial changes were saved.</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={save.isPending} onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={save.isPending || review.isFetching || !!review.error || undecided > 0 || !unitCheck.complete || !confirmed || reason.trim().length < 10}
              onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Confirm reconciliation"}</Button>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}