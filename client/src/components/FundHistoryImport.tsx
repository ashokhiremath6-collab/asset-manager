import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";

type Candidate = {
  holdingId: string; name: string; owner: string; folio: string | null;
  isin: string | null; units: number | null; portfolioName: string; snapshotDate: string | null;
};
type Row = {
  sheet: string; row: number; date: string; action: string; units: number;
  nav: number; amount: number; description: string;
  status?: "NEW" | "MATCHED" | "CONFLICT"; reason?: string;
};
type Review = {
  scheme: string; nonFinancial: number; candidates: Candidate[]; candidate?: Candidate;
  rows: Row[]; expectedUnits?: number; balanced?: boolean; extraTransactions?: number;
  applyCount?: number; projectedUnits?: number | null; receipt?: string; coverageNote?: string | null;
};

export function FundHistoryImport({ file, onClose }: { file: File | null; onClose: () => void }) {
  const [holdingId, setHoldingId] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  useEffect(() => { setHoldingId(""); setReview(null); setVerified(false); setError(""); }, [file]);
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    setLoading(true); setError(""); setVerified(false); setReview(null);
    const body = new FormData();
    body.append("file", file);
    if (holdingId) body.append("holdingId", holdingId);
    fetch("/api/fund-history/preview", { method: "POST", body, signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "The statement could not be reviewed.");
        return result as Review;
      })
      .then(result => setReview(result))
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [file, holdingId]);

  const save = async () => {
    if (!file || !review?.receipt) return;
    setSaving(true); setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("holdingId", holdingId);
      body.append("receipt", review.receipt);
      body.append("verified", String(verified));
      const response = await fetch("/api/fund-history/confirm", { method: "POST", body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "The import failed. Nothing was saved.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast({ title: "Fund history imported",
        description: `${result.saved} new transactions recorded (${result.applied} later redemptions applied to units); ${result.matched} already saved and not duplicated.` });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The import failed. Nothing was saved.");
    } finally { setSaving(false); }
  };

  const rows = review?.rows || [];
  const conflicts = rows.filter(row => row.status === "CONFLICT").length;
  const newCount = rows.filter(row => row.status === "NEW").length;
  const matched = rows.filter(row => row.status === "MATCHED").length;
  const disabled = loading || saving || !verified || !review?.receipt || !review.balanced || conflicts > 0;

  return <Dialog open={!!file} onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>Review mutual-fund transaction history</DialogTitle>
        <DialogDescription>
          Match saved entries without duplicates. Transactions covered by the holdings statement become history only;
          later redemptions change units only when the statement balance proves they have not yet been applied.
          The source fund for switch-ins is not changed or linked automatically.
        </DialogDescription>
      </DialogHeader>
      <p className="text-sm">{file?.name}</p>
      {loading && <p role="status" className="text-sm">Checking the statement and saved history…</p>}
      {error && <p role="alert" className="rounded border border-destructive p-3 text-sm text-destructive">{error}</p>}
      {review && <>
        <p className="text-sm font-medium">{review.scheme}</p>
        <p className="text-sm">{rows.length} financial lines · {review.nonFinancial} cancelled or zero-value rows excluded
          {holdingId && <> · {matched} already saved · {newCount} new · {conflicts} conflicts</>}
        </p>
        {review.coverageNote && <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">{review.coverageNote}</p>}
        <p className="text-xs text-muted-foreground">
          This file does not establish a verified folio or ISIN. Choose the correct fund and owner from your records; a name or filename is not proof of ownership.
        </p>
        <label className="block space-y-1 text-sm">
          <span>Current mutual-fund holding to attach this history to</span>
          <select className="w-full rounded border bg-background p-2" value={holdingId} disabled={loading || saving}
            onChange={e => setHoldingId(e.target.value)}>
            <option value="">Choose the fund and owner</option>
            {review.candidates.map(c => <option key={c.holdingId} value={c.holdingId}>
              {c.owner} — {c.name} — {c.portfolioName} — Folio {c.folio || "not recorded"} — {c.units ?? "?"} units
            </option>)}
          </select>
        </label>
        {review.candidate && <div className="rounded border p-3 text-sm">
          <p>Selected: {review.candidate.owner} · {review.candidate.name}</p>
          <p>ISIN {review.candidate.isin || "not recorded"} · Folio {review.candidate.folio || "not recorded"}</p>
          <p>Statement net units (from zero): {review.expectedUnits?.toLocaleString("en-IN", { maximumFractionDigits: 4 })}
            {" · "}Current holding: {review.candidate.units?.toLocaleString("en-IN", { maximumFractionDigits: 4 }) ?? "unknown"}</p>
          {!!review.applyCount && <p className="font-medium">
            {review.applyCount} post-{review.candidate.snapshotDate} redemption lines will reduce this holding to approximately
            {" "}{review.projectedUnits?.toLocaleString("en-IN", { maximumFractionDigits: 4 })} units. Earlier entries will not change it.
          </p>}
          {!review.balanced && <p className="text-destructive">
            The units do not reconcile. This file may be incomplete, the selected holding may be wrong, or other transactions may be missing. Nothing can be imported until reviewed.
          </p>}
          {!!review.extraTransactions && <p className="text-destructive">
            {review.extraTransactions} saved transactions for this holding are not in this file. Resolve them before importing a supposedly complete history.
          </p>}
        </div>}
        {conflicts > 0 && <p className="text-sm text-destructive">
          {conflicts} saved entries disagree with the statement or are ambiguous. Correct them before importing; no rows will be saved while conflicts remain.
        </p>}
        <div className="max-h-72 overflow-auto rounded border text-xs">
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-background"><tr className="border-b">
              <th className="p-2">Row</th><th className="p-2">Date</th><th className="p-2">Type</th>
              <th className="p-2 text-right">Units</th><th className="p-2 text-right">NAV</th>
              <th className="p-2 text-right">Amount (₹)</th><th className="p-2">Result</th>
            </tr></thead>
            <tbody>{rows.map(row => <tr key={`${row.sheet}-${row.row}`} className="border-b">
              <td className="p-2">{row.row}</td><td className="p-2 whitespace-nowrap">{row.date}</td>
              <td className="p-2">{row.action === "SWITCH_IN" ? "Switch in" : row.action === "SELL" ? "Redemption" : "Purchase"}</td>
              <td className="p-2 text-right">{row.units.toLocaleString("en-IN", { maximumFractionDigits: 4 })}</td>
              <td className="p-2 text-right">{row.nav}</td>
              <td className="p-2 text-right">{row.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
              <td className="p-2">{row.reason || (row.status === "MATCHED" ? "Already saved" : row.status === "NEW" ? "Add history" : "Choose holding")}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {review.candidate && <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={verified} disabled={saving || !review.balanced || !!conflicts}
            onChange={e => setVerified(e.target.checked)} />
          I verified the scheme and owner against the selected holding, and reviewed which transactions affect the current units.
        </label>}
      </>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
        <Button disabled={disabled} onClick={save}>{saving ? "Recording…" : `Import ${newCount} missing entries`}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}