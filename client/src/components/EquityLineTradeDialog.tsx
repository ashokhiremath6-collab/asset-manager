import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Copy, Plus, Trash2 } from "lucide-react";
import { assetDateInputValue, assetDateToIso } from "@shared/asset-date";
import type { EquityLineHolding } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";

type Action = "BUY" | "SELL" | "SWITCH_IN" | "SWITCH_OUT";
type Draft = {
  id: number;
  action: Action;
  entityName: string;
  holdingId: string;
  name: string;
  quantity: string;
  price: string;
  tradeDate: string;
  destinationHoldingId: string;
  destinationName: string;
  destinationNav: string;
};

let nextDraftId = 1;
const newDraft = (): Draft => ({
  id: nextDraftId++, action: "BUY", entityName: "", holdingId: "", name: "",
  quantity: "", price: "", tradeDate: "", destinationHoldingId: "", destinationName: "", destinationNav: "",
});

function fieldTestId(field: string, index: number) {
  // The first row deliberately retains the original STF fixture IDs.
  return field.replace(/^([a-z]+)-/, "$1-stf-trade-") + (index === 0 ? "" : `-${index + 1}`);
}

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
  const [drafts, setDrafts] = useState<Draft[]>(() => [newDraft()]);
  const [showErrors, setShowErrors] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<number, string>>({});
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  const { data: entities = [] } = useQuery<any[]>({
    queryKey: ["/entities"],
    queryFn: () => api.getEntities(),
    enabled: open,
  });

  const reset = () => {
    setDrafts([newDraft()]);
    setShowErrors(false);
    setServerErrors({});
  };
  const update = (id: number, change: Partial<Draft>) =>
    setDrafts((current) => current.map((draft) => draft.id === id ? { ...draft, ...change } : draft));

  const validate = (draft: Draft) => {
    const errors: string[] = [];
    const quantity = Number(draft.quantity);
    const price = Number(draft.price);
    const date = assetDateToIso(draft.tradeDate);
    const isNew = !draft.holdingId;
    if (!Number.isFinite(quantity) || quantity <= 0) errors.push("Units must be greater than zero.");
    if (draft.price.trim() !== "" && (!Number.isFinite(price) || price < 0)) errors.push("NAV must be zero or greater.");
    if (draft.tradeDate && (!date || date > todayIst)) errors.push(!date ? "Enter a valid date as DD-MM-YY." : "Trade date cannot be in the future.");
    if (draft.action === "BUY" && isNew && !draft.name.trim()) errors.push("Enter a fund name.");
    if (draft.action === "BUY" && isNew && draft.price.trim() === "") errors.push("NAV is required for a new fund.");
    if ((draft.action === "SELL" || draft.action.startsWith("SWITCH")) && !draft.holdingId) errors.push("Choose a source holding.");
    if (draft.action.startsWith("SWITCH")) {
      const destinationNav = Number(draft.destinationNav);
      if (!draft.destinationHoldingId && !draft.destinationName.trim()) errors.push("Choose or enter a destination fund.");
      if (!Number.isFinite(price) || price <= 0) errors.push("Source NAV is required for a switch.");
      if (!Number.isFinite(destinationNav) || destinationNav <= 0) errors.push("Destination NAV is required for a switch.");
      if (draft.holdingId && draft.holdingId === draft.destinationHoldingId) errors.push("Source and destination funds must be different.");
    }
    return errors;
  };
  const errors = drafts.map(validate);

  const mutation = useMutation({
    mutationFn: async () => {
      const transactions: object[] = [];
      for (const draft of drafts) {
        const common = {
          entityName: draft.entityName || undefined,
          tradeDate: assetDateToIso(draft.tradeDate) || undefined,
        };
        if (!draft.action.startsWith("SWITCH")) {
          transactions.push({
            action: draft.action,
            holdingId: draft.holdingId || undefined,
            name: draft.name.trim() || undefined,
            quantity: Number(draft.quantity),
            price: draft.price.trim() === "" ? null : Number(draft.price),
            ...common,
          });
          continue;
        }
        // A switch is represented by paired legs. The incoming units preserve
        // value: source units × source NAV ÷ destination NAV.
        const pairId = `stf-switch-${draft.id}`;
        const sourceUnits = Number(draft.quantity);
        const sourceNav = Number(draft.price);
        const destinationNav = Number(draft.destinationNav);
        transactions.push({
          action: "SWITCH_OUT", holdingId: draft.holdingId, quantity: sourceUnits,
          price: sourceNav, switchPairId: pairId, ...common,
        });
        transactions.push({
          action: "SWITCH_IN", holdingId: draft.destinationHoldingId || undefined,
          name: draft.destinationName.trim() || undefined,
          quantity: (sourceUnits * sourceNav) / destinationNav,
          price: destinationNav, switchPairId: pairId, ...common,
        });
      }
      const response = await fetch(`${apiBase}/manual-transaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactions }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || "Could not record transactions");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [queryKey] });
      queryClient.invalidateQueries({ queryKey: ["/api/trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
      toast({ title: drafts.length === 1 ? "Transaction recorded" : `${drafts.length} transactions recorded` });
      setOpen(false);
      reset();
    },
    onError: (error: Error) => {
      const match = /transactions\[(\d+)\]:\s*(.+)/.exec(error.message);
      if (match) {
        const requestIndex = Number(match[1]);
        let offset = 0;
        const draftIndex = drafts.findIndex((draft) => {
          const legs = draft.action.startsWith("SWITCH") ? 2 : 1;
          const found = requestIndex >= offset && requestIndex < offset + legs;
          offset += legs;
          return found;
        });
        setServerErrors({ [draftIndex < 0 ? 0 : draftIndex]: match[2] });
        setShowErrors(true);
      }
      toast({ title: "Could not record transactions", description: error.message, variant: "destructive" });
    },
  });

  const save = () => {
    setShowErrors(true);
    setServerErrors({});
    if (errors.some((row) => row.length)) return;
    mutation.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next && !mutation.isPending) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" data-testid="button-stf-trade-open">
          <ArrowLeftRight className="h-4 w-4 mr-2" /> Record Buy / Sell
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-hidden sm:max-w-2xl">
        <DialogHeader><DialogTitle>Record transactions</DialogTitle></DialogHeader>
        <div className="space-y-3 overflow-y-auto pr-1">
          {drafts.map((draft, index) => {
            const visibleHoldings = holdings.filter((holding) => !draft.entityName || holding.entityName === draft.entityName);
            const selectedHolding = holdings.find((holding) => holding.id === draft.holdingId);
            const destinationHoldings = holdings.filter((holding) => !draft.entityName || holding.entityName === draft.entityName);
            const isSwitch = draft.action.startsWith("SWITCH");
            const isNew = draft.action === "BUY" && !draft.holdingId;
            const rowErrors = showErrors ? [...errors[index], ...(serverErrors[index] ? [serverErrors[index]] : [])] : [];
            return (
              <section key={draft.id} className={`rounded-lg border p-4 space-y-3 ${rowErrors.length ? "border-destructive/60" : ""}`} data-testid={`transaction-row-${index + 1}`}>
                <div className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-full bg-muted text-sm font-semibold">{index + 1}</span>
                  <h3 className="font-medium">Transaction {index + 1}</h3>
                  <div className="ml-auto flex gap-1">
                    <Button type="button" size="icon" variant="ghost" title="Duplicate transaction" onClick={() => setDrafts((rows) => [...rows, { ...draft, id: nextDraftId++ }])} data-testid={`button-stf-trade-duplicate-${index + 1}`}><Copy className="size-4" /></Button>
                    <Button type="button" size="icon" variant="ghost" title="Remove transaction" disabled={drafts.length === 1} onClick={() => setDrafts((rows) => rows.filter((row) => row.id !== draft.id))} data-testid={`button-stf-trade-remove-${index + 1}`}><Trash2 className="size-4" /></Button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {([{ action: "BUY", label: "Buy" }, { action: "SELL", label: "Redemption" }, { action: "SWITCH_IN", label: "Switch In" }, { action: "SWITCH_OUT", label: "Switch Out" }] as const).map(({ action, label }) => (
                    <Button key={action} type="button" size="sm" variant={draft.action === action ? "default" : "outline"} onClick={() => update(draft.id, { action, holdingId: "", name: "", destinationHoldingId: "", destinationName: "", destinationNav: "" })} data-testid={fieldTestId(`button-${action.toLowerCase().replace("_", "-")}`, index)}>{label}</Button>
                  ))}
                </div>
                <div>
                  <Label>Family member <span className="text-muted-foreground font-normal">(optional)</span></Label>
                  <Select value={draft.entityName || "__none__"} onValueChange={(value) => update(draft.id, { entityName: value === "__none__" ? "" : value, holdingId: "", destinationHoldingId: "" })}>
                    <SelectTrigger data-testid={fieldTestId("select-entity", index)}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="__none__">— No specific entity —</SelectItem>{entities.slice().sort((a, b) => a.name.localeCompare(b.name)).map((entity) => <SelectItem key={entity.id} value={entity.name}>{entity.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                {isSwitch ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label>Source fund</Label>
                      <Select value={draft.holdingId || "__none__"} onValueChange={(value) => { const holding = holdings.find((row) => row.id === value); update(draft.id, { holdingId: value === "__none__" ? "" : value, entityName: holding?.entityName || draft.entityName }); }}>
                        <SelectTrigger data-testid={fieldTestId("select-source-holding", index)}><SelectValue placeholder="Choose source…" /></SelectTrigger>
                        <SelectContent>{visibleHoldings.length ? visibleHoldings.slice().sort((a, b) => a.name.localeCompare(b.name)).map((holding) => <SelectItem key={holding.id} value={holding.id}>{holding.name}</SelectItem>) : <SelectItem value="__none__" disabled>No holdings found</SelectItem>}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-3">
                      <div><Label>Destination fund</Label><Select value={draft.destinationHoldingId || "__new__"} onValueChange={(value) => update(draft.id, { destinationHoldingId: value === "__new__" ? "" : value, destinationName: "" })}><SelectTrigger data-testid={fieldTestId("select-destination-holding", index)}><SelectValue placeholder="New fund…" /></SelectTrigger><SelectContent><SelectItem value="__new__">New fund…</SelectItem>{destinationHoldings.filter((holding) => holding.id !== draft.holdingId).slice().sort((a, b) => a.name.localeCompare(b.name)).map((holding) => <SelectItem key={holding.id} value={holding.id}>{holding.name}</SelectItem>)}</SelectContent></Select></div>
                      {!draft.destinationHoldingId && <div><Label>Destination fund name</Label><Input value={draft.destinationName} onChange={(event) => update(draft.id, { destinationName: event.target.value })} data-testid={fieldTestId("input-destination-name", index)} /></div>}
                    </div>
                  </div>
                ) : (
                  <>
                    {(draft.action === "SELL" || visibleHoldings.length > 0) && <div><Label>{draft.action === "SELL" ? "Holding to redeem" : "Existing holding (optional)"}</Label><Select value={draft.holdingId || "__new__"} onValueChange={(value) => { const holding = holdings.find((row) => row.id === value); update(draft.id, { holdingId: value === "__new__" ? "" : value, entityName: holding?.entityName || draft.entityName, name: "" }); }}><SelectTrigger data-testid={fieldTestId("select-holding", index)}><SelectValue placeholder={draft.action === "SELL" ? "Choose holding…" : "New holding…"} /></SelectTrigger><SelectContent>{draft.action === "BUY" && <SelectItem value="__new__">New holding…</SelectItem>}{visibleHoldings.map((holding) => <SelectItem key={holding.id} value={holding.id}>{holding.name}</SelectItem>)}</SelectContent></Select></div>}
                    {isNew && <div><Label>Fund name</Label><Input value={draft.name} onChange={(event) => update(draft.id, { name: event.target.value })} data-testid={fieldTestId("input-name", index)} /></div>}
                  </>
                )}
                <div className="grid grid-cols-2 gap-3"><div><Label>Units</Label><Input type="number" min="0" step="any" value={draft.quantity} onChange={(event) => update(draft.id, { quantity: event.target.value })} data-testid={fieldTestId("input-quantity", index)} />{(draft.action === "SELL" || isSwitch) && selectedHolding && <p className="mt-1 text-xs text-muted-foreground">Available units: {selectedHolding.quantity || 0}</p>}</div><div><Label>{isSwitch ? "Source NAV" : "Price / NAV"} {isNew ? null : <span className="text-muted-foreground font-normal">(optional)</span>}</Label><Input type="number" min="0" step="any" value={draft.price} onChange={(event) => update(draft.id, { price: event.target.value })} data-testid={fieldTestId("input-price", index)} /></div></div>
                {isSwitch && <div><Label>Destination NAV</Label><Input type="number" min="0" step="any" value={draft.destinationNav} onChange={(event) => update(draft.id, { destinationNav: event.target.value })} data-testid={fieldTestId("input-destination-nav", index)} /></div>}
                <div><Label>Trade date</Label><Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(draft.tradeDate)} onChange={(event) => update(draft.id, { tradeDate: event.target.value })} data-testid={fieldTestId("input-date", index)} /></div>
                {rowErrors.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-xs text-destructive" data-testid={`errors-stf-trade-row-${index + 1}`}>{rowErrors.map((error) => <li key={error}>{error}</li>)}</ul>}
              </section>
            );
          })}
          <Button type="button" variant="outline" className="w-full" onClick={() => setDrafts((rows) => [...rows, newDraft()])} data-testid="button-stf-trade-add"><Plus className="mr-2 size-4" /> Add transaction</Button>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={mutation.isPending}>Cancel</Button>
          <Button onClick={save} disabled={mutation.isPending} data-testid="button-stf-trade-submit">{mutation.isPending ? "Recording…" : drafts.length === 1 ? "Record transaction" : `Record ${drafts.length} transactions`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}