import { useEffect, useState } from "react";
import { AlertTriangle, Check, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Owner = { id: string; name: string };
type HoldingOption = {
  id: string;
  name: string;
  entityName?: string | null;
  currentValue?: number | null;
  purchaseValue?: number | null;
  purchaseDate?: string | null;
};
type PreviewRow = {
  id: string;
  name: string;
  fromOwner: string | null;
  toOwner: string;
  expectedVersion: string;
  currentValue: number | null;
  purchaseValue: number | null;
  purchaseDate: string | null;
};
type PreviewResult = {
  targetOwner: Owner;
  rows: PreviewRow[];
  message: string;
};

const endpoint = "/api/iifl-investments/ownership-corrections";
const money = (value: number | null) => value == null
  ? "—"
  : `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function readResponse<T>(response: Response): Promise<T> {
  let body: any = {};
  try { body = await response.json(); } catch { /* An empty server response is reported below. */ }
  if (!response.ok) {
    const error = new Error(body.message || `Request failed (${response.status})`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return body as T;
}

export function IiflOwnershipCorrectionDialog({
  open, onOpenChange, holdings, owners, ownersLoading, ownersError, onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  holdings: HoldingOption[];
  owners: Owner[];
  ownersLoading: boolean;
  ownersError: boolean;
  onDone: () => Promise<void>;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetEntityId, setTargetEntityId] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState(false);

  const invalidateReview = () => {
    setPreview(null);
    setConfirmed(false);
    setError("");
    setApplied(false);
  };

  useEffect(() => {
    if (open) return;
    setSelectedIds([]);
    setTargetEntityId("");
    setReason("");
    setPreview(null);
    setConfirmed(false);
    setBusy(null);
    setError("");
    setApplied(false);
  }, [open]);

  const updateSelected = (id: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = checked ? [...current, id] : current.filter((selected) => selected !== id);
      return next.slice(0, 100);
    });
    invalidateReview();
  };

  const requestPreview = async () => {
    if (!selectedIds.length || selectedIds.length > 100 || !targetEntityId || !reason.trim() || busy) return;
    setBusy("preview");
    setError("");
    setPreview(null);
    setConfirmed(false);
    try {
      const result = await readResponse<PreviewResult>(await fetch(`${endpoint}/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ holdingIds: selectedIds, targetEntityId, reason: reason.trim() }),
      }));
      setPreview(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not prepare the ownership review.");
    } finally {
      setBusy(null);
    }
  };

  const applyReviewed = async () => {
    if (!preview || !confirmed || busy || applied) return;
    setBusy("apply");
    setError("");
    const expectedVersions = Object.fromEntries(preview.rows.map((row) => [row.id, row.expectedVersion]));
    try {
      await readResponse<{ updated: number; holdingIds: string[] }>(await fetch(`${endpoint}/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          holdingIds: preview.rows.map((row) => row.id),
          targetEntityId,
          reason: reason.trim(),
          expectedVersions,
        }),
      }));
      setApplied(true);
      await onDone();
      onOpenChange(false);
    } catch (err) {
      setPreview(null);
      setConfirmed(false);
      const status = (err as Error & { status?: number }).status;
      setError(status === 409
        ? "These holdings changed since the review was prepared. Your selections and reason are saved; prepare a fresh review before applying."
        : err instanceof TypeError
          ? "The result of this request could not be confirmed. No automatic retry was made. Check the holdings, then prepare a fresh review before any further action."
          : err instanceof Error ? err.message : "Could not apply this correction. Your selections and reason are saved.");
    } finally {
      setBusy(null);
    }
  };

  const canPreview = selectedIds.length >= 1 && selectedIds.length <= 100
    && !!targetEntityId && !!reason.trim() && !busy && !ownersLoading && !ownersError;
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto" data-testid="dialog-iifl-ownership-correction">
      <DialogHeader>
        <DialogTitle>Correct IIFL ownership</DialogTitle>
        <DialogDescription>
          Prepare an owner-only correction for selected holdings. This changes ownership only; holding values and dates remain unchanged.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-5">
        {ownersError && <div role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
          Workspace owners could not be loaded. Close and reopen to retry.
        </div>}
        {ownersLoading && <div className="h-10 animate-pulse rounded-md bg-muted" aria-label="Loading workspace owners" />}
        {!ownersLoading && !ownersError && owners.length === 0 && <div className="rounded-md border p-3 text-sm text-muted-foreground">
          No workspace owners are available for this correction.
        </div>}

        <fieldset disabled={!!busy || applied} className="space-y-4 disabled:opacity-90">
          <legend className="text-sm font-semibold">1. Choose holdings ({selectedIds.length}/100)</legend>
          <div className="max-h-60 space-y-2 overflow-y-auto rounded-md border p-2">
            {holdings.map((holding) => {
              const checked = selectedIds.includes(holding.id);
              const unavailable = !checked && selectedIds.length >= 100;
              return <label key={holding.id} className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 hover:bg-muted/60">
                <input
                  type="checkbox"
                  className="mt-1 size-4 accent-primary"
                  checked={checked}
                  disabled={unavailable}
                  onChange={(event) => updateSelected(holding.id, event.target.checked)}
                  data-testid={`checkbox-iifl-correction-${holding.id}`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{holding.name}</span>
                  <span className="mt-0.5 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                    <span>Current owner: {holding.entityName || "Unassigned"}</span>
                    <span>Current value: {money(holding.currentValue ?? null)}</span>
                    <span>Purchase date: {holding.purchaseDate || "—"}</span>
                  </span>
                </span>
              </label>;
            })}
            {!holdings.length && <p className="p-3 text-sm text-muted-foreground">No IIFL holdings are available in the current view.</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="iifl-correction-owner">Canonical workspace owner</Label>
              <Select value={targetEntityId} onValueChange={(value) => { setTargetEntityId(value); invalidateReview(); }} disabled={!owners.length}>
                <SelectTrigger id="iifl-correction-owner" data-testid="select-iifl-correction-owner">
                  <SelectValue placeholder="Choose an owner" />
                </SelectTrigger>
                <SelectContent>{owners.map((owner) => <SelectItem key={owner.id} value={owner.id}>{owner.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="iifl-correction-reason">Reason for correction</Label>
              <Input id="iifl-correction-reason" value={reason} maxLength={500}
                onChange={(event) => { setReason(event.target.value); invalidateReview(); }}
                placeholder="Explain why these ownership records need correction"
                data-testid="input-iifl-correction-reason" />
            </div>
          </div>
        </fieldset>

        {preview && <section className="space-y-3 rounded-lg border border-primary/30 bg-primary/[0.035] p-3 sm:p-4" aria-labelledby="iifl-correction-review-title">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" />
            <div>
              <h3 id="iifl-correction-review-title" className="font-semibold">2. Review the complete batch</h3>
              <p className="text-sm text-muted-foreground">{preview.message}</p>
              <p className="mt-1 text-sm">Destination owner: <strong>{preview.targetOwner.name}</strong></p>
            </div>
          </div>
          <div className="space-y-2">
            {preview.rows.map((row) => <article key={row.id} className="rounded-md border bg-background p-3" data-testid={`review-iifl-correction-${row.id}`}>
              <h4 className="font-medium">{row.name}</h4>
              <div className="mt-1 grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
                <p>Owner: {row.fromOwner || "Unassigned"} <span aria-hidden="true">→</span> {row.toOwner}</p>
                <p>Purchase date: {row.purchaseDate || "—"}</p>
                <p>Invested: {money(row.purchaseValue)}</p>
                <p>Current value: {money(row.currentValue)}</p>
              </div>
            </article>)}
          </div>
          <div className="rounded-md border border-amber-600/30 bg-amber-50/70 p-3 text-sm text-amber-950">
            <p className="font-semibold">Current values WILL NOT change.</p>
            <p>Purchase values and dates are also preserved. This reviewed batch changes ownership only.</p>
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)} data-testid="checkbox-iifl-correction-confirm" />
            <span>I reviewed every holding and approve moving them to {preview.targetOwner.name}.</span>
          </label>
        </section>}

        {error && <div role="alert" className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" data-testid="alert-iifl-correction-error">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /><span>{error}</span>
        </div>}

        <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-between">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={!!busy} data-testid="button-cancel-iifl-correction">Cancel</Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button type="button" variant="outline" onClick={requestPreview} disabled={!canPreview} data-testid="button-preview-iifl-correction">
              {busy === "preview" && <Loader2 className="mr-2 size-4 animate-spin" />}
              {preview ? "Refresh review" : "Prepare review"}
            </Button>
            {preview && <Button type="button" onClick={applyReviewed} disabled={!confirmed || !!busy || applied} data-testid="button-apply-iifl-correction">
              {busy === "apply" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Check className="mr-2 size-4" />}
              Apply reviewed correction
            </Button>}
          </div>
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}