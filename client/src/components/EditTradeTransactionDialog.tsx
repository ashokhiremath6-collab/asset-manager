import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type TradeTransactionAction } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { assetDateInputValue, assetDateToIso } from "@shared/asset-date";
import { transactionLabel } from "@shared/transaction-label";

/**
 * Record-only edit of a trade ledger entry (date, quantity, price, entity).
 * It creates an audited correction and applies the corrected effect to holdings.
 * Amount and realised gain (sells) are recomputed server-side.
 */
export function EditTradeTransactionDialog({ txn, open, onOpenChange }: {
  txn: any | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [tradeDate, setTradeDate] = useState("");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [entityId, setEntityId] = useState<string>("");
  const [action, setAction] = useState<TradeTransactionAction>("BUY");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [switchPairId, setSwitchPairId] = useState("");
  const [name, setName] = useState("");

  useEffect(() => {
    if (txn && open) {
      setTradeDate(txn.tradeDate || "");
      setQuantity(txn.quantity != null ? String(txn.quantity) : "");
      setPrice(txn.price != null ? String(txn.price) : "");
      setEntityId(txn.entityId || "");
      setAction(txn.action || "BUY");
      setAmount(txn.amount != null ? String(txn.amount) : "");
      setNotes(txn.notes || "");
      setSwitchPairId(txn.switchPairId || txn.rawIdentifiers?.switchPairId || "");
      setName(txn.name || "");
    }
  }, [txn, open]);

  const { data: entities } = useQuery<any[]>({
    queryKey: ["/entities"],
    queryFn: () => api.getEntities(),
    enabled: open,
  });

  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const canonicalTradeDate = assetDateToIso(tradeDate);

  const mut = useMutation({
    mutationFn: () => api.updateTradeTransaction(txn.id, {
      tradeDate: canonicalTradeDate || undefined,
      quantity: action === "DIVIDEND" ? undefined : Number(quantity),
      price: price.trim() === "" ? null : Number(price),
      entityId: entityId || null,
      action,
      amount: action === "DIVIDEND" ? Number(amount) : undefined,
      notes: notes.trim() || null,
      switchPairId: switchPairId.trim() || null,
      name: name.trim(),
      unlinkSwitch: !!(txn.switchPairId || txn.rawIdentifiers?.switchPairId),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
      toast({ title: "Transaction updated", description: "An audited correction was recorded and the holding balance was updated." });
      onOpenChange(false);
    },
    onError: (e: any) => toast({ title: "Could not update", description: e?.message, variant: "destructive" }),
  });

  const qtyNum = Number(quantity);
  const amountValid = action === "DIVIDEND"
    ? amount.trim() !== "" && isFinite(Number(amount)) && Number(amount) > 0
    : amount.trim() === "" || (isFinite(Number(amount)) && Number(amount) >= 0);
  const canSubmit = !!txn && !!name.trim() && (action === "DIVIDEND" || (isFinite(qtyNum) && qtyNum > 0)) && amountValid &&
    !!canonicalTradeDate && canonicalTradeDate <= todayIst &&
    (price.trim() === "" || (isFinite(Number(price)) && Number(price) >= 0)) &&
    !mut.isPending;

  if (!txn) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Edit Transaction — {txn.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Saving creates an audited correction and updates the affected holding balance.
            {txn.action === "SELL" ? " The realised gain will be recalculated from the corrected price and quantity." : ""}
          </p>
          <div>
            <Label>Type</Label>
            <Select value={action} onValueChange={(value) => setAction(value as TradeTransactionAction)}>
              <SelectTrigger data-testid="select-edit-txn-action"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="BUY">{transactionLabel({ ...txn, action: "BUY", reversalOfTransactionId: null })}</SelectItem>
                <SelectItem value="SELL">{transactionLabel({ ...txn, action: "SELL", reversalOfTransactionId: null })}</SelectItem>
                <SelectItem value="SWITCH_IN">Switch In</SelectItem>
                <SelectItem value="SWITCH_OUT">Switch Out</SelectItem>
                <SelectItem value="DIVIDEND">Dividends</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Trade date</Label>
            <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(tradeDate)} onChange={(e) => setTradeDate(e.target.value)} data-testid="input-edit-txn-date" />
            {tradeDate && (!canonicalTradeDate || canonicalTradeDate > todayIst) && (
              <p className="text-xs text-destructive mt-1">
                {!canonicalTradeDate ? "Enter a valid date as DD-MM-YY" : "Trade date cannot be in the future"}
              </p>
            )}
          </div>
          <div>
            <Label>Fund / holding</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="input-edit-txn-name" />
          </div>
          {action !== "DIVIDEND" && <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Quantity</Label>
              <Input type="number" inputMode="decimal" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)} data-testid="input-edit-txn-qty" />
            </div>
            <div>
              <Label>Price per unit</Label>
              <Input type="number" inputMode="decimal" min="0" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Optional" data-testid="input-edit-txn-price" />
            </div>
          </div>}
          <div>
            <Label>Amount {action === "DIVIDEND" ? "" : "(optional)"}</Label>
            <Input type="number" inputMode="decimal" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-edit-txn-amount" />
          </div>
          {(entities || []).length > 0 && (
            <div>
              <Label>Entity</Label>
              <Select value={entityId || "__none__"} onValueChange={(v) => setEntityId(v === "__none__" ? "" : v)}>
                <SelectTrigger data-testid="select-edit-txn-entity"><SelectValue placeholder="No entity" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">No entity</SelectItem>
                  {(entities || []).map((e: any) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {(action === "SWITCH_IN" || action === "SWITCH_OUT") && (
            <div>
              <Label>Switch link <span className="font-normal text-muted-foreground">(optional pair reference)</span></Label>
              <Input value={switchPairId} onChange={(e) => setSwitchPairId(e.target.value)} placeholder="Link to the other fund leg" data-testid="input-edit-txn-switch-link" />
            </div>
          )}
          <div>
            <Label>Notes <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="input-edit-txn-notes" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => mut.mutate()} disabled={!canSubmit} data-testid="button-edit-txn-save">
            {mut.isPending ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
