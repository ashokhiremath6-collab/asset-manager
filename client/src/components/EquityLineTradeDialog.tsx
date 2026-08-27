import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight } from "lucide-react";
import { assetDateInputValue, assetDateToIso } from "@shared/asset-date";
import type { EquityLineHolding } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";

export function EquityLineTradeDialog({
  apiBase,
  queryKey,
  holdings,
}: {
  apiBase: string;
  queryKey: string;
  holdings: EquityLineHolding[];
}) {
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<"BUY" | "SELL">("BUY");
  const [entityName, setEntityName] = useState("");
  const [holdingId, setHoldingId] = useState("");
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [tradeDate, setTradeDate] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: entities = [] } = useQuery<any[]>({
    queryKey: ["/entities"],
    queryFn: () => api.getEntities(),
    enabled: open,
  });

  const visibleHoldings = holdings.filter((holding) =>
    !entityName || holding.entityName === entityName);
  const selectedHolding = holdings.find((holding) => holding.id === holdingId);
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const canonicalTradeDate = assetDateToIso(tradeDate);
  const isNewHolding = action === "BUY" && !holdingId;
  const qty = Number(quantity);

  const reset = () => {
    setAction("BUY");
    setEntityName("");
    setHoldingId("");
    setName("");
    setQuantity("");
    setPrice("");
    setTradeDate("");
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`${apiBase}/manual-transaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          holdingId: holdingId || undefined,
          name: name.trim() || undefined,
          quantity: qty,
          price: price.trim() === "" ? null : Number(price),
          entityName: entityName || undefined,
          tradeDate: canonicalTradeDate || undefined,
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || "Could not record transaction");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [queryKey] });
      queryClient.invalidateQueries({ queryKey: ["/api/trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
      toast({ title: action === "BUY" ? "Purchase recorded" : "Sale recorded" });
      setOpen(false);
      reset();
    },
    onError: (error: Error) => {
      toast({ title: "Could not record transaction", description: error.message, variant: "destructive" });
    },
  });

  const canSubmit =
    Number.isFinite(qty) && qty > 0 &&
    (action === "BUY" ? (!!holdingId || !!name.trim()) : !!holdingId) &&
    (!isNewHolding || price.trim() !== "") &&
    (!tradeDate || (!!canonicalTradeDate && canonicalTradeDate <= todayIst)) &&
    !mutation.isPending;

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" data-testid="button-stf-trade-open">
          <ArrowLeftRight className="h-4 w-4 mr-2" />
          Record Buy / Sell
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Record a Buy or Sell</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant={action === "BUY" ? "default" : "outline"}
              className="flex-1"
              onClick={() => setAction("BUY")}
              data-testid="button-stf-trade-buy"
            >
              Buy / Add
            </Button>
            <Button
              type="button"
              size="sm"
              variant={action === "SELL" ? "default" : "outline"}
              className="flex-1"
              onClick={() => { setAction("SELL"); setName(""); setHoldingId(""); }}
              data-testid="button-stf-trade-sell"
            >
              Sell / Reduce
            </Button>
          </div>

          <div>
            <Label>Family member <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Select
              value={entityName || "__none__"}
              onValueChange={(value) => {
                setEntityName(value === "__none__" ? "" : value);
                setHoldingId("");
              }}
            >
              <SelectTrigger data-testid="select-stf-trade-entity"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">— No specific entity —</SelectItem>
                {entities.slice().sort((a, b) => a.name.localeCompare(b.name)).map((entity) => (
                  <SelectItem key={entity.id} value={entity.name}>{entity.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {(action === "SELL" || visibleHoldings.length > 0) && (
            <div>
              <Label>{action === "SELL" ? "Holding to sell" : "Existing holding (optional)"}</Label>
              <Select
                value={holdingId || "__new__"}
                onValueChange={(value) => {
                  if (value === "__new__") {
                    setHoldingId("");
                    return;
                  }
                  const holding = holdings.find((row) => row.id === value);
                  setHoldingId(value);
                  if (holding?.entityName) setEntityName(holding.entityName);
                  setName("");
                }}
              >
                <SelectTrigger data-testid="select-stf-trade-holding">
                  <SelectValue placeholder={action === "SELL" ? "Choose holding…" : "New holding…"} />
                </SelectTrigger>
                <SelectContent>
                  {action === "BUY" && <SelectItem value="__new__">New holding…</SelectItem>}
                  {visibleHoldings.length === 0 && action === "SELL" ? (
                    <SelectItem value="__empty__" disabled>No holdings found</SelectItem>
                  ) : visibleHoldings
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((holding) => (
                      <SelectItem key={holding.id} value={holding.id}>
                        {holding.name}{holding.quantity ? ` (${holding.quantity})` : ""}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {isNewHolding && (
            <div>
              <Label>Fund name</Label>
              <Input value={name} onChange={(event) => setName(event.target.value)} data-testid="input-stf-trade-name" />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Quantity</Label>
              <Input type="number" step="any" value={quantity} onChange={(event) => setQuantity(event.target.value)} data-testid="input-stf-trade-quantity" />
            </div>
            <div>
              <Label>Price per unit {action === "SELL" || holdingId ? <span className="text-muted-foreground font-normal">(optional)</span> : null}</Label>
              <Input type="number" min="0" step="any" value={price} onChange={(event) => setPrice(event.target.value)} data-testid="input-stf-trade-price" />
            </div>
          </div>

          <div>
            <Label>Trade date</Label>
            <Input
              type="text"
              placeholder="DD-MM-YY"
              value={assetDateInputValue(tradeDate)}
              onChange={(event) => setTradeDate(event.target.value)}
              data-testid="input-stf-trade-date"
            />
          </div>

          {selectedHolding && action === "SELL" && (
            <p className="text-xs text-muted-foreground">
              Available quantity: {selectedHolding.quantity || 0}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={() => mutation.mutate()} disabled={!canSubmit} data-testid="button-stf-trade-submit">
            {mutation.isPending ? "Recording…" : action === "BUY" ? "Record Buy" : "Record Sale"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}