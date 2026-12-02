import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";

type Candidate = {
  holdingId: string; name: string; owner: string; entityId: string | null; folio: string | null;
  isin: string | null; units: number | null; portfolioName: string; snapshotDate: string | null; purchaseValue?: number | null;
};
type Row = {
  sheet: string; row: number; date: string; action: string; units: number;
  nav: number; amount: number; description: string;
  status?: "NEW" | "MATCHED" | "CONFLICT"; reason?: string;
};
type Review = {
  scheme: string; nonFinancial: number; candidates: Candidate[]; candidate?: Candidate;
  linkCandidates?: (Candidate & { id: string; receipt: string; portfolioId: string;
    accountId: string | null; quantity: number | null })[];
  rows: Row[]; expectedUnits?: number; balanced?: boolean; earlierTransactions?: number; extraTransactions?: number;
  applyCount?: number; projectedUnits?: number | null; projectedCost?: number | null; receipt?: string; coverageNote?: string | null;
  gapUnits?: number | null; opening?: { id?: string; date: string; units: number; reference: string } | null;
  openingRecords?: { id: string; date: string; units: number; reference: string }[];
};

export function FundHistoryImport({ file, onClose }: { file: File | null; onClose: () => void }) {
  const [holdingId, setHoldingId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [openingMode, setOpeningMode] = useState("");
  const [openingRecordId, setOpeningRecordId] = useState("");
  const [openingDate, setOpeningDate] = useState("");
  const [openingUnits, setOpeningUnits] = useState("");
  const [openingReference, setOpeningReference] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkSourceId, setLinkSourceId] = useState("");
  const [linkVerified, setLinkVerified] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  useEffect(() => { setHoldingId(""); setOwnerId(""); setOpeningMode(""); setOpeningRecordId("");
    setOpeningDate(""); setOpeningUnits(""); setOpeningReference(""); setReview(null); setVerified(false); setError(""); }, [file]);
  const opening = openingMode === "saved" && openingRecordId && ownerId
    ? { mode: "saved", recordId: openingRecordId, ownerId: ownerId === "unassigned" ? null : ownerId }
    : openingMode === "new" && ownerId
      ? { mode: "new", date: openingDate, units: Number(openingUnits), reference: openingReference,
        ownerId: ownerId === "unassigned" ? null : ownerId } : null;
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    setLoading(true); setError(""); setVerified(false);
    const body = new FormData();
    body.append("file", file);
    if (holdingId) body.append("holdingId", holdingId);
    if (opening) body.append("opening", JSON.stringify(opening));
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
  }, [file, holdingId, ownerId, openingMode, openingRecordId, openingDate, openingUnits, openingReference, refreshKey]);

  const save = async () => {
    if (!file || !review?.receipt) return;
    setSaving(true); setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("holdingId", holdingId);
      body.append("receipt", review.receipt);
      body.append("verified", String(verified));
      if (opening) body.append("opening", JSON.stringify(opening));
      const response = await fetch("/api/fund-history/confirm", { method: "POST", body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "The import failed. Nothing was saved.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["sip-schedules"] }),
      ]);
      toast({ title: "Fund history imported",
        description: `${result.saved} new transactions recorded (${result.applied} later transactions applied to units); ${result.matched} already saved and not duplicated.` });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The import failed. Nothing was saved.");
    } finally { setSaving(false); }
  };

  const link = async () => {
    const source = review?.linkCandidates?.find(c => c.id === linkSourceId);
    if (!source || !holdingId || !linkVerified) return;
    setLinking(true); setError("");
    try {
      const response = await fetch("/api/fund-history/link", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceHoldingId: source.id, targetHoldingId: holdingId,
          receipt: source.receipt, verified: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "The link was not saved.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] }),
      ]);
      setLinkSourceId(""); setLinkVerified(false);
      // Refresh the same selected file and holding against the linked ledger;
      // the previous confirmation receipt can no longer be used.
      setReview(null); setVerified(false); setRefreshKey(value => value + 1);
      toast({ title: "Fund histories linked", description: "Earlier transactions remain saved under their original source evidence." });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The link was not saved.");
    } finally { setLinking(false); }
  };

  const rows = review?.rows || [];
  const conflicts = rows.filter(row => row.status === "CONFLICT").length;
  const newCount = rows.filter(row => row.status === "NEW").length;
  const matched = rows.filter(row => row.status === "MATCHED").length;
  const disabled = loading || saving || linking || !!error || !verified || !review?.receipt || !review.balanced || conflicts > 0 ||
    (!!openingMode && !ownerId);

  return <Dialog open={!!file} onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>Review mutual-fund transaction history</DialogTitle>
        <DialogDescription>
          Import one scheme from an Excel .xlsx sheet with Scheme Name, Transaction Description, Date, NAV, Units and Amount columns.
          Earlier manual transactions on the selected holding stay in its history. Match saved entries without duplicates. Transactions covered by the holdings statement become history only;
          Later purchases and redemptions change units only when the statement balance proves they have not yet been applied.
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
          <select className="w-full rounded border bg-background p-2" value={holdingId} disabled={loading || saving || linking}
             onChange={e => { setHoldingId(e.target.value); setOwnerId(""); setOpeningMode(""); setOpeningRecordId(""); setLinkSourceId(""); setLinkVerified(false); }}>
            <option value="">Choose the fund and owner</option>
            {review.candidates.map(c => <option key={c.holdingId} value={c.holdingId}>
              {c.owner} — {c.name} — {c.portfolioName} — Folio {c.folio || "not recorded"} — {c.units ?? "?"} units
            </option>)}
          </select>
        </label>
        {review.candidate && <>
          <label className="block space-y-1 text-sm">
            <span>Confirm the owner of the selected holding</span>
            <select className="w-full rounded border bg-background p-2" value={ownerId} disabled={loading || saving}
              onChange={e => setOwnerId(e.target.value)}>
              <option value="">Choose owner</option>
              <option value={review.candidate.entityId || "unassigned"}>{review.candidate.owner}</option>
            </select>
          </label>
          <label className="block space-y-1 text-sm">
            <span>Dated opening-unit evidence (optional if file reconciles from zero)</span>
            <select className="w-full rounded border bg-background p-2" value={openingMode}
              disabled={loading || saving} onChange={e => { setOpeningMode(e.target.value); setOpeningRecordId(""); }}>
              <option value="">No opening record</option>
              {!!review.openingRecords?.length && <option value="saved">Use previously reviewed opening record</option>}
              <option value="new">Enter units from a dated fund statement</option>
            </select>
          </label>
          {openingMode === "saved" && <label className="block space-y-1 text-sm">
            <span>Saved opening record</span>
            <select className="w-full rounded border bg-background p-2" value={openingRecordId}
              disabled={loading || saving} onChange={e => setOpeningRecordId(e.target.value)}>
              <option value="">Choose evidence</option>
              {review.openingRecords?.map(record => <option key={record.id} value={record.id}>
                {record.date} · {record.units} units · {record.reference}
              </option>)}
            </select>
          </label>}
          {openingMode === "new" && <div className="rounded border p-3 space-y-2 text-sm">
            <p>Copy the units as of a date before the first transaction. Cite the issuing fund statement and its folio or document reference. This is not a purchase or cash-flow entry.</p>
            <label className="block">Statement balance date <input className="w-full rounded border bg-background p-2" type="date"
              value={openingDate} disabled={saving} onChange={e => setOpeningDate(e.target.value)} /></label>
            <label className="block">Opening units <input className="w-full rounded border bg-background p-2" type="number" min="0" step="any"
              value={openingUnits} disabled={saving} onChange={e => setOpeningUnits(e.target.value)} /></label>
            <label className="block">Issuer and statement / folio reference <input className="w-full rounded border bg-background p-2"
              value={openingReference} maxLength={300} disabled={saving} onChange={e => setOpeningReference(e.target.value)} /></label>
          </div>}
        </>}
        {review.candidate && <div className="rounded border p-3 text-sm">
          <p>Selected: {review.candidate.owner} · {review.candidate.name}</p>
          <p>ISIN {review.candidate.isin || "not recorded"} · Folio {review.candidate.folio || "not recorded"}</p>
          {!!review.earlierTransactions && <p>{review.earlierTransactions} previously saved transaction{review.earlierTransactions === 1 ? "" : "s"} before this spreadsheet are included in the unit balance, without being imported again.</p>}
          {review.opening && <p>Opening evidence: {review.opening.units} units on {review.opening.date} · {review.opening.reference} (reviewed for {review.candidate.owner}; no purchase inferred)</p>}
          <p>Opening + statement net units: {review.expectedUnits?.toLocaleString("en-IN", { maximumFractionDigits: 4 })}
            {" · "}Current holding: {review.candidate.units?.toLocaleString("en-IN", { maximumFractionDigits: 4 }) ?? "unknown"}</p>
          {review.gapUnits != null && <p>Difference to current holding: {review.gapUnits.toLocaleString("en-IN", { maximumFractionDigits: 4 })} units</p>}
          {!!review.applyCount && <p className="font-medium">
            {review.applyCount} post-{review.candidate.snapshotDate} transaction lines will update this holding to approximately
            {" "}{review.projectedUnits?.toLocaleString("en-IN", { maximumFractionDigits: 4 })} units. Earlier entries will not change it.
          </p>}
          {!!review.applyCount && <p className="text-xs">
            Units: {review.candidate.units?.toLocaleString("en-IN", { maximumFractionDigits: 4 })} → {review.projectedUnits?.toLocaleString("en-IN", { maximumFractionDigits: 4 })}.
            {" "}Purchase cost: {review.candidate.purchaseValue == null ? "Unavailable" : `₹${review.candidate.purchaseValue.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`} → {review.projectedCost == null ? "Unavailable" : `₹${review.projectedCost.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`}.
            {" "}Original statement evidence is retained; these transactions do not establish a newer valuation date.
          </p>}
          {!review.balanced && <p className="text-destructive">
            {review.openingRecords?.length && !review.opening
              ? "This holding has saved opening evidence. Select and review it before importing more history."
              : "The units do not reconcile. This file may be incomplete, the selected holding may be wrong, or other transactions may be missing. Nothing can be imported until reviewed."}
          </p>}
          {!!review.extraTransactions && <p className="text-destructive">
            {review.extraTransactions} saved transactions on or after this file begins are not in it. Resolve them before importing.
          </p>}
        </div>}
        {!!review.linkCandidates?.length && review.candidate && <div className="rounded border p-3 space-y-2 text-sm">
          <p className="font-medium">Earlier manual history in another fund holding</p>
          <p>Only positions with the same owner, exact ISIN and folio and a reconciled combined unit balance appear here. Linking retains both sets of saved transactions and source evidence; the manual holding will no longer count as a second current position.</p>
          <label className="block space-y-1">
            <span>Manual-history holding to link</span>
            <select className="w-full rounded border bg-background p-2" value={linkSourceId}
              disabled={linking || loading || saving} onChange={e => { setLinkSourceId(e.target.value); setLinkVerified(false); }}>
              <option value="">Choose manual history</option>
              {review.linkCandidates.map(c => <option key={c.id} value={c.id}>
                {c.name} · {c.portfolioName || "Manual portfolio"} · ISIN {c.isin} · Folio {c.accountId} · {c.quantity} units
              </option>)}
            </select>
          </label>
          {linkSourceId && <label className="flex gap-2 items-start">
            <input type="checkbox" checked={linkVerified} disabled={linking}
              onChange={e => setLinkVerified(e.target.checked)} />
            I checked both holdings’ owner, ISIN, folio and combined transaction balance. Link their histories without adding a purchase or changing the CAS units.
          </label>}
          <Button variant="outline" disabled={!linkSourceId || !linkVerified || linking || loading || saving}
            onClick={link}>{linking ? "Linking…" : "Confirm history link"}</Button>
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
           I verified the scheme and selected owner, the dated opening statement and its reference if entered, and which transactions affect the current units. Earlier purchases remain unknown.
        </label>}
      </>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
        <Button disabled={disabled} onClick={save}>{saving ? "Recording…" : `Import ${newCount} missing entries`}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}