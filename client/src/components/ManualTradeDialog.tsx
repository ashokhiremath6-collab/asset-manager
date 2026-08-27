import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeftRight, Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { assetDateInputValue, assetDateToIso } from "@shared/asset-date";
import { sortSnapshotsByStatementDate } from "@shared/snapshot-date";

/**
 * Record a manual buy or sell against a statement-backed portfolio
 * (direct equity, mutual funds, LRS). The trade is applied to the
 * portfolio's latest snapshot server-side.
 */
export function ManualTradeDialog({ portfolios, unitLabel = "Quantity", priceLabel = "Price per unit", nameLabel = "Name", testIdPrefix = "trade" }: {
  portfolios: Array<{ id: string; name: string }>;
  unitLabel?: string;
  priceLabel?: string;
  nameLabel?: string;
  testIdPrefix?: string;
}) {
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<"BUY" | "SELL">("BUY");
  const [portfolioId, setPortfolioId] = useState<string>(portfolios.length === 1 ? portfolios[0].id : "");
  const [holdingId, setHoldingId] = useState<string>("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [tradeDate, setTradeDate] = useState("");
  const [entityId, setEntityId] = useState<string>("");
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const effectivePortfolioId = portfolioId || (portfolios.length === 1 ? portfolios[0].id : "");

  // Family entities, for attributing a holding to its owner and selecting that
  // owner's newest available snapshot.
  const { data: entities } = useQuery<any[]>({
    queryKey: ["/entities"],
    queryFn: () => api.getEntities(),
    enabled: open,
  });

  // Latest snapshot's holdings, for the SELL picker and BUY add-to-existing.
  const { data: snapshots } = useQuery<any[]>({
    queryKey: ["manual-trade-snapshots", effectivePortfolioId],
    queryFn: () => api.getPortfolioSnapshots(effectivePortfolioId),
    enabled: open && !!effectivePortfolioId,
  });
  const selectedEntityName = (entities || []).find((entity) => entity.id === entityId)?.name;
  const orderedSnapshots = sortSnapshotsByStatementDate(snapshots || []);
  // A consolidated Direct Equity register can have a newer snapshot for one
  // owner while another owner's current holdings remain in an older snapshot.
  const latestSnap = (entityId && selectedEntityName
    ? orderedSnapshots.find((snapshot) =>
        Array.isArray(snapshot.entityNames) &&
        snapshot.entityNames.some((name: string | null) => name === selectedEntityName))
    : null) || orderedSnapshots[0];
  const { data: holdings } = useQuery<any[]>({
    queryKey: ["manual-trade-holdings", latestSnap?.id],
    queryFn: () => api.getSnapshotHoldings(latestSnap.id),
    enabled: open && !!latestSnap?.id,
  });
  const visibleHoldings = (holdings || []).filter((holding) =>
    !entityId || holding.entityId === entityId);

  const reset = () => { setAction("BUY"); setHoldingId(""); setName(""); setQuantity(""); setPrice(""); setTradeDate(""); setEntityId(""); };

  // Today in IST — trade dates follow Indian market time.
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const canonicalTradeDate = assetDateToIso(tradeDate);

  const mut = useMutation({
    mutationFn: () => api.manualTransaction(effectivePortfolioId, {
      action,
      holdingId: holdingId || undefined,
      name: name.trim() || undefined,
      quantity: Number(quantity),
      price: price.trim() === "" ? null : Number(price),
      tradeDate: canonicalTradeDate || undefined,
      entityId: entityId || undefined,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries();
      toast({ title: action === "BUY" ? "Purchase recorded" : "Sale recorded" });
      setOpen(false);
      reset();
    },
    onError: (e: any) => toast({ title: "Could not record transaction", description: e?.message, variant: "destructive" }),
  });

  const qtyNum = Number(quantity);
  const selectedHolding = (holdings || []).find(h => h.id === holdingId);
  const isNewHolding = action === "BUY" && !holdingId;
  const canSubmit = !!effectivePortfolioId && isFinite(qtyNum) && qtyNum > 0 &&
    (action === "BUY" ? (!!name.trim() || !!holdingId) : !!holdingId) &&
    (!isNewHolding || price.trim() !== "") &&
    (!tradeDate || (!!canonicalTradeDate && canonicalTradeDate <= todayIst)) &&
    !mut.isPending;

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" data-testid={`button-${testIdPrefix}-open`}>
          <ArrowLeftRight className="w-4 h-4 mr-2" /> Record Buy / Sell
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Record a Buy or Sell</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="flex gap-2">
            <Button type="button" size="sm" variant={action === "BUY" ? "default" : "outline"} className="flex-1" onClick={() => { setAction("BUY"); }} data-testid={`button-${testIdPrefix}-buy`}>Buy / Add</Button>
            <Button type="button" size="sm" variant={action === "SELL" ? "default" : "outline"} className="flex-1" onClick={() => { setAction("SELL"); setName(""); }} data-testid={`button-${testIdPrefix}-sell`}>Sell / Reduce</Button>
          </div>
          {portfolios.length > 1 && (
            <div>
              <Label>Portfolio</Label>
              <Select value={portfolioId} onValueChange={(v) => { setPortfolioId(v); setHoldingId(""); }}>
                <SelectTrigger data-testid={`select-${testIdPrefix}-portfolio`}><SelectValue placeholder="Choose portfolio" /></SelectTrigger>
                <SelectContent>
                  {portfolios.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {(entities || []).length > 0 && (
            <div>
              <Label>Family member <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Select
                value={entityId || "__none__"}
                onValueChange={(v) => {
                  setEntityId(v === "__none__" ? "" : v);
                  if (action === "SELL") setHoldingId("");
                }}
              >
                <SelectTrigger data-testid={`select-${testIdPrefix}-entity`}>
                  <SelectValue placeholder="Choose entity" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">— No specific entity —</SelectItem>
                  {(entities || []).slice().sort((a, b) => (a.name || "").localeCompare(b.name || "")).map(e => (
                    <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {action === "SELL" || (action === "BUY" && visibleHoldings.length > 0) ? (
            <div>
              <Label>{action === "SELL" ? "Holding to sell" : "Existing holding (optional)"}</Label>
              <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" role="combobox" className="w-full justify-between font-normal" data-testid={`select-${testIdPrefix}-holding`}>
                    <span className="truncate">
                      {selectedHolding ? `${selectedHolding.companyName}${selectedHolding.quantity ? ` (${selectedHolding.quantity})` : ""}` : (action === "BUY" ? "New holding…" : "Search holdings…")}
                    </span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Type to search…" data-testid={`input-${testIdPrefix}-holding-search`} />
                    <CommandList>
                      <CommandEmpty>No holding found.</CommandEmpty>
                      <CommandGroup>
                        {action === "BUY" && (
                          <CommandItem value="__new__" onSelect={() => { setHoldingId(""); setPickerOpen(false); }}>
                            <Check className={cn("mr-2 h-4 w-4", !holdingId ? "opacity-100" : "opacity-0")} />
                            New holding…
                          </CommandItem>
                        )}
                        {visibleHoldings.slice().sort((a, b) => (a.companyName || "").localeCompare(b.companyName || "")).map(h => (
                          <CommandItem key={h.id} value={`${h.companyName} ${h.id}`} onSelect={() => { setHoldingId(h.id); setEntityId(h.entityId || ""); setName(""); setPickerOpen(false); }}>
                            <Check className={cn("mr-2 h-4 w-4", holdingId === h.id ? "opacity-100" : "opacity-0")} />
                            <span className="truncate">{h.companyName}{h.quantity ? ` (${h.quantity})` : ""}</span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
          ) : null}
          {action === "BUY" && !holdingId && (
            <div>
              <Label>{nameLabel}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. HDFC Bank" data-testid={`input-${testIdPrefix}-name`} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>{unitLabel}</Label>
              <Input type="number" min="0" step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} data-testid={`input-${testIdPrefix}-quantity`} />
              {action === "SELL" && selectedHolding?.quantity != null && (
                <p className="text-xs text-muted-foreground mt-1">Held: {selectedHolding.quantity}</p>
              )}
            </div>
            <div>
              <Label>{priceLabel} {isNewHolding ? null : <span className="text-muted-foreground font-normal">(optional)</span>}</Label>
              <Input type="number" min="0" step="any" value={price} onChange={(e) => setPrice(e.target.value)} data-testid={`input-${testIdPrefix}-price`} />
            </div>
          </div>
          <div>
            <Label>Trade date <span className="text-muted-foreground font-normal">(optional, defaults to today)</span></Label>
            <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(tradeDate)} onChange={(e) => setTradeDate(e.target.value)} data-testid={`input-${testIdPrefix}-trade-date`} />
            {tradeDate && (!canonicalTradeDate || canonicalTradeDate > todayIst) && (
              <p className="text-xs text-destructive mt-1">
                {!canonicalTradeDate ? "Enter a valid date as DD-MM-YY" : "Trade date cannot be in the future"}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} data-testid={`button-${testIdPrefix}-cancel`}>Cancel</Button>
          <Button onClick={() => mut.mutate()} disabled={!canSubmit} data-testid={`button-${testIdPrefix}-save`}>
            {mut.isPending ? "Saving…" : action === "BUY" ? "Record Purchase" : "Record Sale"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
