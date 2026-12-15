import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ManualTransactionBatchItem } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeftRight, Check, ChevronsUpDown, Copy, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { assetDateInputValue, assetDateToIso } from "@shared/asset-date";
import { sortSnapshotsByStatementDate } from "@shared/snapshot-date";
import { CompactFundEntry } from "@/components/CompactFundEntry";

type DraftAction = "BUY" | "SELL" | "SWITCH_IN" | "SWITCH_OUT" | "DIVIDEND" | "SPLIT";
type PortfolioOption = { id: string; name: string; type?: string };

type Draft = {
  id: number;
  action: DraftAction;
  portfolioId: string;
  holdingId: string;
  name: string;
  ticker: string;
  entityId: string;
  quantity: string;
  price: string;
  sourceNav: string;
  destinationNav: string;
  tradeDate: string;
  linkedPortfolioId: string;
  linkedHoldingId: string;
  linkedName: string;
  amount: string;
  notes: string;
  linkExpanded: boolean;
  categoryId: string;
  newCategoryName: string;
  creatingCategory: boolean;
};

let nextDraftId = 1;

function newDraft(portfolios: PortfolioOption[]): Draft {
  return {
    id: nextDraftId++,
    action: "BUY",
    portfolioId: portfolios.length === 1 ? portfolios[0].id : "",
    holdingId: "",
    name: "",
    ticker: "",
    entityId: "",
    quantity: "",
    price: "",
    sourceNav: "",
    destinationNav: "",
    tradeDate: "",
    linkedPortfolioId: "",
    linkedHoldingId: "",
    linkedName: "",
    amount: "",
    notes: "",
    linkExpanded: false,
    categoryId: "",
    newCategoryName: "",
    creatingCategory: false,
  };
}

function usePortfolioHoldings(open: boolean, portfolioId: string, entityId: string, entityName?: string) {
  const { data: snapshots } = useQuery<any[]>({
    queryKey: ["manual-trade-snapshots", portfolioId],
    queryFn: () => api.getPortfolioSnapshots(portfolioId),
    enabled: open && !!portfolioId,
  });
  const ordered = sortSnapshotsByStatementDate(snapshots || []);
  const snapshot = entityId
    ? ordered.find((item) =>
        (Array.isArray(item.entityIds) && item.entityIds.includes(entityId)) ||
        (entityName && Array.isArray(item.entityNames) && item.entityNames.includes(entityName))) || ordered[0]
    : ordered[0];
  const { data: holdings } = useQuery<any[]>({
    queryKey: ["manual-trade-holdings", snapshot?.id],
    queryFn: () => api.getSnapshotHoldings(snapshot.id),
    enabled: open && !!snapshot?.id,
  });
  return (holdings || []).filter((holding) => !entityId || holding.entityId === entityId);
}

function HoldingPicker({
  holdings,
  value,
  onChange,
  allowNew,
  label,
  testId,
}: {
  holdings: any[];
  value: string;
  onChange: (holding: any | null) => void;
  allowNew: boolean;
  label: string;
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = holdings.find((holding) => holding.id === value);
  return (
    <div>
      <Label>{label}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" role="combobox" className="w-full justify-between font-normal" data-testid={testId}>
            <span className="truncate">
              {selected
                ? `${selected.companyName}${selected.quantity != null ? ` (${selected.quantity})` : ""}`
                : allowNew ? "New holding…" : "Search holdings…"}
            </span>
            <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
          <Command>
            <CommandInput placeholder="Type to search…" />
            <CommandList>
              <CommandEmpty>No holding found.</CommandEmpty>
              <CommandGroup>
                {allowNew && (
                  <CommandItem value="__new__" onSelect={() => { onChange(null); setOpen(false); }}>
                    <Check className={cn("mr-2 size-4", !value ? "opacity-100" : "opacity-0")} />
                    New holding…
                  </CommandItem>
                )}
                {holdings.slice().sort((a, b) => (a.companyName || "").localeCompare(b.companyName || "")).map((holding) => (
                  <CommandItem
                    key={holding.id}
                    value={`${holding.companyName} ${holding.id}`}
                    onSelect={() => { onChange(holding); setOpen(false); }}
                  >
                    <Check className={cn("mr-2 size-4", value === holding.id ? "opacity-100" : "opacity-0")} />
                    <span className="truncate">{holding.companyName}{holding.quantity != null ? ` (${holding.quantity})` : ""}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function validateDraft(draft: Draft, today: string): string[] {
  const errors: string[] = [];
  const date = assetDateToIso(draft.tradeDate);
  const quantity = Number(draft.quantity);
  const price = Number(draft.price);
  const sourceNav = Number(draft.sourceNav);
  const destinationNav = Number(draft.destinationNav);
  const isSwitch = draft.action.startsWith("SWITCH");
  if (!draft.portfolioId) errors.push("Choose a portfolio.");
  if (draft.action === "DIVIDEND") {
    const amount = Number(draft.amount);
    if (!Number.isFinite(amount) || amount <= 0) errors.push("Amount must be greater than zero.");
  } else if (!Number.isFinite(quantity) || quantity <= 0) errors.push("Quantity must be greater than zero.");
  if (draft.price && (!Number.isFinite(price) || price < 0)) errors.push("Price must be zero or greater.");
  if (draft.tradeDate && (!date || date > today)) {
    errors.push(!date ? "Enter a valid date as DD-MM-YY." : "Trade date cannot be in the future.");
  }
  if (draft.action === "SELL" && !draft.holdingId) errors.push("Choose a holding to sell.");
  if (draft.action === "SPLIT" && !draft.holdingId) errors.push("Choose the existing stock receiving bonus/split shares.");
  if (draft.action === "BUY" && !draft.holdingId && !draft.name.trim()) errors.push("Enter a name or choose an existing holding.");
  if (draft.action === "BUY" && !draft.holdingId && draft.price.trim() === "") errors.push("Price is required for a new holding.");
  if (draft.action === "BUY" && (draft.categoryId || draft.newCategoryName.trim()) && !draft.holdingId && !draft.ticker.trim()) {
    errors.push("Enter an exact ticker to categorize a new stock.");
  }
  if (draft.action === "BUY" && draft.creatingCategory && !draft.newCategoryName.trim()) {
    errors.push("Enter a name for the new stock subcategory.");
  }
  if (draft.action === "DIVIDEND" && !draft.holdingId) errors.push("Choose the fund that paid the dividend.");
  if (isSwitch) {
    if (draft.action === "SWITCH_OUT" && !draft.holdingId) errors.push("Choose the fund to switch out.");
    if (draft.action === "SWITCH_IN" && !draft.holdingId && !draft.name.trim()) errors.push("Choose or name the fund to switch in.");
    if (!Number.isFinite(sourceNav) || sourceNav <= 0) errors.push("Enter a positive NAV.");
    if (!draft.linkExpanded) return errors;
    if (!draft.holdingId) errors.push("Choose the source fund.");
    if (!draft.linkedPortfolioId) errors.push("Choose the destination portfolio.");
    if (!draft.linkedHoldingId && !draft.linkedName.trim()) errors.push("Choose or name the destination fund.");
    if (!Number.isFinite(destinationNav) || destinationNav <= 0) errors.push("Enter a positive destination NAV.");
    if (Number.isFinite(quantity) && quantity > 0 && Number.isFinite(sourceNav) && sourceNav > 0 &&
      Number.isFinite(destinationNav) && destinationNav > 0 && (quantity * sourceNav) / destinationNav <= 0) {
      errors.push("Destination units must be greater than zero.");
    }
    if (draft.portfolioId === draft.linkedPortfolioId && draft.holdingId === draft.linkedHoldingId) {
      errors.push("Source and destination funds must be different.");
    }
  }
  return errors;
}

function DraftRow({
  draft,
  index,
  portfolios,
  entities,
  isMutualFund,
  open,
  errors,
  unitLabel,
  priceLabel,
  nameLabel,
  testIdPrefix,
  update,
  duplicate,
  remove,
  canRemove,
}: {
  draft: Draft;
  index: number;
  portfolios: PortfolioOption[];
  entities: any[];
  isMutualFund: boolean;
  open: boolean;
  errors: string[];
  unitLabel: string;
  priceLabel: string;
  nameLabel: string;
  testIdPrefix: string;
  update: (change: Partial<Draft>) => void;
  duplicate: () => void;
  remove: () => void;
  canRemove: boolean;
}) {
  const selectedEntityName = entities.find((entity) => entity.id === draft.entityId)?.name;
  const holdings = usePortfolioHoldings(open, draft.portfolioId, draft.entityId, selectedEntityName);
  const linkedHoldings = usePortfolioHoldings(open, draft.linkedPortfolioId, draft.entityId, selectedEntityName);
  const selectedHolding = holdings.find((holding) => holding.id === draft.holdingId);
  const selectedPortfolio = portfolios.find((portfolio) => portfolio.id === draft.portfolioId);
  const supportsStockCategories = selectedPortfolio?.type === "DIRECT_EQUITY" || selectedPortfolio?.type === "FOREIGN_STOCKS";
  const { data: stockCategories } = useQuery<any[]>({
    queryKey: ["stock-categories", draft.portfolioId],
    queryFn: () => api.getStockCategories(draft.portfolioId),
    enabled: open && !!draft.portfolioId && supportsStockCategories,
  });
  const isSwitch = draft.action === "SWITCH_IN" || draft.action === "SWITCH_OUT";
  const switchedValue = Number(draft.quantity) * Number(draft.sourceNav);
  const destinationUnits = switchedValue / Number(draft.destinationNav);
  const suffix = index === 0 ? "" : `-${index + 1}`;
  const fieldId = (field: string) => `${field}-${testIdPrefix}${suffix}`;
  const actionOptions: Array<{ value: DraftAction; label: string }> = isMutualFund
    ? [
        { value: "BUY", label: "Subscription" },
        { value: "SELL", label: "Redemption" },
        { value: "SWITCH_IN", label: "Switch In" },
        { value: "SWITCH_OUT", label: "Switch Out" },
        { value: "DIVIDEND", label: "Dividend Received" },
      ]
    : [{ value: "BUY", label: "Buy / Add" }, { value: "SELL", label: "Sell / Reduce" }];

  return (
    <section className={cn("rounded-lg border p-3 space-y-2.5", index % 2 ? "sm:ml-5" : "sm:mr-5", errors.length && "border-destructive/60")} data-testid={`transaction-row-${index + 1}`}>
      <div className="flex items-center gap-2">
        <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold">{index + 1}</div>
        <h3 className="text-sm font-medium">{actionOptions.find(option => option.value === draft.action)?.label} {index + 1}</h3>
        <div className="ml-auto flex gap-1">
          <Button type="button" size="icon" variant="ghost" title="Duplicate transaction" onClick={duplicate} data-testid={`button-${testIdPrefix}-duplicate-${index + 1}`}>
            <Copy className="size-4" />
          </Button>
          <Button type="button" size="icon" variant="ghost" title="Remove transaction" onClick={remove} disabled={!canRemove} data-testid={`button-${testIdPrefix}-remove-${index + 1}`}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>

      <div className={cn("grid gap-1.5", isMutualFund ? "grid-cols-2 sm:grid-cols-5" : "grid-cols-2")}>
        {actionOptions.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={draft.action === option.value ? "default" : "outline"}
            onClick={() => update({
              action: option.value,
              holdingId: "",
              name: "",
              linkedPortfolioId: "",
              linkedHoldingId: "",
              linkedName: "",
              sourceNav: "",
              destinationNav: "",
               linkExpanded: false,
            })}
            data-testid={`button-${testIdPrefix}-${option.value.toLowerCase().replace("_", "-")}${suffix}`}
          >
            {option.label}
          </Button>
        ))}
      </div>

      <div className={cn("grid gap-3", isSwitch && draft.linkExpanded ? "sm:grid-cols-2" : "")}>
        <div>
          <Label>{isSwitch ? "Source portfolio" : "Portfolio"}</Label>
          <Select value={draft.portfolioId} onValueChange={(portfolioId) => update({ portfolioId, holdingId: "", name: "" })}>
            <SelectTrigger data-testid={`select-${testIdPrefix}-portfolio${suffix}`}><SelectValue placeholder="Choose portfolio" /></SelectTrigger>
            <SelectContent>{portfolios.map((portfolio) => <SelectItem key={portfolio.id} value={portfolio.id}>{portfolio.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {isSwitch && draft.linkExpanded && (
          <div>
            <Label>Destination portfolio</Label>
            <Select value={draft.linkedPortfolioId} onValueChange={(linkedPortfolioId) => update({ linkedPortfolioId, linkedHoldingId: "", linkedName: "" })}>
              <SelectTrigger data-testid={`select-${testIdPrefix}-destination-portfolio${suffix}`}><SelectValue placeholder="Choose destination" /></SelectTrigger>
              <SelectContent>{portfolios.map((portfolio) => <SelectItem key={portfolio.id} value={portfolio.id}>{portfolio.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
      </div>

      {entities.length > 0 && (
        <div>
          <Label>Owner <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Select value={draft.entityId || "__none__"} onValueChange={(value) => update({ entityId: value === "__none__" ? "" : value, holdingId: "", linkedHoldingId: "" })}>
            <SelectTrigger data-testid={`select-${testIdPrefix}-entity${suffix}`}><SelectValue placeholder="Choose owner" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">— No specific owner —</SelectItem>
              {entities.slice().sort((a, b) => (a.name || "").localeCompare(b.name || "")).map((entity) => (
                <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {draft.action === "BUY" && supportsStockCategories && (
        <div className="space-y-2">
          <Label>Stock subcategory <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Select value={draft.creatingCategory ? "__new__" : (draft.categoryId || "__none__")} onValueChange={(value) => update({
            categoryId: value === "__none__" || value === "__new__" ? "" : value,
            newCategoryName: value === "__new__" ? draft.newCategoryName : "",
            creatingCategory: value === "__new__",
          })}>
            <SelectTrigger data-testid={`select-${testIdPrefix}-category${suffix}`}>
              <SelectValue placeholder="No category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">— No category —</SelectItem>
              {(stockCategories || []).map((category) => (
                <SelectItem key={category.id} value={category.id}>{category.name}</SelectItem>
              ))}
              <SelectItem value="__new__">+ Create new subcategory</SelectItem>
            </SelectContent>
          </Select>
          {draft.creatingCategory && (
            <Input
              value={draft.newCategoryName}
              onChange={(event) => update({ newCategoryName: event.target.value })}
              placeholder="New subcategory name"
              data-testid={`input-${testIdPrefix}-new-category${suffix}`}
            />
          )}
        </div>
      )}

      {isSwitch && !draft.linkExpanded && (
        <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => update({ linkExpanded: true })}>
          <ArrowLeftRight className="mr-2 size-3.5" /> Link other fund
        </Button>
      )}
      {isSwitch ? (
        draft.linkExpanded ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <HoldingPicker
            holdings={holdings}
            value={draft.holdingId}
            allowNew={false}
            label="Source fund"
            testId={`select-${testIdPrefix}-source-holding${suffix}`}
            onChange={(holding) => update({ holdingId: holding?.id || "", entityId: holding?.entityId || draft.entityId })}
          />
          <div className="space-y-3">
            <HoldingPicker
              holdings={linkedHoldings}
              value={draft.linkedHoldingId}
              allowNew
              label="Destination fund"
              testId={`select-${testIdPrefix}-destination-holding${suffix}`}
              onChange={(holding) => update({ linkedHoldingId: holding?.id || "", linkedName: "", entityId: holding?.entityId || draft.entityId })}
            />
            {!draft.linkedHoldingId && (
              <div>
                <Label>Destination {nameLabel.toLowerCase()}</Label>
                <Input value={draft.linkedName} onChange={(event) => update({ linkedName: event.target.value })} data-testid={`input-${testIdPrefix}-destination-name${suffix}`} />
              </div>
            )}
          </div>
        </div>
        ) : (
          <div className="space-y-3">
            <HoldingPicker holdings={holdings} value={draft.holdingId} allowNew={draft.action === "SWITCH_IN"} label="Fund" testId={`select-${testIdPrefix}-source-holding${suffix}`} onChange={(holding) => update({ holdingId: holding?.id || "", name: "", entityId: holding?.entityId || draft.entityId })} />
            {draft.action === "SWITCH_IN" && !draft.holdingId && <div><Label>New fund name</Label><Input value={draft.name} onChange={(event) => update({ name: event.target.value })} data-testid={`input-${testIdPrefix}-name${suffix}`} /></div>}
          </div>
        )
      ) : (
        <>
          {(draft.action === "SELL" || draft.action === "DIVIDEND" || holdings.length > 0) && (
            <HoldingPicker
              holdings={holdings}
              value={draft.holdingId}
              allowNew={draft.action === "BUY"}
              label={draft.action === "SELL" ? "Fund to redeem" : draft.action === "DIVIDEND" ? "Fund" : "Existing fund (optional)"}
              testId={`select-${testIdPrefix}-holding${suffix}`}
              onChange={(holding) => update({ holdingId: holding?.id || "", name: "", entityId: holding?.entityId || draft.entityId })}
            />
          )}
          {draft.action === "BUY" && !draft.holdingId && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>{nameLabel}</Label>
                <Input value={draft.name} onChange={(event) => update({ name: event.target.value })} placeholder="Enter name" data-testid={`input-${testIdPrefix}-name${suffix}`} />
              </div>
              {!isMutualFund && (
                <div>
                  <Label>Exact ticker <span className="font-normal text-muted-foreground">(required to categorize)</span></Label>
                  <Input value={draft.ticker} onChange={(event) => update({ ticker: event.target.value })} placeholder="e.g. RELIANCE.NS" data-testid={`input-${testIdPrefix}-ticker${suffix}`} />
                </div>
              )}
            </div>
          )}
        </>
      )}

       {draft.action === "DIVIDEND" ? (
         <div>
           <Label>Amount received</Label>
           <Input type="number" min="0" step="any" value={draft.amount} onChange={(event) => update({ amount: event.target.value })} data-testid={`input-${testIdPrefix}-amount${suffix}`} />
         </div>
       ) : (
       <div className="grid grid-cols-2 gap-3">
        <div>
          <Label>{isSwitch ? "Source units" : unitLabel}</Label>
          <Input type="number" min="0" step="any" value={draft.quantity} onChange={(event) => update({ quantity: event.target.value })} data-testid={isSwitch ? `input-${testIdPrefix}-source-units${suffix}` : `input-${testIdPrefix}-quantity${suffix}`} />
          {(draft.action === "SELL" || isSwitch) && selectedHolding?.quantity != null && <p className="mt-1 text-xs text-muted-foreground">Held: {selectedHolding.quantity}</p>}
        </div>
        {isSwitch ? (
          <div>
            <Label>Source NAV</Label>
            <Input type="number" min="0" step="any" value={draft.sourceNav} onChange={(event) => update({ sourceNav: event.target.value })} data-testid={`input-${testIdPrefix}-source-nav${suffix}`} />
          </div>
        ) : (
          <div>
            <Label>{priceLabel} {draft.action === "BUY" && !draft.holdingId ? null : <span className="font-normal text-muted-foreground">(optional)</span>}</Label>
            <Input type="number" min="0" step="any" value={draft.price} onChange={(event) => update({ price: event.target.value })} data-testid={`input-${testIdPrefix}-price${suffix}`} />
          </div>
        )}
      </div>
      )}
      {isSwitch && draft.linkExpanded && (
        <div className="grid grid-cols-2 gap-3 rounded-md bg-muted/40 p-3">
          <div>
            <Label>Destination NAV</Label>
            <Input type="number" min="0" step="any" value={draft.destinationNav} onChange={(event) => update({ destinationNav: event.target.value })} data-testid={`input-${testIdPrefix}-destination-nav${suffix}`} />
          </div>
          <div>
            <Label>Destination units</Label>
            <Input readOnly value={Number.isFinite(destinationUnits) && destinationUnits > 0 ? String(destinationUnits) : ""} placeholder="Calculated from NAVs" data-testid={`input-${testIdPrefix}-destination-units${suffix}`} />
            {Number.isFinite(switchedValue) && switchedValue > 0 && <p className="mt-1 text-xs text-muted-foreground">Switched value: {switchedValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>}
          </div>
        </div>
      )}
      <div>
        <Label>Trade date <span className="font-normal text-muted-foreground">(optional, defaults to today)</span></Label>
        <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(draft.tradeDate)} onChange={(event) => update({ tradeDate: event.target.value })} data-testid={`input-${testIdPrefix}-trade-date${suffix}`} />
      </div>
      <div>
        <Label>Notes <span className="font-normal text-muted-foreground">(optional)</span></Label>
        <Input value={draft.notes} onChange={(event) => update({ notes: event.target.value })} placeholder="Reference or memo" data-testid={`input-${testIdPrefix}-notes${suffix}`} />
      </div>
      {errors.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-destructive" data-testid={`errors-${testIdPrefix}-row-${index + 1}`}>
          {errors.map((error) => <li key={error}>{error}</li>)}
        </ul>
      )}
    </section>
  );
}

/**
 * Records one or more manual transactions against statement-backed portfolios.
 * The first row retains the original test IDs and behavior for existing callers.
 */
export function ManualTradeDialog({
  portfolios,
  unitLabel = "Quantity",
  priceLabel = "Price per unit",
  nameLabel = "Name",
  testIdPrefix = "trade",
  presentation = "dialog",
  initialHolding,
}: {
  portfolios: PortfolioOption[];
  unitLabel?: string;
  priceLabel?: string;
  nameLabel?: string;
  testIdPrefix?: string;
  /** Dialog is retained for existing callers; inline renders a staged page workspace. */
  presentation?: "dialog" | "inline";
  initialHolding?: { id: string; entityId?: string | null };
}) {
  const [open, setOpen] = useState(false);
  const isMutualFund = unitLabel.toLowerCase().includes("unit") || priceLabel.toLowerCase().includes("nav") || nameLabel.toLowerCase().includes("fund");
  const isDirectEquity = !isMutualFund && portfolios.length > 0 && portfolios.every(p => p.type === "DIRECT_EQUITY");
  const compact = isMutualFund || isDirectEquity;
  const makeDraft = () => ({ ...newDraft(portfolios), holdingId: initialHolding?.id || "", entityId: initialHolding?.entityId || "", tradeDate: compact ? new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "" });
  const [drafts, setDrafts] = useState<Draft[]>(() => [makeDraft()]);
  const [showErrors, setShowErrors] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<number, string>>({});
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  const { data: entities } = useQuery<any[]>({
    queryKey: ["/entities"],
    queryFn: () => api.getEntities(),
    enabled: open,
  });

  const errors = drafts.map((draft) => [
    ...validateDraft(draft, todayIst),
    ...(compact && !draft.tradeDate ? ["Enter a transaction date."] : []),
    ...(isDirectEquity && draft.action !== "SPLIT" && !(Number(draft.price) > 0) ? ["Enter a positive execution price."] : []),
    ...(isMutualFund && draft.action !== "DIVIDEND" && !(Number(draft.action.startsWith("SWITCH") ? draft.sourceNav : draft.price) > 0) ? ["Enter a positive NAV or calculate it from amount and units."] : []),
  ]);
  const reset = () => {
    setDrafts([makeDraft()]);
    setShowErrors(false);
    setServerErrors({});
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const transactions: ManualTransactionBatchItem[] = [];
      for (const draft of drafts) {
        const common = {
          quantity: Number(draft.quantity),
          price: draft.price.trim() === "" ? null : Number(draft.price),
          tradeDate: assetDateToIso(draft.tradeDate) || undefined,
          entityId: draft.entityId || undefined,
           amount: draft.amount.trim() === "" ? undefined : Number(draft.amount),
           notes: draft.notes.trim() || undefined,
        };
         if (draft.action === "BUY" || draft.action === "SELL" || draft.action === "DIVIDEND" || draft.action === "SPLIT") {
          transactions.push({
            portfolioId: draft.portfolioId,
            action: draft.action,
            holdingId: draft.holdingId || undefined,
            name: draft.name.trim() || undefined,
            ticker: draft.ticker.trim() || undefined,
            categoryId: draft.categoryId || undefined,
            newCategoryName: draft.newCategoryName.trim() || undefined,
            ...common,
            ...(draft.action === "SPLIT" ? { price: null, amount: 0 } : {}),
          });
         } else if (!draft.linkExpanded) {
           transactions.push({
             portfolioId: draft.portfolioId,
             action: draft.action,
             holdingId: draft.holdingId || undefined,
             name: draft.name.trim() || undefined,
             ...common,
             price: Number(draft.sourceNav),
           });
         } else {
          const switchPairId = `switch-${draft.id}`;
          const sourceNav = Number(draft.sourceNav);
          const destinationNav = Number(draft.destinationNav);
          const destinationQuantity = (Number(draft.quantity) * sourceNav) / destinationNav;
          transactions.push({
            portfolioId: draft.portfolioId,
            action: "SWITCH_OUT",
            holdingId: draft.holdingId,
            switchPairId,
            ...common,
            price: sourceNav,
          });
          transactions.push({
            portfolioId: draft.linkedPortfolioId,
            action: "SWITCH_IN",
            holdingId: draft.linkedHoldingId || undefined,
            name: draft.linkedName.trim() || undefined,
            switchPairId,
            ...common,
            quantity: destinationQuantity,
            price: destinationNav,
          });
        }
      }
      return api.manualTransactions(transactions);
    },
    onSuccess: async (result: any) => {
      trackEvent("manual_trades_recorded", {
        transaction_count: drafts.reduce(
          (count, draft) => count + (draft.action.startsWith("SWITCH") && draft.linkExpanded ? 2 : 1),
          0,
        ),
        has_buy: drafts.some((draft) => draft.action === "BUY"),
        has_sell: drafts.some((draft) => draft.action === "SELL"),
        has_switch: drafts.some((draft) => draft.action.startsWith("SWITCH")),
        has_income: drafts.some((draft) => draft.action === "DIVIDEND"),
      });
      await queryClient.invalidateQueries();
      toast({
        title: drafts.length === 1 ? "Transaction recorded" : `${drafts.length} transactions recorded`,
        description: result?.transactions?.some((t: any) => t.entryMode === "HISTORY_ONLY")
          ? "Entries covered by the imported statement were saved as history only. Its closing units were not deducted again."
          : undefined,
      });
      setOpen(false);
      reset();
    },
    onError: (error: any) => {
      const match = /transactions\[(\d+)\]:\s*(.+)/.exec(error?.message || "");
      if (match) {
        const requestIndex = Number(match[1]);
        let seen = 0;
        let draftIndex = 0;
        for (; draftIndex < drafts.length; draftIndex++) {
          const legCount = drafts[draftIndex].action.startsWith("SWITCH") && drafts[draftIndex].linkExpanded ? 2 : 1;
          if (requestIndex < seen + legCount) break;
          seen += legCount;
        }
        setServerErrors({ [Math.min(draftIndex, drafts.length - 1)]: match[2] });
        setShowErrors(true);
      }
      toast({ title: "Could not record transactions", description: error?.message, variant: "destructive" });
    },
  });

  const save = () => {
    setShowErrors(true);
    setServerErrors({});
    if (errors.some((row) => row.length > 0)) return;
    mutation.mutate();
  };

  const closeWorkspace = () => {
    if (mutation.isPending) return;
    setOpen(false);
    reset();
  };

  const workspace = (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-3 sm:px-6 sm:py-4">
        {presentation === "inline" ? (
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">Record transactions</h2>
            <p className="mt-0.5 text-xs font-normal text-muted-foreground">
              Stage several buys or sells, then save them together.
            </p>
          </div>
        ) : (
          <DialogHeader className="min-w-0 flex-1">
            <DialogTitle>Record transactions</DialogTitle>
          </DialogHeader>
        )}
        {presentation === "inline" && (
          <Button type="button" variant="ghost" onClick={closeWorkspace} disabled={mutation.isPending} data-testid={`button-${testIdPrefix}-close`}>
            Close
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
        {compact ? <CompactFundEntry equity={isDirectEquity} rows={drafts} setRows={setDrafts} portfolios={portfolios} entities={entities || []} errors={errors.map((row, index) => showErrors ? [...row, ...(serverErrors[index] ? [serverErrors[index]] : [])] : [])} disabled={mutation.isPending} prefix={testIdPrefix} /> : drafts.map((draft, index) => (
          <DraftRow
            key={draft.id}
            draft={draft}
            index={index}
            portfolios={portfolios}
            entities={entities || []}
            isMutualFund={isMutualFund}
            open={open}
            errors={showErrors ? [...errors[index], ...(serverErrors[index] ? [serverErrors[index]] : [])] : []}
            unitLabel={unitLabel}
            priceLabel={priceLabel}
            nameLabel={nameLabel}
            testIdPrefix={testIdPrefix}
            update={(change) => setDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, ...change } : item))}
            duplicate={() => setDrafts((current) => {
              const position = current.findIndex((item) => item.id === draft.id);
              const copy = { ...draft, id: nextDraftId++ };
              return [...current.slice(0, position + 1), copy, ...current.slice(position + 1)];
            })}
            remove={() => setDrafts((current) => current.filter((item) => item.id !== draft.id))}
            canRemove={drafts.length > 1}
          />
        ))}
        <Button type="button" variant="outline" disabled={mutation.isPending} className="w-full" onClick={() => setDrafts((current) => [...current, compact ? { ...makeDraft(), portfolioId: current[0].portfolioId, entityId: current[0].entityId, holdingId: current[0].holdingId, name: current[0].name, ticker: current[0].ticker, categoryId: current[0].categoryId, creatingCategory: current[0].creatingCategory, newCategoryName: current[0].newCategoryName } : newDraft(portfolios)])} data-testid={`button-${testIdPrefix}-add-row`}>
          <Plus className="mr-2 size-4" /> Add row
        </Button>
      </div>
      <DialogFooter className="shrink-0 border-t bg-background px-4 py-3 sm:px-6 sm:py-4">
        <Button variant="outline" onClick={closeWorkspace} disabled={mutation.isPending} data-testid={`button-${testIdPrefix}-cancel`}>
          {presentation === "inline" ? "Close" : "Cancel"}
        </Button>
        <Button onClick={save} disabled={mutation.isPending} data-testid={`button-${testIdPrefix}-save`}>
          {mutation.isPending ? "Saving…" : `Save ${drafts.length} transaction${drafts.length === 1 ? "" : "s"}`}
        </Button>
      </DialogFooter>
    </>
  );

  if (presentation === "inline") {
    return (
      <div className="w-full" data-testid={`${testIdPrefix}-workspace`}>
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => setOpen(true)}
            data-testid={`button-${testIdPrefix}-open`}
            aria-expanded={open}
          >
             <ArrowLeftRight className="mr-2 size-4" /> {isMutualFund ? "Add transaction" : "Record Buy / Sell"}
          </Button>
        </div>
        {open && (
          <Card className="mt-4 overflow-hidden border-primary/20 shadow-sm">
            <CardContent className="flex max-h-[calc(100dvh-8rem)] min-h-[32rem] flex-col gap-0 p-0">
              {workspace}
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(value) => { if (mutation.isPending) return; setOpen(value); if (!value) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" data-testid={`button-${testIdPrefix}-open`}>
           <ArrowLeftRight className="mr-2 size-4" /> {isMutualFund ? "Add transaction" : "Record Buy / Sell"}
        </Button>
      </DialogTrigger>
      <DialogContent className={cn("flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0", compact ? "sm:max-w-6xl" : "sm:max-w-3xl")}>
        {workspace}
      </DialogContent>
    </Dialog>
  );
}