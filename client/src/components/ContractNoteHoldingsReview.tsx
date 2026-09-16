import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Preview = {
  status: "ready" | "blocked" | "applied";
  reviewToken?: string;
  issues: string[];
  changes: Array<{
    key: string; name: string; entityName: string | null; isin: string | null;
    currency: string; action: string; beforeQuantity: number; quantityChange: number;
    afterQuantity: number; beforeCost: number | null; afterCost: number | null;
  }>;
};
const number = (value: number | null) => value == null ? "Unavailable" : value.toLocaleString("en-IN", { maximumFractionDigits: 4 });

export function ContractNoteHoldingsReview({ noteId, onClose }: { noteId: string; onClose: () => void }) {
  const client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [applied, setApplied] = useState(false);
  const { data, error, isFetching, refetch } = useQuery<Preview>({
    queryKey: ["contract-note-holdings-review", noteId],
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await fetch(`/api/contract-notes/${noteId}/holdings-preview`, { credentials: "include" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || result.issues?.join(" ") || "Cannot load holdings review");
      return result;
    },
  });
  const done = applied || data?.status === "applied";
  async function apply() {
    if (!data?.reviewToken || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const response = await fetch(`/api/contract-notes/${noteId}/apply-holdings`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewToken: data.reviewToken }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not apply holdings");
      setApplied(true);
      await client.invalidateQueries({ predicate: query => query.queryKey[0] !== "contract-note-holdings-review" });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not confirm the result. Refresh this review before trying again.");
    } finally { setSaving(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" onInteractOutside={event => { if (saving) event.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>Review holding changes</DialogTitle>
        <DialogDescription>Apply this contract note once to current holdings. The original trades and closed-position history are retained; no extra trade cash flows are added.</DialogDescription>
      </DialogHeader>
      {isFetching && <p role="status">Checking current holdings…</p>}
      {error && <p role="alert" className="text-destructive">{error.message}</p>}
      {done && <p role="status" className="font-medium">This note has been applied to current holdings.</p>}
      {!!data?.issues.length && <ul role="alert" className="list-disc pl-5 text-sm text-destructive">{data.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
      {!!data?.changes.length && <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="border-b text-left"><th className="p-2">Security / owner</th><th className="p-2">Current units</th><th className="p-2">Change</th><th className="p-2">After units</th><th className="p-2">Cost before → after</th></tr></thead>
        <tbody>{data.changes.map(change => <tr key={change.key} className="border-b">
          <td className="p-2"><p className="font-medium">{change.name}</p><p className="text-xs text-muted-foreground">{change.entityName || "Unassigned"} · {change.isin} · {change.action}</p></td>
          <td className="p-2 tabular-nums">{number(change.beforeQuantity)}</td>
          <td className="p-2 tabular-nums">{change.quantityChange > 0 ? "+" : ""}{number(change.quantityChange)}</td>
          <td className="p-2 tabular-nums font-medium">{number(change.afterQuantity)}{change.afterQuantity === 0 && <span className="block text-xs">Full exit</span>}</td>
          <td className="p-2 tabular-nums">{change.currency} {number(change.beforeCost)} → {number(change.afterCost)}</td>
        </tr>)}</tbody>
      </table></div>}
      {!done && <p className="text-sm text-muted-foreground">Confirm only if these transactions have not already been included in your current holdings. Applying updates units and cost. Reversing an applied note is blocked to protect holdings and audit history.</p>}
      {saveError && <p role="alert" className="text-destructive">{saveError} Refresh the review before retrying.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={saving} onClick={onClose}>{done ? "Done" : "Close without applying"}</Button>
        {!done && <Button variant="outline" disabled={saving || isFetching} onClick={async () => { setSaveError(""); await refetch(); }}>Refresh review</Button>}
        {!done && <Button data-testid="button-confirm-holding-application" disabled={saving || isFetching || !!error || !!saveError || data?.status !== "ready" || !data.reviewToken} onClick={apply}>{saving ? "Applying…" : "Confirm and apply holdings"}</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}