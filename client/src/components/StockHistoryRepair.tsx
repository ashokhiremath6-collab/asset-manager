import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { usePrivacy } from "@/contexts/PrivacyContext";

/** Explicit review: matching amounts alone never authorizes a security link. */
export function StockHistoryRepair({ candidates = [] }: { candidates?: any[] }) {
  const client = useQueryClient();
  const { privacyMode } = usePrivacy();
  const [selected, setSelected] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!candidates.length && !selected) return null;
  async function confirm() {
    if (!selected || busy || error) return;
    setBusy(true);
    const { holding: h, transaction: t } = selected;
    try {
      const response = await fetch(`/api/portfolios/${encodeURIComponent(h.portfolioId)}/snapshots/${encodeURIComponent(h.snapshotId)}/holdings/${encodeURIComponent(h.id)}/history-reconstruction/confirm`, {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
        body: JSON.stringify({ inputCurrency: h.currency, expectedActiveTransactionIds: [],
          adoptTransactionId: t.id, confirmedExistingHistory: true,
          purchaseLinkReviewVersion: selected.reviewVersion,
          transactions: [{ sourceId: t.id, action: t.action, quantity: t.quantity, price: t.price,
            amount: t.amount, tradeDate: t.tradeDate, notes: "Explicitly reviewed link to an existing saved purchase; current holdings unchanged." }] }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not link this history.");
      await client.invalidateQueries();
      setSelected(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Save result is uncertain. Refresh before retrying."); }
    finally { setBusy(false); }
  }
  return <section className="space-y-3 rounded-lg border border-amber-300 p-4" data-testid="stock-history-repair">
    <h2 className="font-semibold">Saved purchase history needs a link</h2>
    <p className="text-sm text-muted-foreground">These unlinked purchases match the current owner, purchase date, quantity and cost. Confirm the security identity before linking. No new purchase or change to current shares is needed.</p>
    {candidates.map(c => <div key={c.transaction.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
      <div><strong>{c.holding.name}</strong> · {c.holding.entityName}<br />Saved as {c.transaction.name} · {c.transaction.tradeDate}</div>
      <Button variant="outline" onClick={() => { setSelected(c); setError(""); }}>Review saved purchase link</Button>
    </div>)}
    <Dialog open={!!selected} onOpenChange={open => { if (!open && !busy) setSelected(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Confirm the same investment</DialogTitle><DialogDescription>Names can differ, but equal amounts alone do not prove identity. Confirm only if this is the same security and acquisition.</DialogDescription></DialogHeader>
        {selected && <div className="space-y-2 text-sm">
          <p>Current position: <strong>{selected.holding.name}</strong></p>
          <p>Saved purchase: <strong>{selected.transaction.name}</strong></p>
          <p>{selected.holding.entityName} · {selected.transaction.tradeDate}</p>
          <p>{privacyMode ? "Amounts hidden" : `${selected.transaction.quantity.toLocaleString("en-IN")} shares · ${selected.holding.currency} ${selected.transaction.amount.toLocaleString("en-IN")}`}</p>
          <p>The original entry is retained with an audited correction. The purchase counts once; holdings and their current value stay unchanged.</p>
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error} Close and refresh before trying again.</p>}
        <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => setSelected(null)}>Cancel</Button>
          <Button disabled={busy || !!error} onClick={confirm}>{busy ? "Linking…" : "Same investment — link saved history"}</Button></div>
      </DialogContent>
    </Dialog>
  </section>;
}