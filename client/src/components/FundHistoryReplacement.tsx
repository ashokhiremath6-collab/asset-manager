import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

type Candidate = {
  holdingId: string;
  name: string;
  owner: string;
  folio: string | null;
  isin?: string | null;
  units: number | null;
  portfolioName: string;
};

type Row = {
  sheet: string;
  row: number;
  date: string;
  action: string;
  units: number;
  nav: number;
  amount: number;
  description: string;
};

type Review = {
  candidates: Candidate[];
  candidate?: Candidate | null;
  rows: Row[];
  oldCount: number;
  expectedUnits: number;
  currentUnits: number;
  excludedAfterCutoff: number;
  nonFinancial?: number;
  ready: boolean;
  receipt?: string;
  reason?: string;
};

function formatUnits(value: number | null | undefined) {
  return value == null
    ? "—"
    : Number(value).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}

function formatMoney(value: number) {
  return Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function FundHistoryReplacement({ file, onClose }: { file: File; onClose: () => void }) {
  const [holdingId, setHoldingId] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  useEffect(() => {
    const controller = new AbortController();
    const preview = async () => {
      setLoading(true);
      setError("");
      setReview(null);
      setVerified(false);
      const body = new FormData();
      body.append("file", file);
      if (holdingId) body.append("holdingId", holdingId);
      try {
        const response = await fetch("/api/fund-history/replace/preview", {
          method: "POST",
          body,
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "The replacement could not be reviewed.");
        setReview(result as Review);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "The replacement could not be reviewed.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void preview();
    return () => controller.abort();
  }, [file, holdingId, refreshKey]);

  const confirm = async () => {
    if (!review?.receipt || !holdingId || !verified || !review.ready) return;
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("holdingId", holdingId);
      body.append("receipt", review.receipt);
      body.append("verified", "true");
      const response = await fetch("/api/fund-history/replace/confirm", { method: "POST", body });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          setReview(null);
          setVerified(false);
        }
        throw new Error(result.message || "The review is stale or the replacement could not be saved.");
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] }),
        queryClient.invalidateQueries({ queryKey: ["trade-transactions"] }),
        queryClient.invalidateQueries({ queryKey: ["gains-summary"] }),
      ]);
      toast({
        title: "Kotak Flexi Cap history replaced",
        description: `${result.saved ?? review.rows.length} transactions recorded through 31 August 2026. Earlier rows remain audit-only; current units were not changed.`,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The replacement could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const candidates = review?.candidates || [];
  const candidate = review?.candidate;
  const rows = review?.rows || [];
  const excludedCount = review?.excludedAfterCutoff ?? 0;
  const canConfirm = !!candidate && !!review?.receipt && review.ready && verified && !loading && !saving && !error;

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="dialog-replace-kotak-flexi-history">
        <DialogHeader>
          <DialogTitle>Replace Kotak Flexi Cap transaction history</DialogTitle>
          <DialogDescription>
            Use this workbook as the authoritative history through 31 August 2026. Saved transactions are not reconciled against the workbook.
          </DialogDescription>
        </DialogHeader>

        <p className="text-sm font-medium">{file.name}</p>
        {loading && <p role="status" className="text-sm">Reviewing the workbook and selected fund…</p>}
        {error && (
          <div role="alert" className="rounded border border-destructive p-3 text-sm text-destructive">
            <p>{error}</p>
            <Button type="button" variant="outline" size="sm" className="mt-2" disabled={loading || saving}
              onClick={() => setRefreshKey(value => value + 1)}>
              Review again
            </Button>
          </div>
        )}

        {review && <>
          <label className="block space-y-1 text-sm">
            <span>Select the exact Kotak Flexi Cap holding and owner</span>
            <select
              className="w-full rounded border bg-background p-2"
              value={holdingId}
              disabled={loading || saving}
              onChange={event => {
                setVerified(false);
                setHoldingId(event.target.value);
              }}
              data-testid="select-kotak-flexi-replacement-holding"
            >
              <option value="">Choose fund, owner and folio</option>
              {candidates.map(item => (
                <option key={item.holdingId} value={item.holdingId}>
                  {item.owner} — {item.name} — {item.portfolioName} — Folio {item.folio || "not recorded"} — {formatUnits(item.units)} units
                </option>
              ))}
            </select>
          </label>

          {candidate && <>
            <div className="grid gap-3 rounded border p-3 text-sm sm:grid-cols-2">
              <p><span className="text-muted-foreground">Fund:</span> {candidate.name}</p>
              <p><span className="text-muted-foreground">Owner:</span> {candidate.owner}</p>
              <p><span className="text-muted-foreground">Portfolio:</span> {candidate.portfolioName}</p>
              <p><span className="text-muted-foreground">Folio:</span> {candidate.folio || "Not recorded"}</p>
              <p><span className="text-muted-foreground">ISIN:</span> {candidate.isin || "Not recorded"}</p>
              <p><span className="text-muted-foreground">Old active entries to retire:</span> {review.oldCount}</p>
              <p><span className="text-muted-foreground">Replacement transactions:</span> {rows.length}</p>
              <p><span className="text-muted-foreground">Cutoff:</span> 31 August 2026</p>
              <p><span className="text-muted-foreground">Net units in replacement history:</span> {formatUnits(review.expectedUnits)}</p>
              <p><span className="text-muted-foreground">Current holding units (unchanged):</span> {formatUnits(review.currentUnits)}</p>
            </div>

            <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <p>
                The {review.oldCount} older transaction{review.oldCount === 1 ? "" : "s"} will stop contributing to the active history.
                Their original records will remain as audit-only evidence; this replacement does not change the current holding units.
              </p>
              {excludedCount > 0 && (
                <p className="mt-1">
                  {excludedCount} transaction{excludedCount === 1 ? "" : "s"} after 31 August 2026 excluded from this replacement.
                </p>
              )}
              {!!review.nonFinancial && (
                <p className="mt-1">
                  {review.nonFinancial} cancelled or non-financial source line{review.nonFinancial === 1 ? "" : "s"} excluded from the active transaction history.
                </p>
              )}
            </div>
            {!review.ready && (
              <p role="status" className="rounded border border-destructive p-3 text-sm text-destructive">
                {review.reason || "This replacement is not ready to confirm. Refresh the review or resolve the stated issue; no entries have been changed."}
              </p>
            )}
          </>}

          {!!candidate && rows.length > 0 && (
            <div className="max-h-64 overflow-auto rounded border text-xs">
              <table className="w-full text-left">
                <thead className="sticky top-0 bg-background">
                  <tr className="border-b">
                    <th className="p-2">Row</th><th className="p-2">Date</th><th className="p-2">Type</th>
                    <th className="p-2 text-right">Units</th><th className="p-2 text-right">NAV</th>
                    <th className="p-2 text-right">Amount (₹)</th><th className="p-2">Description</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={`${row.sheet}-${row.row}`} className="border-b">
                      <td className="p-2">{row.row}</td>
                      <td className="p-2 whitespace-nowrap">{row.date}</td>
                      <td className="p-2">{row.action === "SELL" ? "Redemption" : row.action === "SWITCH_IN" ? "Switch in" : "Purchase"}</td>
                      <td className="p-2 text-right">{formatUnits(row.units)}</td>
                      <td className="p-2 text-right">{formatMoney(row.nav)}</td>
                      <td className="p-2 text-right">{formatMoney(row.amount)}</td>
                      <td className="p-2">{row.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {candidate && review.ready && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={verified} disabled={loading || saving}
                onChange={event => setVerified(event.target.checked)} data-testid="checkbox-confirm-kotak-flexi-replacement" />
              I verified the exact fund, owner, folio, replacement rows and cutoff. Retire the older active history while keeping its original evidence for audit; do not change current units.
            </label>
          )}
        </>}

        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button disabled={!canConfirm} onClick={confirm} data-testid="button-confirm-kotak-flexi-replacement">
            {saving ? "Replacing history…" : "Confirm history replacement"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}