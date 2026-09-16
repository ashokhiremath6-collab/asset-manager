import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Plus, X } from "lucide-react";
import { assetDateToIso } from "@shared/asset-date";
import type { EquityLineHolding } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";
import { CompactFundEntry } from "@/components/CompactFundEntry";

type Action = "BUY" | "SELL" | "SWITCH_IN" | "SWITCH_OUT" | "DIVIDEND";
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
  amount: string;
  notes: string;
  linkExpanded: boolean;
};

let nextDraftId = 1;
const newDraft = (): Draft => ({
  id: nextDraftId++, action: "BUY", entityName: "", holdingId: "", name: "",
  quantity: "", price: "", tradeDate: "", destinationHoldingId: "", destinationName: "", destinationNav: "",
  amount: "", notes: "", linkExpanded: false,
});

export function EquityLineTradeDialog({
  apiBase,
  queryKey,
  holdings,
  presentation = "dialog",
  initialHolding,
}: {
  apiBase: string;
  queryKey: string;
  holdings: EquityLineHolding[];
  /** Inline is intended for the STF page; dialog remains the compatible default. */
  presentation?: "dialog" | "inline";
  initialHolding?: { id: string; entityName?: string | null };
}) {
  const [open, setOpen] = useState(false);
  const makeDraft = () => ({ ...newDraft(), holdingId: initialHolding?.id || "", entityName: initialHolding?.entityName || "", tradeDate: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) });
  const [drafts, setDrafts] = useState<Draft[]>(() => [makeDraft()]);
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
    setDrafts([makeDraft()]);
    setShowErrors(false);
    setServerErrors({});
  };
  const validate = (draft: Draft) => {
    const errors: string[] = [];
    const quantity = Number(draft.quantity);
    const price = Number(draft.price);
    const date = assetDateToIso(draft.tradeDate);
    const isNew = !draft.holdingId;
    if (!draft.tradeDate) errors.push("Enter a transaction date.");
    if (draft.action !== "DIVIDEND" && !(price > 0)) errors.push("Enter a positive NAV or calculate it from amount and units.");
    if (draft.action === "DIVIDEND") {
      if (!Number.isFinite(Number(draft.amount)) || Number(draft.amount) <= 0) errors.push("Amount must be greater than zero.");
      if (!draft.holdingId) errors.push("Choose the fund that paid the dividend.");
    } else if (!Number.isFinite(quantity) || quantity <= 0) errors.push("Units must be greater than zero.");
    if (draft.price.trim() !== "" && (!Number.isFinite(price) || price < 0)) errors.push("NAV must be zero or greater.");
    if (draft.tradeDate && (!date || date > todayIst)) errors.push(!date ? "Enter a valid date as DD-MM-YY." : "Trade date cannot be in the future.");
    if (draft.action === "BUY" && isNew && !draft.name.trim()) errors.push("Enter a fund name.");
    if (draft.action === "BUY" && isNew && draft.price.trim() === "") errors.push("NAV is required for a new fund.");
    if ((draft.action === "SELL" || draft.action === "SWITCH_OUT") && !draft.holdingId) errors.push("Choose a source holding.");
    if (draft.action === "SWITCH_IN" && !draft.holdingId && !draft.name.trim()) errors.push("Choose or enter a fund.");
    if (draft.action.startsWith("SWITCH")) {
      if (!Number.isFinite(price) || price <= 0) errors.push("NAV is required for a switch.");
      if (!draft.linkExpanded) return errors;
      const destinationNav = Number(draft.destinationNav);
      if (!draft.destinationHoldingId && !draft.destinationName.trim()) errors.push("Choose or enter a destination fund.");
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
          amount: draft.amount.trim() === "" ? undefined : Number(draft.amount),
          notes: draft.notes.trim() || undefined,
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
        if (!draft.linkExpanded) {
          transactions.push({
            action: draft.action,
            holdingId: draft.holdingId || undefined,
            name: draft.name.trim() || undefined,
            quantity: Number(draft.quantity),
            price: Number(draft.price),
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
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [queryKey] });
      await queryClient.invalidateQueries();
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
          const legs = draft.action.startsWith("SWITCH") && draft.linkExpanded ? 2 : 1;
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
  const closeWorkspace = () => {
    if (mutation.isPending) return;
    setOpen(false);
    reset();
  };

  const workspace = (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-4 sm:px-6">
        {presentation === "inline" ? <div className="min-w-0 flex-1"><h2 className="text-base font-semibold">Record transactions</h2><p className="mt-0.5 text-xs text-muted-foreground">Stage subscriptions, redemptions, switches, or dividends, then save them together.</p></div> : <DialogHeader className="min-w-0 flex-1"><DialogTitle>Record transactions</DialogTitle></DialogHeader>}
        {presentation === "inline" && <Button type="button" variant="ghost" size="sm" onClick={closeWorkspace} disabled={mutation.isPending} data-testid="button-stf-trade-close"><X className="mr-1.5 size-4" />Close</Button>}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
        <CompactFundEntry rows={drafts} setRows={setDrafts} holdings={holdings} entities={entities} errors={errors.map((row, index) => showErrors ? [...row, ...(serverErrors[index] ? [serverErrors[index]] : [])] : [])} disabled={mutation.isPending} prefix="stf-trade" />
        <Button type="button" variant="outline" disabled={mutation.isPending} className="w-full" onClick={() => setDrafts((rows) => [...rows, { ...makeDraft(), holdingId: rows[0].holdingId, entityName: rows[0].entityName, name: rows[0].name }])} data-testid="button-stf-trade-add"><Plus className="mr-2 size-4" /> Add row</Button>
      </div>
      <DialogFooter className="sticky bottom-0 shrink-0 border-t bg-background px-4 py-4 sm:px-6"><Button type="button" variant="outline" onClick={closeWorkspace} disabled={mutation.isPending}>{presentation === "inline" ? "Close" : "Cancel"}</Button><Button onClick={save} disabled={mutation.isPending} data-testid="button-stf-trade-submit">{mutation.isPending ? "Recording…" : drafts.length === 1 ? "Record transaction" : `Record ${drafts.length} transactions`}</Button></DialogFooter>
    </>
  );

  if (presentation === "inline") {
    return <div className="w-full">
      <div className="flex justify-end"><Button variant="outline" onClick={() => setOpen(true)} data-testid="button-stf-trade-open" aria-expanded={open}><ArrowLeftRight className="h-4 w-4 mr-2" /> Record Buy / Sell</Button></div>
      {open && <section className="mt-4 flex max-h-[min(78dvh,900px)] flex-col overflow-hidden rounded-xl border bg-card shadow-sm" data-testid="stf-trade-workspace">{workspace}</section>}
    </div>;
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (mutation.isPending) return; setOpen(next); if (!next) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" data-testid="button-stf-trade-open">
          <ArrowLeftRight className="h-4 w-4 mr-2" /> Record Buy / Sell
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl">{workspace}</DialogContent>
    </Dialog>
  );
}