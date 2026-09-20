import { useState } from "react";
import { ActionsMenu } from "@/components/ActionsMenu";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** A shortcut to the existing audited backend correction, not a reconciliation override. */
export function MissingStockSaleCorrection({ security, currency, transactions, pending, onConfirm }: {
  security: any;
  currency: string;
  transactions: any[];
  pending: boolean;
  onConfirm: (id: string, options: { historyOnly: boolean; reason: string }) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const quantity = security.quantityReconciliation;
  if (quantity?.currentQuantity !== 0 || !quantity?.ledgerQuantity) return null;
  const action = quantity.ledgerQuantity < 0 ? "SELL" : "BUY";
  const label = action === "SELL" ? "sale" : "purchase";
  const candidates = transactions.filter(row =>
    row.appliedHoldingId && (security.securityKey === `holding:${row.appliedHoldingId}` ||
      security.securityKey === `unlinked:${row.portfolioId}:${row.appliedHoldingId}`) &&
    (row.entityId || null) === (security.entityId || null) &&
    (row.currency || "INR") === currency &&
    !row.contractNoteImportId && !row.switchPairId && !row.reversalOfTransactionId);
  if (candidates.length !== 1 || candidates[0].action !== action || Number(candidates[0].quantity) !== Math.abs(quantity.ledgerQuantity)) return null;
  const row = candidates[0];
  return <>
    <ActionsMenu triggerLabel={`History actions for ${security.name}`} items={[{
      label: `Correct mistaken ${label}`, destructive: true, disabled: pending, onSelect: () => setOpen(true),
    }]} />
    <Dialog open={open} onOpenChange={value => { if (!pending) setOpen(value); }}>
      <DialogContent onInteractOutside={event => { if (pending) event.preventDefault(); }}
        onEscapeKeyDown={event => { if (pending) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>Correct mistaken {label}</DialogTitle>
          <DialogDescription>{row.name} · {security.entityName || "Unassigned"} · {Number(row.quantity).toLocaleString("en-IN")} shares · {row.tradeDate}</DialogDescription>
        </DialogHeader>
        <p className="text-sm">Confirm that this {label} did not happen. The incorrect entry will be reversed in the audit history. Your current shares, purchase details and other owners’ holdings will not change.</p>
        <p className="text-sm text-muted-foreground">The server will verify that the original holding no longer exists. Reconciliation will then be recalculated from the remaining history.</p>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={pending} onClick={async () => {
            try {
              await onConfirm(row.id, { historyOnly: true,
                reason: `This ${label} did not happen. It was an incorrect cleanup entry; retain the current holdings and their existing purchase history unchanged.` });
              setOpen(false);
            } catch { /* The parent displays the backend error; keep confirmation open. */ }
          }}>{pending ? "Correcting…" : `Confirm — this ${label} did not happen`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}