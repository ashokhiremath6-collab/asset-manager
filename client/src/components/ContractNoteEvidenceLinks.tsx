import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

type Candidate = {
  noteId: string; manualId: string; reviewVersion: string; fillIds: string[];
  name: string; manualName: string; isin: string; entityId: string | null; entityName: string | null;
  date: string; action: string; currency: string; quantity: number; manualAmount: number; importedAmount: number;
  identityVerified?: boolean;
};
const amount = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function ContractNoteEvidenceLinks({ visibleManualIds, noteId }: { visibleManualIds?: Set<string>; noteId?: string }) {
  const client = useQueryClient();
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { data = [], isError } = useQuery<Candidate[]>({
    queryKey: ["contract-note-evidence-links"], retry: false,
    queryFn: async () => {
      const response = await fetch("/api/contract-notes/evidence-links/candidates", { credentials: "include" });
      if (response.status === 403) return [];
      if (!response.ok) throw new Error("Cannot check evidence links");
      return response.json();
    },
  });
  async function confirm() {
    if (!selected || saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/contract-notes/${selected.noteId}/link-evidence`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ manualId: selected.manualId, reviewVersion: selected.reviewVersion, confirmedSameTransaction: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Evidence link was not saved");
      await client.invalidateQueries();
      setSelected(null);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not confirm the result. Refresh before retrying."); }
    finally { setSaving(false); }
  }
  const candidates = data.filter(candidate => noteId ? candidate.noteId === noteId : !!visibleManualIds?.has(candidate.manualId));
  if (!candidates.length && !selected) return isError ? <p className="text-sm text-destructive">Could not check possible duplicate contract-note evidence. Refresh to retry.</p> : null;
  return <section className="rounded-lg border border-amber-300 bg-amber-50/40 p-4 space-y-3">
    <h2 className="font-semibold">Possible duplicate sale / purchase evidence</h2>
    <p className="text-sm text-muted-foreground">These contract-note fills have the same owner, book, date, buy/sell direction and quantity as a manual entry. Amount differences may be reviewed when the ISIN agrees; records without a manual ISIN are offered only when the amounts agree within 1 currency unit. Names alone are not proof. Review before linking; holdings will not change.</p>
    {candidates.map(candidate => <div key={`${candidate.noteId}-${candidate.manualId}`} className="flex flex-wrap justify-between items-center gap-2 border-t pt-2 text-sm">
      <div><strong>{candidate.manualName}</strong> · {candidate.entityName || "Unassigned"} · {candidate.date}<br />{candidate.action} {candidate.quantity.toLocaleString("en-IN")} shares · {candidate.fillIds.length} contract-note fills</div>
      <Button variant="outline" onClick={() => { setSelected(candidate); setError(""); }}>Review evidence link</Button>
    </div>)}
    {selected && <Dialog open onOpenChange={open => { if (!open && !saving) setSelected(null); }}>
      <DialogContent><DialogHeader><DialogTitle>Link evidence — do not record another trade</DialogTitle><DialogDescription>Confirm that these records describe the same completed transaction. The manual transaction remains authoritative; source fills and their original amounts remain available for audit.</DialogDescription></DialogHeader>
        <dl className="text-sm space-y-2">
          <div><dt className="font-semibold">Existing manual record</dt><dd>{selected.manualName} · {selected.currency} {amount(selected.manualAmount)}</dd></div>
          <div><dt className="font-semibold">Contract-note evidence</dt><dd>{selected.name} · {selected.isin}<br />{selected.fillIds.length} fills · {selected.currency} {amount(selected.importedAmount)}</dd></div>
          <div><dt className="font-semibold">Same owner, date and quantity</dt><dd>{selected.entityName || "Unassigned"} · {selected.date} · {selected.action} {selected.quantity.toLocaleString("en-IN")}</dd></div>
          <div><dt className="font-semibold">Amount difference</dt><dd>{selected.currency} {amount(Math.abs(selected.importedAmount - selected.manualAmount))}</dd></div>
          <div><dt className="font-semibold">Security identity</dt><dd>{selected.identityVerified ? "The manual entry and contract note have the same ISIN." : "The manual entry has no ISIN. Check the security name and original manual record before accepting."}</dd></div>
        </dl>
        <p className="text-sm">Accept only if these are the same transaction. The existing manual amount remains authoritative, even if the note differs. Both amounts, original headings and your decision are retained for audit. No holdings, purchase costs or sale proceeds will be changed. Demerger allocations are preserved. The sale or purchase will count once. Cancel if these are separate trades; correcting an amount requires a separate reviewed correction.</p>
        {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
        <div className="flex justify-end gap-2"><Button variant="outline" disabled={saving} onClick={() => setSelected(null)}>Cancel</Button><Button disabled={saving || !!error} onClick={confirm}>{saving ? "Linking…" : "Same transaction — link evidence"}</Button></div>
      </DialogContent>
    </Dialog>}
  </section>;
}