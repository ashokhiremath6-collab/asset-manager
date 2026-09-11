import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ActionsMenu } from "@/components/ActionsMenu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { lrsCouponTermsCaption } from "@shared/lrs-coupon-coverage";
import { lrsApi, type LrsHistoryRecord, type LrsHistoryAction, type LrsHistoryPayload } from "@/lib/lrs-api";
import { useToast } from "@/hooks/use-toast";
import { resolveInvestmentCurrency } from "@shared/investment-currency";
import { isLrsIncomeAction } from "@shared/lrs-record-history";
import { isLrsCouponInstrument } from "@shared/lrs-entry";

type Props = { open: boolean; onOpenChange: (open: boolean) => void; holding?: any; onOpenSetup: () => void; onReopenCurrent: (holding: any) => void; transactionEntryMode?: boolean; inrReturn?: { status: string; value: number | null; reason: string | null; valuationDate: string | null } };
type HistoryDraft = {
  action: LrsHistoryAction; tradeDate: string; quantity: string; price: string;
  fees: string; currency: string; notes: string; grossAmount: string; taxWithheld: string;
};
const empty: HistoryDraft = { action: "BUY", tradeDate: "", quantity: "", price: "", fees: "0", currency: "USD", notes: "", grossAmount: "", taxWithheld: "0" };

export function LrsRecordHistoryDialog({ open, onOpenChange, holding, onOpenSetup, onReopenCurrent, transactionEntryMode = false, inrReturn }: Props) {
  const qc = useQueryClient(); const { toast } = useToast();
  const nativeCurrency = resolveInvestmentCurrency(holding) || "";
  const couponInstrument = isLrsCouponInstrument(holding?.investmentType);
  const saving = useRef(false);
  const saveRequest = useRef<{ signature: string; id: string } | null>(null);
  const [draft, setDraft] = useState<HistoryDraft>(empty); const [editing, setEditing] = useState<LrsHistoryRecord | null>(null);
  const [removing, setRemoving] = useState<LrsHistoryRecord | null>(null);
  const [conflict, setConflict] = useState<{ kind: "edit" | "delete"; recordId: string } | null>(null);
  const [reopening, setReopening] = useState(false);
  const query = useQuery({ queryKey: ["lrs-history", holding?.id], queryFn: () => lrsApi.history(holding.id), enabled: open && !!holding?.id });
  const summaryOnly = !!holding?.rawRowJson?.summaryOnly;
  const hasCurrentSuccessor = !!query.data?.currentHoldingId && query.data.currentHoldingId !== holding?.id;
  const ready = query.isSuccess && !!holding?.advisorId && !!holding?.investmentType && !summaryOnly && query.data?.isWritable !== false;
  useEffect(() => { if (open) { setDraft({ ...empty, currency: nativeCurrency }); setEditing(null); setConflict(null); saveRequest.current = null; } }, [open, holding?.id, nativeCurrency]);
  const mutation = useMutation({
    mutationFn: () => {
      const common = { tradeDate: draft.tradeDate, currency: draft.currency.trim(), notes: draft.notes.trim() || null };
      const payload: LrsHistoryPayload = draft.action === "DIVIDEND" || draft.action === "INTEREST"
        ? { ...common, action: draft.action, grossAmount: Number(draft.grossAmount), taxWithheld: Number(draft.taxWithheld || 0) }
        : draft.action === "SPLIT"
        ? { ...common, action: "SPLIT", quantity: Number(draft.quantity) }
        : { ...common, action: draft.action, quantity: Number(draft.quantity), price: Number(draft.price), fees: Number(draft.fees || 0) };
      if (editing) return lrsApi.updateHistory(holding.id, editing.id, { ...payload, version: editing.version });
      const signature = JSON.stringify([holding.id, payload]);
      if (saveRequest.current?.signature !== signature) saveRequest.current = { signature, id: crypto.randomUUID() };
      return lrsApi.addHistory(holding.id, payload, saveRequest.current.id);
    },
    onSuccess: () => {
      invalidateHistory();
      setEditing(null);
      setDraft({ ...empty, currency: nativeCurrency });
      saveRequest.current = null;
      toast({ title: transactionEntryMode ? "Transaction recorded" : "History recorded", description: "XIRR will refresh using dated purchases, payments and the current valuation. Coupon payments do not change units or bank balances." });
      if (transactionEntryMode) onOpenChange(false);
    },
    onError: (e: any) => {
      const stale = String(e.message).startsWith("409:");
      if (stale) {
        // A create can conflict because the investment itself was revised.
        // Refresh its writability/successor even when no history row is edited.
        if (editing) setConflict({ kind: "edit", recordId: editing.id });
        qc.invalidateQueries({ queryKey: ["lrs-history", holding.id] });
      }
      toast({
        title: stale ? (editing ? "This record has a newer revision" : "Investment details changed") : "Could not save history",
        description: stale
          ? (editing ? "Review the latest revision before retrying. Your entered draft has been kept." : "Review the refreshed investment status before retrying. Your entered draft has been kept.")
          : e.message,
        variant: "destructive",
      });
    },
    onSettled: () => { saving.current = false; },
  });
  const remove = useMutation({
    mutationFn: (record: LrsHistoryRecord) => lrsApi.deleteHistory(holding.id, record.id, record.version),
    onSuccess: () => { invalidateHistory(); setRemoving(null); toast({ title: "History record deleted", description: "XIRR and remaining units were refreshed from the effective history." }); },
    onError: (e: any, record) => { if (String(e.message).startsWith("409:")) { setConflict({ kind: "delete", recordId: record.id }); qc.invalidateQueries({ queryKey: ["lrs-history", holding.id] }); } toast({ title: String(e.message).startsWith("409:") ? "This record has a newer revision" : "Could not delete record", description: String(e.message).startsWith("409:") ? "Review the latest revision before choosing delete again." : e.message, variant: "destructive" }); },
  });
  function invalidateHistory() {
    qc.invalidateQueries({ queryKey: ["lrs-history"] });
    qc.invalidateQueries({ queryKey: ["lrs-holdings"] });
    qc.invalidateQueries({ queryKey: ["lrs-headline"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: ["family"] });
    // History-derived performance is read-time data, never a holding balance write.
    qc.invalidateQueries({ predicate: query => query.queryKey.some(key => typeof key === "string" && /xirr|performance/i.test(key)) });
  }
  const edit = (record: LrsHistoryRecord) => { setEditing(record); setDraft({ action: record.action, tradeDate: record.tradeDate, quantity: record.quantity == null ? "" : String(record.quantity), price: record.price == null ? "" : String(record.price), fees: String(record.fees ?? 0), currency: record.currency, notes: record.notes || "", grossAmount: record.grossAmount == null ? "" : String(record.grossAmount), taxWithheld: String(record.taxWithheld ?? 0) }); };
  const isIncome = isLrsIncomeAction(draft.action);
  const incomeLabel = draft.action === "INTEREST" ? "coupon" : "dividend";
  const isSplit = draft.action === "SPLIT";
  const gross = Number(draft.grossAmount);
  const withheld = Number(draft.taxWithheld || 0);
  const validDividend = draft.grossAmount !== "" && Number.isFinite(gross) && gross > 0 && Number.isFinite(withheld) && withheld >= 0 && withheld <= gross;
  const validTrade = draft.quantity !== "" && Number.isFinite(Number(draft.quantity)) && Number(draft.quantity) > 0 && draft.price !== "" && Number.isFinite(Number(draft.price)) && Number(draft.price) >= 0 && Number.isFinite(Number(draft.fees || 0)) && Number(draft.fees || 0) >= 0 && (draft.action !== "SELL" || Number(draft.fees || 0) <= Number(draft.quantity) * Number(draft.price));
  const validSplit = draft.quantity !== "" && Number.isFinite(Number(draft.quantity)) && Number(draft.quantity) !== 0;
  const valid = ready && !conflict && !!draft.tradeDate && /^[A-Z]{3}$/.test(draft.currency.trim()) && (isIncome ? validDividend : isSplit ? validSplit : validTrade);
  const showDividends = isIncome || query.data?.transactions.some(record => isLrsIncomeAction(record.action));
  const reviewLatest = () => {
    if (!conflict) return;
    const latest = query.data?.transactions.find(record => record.id === conflict.recordId);
    if (!latest) { setEditing(null); setRemoving(null); setConflict(null); toast({ title: "The record no longer exists" }); return; }
    if (conflict.kind === "edit") setEditing(latest);
    else { setRemoving(null); }
    setConflict(null);
  };
  const reopenCurrent = async () => {
    if (!query.data?.currentHoldingId) return;
    setReopening(true);
    try {
      const response = await fetch("/api/portfolios/lrs-holdings", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load current investments");
      const holdings = await response.json();
      const current = holdings.find((item: any) => item.id === query.data!.currentHoldingId);
      if (!current) throw new Error("The current investment could not be found");
      onReopenCurrent(current);
    } catch (e: any) { toast({ title: "Could not reopen current investment", description: e.message, variant: "destructive" }); }
    finally { setReopening(false); }
  };
  return <><Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
    <DialogHeader><DialogTitle>{transactionEntryMode ? "Record new transaction" : couponInstrument ? "Purchase / sale / coupon history" : "Purchase / sale / dividend history"} — {holding?.name || holding?.companyName}</DialogTitle></DialogHeader>
    <p className="text-sm text-muted-foreground"><strong>{transactionEntryMode ? "Record transaction:" : "Transaction history:"}</strong> Purchases and sales update calculated XIRR and, when the history is complete, the remaining units shown in LRS. Split adjustments change projected units with zero cash and zero cost; they are only recorded when you explicitly choose Split adjustment. Investment values still use the current valuation, and bank balances are unchanged.</p>
    {couponInstrument && <p className="rounded-md border bg-muted/40 p-3 text-sm" data-testid="lrs-coupon-help"><strong>{lrsCouponTermsCaption(holding)}.</strong> Calculated XIRR uses recorded purchase costs, recorded net coupon receipts through the valuation date, sale/redemption proceeds and the remaining dated market value. Record each coupon on its actual receipt date. The coupon rate is informational: future or conditional coupons are not assumed, and unpaid accrued interest is not a cash receipt. Any accrued interest already included in the quoted market value must not be added again.</p>}
    {!transactionEntryMode && query.isSuccess && <div className="rounded-md border bg-muted/40 p-3 text-sm" data-testid="lrs-history-xirr">
      <strong>Calculated XIRR (INR): </strong>
      {inrReturn?.status === "calculated" && inrReturn.value != null
        ? <>{inrReturn.value.toFixed(2)}% <span className="text-muted-foreground">· INR · valuation {inrReturn.valuationDate}</span></>
        : <span className="text-muted-foreground">Unavailable — {inrReturn?.reason || "complete dated history and dated FX are required."}</span>}
      <p className="mt-1 text-xs text-muted-foreground">Each purchase, receipt and ending value is converted to INR at its respective dated exchange rate before calculating XIRR.</p>
      <p className="mt-1 text-xs text-muted-foreground">Dividends and coupons use net cash after tax. Cash flows after the valuation date wait for a newer valuation.</p>
      {couponInstrument && <>
        <p className="mt-2 text-xs text-muted-foreground">{query.data.xirr?.coverageExplanation}</p>
        <p className="mt-2">Statement-reported return (original currency basis unverified; not comparable to INR XIRR): {holding.statementReportedXirr == null ? "Not provided" : `${holding.statementReportedXirr}%`}</p>
        <h4 className="mt-3 font-medium">Coupon cash flows at valuation {query.data.xirr?.valuationDate || "unavailable"}</h4>
        {!query.data.xirr?.couponFlows?.length ? <p>No effective coupon receipts recorded. Payment schedule and completeness are unverified.</p> :
          <ul className="mt-1 space-y-1">{query.data.xirr.couponFlows.map(row => <li key={row.id}>
            {row.date} · {row.currency} · Gross {row.gross ?? "unknown"} · Withheld {row.withheld ?? "unknown"} · Net {row.net ?? "unknown"} — {row.treatment === "included" ? "Included in calculated XIRR" : row.treatment === "after-valuation" ? "Excluded: after terminal valuation" : "Not included: XIRR unavailable"}
          </li>)}</ul>}
      </>}
    </div>}
    {query.isSuccess && !ready && <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">{summaryOnly ? "This is an aggregate summary row, so investment history cannot be recorded against it." : query.data?.reason || "Choose an advisor and investment type in Investment setup before adding or editing history."} {!summaryOnly && !hasCurrentSuccessor && <Button variant="link" className="h-auto p-0" onClick={onOpenSetup}>Open setup</Button>} {hasCurrentSuccessor && <Button variant="link" className="h-auto p-0" disabled={reopening} onClick={reopenCurrent}>{reopening ? "Opening…" : "Reopen current investment"}</Button>}</div>}
    {conflict && <div role="alert" className="rounded-md border border-destructive p-3 text-sm"><strong>Version conflict:</strong> a fresh revision is shown in the table. Your draft has not been reset. <Button variant="outline" size="sm" className="ml-2" disabled={query.isFetching} onClick={reviewLatest}>{query.isFetching ? "Loading latest…" : "Review latest revision"}</Button></div>}
    {!transactionEntryMode && <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm [&_th]:p-2 [&_td]:p-2 [&_th]:whitespace-nowrap [&_td]:whitespace-nowrap"><thead><tr className="border-b bg-muted/50 text-left"><th>Date</th><th>Action</th><th>Quantity</th><th>Unit price</th><th>Charges</th><th>Currency</th>{showDividends && <><th>Gross income</th><th>Tax withheld</th></>}<th>{showDividends ? "Net cash amount" : "Cash amount"}</th><th>Source</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
      {query.isLoading ? <tr><td colSpan={showDividends ? 11 : 9}>Loading history…</td></tr> : query.isError ? <tr><td className="text-destructive" colSpan={showDividends ? 11 : 9}>History could not be loaded: {(query.error as Error).message}</td></tr> : (query.data?.transactions || []).length === 0 ? <tr><td className="text-muted-foreground" colSpan={showDividends ? 11 : 9}>No purchase, sale, or dividend records yet.</td></tr> : (query.data?.transactions || []).map(record => <tr key={record.id} className="border-b">
        <td>{record.tradeDate}</td><td>{record.action === "INTEREST" ? "Coupon payment" : record.action === "DIVIDEND" ? "Dividend" : record.action === "SPLIT" ? "Split adjustment" : record.action}</td>
        <td>{record.quantity ?? "—"}</td><td>{record.price ?? "—"}</td><td>{isLrsIncomeAction(record.action) ? "—" : record.fees ?? 0}</td><td>{record.currency}</td>
        {showDividends && <><td>{record.grossAmount ?? "—"}</td><td>{record.taxWithheld ?? "—"}</td></>}
        <td>{record.action === "SPLIT" ? 0 : isLrsIncomeAction(record.action) ? record.netAmount ?? "—" : record.amount ?? "—"}</td>
        <td>{record.source} · v{record.version}</td>
        <td><ActionsMenu triggerLabel={`Actions for history ${record.id}`} items={[{ label: "Edit record", disabled: !ready, onSelect: () => edit(record) }, { label: "Delete record", destructive: true, disabled: !ready, onSelect: () => setRemoving(record) }]} /></td>
      </tr>)}
    </tbody></table></div>}
    <div className="grid gap-3 sm:grid-cols-3">
       <Field id="lrs-history-action" label="Action"><Select disabled={!ready} value={draft.action} onValueChange={action => setDraft({ ...draft, action: action as LrsHistoryAction })}><SelectTrigger id="lrs-history-action" data-testid="lrs-history-action"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="BUY">Purchase</SelectItem><SelectItem value="SELL">Sale / redemption</SelectItem>{(couponInstrument || draft.action === "INTEREST") && <SelectItem value="INTEREST">Coupon payment</SelectItem>}{!transactionEntryMode && <><SelectItem value="DIVIDEND">Dividend</SelectItem><SelectItem value="SPLIT">Split adjustment</SelectItem></>}</SelectContent></Select></Field>
       <Field id="lrs-history-date" label={isIncome ? "Payment date" : "Date"}><Input data-testid="lrs-history-date" id="lrs-history-date" type="date" value={draft.tradeDate} onChange={e => setDraft({ ...draft, tradeDate: e.target.value })} disabled={!ready} /></Field>
      <Field id="lrs-history-currency" label="Currency"><Input data-testid="lrs-history-currency" id="lrs-history-currency" value={draft.currency} maxLength={3} onChange={e => setDraft({ ...draft, currency: e.target.value.toUpperCase() })} disabled={!ready} /></Field>
      {isIncome ? <>
        <Field id="lrs-history-gross-amount" label={`Gross ${incomeLabel} amount`}><Input data-testid="lrs-history-gross-amount" id="lrs-history-gross-amount" type="number" min="0" step="any" value={draft.grossAmount} onChange={e => setDraft({ ...draft, grossAmount: e.target.value })} disabled={!ready} /></Field>
        <Field id="lrs-history-tax-withheld" label="Tax withheld (optional)"><Input data-testid="lrs-history-tax-withheld" id="lrs-history-tax-withheld" type="number" min="0" step="any" value={draft.taxWithheld} onChange={e => setDraft({ ...draft, taxWithheld: e.target.value })} disabled={!ready} aria-describedby="lrs-history-tax-help" /></Field>
        <Field id="lrs-history-net-amount" label="Net amount received"><Input data-testid="lrs-history-net-amount" id="lrs-history-net-amount" readOnly value={validDividend ? String(Number((gross - withheld).toFixed(10))) : ""} placeholder="Calculated automatically" /></Field>
        <p id="lrs-history-tax-help" className={`text-xs sm:col-span-3 ${withheld < 0 || (draft.grossAmount !== "" && withheld > gross) ? "text-destructive" : "text-muted-foreground"}`}>
          {withheld < 0 ? "Tax withheld cannot be negative." : draft.grossAmount !== "" && withheld > gross ? `Tax withheld cannot exceed the gross ${incomeLabel}.` : `Net amount = gross ${incomeLabel} minus tax withheld. XIRR uses this net receipt on the payment date.`}
        </p>
      </> : isSplit ? <>
        <Field id="lrs-history-quantity" label="Signed unit adjustment"><Input data-testid="lrs-history-quantity" id="lrs-history-quantity" type="number" step="any" value={draft.quantity} onChange={e => setDraft({ ...draft, quantity: e.target.value })} disabled={!ready} /></Field>
        <div className="sm:col-span-2 rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">A split adds or removes units without recording a purchase, sale, fee, or cash flow. Enter the explicit signed change, for example +285.</div>
      </> : <>
        <Field id="lrs-history-quantity" label="Quantity"><Input data-testid="lrs-history-quantity" id="lrs-history-quantity" type="number" min="0" step="any" value={draft.quantity} onChange={e => setDraft({ ...draft, quantity: e.target.value })} disabled={!ready} /></Field>
        <Field id="lrs-history-price" label="Unit price"><Input data-testid="lrs-history-price" id="lrs-history-price" type="number" min="0" step="any" value={draft.price} onChange={e => setDraft({ ...draft, price: e.target.value })} disabled={!ready} /></Field>
        <Field id="lrs-history-fees" label="Charges"><Input data-testid="lrs-history-fees" id="lrs-history-fees" type="number" min="0" step="any" value={draft.fees} onChange={e => setDraft({ ...draft, fees: e.target.value })} disabled={!ready} /></Field>
      </>}
      <div className="sm:col-span-3"><Field id="lrs-history-notes" label="Notes"><Textarea data-testid="lrs-history-notes" id="lrs-history-notes" value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} disabled={!ready} /></Field></div>
    </div>
    <DialogFooter>{!transactionEntryMode && <Button data-testid="lrs-history-add" variant="outline" disabled={!ready || mutation.isPending} onClick={() => { setEditing(null); setDraft({ ...empty, currency: nativeCurrency }); saveRequest.current = null; }}>Add new</Button>}<Button data-testid="lrs-history-save" disabled={!valid || mutation.isPending} onClick={() => { if (!valid || saving.current) return; saving.current = true; mutation.mutate(); }}>{mutation.isPending ? "Saving…" : editing ? "Save correction" : transactionEntryMode ? "Record transaction" : "Record history"}</Button></DialogFooter>
  </DialogContent></Dialog><ConfirmDialog open={!!removing} onOpenChange={o => !o && setRemoving(null)} title="Delete history record?" description="This removes the record from active history and recalculates XIRR and remaining units. Investment values continue to use the current valuation, and bank balances remain unchanged." confirmLabel="Delete record" onConfirm={() => removing && remove.mutate(removing)} /></>;
}
function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) { return <div><Label htmlFor={id} className="mb-1 block">{label}</Label>{children}</div>; }