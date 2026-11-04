import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { HoldingSourceReview, HoldingSourceSelection } from "@shared/contract-note-review-request";
import { isLiquidBeesResidual } from "@shared/liquid-bees-residual";
import { ContractNoteEvidenceLinks } from "./ContractNoteEvidenceLinks";

type Preview = {
  status: "ready" | "blocked" | "applied";
  reviewToken?: string;
  issues: string[];
  sourceReviews?: HoldingSourceReview[];
  ownerReview?: {
    required: boolean;
    sourceNames: string[];
    selectedEntityId: string | null;
    candidates: Array<{ id: string; name: string; suggested: boolean }>;
  };
  changes: Array<{
    key: string; name: string; entityName: string | null; isin: string | null;
    currency: string; action: string; beforeQuantity: number; quantityChange: number;
    afterQuantity: number; beforeCost: number | null; afterCost: number | null;
    location?: string; valuationNotice?: string; matchingNotice?: string; evidenceOnly?: boolean;
  }>;
};
const number = (value: number | null) => value == null ? "Unavailable" : value.toLocaleString("en-IN", { maximumFractionDigits: 4 });

export function ContractNoteHoldingsReview({ noteId, onClose }: { noteId: string; onClose: () => void }) {
  const client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [applied, setApplied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, { holdingId: string; family: HoldingSourceSelection["family"]; remaining: string; valueOnly: boolean }>>({});
  const [selections, setSelections] = useState<HoldingSourceSelection[]>([]);
  const [sourceDirty, setSourceDirty] = useState(false);
  const [ownerEntityId, setOwnerEntityId] = useState("");
  const { data, error, isFetching, refetch } = useQuery<Preview>({
    queryKey: ["contract-note-holdings-review", noteId, selections, ownerEntityId],
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await fetch(`/api/contract-notes/${noteId}/holdings-preview`, {
        credentials: "include",
        ...(selections.length || ownerEntityId ? { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...(selections.length ? { selections } : {}), ...(ownerEntityId ? { ownerEntityId } : {}) }) } : {}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || result.issues?.join(" ") || "Cannot load holdings review");
      return result;
    },
  });
  const done = applied || data?.status === "applied";
  const historyOnly = !!data?.changes.length && data.changes.every(change => change.evidenceOnly);
  function requestClose() {
    if (saving) return;
    if (done) onClose();
    else setConfirmLeave(true);
  }
  function reviewSources() {
    const next: HoldingSourceSelection[] = [];
    for (const [key, draft] of Object.entries(drafts)) {
      if (!draft.holdingId) continue;
      const remaining = draft.remaining.replace(/,/g, "").trim();
      if (draft.valueOnly && (!/^\d+(\.\d+)?$/.test(remaining) || !Number.isFinite(Number(remaining)))) {
        setSaveError("Enter the remaining units after sale for each value-only holding."); return;
      }
      next.push({ key, family: draft.family, holdingId: draft.holdingId,
        ...(draft.valueOnly ? { remainingQuantity: Number(remaining) } : {}) });
    }
    setSaveError("");
    setSelections(next);
    setSourceDirty(false);
  }
  async function apply() {
    if (!data?.reviewToken || saving || sourceDirty || isFetching ||
      (data.ownerReview?.required && (!ownerEntityId || data.ownerReview.selectedEntityId !== ownerEntityId))) return;
    setSaving(true);
    setSaveError("");
    try {
      const response = await fetch(`/api/contract-notes/${noteId}/apply-holdings`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
         body: JSON.stringify({ reviewToken: data.reviewToken, ...(selections.length ? { selections } : {}),
           ...(ownerEntityId ? { ownerEntityId } : {}) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not apply holdings");
      setApplied(true);
      // Consolidated queries can use cached source rows: refresh sources first.
      await client.invalidateQueries({ predicate: query =>
        ["holdings", "portfolio-snapshots", "equity-line-holdings"].includes(String(query.queryKey[0])) });
      await client.invalidateQueries({ predicate: query => query.queryKey[0] !== "contract-note-holdings-review" });
      window.dispatchEvent(new CustomEvent("contract-note-holdings-applied", { detail: { portfolioIds: result.affectedPortfolioIds || [] } }));
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not confirm the result. Refresh this review before trying again.");
    } finally { setSaving(false); }
  }
  return <><Dialog open onOpenChange={open => { if (!open) requestClose(); }}>
    <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto"
      onInteractOutside={event => { if (saving || !done) event.preventDefault(); }}
      onEscapeKeyDown={event => { if (saving || !done) { event.preventDefault(); requestClose(); } }}>
      <DialogHeader>
        <DialogTitle>{done ? "Holding application" : "Step 2: Review and apply holding changes"}</DialogTitle>
        <DialogDescription>Apply this contract note once to current holdings. The original trades and closed-position history are retained; no extra trade cash flows are added.</DialogDescription>
      </DialogHeader>
      {!done && <p role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
        Step 1 saved the source evidence only. If this note supports transactions you already entered, review and link them below instead of applying the same purchase or sale again. Only genuinely new transactions should change holdings.
      </p>}
      {!done && <ContractNoteEvidenceLinks noteId={noteId} />}
      {isFetching && <p role="status">Checking current holdings…</p>}
      {error && <p role="alert" className="text-destructive">{error.message}</p>}
      {!done && data?.ownerReview?.required && <section className="space-y-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-3" aria-label="Review contract note owner">
        <div>
          <h3 className="font-semibold">Choose the owner for this note</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Original broker owner: <span className="font-medium text-foreground">{data.ownerReview.sourceNames.join(", ") || "Not supplied"}</span>
            {ownerEntityId && data.ownerReview.candidates.find(candidate => candidate.id === ownerEntityId) &&
              <> · Selected workspace owner: <span className="font-medium text-foreground">{data.ownerReview.candidates.find(candidate => candidate.id === ownerEntityId)?.name}</span></>}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Ordinary spelling, case, or punctuation differences do not need correction. Securities are matched by ISIN, even when display names differ. Choosing an owner only refreshes this review; it does not apply holdings, create an owner, or add financial flows.
          </p>
        </div>
        <label className="block text-sm font-medium" htmlFor="contract-note-owner">Workspace owner</label>
        <select id="contract-note-owner" data-testid="select-contract-note-owner"
          className="h-10 w-full rounded-md border bg-background px-2 text-sm" disabled={saving}
          value={ownerEntityId}
          onChange={event => {
            setOwnerEntityId(event.target.value);
            setSelections([]);
            setDrafts({});
            setSourceDirty(false);
            setSaveError("");
          }}>
          <option value="">Choose an existing owner</option>
          {[...data.ownerReview.candidates].sort((a, b) => Number(b.suggested) - Number(a.suggested) || a.name.localeCompare(b.name))
            .map(candidate => <option key={candidate.id} value={candidate.id}>
              {candidate.name}{candidate.suggested ? " · Suggested" : ""}
            </option>)}
        </select>
      </section>}
      {done && <p role="status" className="font-medium">{historyOnly
        ? "Supporting history confirmed. Current holdings and cash flows were not changed."
        : "This note has been applied to current holdings."}</p>}
      {!done && !!data?.sourceReviews?.length && <section className="space-y-3 rounded-md border p-3" aria-label="Link existing holdings">
        <h3 className="font-semibold">{data.sourceReviews.some(review => review.purchaseQuantity != null) ? "Review matching holdings" : "Link sales to existing holdings"}</h3>
        <p className="text-sm text-muted-foreground">Only holdings for this investor and security are offered. For an additional purchase, a destination is already selected: you can confirm below or choose another entry. Sales without an exact match need an explicit selection.</p>
        {data.sourceReviews.map(review => <div key={review.key} className="space-y-2">
          <label className="block text-sm font-medium" htmlFor={`source-${review.key}`}>{review.name} · {review.purchaseQuantity != null ? `${number(review.purchaseQuantity)} units purchased` : `${number(review.soldQuantity)} units sold`}</label>
          <select id={`source-${review.key}`} aria-label={`Existing holding for ${review.name}`}
            className="h-10 w-full rounded-md border bg-background px-2 text-sm" disabled={saving}
            value={drafts[review.key]?.holdingId ?? review.selectedHoldingId ?? ""}
            onChange={event => {
              const candidate = review.candidates.find(candidate => candidate.holdingId === event.target.value);
              setDrafts(previous => ({ ...previous, [review.key]: { holdingId: event.target.value,
                family: candidate?.family || "equity_holding", remaining: "", valueOnly: !!candidate?.valueOnly } }));
              setSourceDirty(true); setSaveError("");
            }}>
            {review.purchaseQuantity == null && <option value="">Choose the existing holding</option>}
            {review.candidates.map(candidate => <option key={candidate.holdingId} value={candidate.holdingId}>
              {candidate.location} — {candidate.name} · {candidate.valueOnly ? "Value-only entry" : `${number(candidate.quantity)} units`}
            </option>)}
          </select>
          {!review.candidates.length && <p className="text-sm text-destructive">No eligible source found. Correct the existing holding’s owner or identifiers before applying; do not add a duplicate holding.</p>}
          {drafts[review.key]?.valueOnly && <label className="block text-sm">
            Remaining units after this sale
            <input aria-label={`Remaining units for ${review.name}`} inputMode="decimal" disabled={saving}
              className="mt-1 h-10 w-full rounded-md border bg-background px-2"
              value={drafts[review.key].remaining} placeholder="Enter the confirmed remaining balance"
              onChange={event => {
                setDrafts(previous => ({ ...previous, [review.key]: { ...previous[review.key], remaining: event.target.value } }));
                setSourceDirty(true); setSaveError("");
              }} />
            <span className="block text-xs text-muted-foreground">The original units were not stored. Before-sale units will be derived as units sold + remaining units. Existing cost and value will be prorated, not treated as a fresh market quote.</span>
          </label>}
        </div>)}
        <Button variant="outline" disabled={saving || isFetching} onClick={reviewSources}>Update holding preview</Button>
        {sourceDirty && <p className="text-sm font-medium">Update the preview to review these choices before confirming.</p>}
      </section>}
      {!!data?.issues.length && <ul role="alert" className="list-disc pl-5 text-sm text-destructive">{data.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
      {!!data?.changes.length && <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="border-b text-left"><th className="p-2">Security / owner</th><th className="p-2">Current units</th><th className="p-2">Change</th><th className="p-2">After units</th><th className="p-2">Cost before → after</th></tr></thead>
        <tbody>{data.changes.map(change => <tr key={change.key} className="border-b">
          <td className="p-2"><p className="font-medium">{change.name}</p><p className="text-xs text-muted-foreground">{change.entityName || "Unassigned"} · {change.isin} · {change.action}</p>
            {change.location && <p className="text-xs text-muted-foreground">{change.location}</p>}
            {change.valuationNotice && <p className="text-xs text-amber-700">{change.valuationNotice}</p>}
            {change.matchingNotice && <p role="status" className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm">{change.matchingNotice}</p>}
          </td>
          <td className="p-2 tabular-nums">{number(change.beforeQuantity)}</td>
          <td className="p-2 tabular-nums">{change.quantityChange > 0 ? "+" : ""}{number(change.quantityChange)}</td>
          <td className="p-2 tabular-nums font-medium">{number(change.afterQuantity)}{change.afterQuantity === 0 && <span className="block text-xs">{change.evidenceOnly ? "Already exited · unchanged" : "Full exit"}</span>}
            {isLiquidBeesResidual({ ...change, quantity: change.afterQuantity }) && <span className="block text-xs">Residual holding · fractional units</span>}
          </td>
          <td className="p-2 tabular-nums">{change.currency} {number(change.beforeCost)} → {number(change.afterCost)}</td>
        </tr>)}</tbody>
      </table></div>}
      {!done && <p className="text-sm text-muted-foreground">{historyOnly
        ? "These transactions are already included in approved exited history. Confirmation records your review only; it does not create a new position or another cash flow."
        : "Confirm only if these transactions have not already been included in your current holdings. Applying updates units and cost. Reversing an applied note is blocked to protect holdings and audit history."}</p>}
      {saveError && <p role="alert" className="text-destructive">{saveError} Refresh the review before retrying.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={saving} onClick={requestClose}>{done ? "Done" : "Close without applying"}</Button>
        {!done && <Button variant="outline" disabled={saving || isFetching} onClick={async () => { setSaveError(""); await refetch(); }}>Refresh review</Button>}
        {!done && <Button data-testid="button-confirm-holding-application" disabled={saving || isFetching || sourceDirty || !!error || !!saveError || data?.status !== "ready" || !data.reviewToken || !!(data.ownerReview?.required && (!ownerEntityId || data.ownerReview.selectedEntityId !== ownerEntityId))} onClick={apply}>{saving ? "Saving…" : historyOnly ? "Confirm history only" : "Confirm and apply holdings"}</Button>}
      </div>
    </DialogContent>
  </Dialog>
    <ConfirmDialog open={confirmLeave} onOpenChange={setConfirmLeave}
      title="Leave holdings unchanged?"
      description="The trades are saved, but the holding update is not complete. Closing keeps the current units unchanged. You can resume from Recent imports → Review holding changes; do not import the same note again."
      confirmLabel="Leave without applying" cancelLabel="Continue review" variant="default"
      onConfirm={onClose} />
  </>;
}