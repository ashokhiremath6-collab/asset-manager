import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { lrsApi, LRS_TYPE_GROUPS, type LrsInvestmentType } from "@/lib/lrs-api";
import { assetDateInputValue, assetDateToIso } from "@shared/asset-date";

type Props = { open: boolean; onOpenChange: (open: boolean) => void; entry?: any; entities: any[]; onOpenManageAdvisors: () => void; onSaved?: (id: string) => void };
const blank = { name: "", advisorId: "", investmentType: "" as LrsInvestmentType | "", entityId: "", currency: "USD", purchaseDate: "", valuationDate: "", quantity: "", avgCost: "", marketPrice: "", purchaseValue: "", currentValue: "", couponRate: "", maturityDate: "", isin: "", notes: "" };
const num = (value: unknown) => value === "" || value == null ? null : Number(value);

export function LrsEntryDialog({ open, onOpenChange, entry, entities, onOpenManageAdvisors, onSaved }: Props) {
  const { toast } = useToast(); const qc = useQueryClient();
  const advisorsQuery = useQuery({ queryKey: ["lrs-advisors"], queryFn: lrsApi.advisors });
  const advisors = advisorsQuery.data || [];
  const [draft, setDraft] = useState<any>(blank);
  const imported = !!entry && !entry.isManualEntry;
  useEffect(() => {
    if (!open) return;
    setDraft(entry ? {
      ...blank, name: entry.name || entry.companyName || "", advisorId: entry.advisorId || "",
      investmentType: entry.investmentType || "", entityId: entry.entityId || "",
      currency: entry.currency || "USD", purchaseDate: assetDateInputValue(entry.purchaseDate),
      valuationDate: assetDateInputValue(entry.valuationDate || entry.asOfDate),
      maturityDate: assetDateInputValue(entry.maturityDate),
      quantity: entry.quantity ?? "", avgCost: entry.avgCost ?? "", marketPrice: entry.marketPrice ?? "",
      purchaseValue: entry.purchaseValue ?? "", currentValue: entry.currentValue ?? "",
      couponRate: entry.couponRate ?? "", isin: entry.isin || entry.rawRowJson?.ISIN || "", notes: entry.notes || "",
    } : { ...blank, entityId: entities[0]?.id || "" });
  }, [open, entry, entities]);
  const save = useMutation({
    mutationFn: () => {
      const purchaseDate = assetDateToIso(draft.purchaseDate);
      const valuationDate = assetDateToIso(draft.valuationDate);
      const maturityDate = draft.maturityDate ? assetDateToIso(draft.maturityDate) : null;
      if (!imported && (!valuationDate || (draft.purchaseDate && !purchaseDate) || (draft.maturityDate && !maturityDate))) throw new Error("Enter dates as DD-MM-YY or YYYY-MM-DD.");
      const body = imported
        ? { advisorId: draft.advisorId || null, investmentType: draft.investmentType, ...(debt ? { couponRate: num(draft.couponRate) } : {}) }
        : {
          name: draft.name.trim(), investmentType: draft.investmentType, advisorId: draft.advisorId,
          entityId: draft.entityId, currency: draft.currency, purchaseDate: purchaseDate || null, valuationDate,
          quantity: num(draft.quantity), avgCost: num(draft.avgCost), marketPrice: num(draft.marketPrice),
          purchaseValue: num(draft.purchaseValue), currentValue: num(draft.currentValue), couponRate: num(draft.couponRate),
          maturityDate, isin: draft.isin.trim().toUpperCase() || null, notes: draft.notes.trim() || null,
        };
      return lrsApi.saveEntry(entry?.id, body);
    },
    onSuccess: (saved: any) => {
      qc.invalidateQueries({ queryKey: ["lrs-holdings"] });
      qc.invalidateQueries({ queryKey: ["lrs-headline"] });
      qc.invalidateQueries({ queryKey: ["lrs-aggregate-xirr"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["family"] });
      toast({ title: entry ? "Entry updated" : "Entry added" });
      onOpenChange(false);
      onSaved?.(saved?.id || saved?.holdingId || entry?.id);
    },
    onError: (e: any) => toast({ title: "Could not save entry", description: e.message, variant: "destructive" }),
  });
  const set = (key: string, value: string) => setDraft((d: any) => ({ ...d, [key]: value }));
  const debt = draft.investmentType === "BONDS & DEBENTURES" || draft.investmentType.startsWith("ELN");
  const missingAssignment = !draft.advisorId || !draft.investmentType;
  const invalidManual = missingAssignment || !draft.name.trim() || !draft.entityId || draft.purchaseValue === "" || draft.currentValue === "" || !draft.valuationDate.trim();
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>{entry ? "Edit LRS entry" : "Record an investment"}</DialogTitle></DialogHeader>
    <p className="text-xs text-muted-foreground">{imported ? "Imported evidence is preserved. Only its advisor and investment type can be assigned here." : "Manual register entry. Values stay in their native currency and retain the date you provide."}</p>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id="lrs-entry-name" label="Name *"><Input id="lrs-entry-name" data-testid="lrs-entry-name" disabled={imported} value={draft.name} onChange={e => set("name", e.target.value)} autoFocus /></Field>
      <Field id="lrs-entry-owner" label="Owner *"><Select disabled={imported} value={draft.entityId} onValueChange={v => set("entityId", v)}><SelectTrigger id="lrs-entry-owner" data-testid="lrs-entry-owner"><SelectValue placeholder="Select owner" /></SelectTrigger><SelectContent>{entities.map(e => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent></Select></Field>
      <Field id="lrs-entry-advisor" label="Advisor *"><Select value={draft.advisorId} onValueChange={v => set("advisorId", v)}><SelectTrigger id="lrs-entry-advisor" data-testid="lrs-entry-advisor"><SelectValue placeholder="Select an existing advisor" /></SelectTrigger><SelectContent>{advisors.map(a => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent></Select>{advisorsQuery.isError && <p className="mt-1 text-xs text-destructive">Advisors could not be loaded. Retry before saving.</p>}<p className="mt-1 text-xs text-muted-foreground">Step 1: create advisors before recording investments. <Button type="button" variant="link" className="h-auto p-0" onClick={onOpenManageAdvisors}>Manage advisors</Button></p></Field>
      <Field id="lrs-entry-type" label="Investment type *"><Select value={draft.investmentType} onValueChange={v => set("investmentType", v)}><SelectTrigger id="lrs-entry-type" data-testid="lrs-entry-type"><SelectValue placeholder="Select investment type" /></SelectTrigger><SelectContent><TypeGroup label="Equity" values={LRS_TYPE_GROUPS.EQUITY} /><TypeGroup label="Fixed Income" values={LRS_TYPE_GROUPS["FIXED INCOME"]} /><TypeGroup label="Alternative Funds" values={LRS_TYPE_GROUPS.ALTERNATIVE} /><TypeGroup label="Cash balances" values={LRS_TYPE_GROUPS.CASH} /></SelectContent></Select>{["BANK CASH", "SAVINGS", "INVESTMENT ACCOUNT"].includes(draft.investmentType) && <p className="mt-1 text-xs text-muted-foreground">Cash balance only. Enter each currency separately; do not include investments held in the account or duplicate this balance in Bank Cash. XIRR does not apply.</p>}</Field>
      <Field id="lrs-entry-currency" label="Currency"><Select disabled={imported} value={draft.currency} onValueChange={v => set("currency", v)}><SelectTrigger id="lrs-entry-currency" data-testid="lrs-entry-currency"><SelectValue /></SelectTrigger><SelectContent>{["USD","SGD","EUR","GBP","INR","HKD","JPY"].map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></Field>
      <Field id="lrs-entry-purchase-date" label="Purchase date"><Input id="lrs-entry-purchase-date" data-testid="lrs-entry-purchase-date" disabled={imported} value={draft.purchaseDate} placeholder="DD-MM-YY" onChange={e => set("purchaseDate", e.target.value)} /></Field>
      <Field id="lrs-entry-valuation-date" label="Valuation date *"><Input id="lrs-entry-valuation-date" data-testid="lrs-entry-valuation-date" disabled={imported} value={draft.valuationDate} placeholder="DD-MM-YY" onChange={e => set("valuationDate", e.target.value)} /></Field>
      <Field id="lrs-entry-purchase-value" label="Invested value *"><Input id="lrs-entry-purchase-value" data-testid="lrs-entry-purchase-value" disabled={imported} type="number" step="any" value={draft.purchaseValue} onChange={e => set("purchaseValue", e.target.value)} /></Field>
      <Field id="lrs-entry-current-value" label="Current value *"><Input id="lrs-entry-current-value" data-testid="lrs-entry-current-value" disabled={imported} type="number" step="any" value={draft.currentValue} onChange={e => set("currentValue", e.target.value)} /></Field>
      <Field id="lrs-entry-quantity" label="Quantity / units (optional)"><Input id="lrs-entry-quantity" disabled={imported} type="number" step="any" value={draft.quantity} onChange={e => set("quantity", e.target.value)} /></Field>
      <Field id="lrs-entry-avg-cost" label="Average cost (optional)"><Input id="lrs-entry-avg-cost" disabled={imported} type="number" step="any" value={draft.avgCost} onChange={e => set("avgCost", e.target.value)} /></Field>
      <Field id="lrs-entry-market-price" label="Market price (optional)"><Input id="lrs-entry-market-price" disabled={imported} type="number" step="any" value={draft.marketPrice} onChange={e => set("marketPrice", e.target.value)} /></Field>
      {debt && <><Field id="lrs-entry-coupon-rate" label="Coupon reference rate % (annual, optional)"><Input id="lrs-entry-coupon-rate" type="number" min="0" step="any" value={draft.couponRate} onChange={e => set("couponRate", e.target.value)} aria-describedby="lrs-coupon-rate-help" /></Field><Field id="lrs-entry-maturity-date" label="Maturity date"><Input id="lrs-entry-maturity-date" disabled={imported} value={draft.maturityDate} placeholder="DD-MM-YY" onChange={e => set("maturityDate", e.target.value)} /></Field><p id="lrs-coupon-rate-help" className="col-span-2 text-xs text-muted-foreground">Reference rate only, not a guaranteed or fixed return. For floating-rate notes, a rate alone does not establish the benchmark, spread or reset schedule. Leave unknown rates blank. Record actual dated coupon receipts in history; no future payments are estimated.</p></>}
      <Field id="lrs-entry-isin" label="ISIN (optional)"><Input id="lrs-entry-isin" disabled={imported} value={draft.isin} onChange={e => set("isin", e.target.value.toUpperCase())} /></Field>
      <div className="sm:col-span-2"><Label htmlFor="lrs-entry-notes">Notes</Label><Textarea id="lrs-entry-notes" disabled={imported} value={draft.notes} onChange={e => set("notes", e.target.value)} rows={3} /></div>
    </div>
    <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button data-testid="lrs-entry-save" disabled={save.isPending || (imported ? missingAssignment : invalidManual)} onClick={() => save.mutate()}>{save.isPending ? "Saving..." : "Save entry"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) { return <div><Label htmlFor={id} className="mb-1.5 block">{label}</Label>{children}</div>; }
function TypeGroup({ label, values }: { label: string; values: readonly LrsInvestmentType[] }) { return <SelectGroup><SelectLabel>{label}</SelectLabel>{values.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectGroup>; }