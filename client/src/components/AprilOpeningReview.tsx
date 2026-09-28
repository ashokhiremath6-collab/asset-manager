import { useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrency } from "@/lib/utils";
import { formatAssetDate } from "../../../shared/asset-date";

export type AprilOpening = {
  effectiveDate: string;
  sourceDate: string;
  source: string;
  estimated: true;
  currency: "INR";
  total: number;
  classes: Array<{ name: string; amount: number }>;
  lrsDetail: Array<{ name: string; amount: number }>;
};

export function AprilOpeningReview({ opening, onSaved }: { opening: AprilOpening | null; onSaved: () => void }) {
  const [review, setReview] = useState<{ basis: AprilOpening; receipt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selected = review?.basis ?? opening;
  const upload = async (file?: File) => {
    setReview(null);
    setError("");
    setNotice("");
    if (!file) return;
    setBusy(true);
    try { setReview(await api.previewAprilOpening(file)); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!review) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.confirmAprilOpening(review.receipt);
      setReview(null);
      setNotice(result.alreadyImported ? "This workbook was already imported." : "Reviewed opening saved.");
      onSaved();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <section className="mx-5 my-4 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 text-sm" data-testid="april-opening-basis">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="font-semibold">April working opening · consolidated INR</p>
        <p className="text-xs text-muted-foreground">Estimated 1 Apr 2026 opening carried back from the 6 Apr wealth register. Not an exact 1 Apr valuation.</p>
      </div>
      <label className="text-xs">Review opening workbook (.xlsx)
        <Input aria-label="Review opening workbook" className="mt-1 max-w-64 bg-background" type="file" accept=".xlsx" disabled={busy}
          onChange={e => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
    </div>
    {selected ? <div className="mt-3">
      <p className="font-semibold" data-private>{formatCurrency(selected.total, "INR")} <span className="text-xs font-normal text-muted-foreground">estimated opening · effective {formatAssetDate(selected.effectiveDate)} · source {formatAssetDate(selected.sourceDate)}</span></p>
      <p className="text-xs text-muted-foreground">{selected.source}. Source classes are not mapped to finer Bridge classes. The LRS detail is included in LRS, not added again.</p>
      <div className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2 xl:grid-cols-4">
        {selected.classes.map(row => <div key={row.name} className="flex justify-between gap-2 text-xs"><span>{row.name}</span><span data-private className="font-mono">{formatCurrency(row.amount, "INR")}</span></div>)}
      </div>
      <details className="mt-2 text-xs text-muted-foreground"><summary className="cursor-pointer">LRS detail (non-additive)</summary>
        {selected.lrsDetail.map(row => <div key={row.name} className="flex max-w-sm justify-between gap-3 py-0.5"><span>{row.name}</span><span data-private>{formatCurrency(row.amount, "INR")}</span></div>)}
      </details>
      {review && <div className="mt-3 flex items-center gap-3"><Button size="sm" disabled={busy} onClick={() => void confirm()}>Confirm reviewed import</Button><Button size="sm" variant="ghost" onClick={() => setReview(null)}>Cancel</Button><span className="text-xs">Nothing is saved until confirmed.</span></div>}
    </div> : <p className="mt-3 text-xs text-muted-foreground">No reviewed April opening has been imported for this workspace. Select the approved workbook to review its reconciled source amounts before saving.</p>}
    <p className="mt-3 text-xs text-amber-800 dark:text-amber-300">Shown separately from dated Bridge rows. No 1–6 Apr flows or price changes have been reversed. A full to-date net-worth change is unavailable until a compatible, complete closing valuation and movements are established.</p>
    {busy && <p className="mt-2 text-xs">Reviewing…</p>}
    {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    {notice && <p role="status" className="mt-2 text-xs">{notice}</p>}
  </section>;
}