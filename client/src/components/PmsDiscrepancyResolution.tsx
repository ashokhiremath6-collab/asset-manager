import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function PmsDiscrepancyResolution({ portfolioId, inceptionDate, warnings = [], reason, flows, onEditFlow }: {
  portfolioId: string; inceptionDate?: string | null; warnings?: string[]; reason?: string | null;
  flows: Array<{ id: string; date: string; type: string; amount: number; entryKind?: string; supersedesId?: string | null }>;
  onEditFlow: (flow: any) => void;
}) {
  const cache = useQueryClient();
  const section = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saved, setSaved] = useState(false);
  const hasIssue = !!reason || warnings.length > 0;
  const superseded = new Set(flows.map(flow => flow.supersedesId).filter(Boolean));
  const opening = flows.filter(flow => !superseded.has(flow.id) && flow.entryKind !== "REVERSAL"
    && ["INVESTMENT", "CONTRIBUTION"].includes(flow.type) && flow.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  useEffect(() => {
    if (window.location.hash === "#resolve-discrepancy") {
      section.current?.scrollIntoView({ block: "start" });
      section.current?.focus({ preventScroll: true });
    }
  }, []);
  const mutation = useMutation({
    mutationFn: () => api.updatePortfolio(portfolioId, { purchaseDate: assetDateToIso(date) }),
    onSuccess: async () => {
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["/api/portfolios", portfolioId] }),
        cache.invalidateQueries({ queryKey: ["pms-real-irr", portfolioId] }),
        cache.invalidateQueries({ queryKey: ["pms-list"] }),
      ]);
      setOpen(false);
      setSaved(true);
    },
  });
  return <section ref={section} id="resolve-discrepancy" tabIndex={-1}
    className="rounded-md border p-4 space-y-3 scroll-mt-4" aria-label="Review and correct PMS discrepancies">
    <h3 className="font-semibold">{hasIssue ? "Review and correct discrepancy" : "Review saved dates and history"}</h3>
    {saved && <p role="status">Inception date saved. XIRR and discrepancy checks have been refreshed.</p>}
    {warnings.map(warning => <p key={warning} className="text-sm text-amber-700">{warning}</p>)}
    {reason && <p className="text-sm text-amber-700">{reason}</p>}
    <dl className="grid gap-2 text-sm sm:grid-cols-2">
      <div><dt className="text-muted-foreground">Saved portfolio inception</dt><dd>{formatAssetDate(inceptionDate)}</dd></div>
      <div><dt className="text-muted-foreground">First active contribution</dt><dd>{opening ? `${formatAssetDate(opening.date)} · ${opening.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "No active contribution recorded"}</dd></div>
    </dl>
    <ol className="list-decimal pl-5 text-sm space-y-1">
      <li>Check the original statement and bank transfer evidence. A funding date and an inception date can legitimately differ.</li>
      <li>Correct only the wrong record below. Do not change a correct date merely to make the warning disappear.</li>
      <li>Save the correction. The app recalculates and removes the warning only if the discrepancy is resolved.</li>
    </ol>
    <div className="flex flex-wrap gap-2">
      {opening && <Button size="sm" variant="outline" onClick={() => onEditFlow(opening)}>Correct opening transaction</Button>}
      <Button size="sm" variant="outline" onClick={() => {
        setDate(assetDateToIso(inceptionDate) || ""); setConfirmed(false); mutation.reset(); setOpen(true);
      }}>Correct inception date</Button>
      <a className="text-sm underline self-center" href="#pms-history-entry">Review missing transactions</a>
    </div>
    <p className="text-xs text-muted-foreground">Transaction corrections retain the original entry in audit history. Inception edits change portfolio metadata only. If history is missing, use “Reconstruct history” below; do not add an opening investment that already exists.</p>
    <Dialog open={open} onOpenChange={value => { if (!mutation.isPending) setOpen(value); }}>
      <DialogContent><DialogHeader><DialogTitle>Correct portfolio inception date</DialogTitle></DialogHeader>
        <p className="text-sm">Current saved date: {formatAssetDate(inceptionDate)}. This will not change any transaction date or statement.</p>
        <label className="text-sm space-y-2">Confirmed inception date
          <Input type="date" value={date} onChange={event => { setDate(event.target.value); setConfirmed(false); }} />
        </label>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I checked this date against the source evidence.</label>
        {mutation.error && <p role="alert" className="text-sm text-red-600">{mutation.error.message}</p>}
        <Button disabled={!confirmed || !assetDateToIso(date) || date === assetDateToIso(inceptionDate) || mutation.isPending}
          onClick={() => mutation.mutate()}>{mutation.isPending ? "Saving and recalculating…" : "Save inception correction"}</Button>
      </DialogContent>
    </Dialog>
  </section>;
}