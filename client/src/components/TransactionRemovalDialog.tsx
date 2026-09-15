import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";

export function TransactionRemovalDialog({ row, pending, onClose, onConfirm }: {
  row: any;
  pending: boolean;
  onClose: () => void;
  onConfirm: (options?: { historyOnly: boolean; reason: string }) => void;
}) {
  const [historyOnly, setHistoryOnly] = useState(false);
  const [reason, setReason] = useState("");
  const canRequestHistoryOnly = !!row.appliedHoldingId && !row.contractNoteImportId &&
    !row.switchPairId && !row.reversalOfTransactionId && ["BUY", "SELL"].includes(row.action);
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle>Correct transaction record</DialogTitle>
        <DialogDescription>
          {row.name} · {row.entityName || "Unassigned"} · {row.action} · {row.quantity?.toLocaleString("en-IN")} shares · {row.tradeDate}
        </DialogDescription>
      </DialogHeader>
      {canRequestHistoryOnly && <div className="space-y-2 rounded-md border p-3">
        <div className="flex items-start gap-2">
          <Checkbox id="history-only-retirement" checked={historyOnly} disabled={pending}
            onCheckedChange={value => setHistoryOnly(value === true)} />
          <Label htmlFor="history-only-retirement" className="leading-5">
            Correct history only — keep holdings unchanged
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          For mistaken Direct Stock entries whose original holding no longer exists.
          The server checks this before saving. Not for genuine sales or purchases.
        </p>
      </div>}
      <p className="text-sm">
        {historyOnly
          ? "This excludes the mistaken transaction from working history through an audit reversal. No shares are added or removed. Original evidence is retained."
          : "This creates an audit reversal and updates the affected holding balance. Reversing a sale can add shares back."}
      </p>
      {historyOnly && <div className="space-y-2">
        <Label htmlFor="retirement-reason">Why was this entry a mistake?</Label>
        <Textarea id="retirement-reason" value={reason} maxLength={500} disabled={pending}
          placeholder="Explain the mistaken entry and the correct history."
          onChange={event => setReason(event.target.value)} />
      </div>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
        <Button variant="destructive" disabled={pending || (historyOnly && reason.trim().length < 10)}
          data-testid="button-confirm-transaction-correction"
          onClick={() => onConfirm(historyOnly ? { historyOnly: true, reason: reason.trim() } : undefined)}>
          {pending ? "Saving…" : historyOnly ? "Correct history only" : "Reverse transaction"}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}