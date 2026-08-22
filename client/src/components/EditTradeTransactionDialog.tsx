import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { assetDateInputValue, assetDateToIso } from "@shared/asset-date";

/**
 * Record-only edit of a trade ledger entry (date, quantity, price, entity).
 * It fixes the ledger record — it does NOT change the holding itself.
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

  useEffect(() => {
    if (txn && open) {
      setTradeDate(txn.tradeDate || "");
      setQuantity(txn.quantity != null ? String(txn.quantity) : "");
      setPrice(txn.price != null ? String(txn.price) : "");
      setEntityId(txn.entityId || "");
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
      quantity: Number(quantity),
      price: price.trim() === "" ? null : Number(price),
      entityId: entityId || null,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
      toast({ title: "Transaction updated", description: "The ledger record was corrected. Your holdings were not changed." });
      onOpenChange(false);
    },
    onError: (e: any) => toast({ title: "Could not update", description: e?.message, variant: "destructive" }),
  });

  const qtyNum = Number(quantity);
  const canSubmit = !!txn && isFinite(qtyNum) && qtyNum > 0 &&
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
            This corrects the ledger record only — it does not change the holding itself.
            {txn.action === "SELL" ? " The realised gain will be recalculated from the corrected price and quantity." : ""}
          </p>
          <div>
            <Label>Trade date</Label>
            <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(tradeDate)} onChange={(e) => setTradeDate(e.target.value)} data-testid="input-edit-txn-date" />
            {tradeDate && (!canonicalTradeDate || canonicalTradeDate > todayIst) && (
              <p className="text-xs text-destructive mt-1">
                {!canonicalTradeDate ? "Enter a valid date as DD-MM-YY" : "Trade date cannot be in the future"}
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Quantity</Label>
              <Input type="number" inputMode="decimal" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)} data-testid="input-edit-txn-qty" />
            </div>
            <div>
              <Label>Price per unit</Label>
              <Input type="number" inputMode="decimal" min="0" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Optional" data-testid="input-edit-txn-price" />
            </div>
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
