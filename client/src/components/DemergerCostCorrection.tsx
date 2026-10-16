import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

type Position = { name: string; quantity: number; beforeCost: number; afterCost: number };
type Review = {
  expectedVersion: string; currency: string; originalCost: number; allocationPercent: number;
  retainedCost: number; carriedCost: number; fractionalCost: number;
  source: Position; target: Position & { avgCost: number };
};

export function DemergerCostCorrection({ holdingId, onSaved }: { holdingId: string; onSaved: () => void }) {
  const endpoint = `/api/holding-corrections/equity_holding/${holdingId}/demerger-cost`;
  const client = useQueryClient();
  const { toast } = useToast();
  const { data, error: loadError, refetch } = useQuery<Review | null>({
    queryKey: ["demerger-cost", holdingId],
    queryFn: async ({ signal }) => (await apiRequest("GET", endpoint, undefined,
      AbortSignal.any([signal, AbortSignal.timeout(15_000)]))).json(),
    retry: false,
  });
  const [open, setOpen] = useState(false);
  const [entry, setEntry] = useState("TOTAL");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const money = (n: number) => `${data?.currency || ""} ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  if (loadError) return <p className="text-xs text-destructive">Could not check linked demerger costs.
    <Button variant="link" size="sm" onClick={() => void refetch()}>Retry</Button></p>;
  if (!data) return null;
  const preview = async () => {
    setBusy(true); setError("");
    try {
      const n = Number(amount);
      if (!amount.trim() || !Number.isFinite(n) || n < 0) throw new Error("Enter a non-negative cost.");
      const purchaseValue = entry === "AVERAGE" ? n * data.target.quantity : n;
      const result = await (await apiRequest("GET", `${endpoint}?purchaseValue=${encodeURIComponent(purchaseValue)}`)).json();
      if (!result) throw new Error("The linked demerger is no longer available.");
      setReview(result); setRequestId(crypto.randomUUID());
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (!review) return;
    setBusy(true); setError("");
    try {
      await apiRequest("POST", endpoint, { requestId, expectedVersion: review.expectedVersion,
        purchaseValue: review.target.afterCost, reason: reason.trim() });
      await client.invalidateQueries();
      toast({ title: "Linked demerger costs corrected" });
      setOpen(false); onSaved();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return <div className="rounded-md border p-3 space-y-2">
    <p className="text-xs text-muted-foreground">These shares came from a demerger. Correct their cost together with the original shares, not as a new purchase.</p>
    <Button size="sm" variant="outline" onClick={() => {
      setAmount(String(data.target.beforeCost)); setEntry("TOTAL"); setReason(""); setReview(null); setError(""); setOpen(true);
    }}>Correct demerger purchase / average cost</Button>
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>Correct linked demerger cost</DialogTitle>
          <DialogDescription>{data.target.name}. Total original acquisition cost stays {money(data.originalCost)}.
            Shares, dates, market values and actual cash payments do not change.</DialogDescription></DialogHeader>
        {!review ? <div className="space-y-3">
          <label className="block text-sm">Enter cost as
            <select aria-label="Enter cost as" className="block w-full rounded-md border p-2 bg-background"
              value={entry} onChange={e => { setEntry(e.target.value); setAmount(""); }}>
              <option value="TOTAL">Total purchase value of current shares</option>
              <option value="AVERAGE">Average cost per current share</option>
            </select>
          </label>
          <p className="text-sm">Current shares: {data.target.quantity.toLocaleString("en-IN")} · Current purchase value: {money(data.target.beforeCost)}</p>
          <label className="block text-sm">Revised {entry === "AVERAGE" ? "average cost" : "purchase value"}
            <Input aria-label="Revised demerger cost" type="number" min="0" step="any" value={amount} onChange={e => setAmount(e.target.value)} />
          </label>
          <label className="block text-sm">Correction reason
            <Input aria-label="Demerger cost correction reason" value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} />
          </label>
          <Button disabled={busy || !reason.trim() || !amount.trim()} onClick={() => void preview()}>Review both costs</Button>
        </div> : <div className="space-y-3">
          {[review.source, review.target].map((p, i) => <div key={i} className="rounded border p-3 text-sm">
            <p className="font-medium">{p.name}</p>
            <p>{p.quantity.toLocaleString("en-IN")} current shares</p>
            <p>Purchase value: {money(p.beforeCost)} → {money(p.afterCost)}</p>
            <p>Revised average cost: {p.quantity > 0 ? money(p.afterCost / p.quantity) : "—"}</p>
          </div>)}
          <p className="text-sm">Revised allocation to new company: {review.allocationPercent.toFixed(6)}%</p>
          <p className="text-xs text-muted-foreground">At eligibility: original shares {money(review.retainedCost)} + allotted shares {money(review.carriedCost)}
            {review.fractionalCost > 0 ? ` + fractional entitlement ${money(review.fractionalCost)}` : ""} = {money(review.originalCost)}.
            Later trades are retained. This is an audited cost allocation correction, not a purchase or cash receipt.</p>
          <p className="text-sm">Reason: {reason}</p>
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setReview(null)}>Back</Button>
            <Button disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Confirm linked cost correction"}</Button>
          </div>
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  </div>;
}
