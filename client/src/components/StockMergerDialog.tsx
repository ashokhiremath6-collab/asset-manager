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
const empty = () => ({ mode: "EXISTING", sourceHoldingId: "", expectedVersion: "0", entityId: "",
  oldName: "", oldQuantity: "", originalCost: "", originalPurchaseDate: "",
  newName: "", newTicker: "", newIsin: "", exchange: "NSE", ratioOld: "1", ratioNew: "1",
  receivedQuantity: "", mergerDate: today(), valuationDate: today(), marketPrice: "",
  currency: "INR", fractionalCash: "0", cashDate: "", notes: "" } as Record<string, string>);

export function StockMergerDialog({ portfolioId }: { portfolioId: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outline" onClick={() => setOpen(true)} data-testid="button-merger-shares">Merger shares</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      {open && <MergerForm portfolioId={portfolioId} onClose={() => setOpen(false)} />}
    </Dialog>
  </>;
}

function MergerForm({ portfolioId, onClose }: { portfolioId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState(empty);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [review, setReview] = useState<StockMergerInput | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [undoId, setUndoId] = useState<string | null>(null);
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
      toast({ title: message }); setReview(null); setForm(empty()); setRequestId(crypto.randomUUID()); setUndoId(null);
    } catch (e: any) { setError(e.message || "Could not save. Your draft has been kept."); }
    finally { setBusy(false); }
  };
  const prepare = () => {
    const numbers = ["expectedVersion", "oldQuantity", "originalCost", "ratioOld", "ratioNew", "receivedQuantity", "marketPrice", "fractionalCash"];
    const raw: any = { ...form, requestId, sourceHoldingId: form.sourceHoldingId || null,
      entityId: form.entityId || book.portfolioOwnerId || null, cashDate: form.cashDate || null };
    for (const key of numbers) raw[key] = form[key].trim() === "" ? NaN : Number(form[key]);
    raw.newIsin = raw.newIsin.toUpperCase(); raw.newTicker = raw.newTicker.toUpperCase();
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
  const amounts = review ? mergerAmounts(review) : null;
  return <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" onInteractOutside={e => { if (busy) e.preventDefault(); }} onEscapeKeyDown={e => { if (busy) e.preventDefault(); }}>
    <DialogHeader><DialogTitle>Shares received through a merger</DialogTitle>
      <DialogDescription>Non-cash share exchange. Original cost is carried forward; this is not a fresh cash purchase.</DialogDescription></DialogHeader>
    {(error || loadError) && <p role="alert" className="text-sm text-destructive">{error || String(loadError)}</p>}
    {isLoading ? <p>Loading holdings…</p> : !book ? <p>Merger entry could not be loaded.</p> : review ? <div className="space-y-4">
      <h3 className="font-semibold">Review before saving</h3>
      <p>{review.oldName}: {review.oldQuantity} shares → {review.newName}: {review.receivedQuantity} shares</p>
      <p>Owner: {owners.find(o => o.id === review.entityId)?.name || "Unassigned"} · Merger date: {review.mergerDate}</p>
      <p>Cost carried forward: {review.currency} {amounts!.carriedCost.toLocaleString("en-IN", { maximumFractionDigits: 2 })}.
        Original purchase: {review.originalPurchaseDate}.</p>
      <p>Fractional-share cash: {review.currency} {review.fractionalCash} {review.cashDate ? `on ${review.cashDate}` : ""}.</p>
      <p className="text-sm text-muted-foreground">
        {review.mode === "EXISTING" ? "The old position will be exchanged in full." : "No old holding will be removed."}
        {" "}Received shares will be added to the same owner's matching holding, or a new holding created.
        Do not save if these shares are already included in a current statement.
      </p>
      <p className="text-sm text-muted-foreground">Per-security XIRR is shown as unavailable for merger-linked positions rather than treating carried cost as a cash payment.</p>
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={() => setReview(null)}>Back</Button>
        <Button disabled={busy} onClick={() => run(() => api.saveStockMerger(portfolioId, review), "Merger recorded")} data-testid="button-confirm-merger">{busy ? "Saving…" : "Confirm merger"}</Button>
      </div>
    </div> : <>
      <div className="space-y-2">
        <Label>Entry type</Label>
        <Select value={form.mode} onValueChange={mode => setForm(f => ({ ...f, mode, sourceHoldingId: "", expectedVersion: "0", oldName: "", oldQuantity: "", originalCost: "", originalPurchaseDate: "" }))}>
          <SelectTrigger aria-label="Merger entry type"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="EXISTING">Convert an existing holding</SelectItem><SelectItem value="RECEIVED">Old holding is not in the app</SelectItem></SelectContent>
        </Select>
      </div>
      {existing ? <div className="space-y-2">
        <Label>Original holding</Label>
        <Select value={form.sourceHoldingId} onValueChange={chooseSource}>
          <SelectTrigger aria-label="Original holding"><SelectValue placeholder="Choose shares to exchange" /></SelectTrigger>
          <SelectContent>{book.holdings.map((h: any) => <SelectItem key={h.id} value={h.id}>
            {h.companyName} · {owners.find(o => o.id === h.entityId)?.name || "Unassigned"} · {h.quantity} shares
          </SelectItem>)}</SelectContent>
        </Select>
      </div> : <div className="space-y-2">
        <Label>Owner</Label>
        <Select value={form.entityId || book.portfolioOwnerId || "unassigned"} onValueChange={value => change("entityId", value === "unassigned" ? "" : value)} disabled={!!book.portfolioOwnerId}>
          <SelectTrigger aria-label="Merger owner"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="unassigned">Unassigned</SelectItem>{owners.map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}</SelectContent>
        </Select>
      </div>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {field("oldName", "Original company", "text", existing)}
        {field("oldQuantity", "Old shares surrendered", "number", existing)}
        {field("originalCost", "Original total acquisition cost", "number", existing)}
        {field("originalPurchaseDate", "Original purchase date", "date", existing && !!assetDateToIso(book.holdings.find((h: any) => h.id === form.sourceHoldingId)?.purchaseDate))}
        {field("newName", "Receiving company")}
        {field("newTicker", "Receiving ticker")}
        {field("newIsin", "Receiving ISIN (optional with ticker)")}
        <div className="space-y-1"><Label>Exchange</Label><Select value={form.exchange} onValueChange={v => change("exchange", v)}>
          <SelectTrigger aria-label="Receiving exchange"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="NSE">NSE</SelectItem><SelectItem value="BSE">BSE</SelectItem></SelectContent></Select></div>
        {field("ratioOld", "Ratio: for every old shares", "number")}
        {field("ratioNew", "Ratio: receive new shares", "number")}
        {field("receivedQuantity", "Actual new shares allotted", "number")}
        {field("mergerDate", "Merger / allotment date", "date")}
        {field("marketPrice", "Receiving share price at valuation date", "number")}
        {field("valuationDate", "Valuation date", "date")}
        {field("currency", "Currency (e.g. INR)", "text", existing)}
        {field("fractionalCash", "Cash received for fractional share", "number")}
        {field("cashDate", "Fractional cash receipt date", "date")}
        {field("notes", "Reference / notes")}
      </div>
      <p className="text-xs text-muted-foreground">This entry adds the allotted shares. Do not enter it again if they are already included in your holdings. To edit a saved merger, undo it below and enter the corrected details.</p>
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={prepare} disabled={busy}>Review merger</Button></div>
      {!!book.events.length && <div className="border-t pt-3 space-y-2"><h3 className="font-medium">Recorded mergers</h3>
        {book.events.map((event: any) => <div className="flex items-center justify-between gap-2 text-sm" key={event.id}>
          <span>{event.input?.oldName} → {event.input?.newName} · {event.input?.mergerDate} · {event.status === "UNDONE" ? "Undone" : "Recorded"}</span>
          {event.status === "APPLIED" && <ActionsMenu triggerLabel="Merger actions" items={[{ label: "Undo merger", destructive: true, disabled: busy, onSelect: () => setUndoId(event.id) }]} />}
        </div>)}
      </div>}
    </>}
    <ConfirmDialog open={!!undoId} onOpenChange={open => { if (!open) setUndoId(null); }} title="Undo the complete merger?"
      description="Restore the original share positions and reverse all merger legs together. Later changes can block undo. Original audit evidence is retained."
      confirmLabel="Undo merger" onConfirm={() => { const id = undoId; if (id) void run(() => api.undoStockMerger(portfolioId, id), "Merger undone"); }} />
  </DialogContent>;
}