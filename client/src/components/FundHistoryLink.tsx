import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

type Position = {
  id: string; name: string; owner: string; entityId: string | null;
  isin: string; accountId: string; quantity: number; snapshotDate: string;
};
type Candidate = Position & { receipt: string };
type Target = Position & { candidates: Candidate[] };

export function FundHistoryLink({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [verified, setVerified] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setTargets([]); setTargetId(""); setSourceId(""); setVerified(false); setError(""); setLoading(true);
    fetch("/api/fund-history/link/preview", { signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Could not review saved fund holdings.");
        setTargets(result.targets);
      })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open]);

  const target = targets.find(t => t.id === targetId);
  const source = target?.candidates.find(c => c.id === sourceId);
  const save = async () => {
    if (!source || !target || !verified) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/fund-history/link", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceHoldingId: source.id, targetHoldingId: target.id,
          receipt: source.receipt, verified: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "The link was not saved.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] }),
      ]);
      toast({ title: "Fund histories linked",
        description: "Earlier transactions and their source evidence remain saved. The manual holding no longer counts twice." });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The link was not saved.");
    } finally { setSaving(false); }
  };
  const label = (p: Position) =>
    `${p.owner} · ${p.name} · ${p.snapshotDate} · ISIN ${p.isin} · Folio ${p.accountId} · ${p.quantity} units`;

  return <Dialog open={open} onOpenChange={value => { if (!value && !saving) onClose(); }}>
    <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Link earlier manual fund history</DialogTitle>
        <DialogDescription>
          Review an earlier manual position and a newer CAS holding. Only the same owner, exact ISIN and folio
          with a reconciled combined unit balance are offered. Original transactions and statement evidence stay intact.
        </DialogDescription>
      </DialogHeader>
      {loading && <p role="status" className="text-sm">Checking saved holdings and units…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!loading && !error && !targets.length && <p className="text-sm">
        No safe links are available. Both holdings need a verified owner, ISIN, folio and matching combined units.
      </p>}
      {!!targets.length && <>
        <label className="block space-y-1 text-sm">
          <span>Current CAS holding</span>
          <select className="w-full rounded border bg-background p-2" value={targetId} disabled={saving}
            onChange={e => { setTargetId(e.target.value); setSourceId(""); setVerified(false); }}>
            <option value="">Choose CAS holding</option>
            {targets.map(t => <option key={t.id} value={t.id}>{label(t)}</option>)}
          </select>
        </label>
        {target && <label className="block space-y-1 text-sm">
          <span>Earlier manual-history holding</span>
          <select className="w-full rounded border bg-background p-2" value={sourceId} disabled={saving}
            onChange={e => { setSourceId(e.target.value); setVerified(false); }}>
            <option value="">Choose manual holding</option>
            {target.candidates.map(c => <option key={c.id} value={c.id}>{label(c)}</option>)}
          </select>
        </label>}
        {source && <div className="rounded border p-3 space-y-2 text-sm">
          <p>Manual: {label(source)}</p>
          <p>CAS: {label(target!)}</p>
          <p>The CAS holding supplies the current value; the manual position contributes only its dated history. No purchase or cash flow is created.</p>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={verified} disabled={saving}
              onChange={e => setVerified(e.target.checked)} />
            I verified the owner, ISIN, folio and unit balance on both positions and want to link their histories.
          </label>
        </div>}
      </>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
        <Button disabled={!source || !verified || saving || loading}
          onClick={save}>{saving ? "Linking…" : "Confirm history link"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}