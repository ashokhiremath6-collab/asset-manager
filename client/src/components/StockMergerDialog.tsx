import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { stockMergerInput, mergerAmounts, type StockMergerInput } from "@shared/stock-merger";
import { assetDateToIso } from "@shared/asset-date";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { ActionsMenu } from "@/components/ActionsMenu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/hooks/use-toast";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const empty = () => ({ actionType: "MERGER", costAllocationPercent: "", originalMarketPrice: "", eligibilityDate: "",
  mode: "EXISTING", sourceHoldingId: "", expectedVersion: "0", entityId: "",
  oldName: "", oldQuantity: "", originalCost: "", originalPurchaseDate: "",
  newName: "", newTicker: "", newIsin: "", exchange: "NSE", ratioOld: "1", ratioNew: "1",
  receivedQuantity: "", mergerDate: today(), valuationDate: today(), marketPrice: "",
  currency: "INR", fractionalCash: "0", fractionalSettlement: "RECEIVED", cashDate: "", notes: "" } as Record<string, string>);

export function StockMergerDialog({ portfolioId }: { portfolioId: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outline" onClick={() => setOpen(true)} data-testid="button-merger-shares">Merger / demerger shares</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      {open && <MergerForm portfolioId={portfolioId} onClose={() => setOpen(false)} />}
    </Dialog>
  </>;
}

function MergerForm({ portfolioId, onClose }: { portfolioId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState(empty);
  const [sourceSearch, setSourceSearch] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [review, setReview] = useState<StockMergerInput | null>(null);
  const [eligibility, setEligibility] = useState<any>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [undoId, setUndoId] = useState<string | null>(null);
  const [settlement, setSettlement] = useState<{ eventId: string; requestId: string; amount: string; date: string; notes: string } | null>(null);
  const { data: book, isLoading, error: loadError } = useQuery<any>({
    queryKey: ["stock-mergers", portfolioId], queryFn: () => api.getStockMergers(portfolioId),
  });
  const { data: owners = [] } = useQuery<any[]>({ queryKey: ["/api/entities"], queryFn: api.getEntities });
  const change = (key: string, value: string) => { setForm(f => ({ ...f, [key]: value })); setError(""); };
  const chooseSource = (id: string) => {
    const h = book.holdings.find((row: any) => row.id === id);
    if (!h) return;
    setForm(f => ({ ...f, sourceHoldingId: id, entityId: h.entityId || "", expectedVersion: String(h.version),
      oldName: h.companyName, oldQuantity: String(h.quantity), originalCost: String(h.purchaseValue ?? h.quantity * (h.avgCost || 0)),
      originalPurchaseDate: assetDateToIso(h.purchaseDate) || "", currency: h.currency || "INR" }));
  };
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["holdings"] });
    await queryClient.invalidateQueries({ predicate: q =>
      ["stock-mergers", "trade-transactions", "direct-equity-complete-history", "direct-equity-consolidated-holdings",
        "dashboard", "/api/dashboard", "/api/portfolios", "gains-summary", "performance"].some(k => q.queryKey.includes(k)),
    });
  };
  const run = async (operation: () => Promise<unknown>, message: string) => {
    setBusy(true); setError("");
    try {
      await operation(); await refresh();
      toast({ title: message }); setReview(null); setForm(empty()); setRequestId(crypto.randomUUID()); setUndoId(null); setSettlement(null);
    } catch (e: any) { setError(e.message || "Could not save. Your draft has been kept."); }
    finally { setBusy(false); }
  };
  const prepare = async () => {
    const numbers = ["expectedVersion", "oldQuantity", "originalCost", "ratioOld", "ratioNew", "receivedQuantity", "marketPrice", "fractionalCash"];
    const raw: any = { ...form, requestId, sourceHoldingId: form.sourceHoldingId || null,
      entityId: form.entityId || book.portfolioOwnerId || null, cashDate: form.cashDate || null,
      costAllocationPercent: form.actionType === "DEMERGER" && form.costAllocationPercent.trim() !== "" ? Number(form.costAllocationPercent) : null,
      originalMarketPrice: form.actionType === "DEMERGER" && form.originalMarketPrice.trim() !== "" ? Number(form.originalMarketPrice) : null,
      eligibilityDate: form.actionType === "DEMERGER" ? form.eligibilityDate || form.mergerDate : null };
    for (const key of numbers) raw[key] = form[key].trim() === "" ? NaN : Number(form[key]);
    raw.newIsin = raw.newIsin.toUpperCase(); raw.newTicker = raw.newTicker.toUpperCase();
    if (raw.actionType === "DEMERGER") {
      if (!form.eligibilityDate) { setError("Enter the eligibility / record date. Entitlement is based on shares held at that day's close, even if they were sold before allotment."); return; }
      if (raw.costAllocationPercent == null) { setError("Enter the company's published acquisition-cost percentage allocated to the new company."); return; }
      if (!raw.sourceHoldingId) { setError("Select the original holding."); return; }
      setBusy(true);
      try {
        const preview: any = await api.previewStockDemerger(portfolioId, raw.sourceHoldingId, raw.eligibilityDate, {
          allocationPercent: String(raw.costAllocationPercent), receivedQuantity: form.receivedQuantity,
          ratioOld: form.ratioOld, ratioNew: form.ratioNew, newTicker: raw.newTicker, newIsin: raw.newIsin,
          allotmentDate: raw.mergerDate,
        });
        raw.oldQuantity = preview.eligibleQuantity; raw.originalCost = preview.eligibleCost;
        raw.originalPurchaseDate = preview.purchaseDate; raw.eligibilityVersion = preview.eligibilityVersion;
        raw.targetEligibilityVersion = preview.targetEligibilityVersion;
        if (raw.valuationDate < preview.latestTradeDate) throw new Error(`Choose a valuation date on or after ${preview.latestTradeDate}, the latest recorded trade.`);
        setEligibility(preview);
      } catch (error) { setError(error instanceof Error ? error.message : "Could not reconstruct record-date eligibility."); return; }
      finally { setBusy(false); }
    }
    if (raw.oldQuantity * raw.ratioNew / raw.ratioOld - raw.receivedQuantity > 1e-7) {
      if (raw.fractionalSettlement === "PENDING") { raw.fractionalCash = 0; raw.cashDate = null; }
    } else delete raw.fractionalSettlement;
    const result = stockMergerInput.safeParse(raw);
    if (!result.success) { setError(result.error.issues.map(i => `${i.path.join(" ")}: ${i.message}`).join(" ")); return; }
    setError(""); setReview(result.data);
  };
  const field = (key: string, label: string, type = "text", disabled = false) => <div className="space-y-1" key={key}>
    <Label htmlFor={`merger-${key}`}>{label}</Label>
    <Input id={`merger-${key}`} value={form[key]} type={type} step={type === "number" ? "any" : undefined}
      disabled={disabled || busy} onChange={e => change(key, e.target.value)} />
  </div>;
  const existing = form.mode === "EXISTING";
  const demerger = form.actionType === "DEMERGER";
  const actionLabel = demerger ? "Demerger" : "Merger";
  const amounts = review ? mergerAmounts(review) : null;
  return <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" onInteractOutside={e => { if (busy) e.preventDefault(); }} onEscapeKeyDown={e => { if (busy) e.preventDefault(); }}>
    <DialogHeader><DialogTitle>Shares received through a {actionLabel.toLowerCase()}</DialogTitle>
      <DialogDescription>{demerger ? "Keep the original shares and add the new company's shares. Split existing cost using the published allocation; no cash purchase is recorded."
        : "Non-cash share exchange. Original cost is carried forward; this is not a fresh cash purchase."}</DialogDescription></DialogHeader>
    {(error || loadError) && <p role="alert" className="text-sm text-destructive">{error || String(loadError)}</p>}
    {isLoading ? <p>Loading holdings…</p> : !book ? <p>Merger entry could not be loaded.</p> : review ? <div className="space-y-4">
      <h3 className="font-semibold">Review before saving</h3>
      <p>{review.oldName}: {review.oldQuantity} shares {demerger ? "eligible on the record date; plus" : "→"} {review.newName}: {review.receivedQuantity} shares allotted</p>
      {demerger && eligibility && <div className="rounded border p-3 text-sm space-y-1">
        <p data-testid="demerger-eligibility-review">Eligibility / record date: {review.eligibilityDate}. Allotment date: {review.mergerDate}.
          {" "}Entitlement uses {review.oldQuantity} original shares held at the eligibility-date close, not today's balance.
          Sales after that date do not reduce the new-share entitlement.</p>
        <p>Current original shares retained: {eligibility.currentQuantity}. Original basis after replaying later trades: {review.currency} {Number(eligibility.sourceCurrentCost).toLocaleString("en-IN", { maximumFractionDigits: 2 })}.</p>
        <p>Receiving company after entry: {eligibility.receivingCurrentQuantity} shares; current basis {review.currency} {Number(eligibility.receivingCurrentCost).toLocaleString("en-IN", { maximumFractionDigits: 2 })}.</p>
        <p>{eligibility.verifiedHistory ? "Actual acquisition history reconciles; later trades are preserved."
          : "Saved position evidence only. Complete dated acquisition payments are missing, so allocation-attributed XIRR remains unavailable."}</p>
      </div>}
      <p>Owner: {owners.find(o => o.id === review.entityId)?.name || "Unassigned"} · {actionLabel} date: {review.mergerDate}</p>
      {demerger && <p>Cost retained in original company: {review.currency} {(review.originalCost * (100 - review.costAllocationPercent!) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}.
        Published allocation to new company: {review.costAllocationPercent}%.</p>}
      <p>Cost carried forward: {review.currency} {amounts!.carriedCost.toLocaleString("en-IN", { maximumFractionDigits: 2 })}.
        Original purchase: {review.originalPurchaseDate}.</p>
      {review.fractionalSettlement === "PENDING"
        ? <p data-testid="fractional-pending-review">Fractional entitlement pending: {(amounts!.entitlement - review.receivedQuantity).toFixed(6)} share.
          {" "}Cost held separately: {review.currency} {amounts!.fractionalCost.toLocaleString("en-IN", { maximumFractionDigits: 2 })}.
          No cash received, no realised gain and no XIRR receipt recorded. Record actual cash here when paid.</p>
        : <p>Fractional-share cash: {review.currency} {review.fractionalCash} {review.cashDate ? `on ${review.cashDate}` : ""}.</p>}
      <p className="text-sm text-muted-foreground">
        {demerger ? "The original share quantity and purchase date will be retained."
          : review.mode === "EXISTING" ? "The old position will be exchanged in full." : "No old holding will be removed."}
        {" "}Received shares will be added to the same owner's matching holding, or a new holding created.
        Do not save if these shares are already included in a current statement.
      </p>
      <p className="text-sm text-muted-foreground">{demerger
        ? "Allocation-attributed XIRR uses evidenced original payments and the published split. Combined XIRR preserves actual cash flows. Incomplete lineage or valuation stays unavailable; no cash purchase is invented."
        : "Per-security XIRR is shown as unavailable for merger-linked positions rather than treating carried cost as a cash payment."}</p>
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={() => setReview(null)}>Back</Button>
        <Button disabled={busy} onClick={() => run(() => api.saveStockMerger(portfolioId, review), `${actionLabel} recorded`)} data-testid="button-confirm-merger">{busy ? "Saving…" : `Confirm ${actionLabel.toLowerCase()}`}</Button>
      </div>
    </div> : <>
      <div className="space-y-2">
        <Label>Corporate action</Label>
        <Select value={form.actionType} onValueChange={actionType => setForm(f => ({ ...f, actionType, mode: "EXISTING",
          sourceHoldingId: "", expectedVersion: "0", oldName: "", oldQuantity: "", originalCost: "", originalPurchaseDate: "",
          costAllocationPercent: "", originalMarketPrice: "" }))}>
          <SelectTrigger aria-label="Corporate action"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="MERGER">Merger — replace original shares</SelectItem>
            <SelectItem value="DEMERGER">Demerger — retain original shares</SelectItem></SelectContent>
        </Select>
      </div>
      {!demerger &&
      <div className="space-y-2">
        <Label>Entry type</Label>
        <Select value={form.mode} onValueChange={mode => setForm(f => ({ ...f, mode, sourceHoldingId: "", expectedVersion: "0", oldName: "", oldQuantity: "", originalCost: "", originalPurchaseDate: "" }))}>
          <SelectTrigger aria-label="Merger entry type"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="EXISTING">Convert an existing holding</SelectItem><SelectItem value="RECEIVED">Old holding is not in the app</SelectItem></SelectContent>
        </Select>
      </div>}
      {existing ? <div className="space-y-2">
        <Label>Original holding</Label>
        <Input aria-label="Search original holdings" placeholder="Search company, ticker or owner…"
          value={sourceSearch} onChange={event => setSourceSearch(event.target.value)} />
        <select aria-label="Original holding" value={form.sourceHoldingId}
          className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          onChange={event => { chooseSource(event.target.value); setSourceSearch(""); }}>
          <option value="" disabled>{demerger ? "Choose the original company" : "Choose shares to exchange"}</option>
          {book.holdings.filter((h: any) => h.id === form.sourceHoldingId ||
            [h.companyName, h.ticker, owners.find(o => o.id === h.entityId)?.name || "Unassigned"]
              .join(" ").toLowerCase().includes(sourceSearch.trim().toLowerCase()))
            .map((h: any) => <option key={h.id} value={h.id}>
            {h.companyName} · {owners.find(o => o.id === h.entityId)?.name || "Unassigned"} · {h.quantity} shares
          </option>)}
        </select>
        {sourceSearch.trim() && !book.holdings.some((h: any) =>
          [h.companyName, h.ticker, owners.find(o => o.id === h.entityId)?.name || "Unassigned"]
            .join(" ").toLowerCase().includes(sourceSearch.trim().toLowerCase())) &&
          <p role="status" className="text-sm text-muted-foreground">No matching holding in this portfolio.</p>}
      </div> : <div className="space-y-2">
        <Label>Owner</Label>
        <Select value={form.entityId || book.portfolioOwnerId || "unassigned"} onValueChange={value => change("entityId", value === "unassigned" ? "" : value)} disabled={!!book.portfolioOwnerId}>
          <SelectTrigger aria-label="Merger owner"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="unassigned">Unassigned</SelectItem>{owners.map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}</SelectContent>
        </Select>
      </div>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {field("oldName", "Original company", "text", existing)}
        {field("oldQuantity", demerger ? "Current original shares (eligibility reconstructed at review)" : "Old shares surrendered", "number", existing)}
        {field("originalCost", demerger ? "Current original acquisition basis (reconstructed at review)" : "Original total acquisition cost", "number", existing)}
        {field("originalPurchaseDate", "Original purchase date", "date", existing && !!assetDateToIso(book.holdings.find((h: any) => h.id === form.sourceHoldingId)?.purchaseDate))}
        {field("newName", "Receiving company")}
        {field("newTicker", "Receiving ticker")}
        {field("newIsin", "Receiving ISIN (optional with ticker)")}
        <div className="space-y-1"><Label>Exchange</Label><Select value={form.exchange} onValueChange={v => change("exchange", v)}>
          <SelectTrigger aria-label="Receiving exchange"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="NSE">NSE</SelectItem><SelectItem value="BSE">BSE</SelectItem></SelectContent></Select></div>
        {field("ratioOld", "Ratio: for every old shares", "number")}
        {field("ratioNew", "Ratio: receive new shares", "number")}
        {field("receivedQuantity", "Actual new shares allotted", "number")}
        {demerger && field("costAllocationPercent", "Published cost allocation to new company (%)", "number")}
        {demerger && field("originalMarketPrice", "Original share price at valuation date", "number")}
        {demerger && <div className="space-y-1">
          {field("eligibilityDate", "Eligibility / record date", "date")}
          <p className="text-xs text-muted-foreground">Required for a demerger. Shares held at this day's close determine entitlement.
            Selling some or all original shares afterward—even before allotment—does not cancel the new shares.
            If eligibility and allotment are on the same date, enter that date in both fields.</p>
        </div>}
        {field("mergerDate", demerger ? "Demerger / allotment date" : "Merger / allotment date", "date")}
        {field("marketPrice", "Receiving share price at valuation date", "number")}
        {field("valuationDate", "Valuation date", "date")}
        {field("currency", "Currency (e.g. INR)", "text", existing)}
        <div className="space-y-1">
          <Label htmlFor="fractional-settlement-status">Fractional-share payment</Label>
          <select id="fractional-settlement-status" value={form.fractionalSettlement}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            onChange={e => change("fractionalSettlement", e.target.value)}>
            <option value="RECEIVED">Received — enter actual payment</option>
            <option value="PENDING">Pending — no cash received yet</option>
          </select>
          {form.fractionalSettlement === "PENDING" && <p className="text-xs text-muted-foreground">The whole shares can be recorded now. The unpaid fraction is retained as evidence, not included as cash or an estimated portfolio value.</p>}
        </div>
        {field("fractionalCash", "Cash received for fractional share", "number", form.fractionalSettlement === "PENDING")}
        {field("cashDate", "Fractional cash receipt date", "date", form.fractionalSettlement === "PENDING")}
        {field("notes", "Reference / notes")}
      </div>
      {demerger && <p className="text-xs text-muted-foreground">Use the company's published tax-cost allocation, not the share ratio or today's market-value ratio. Record one entry for each owner. Review reconstructs eligible shares and cost at the record-date close, then replays later trades without changing them. Enter the official record date if it differs from allotment.</p>}
      <p className="text-xs text-muted-foreground">This entry adds the allotted shares. Do not enter it again if they are already included in your holdings. To edit a saved corporate action, undo it below and enter the corrected details.</p>
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={prepare} disabled={busy}>Review {actionLabel.toLowerCase()}</Button></div>
      {settlement && <div className="rounded border p-3 space-y-2" data-testid="fractional-settlement-form">
        <h3 className="font-medium">Record actual fractional-share payment</h3>
        <p className="text-sm text-muted-foreground">This records one cash receipt. It does not add shares, change the original allotment or create a bank credit.</p>
        <Label htmlFor="fractional-receipt-amount">Actual amount received</Label>
        <Input id="fractional-receipt-amount" type="number" step="any" value={settlement.amount}
          onChange={e => setSettlement({ ...settlement, amount: e.target.value })} />
        <Label htmlFor="fractional-receipt-date">Actual receipt date</Label>
        <Input id="fractional-receipt-date" type="date" value={settlement.date}
          onChange={e => setSettlement({ ...settlement, date: e.target.value })} />
        <Label htmlFor="fractional-receipt-notes">Payment reference</Label>
        <Input id="fractional-receipt-notes" value={settlement.notes}
          onChange={e => setSettlement({ ...settlement, notes: e.target.value })} />
        <div className="flex gap-2">
          <Button variant="outline" disabled={busy} onClick={() => setSettlement(null)}>Cancel payment entry</Button>
          <Button disabled={busy || !(Number(settlement.amount) > 0) || !settlement.date || !settlement.notes.trim()}
            onClick={() => void run(() => api.settleStockMergerFraction(portfolioId, settlement.eventId, {
              requestId: settlement.requestId, amount: Number(settlement.amount), date: settlement.date, notes: settlement.notes,
            }), "Fractional payment recorded")}>Confirm actual payment</Button>
        </div>
      </div>}
      {!!book.events.length && <div className="border-t pt-3 space-y-2"><h3 className="font-medium">Recorded mergers / demergers</h3>
        {book.events.map((event: any) => <div className="flex items-center justify-between gap-2 text-sm" key={event.id}>
          <span>{event.input?.actionType === "DEMERGER" ? "Demerger: " : ""}{event.input?.oldName} → {event.input?.newName} · {event.input?.mergerDate} · {event.status === "UNDONE" ? "Undone" : "Recorded"}</span>
          {event.status === "APPLIED" && event.input?.fractionalSettlement === "PENDING" &&
            (event.fractionalSettlement
              ? <span className="text-sm">Fractional cash received: {event.input.currency} {Number(event.fractionalSettlement.amount).toLocaleString("en-IN")} on {event.fractionalSettlement.date}</span>
              : <Button variant="outline" disabled={busy} onClick={() => setSettlement({
                eventId: event.id, requestId: crypto.randomUUID(), amount: "", date: today(), notes: "",
              })}>Record fractional payment</Button>)}
          {event.status === "APPLIED" && <ActionsMenu triggerLabel="Merger actions" items={[{ label: event.input?.actionType === "DEMERGER" ? "Undo demerger" : "Undo merger", destructive: true, disabled: busy, onSelect: () => setUndoId(event.id) }]} />}
        </div>)}
      </div>}
    </>}
    <ConfirmDialog open={!!undoId} onOpenChange={open => { if (!open) setUndoId(null); }} title="Undo the complete merger / demerger?"
      description="Restore both share positions and their costs, and reverse all non-cash legs together. Later changes can block undo. Original audit evidence is retained."
      confirmLabel={book?.events.find((e: any) => e.id === undoId)?.input?.actionType === "DEMERGER" ? "Undo demerger" : "Undo merger"}
      onConfirm={() => { const id = undoId; if (id) void run(() => api.undoStockMerger(portfolioId, id), "Corporate action undone"); }} />
  </DialogContent>;
}