import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { ArrowLeft, Copy, FilePenLine, Plus, Save, Search, Trash2, X, } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/hooks/use-toast";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import {
  stockTradeMatchesPosition,
  validateStockTradeDraft,
} from "@/lib/stock-position";
import { activeTradeRows, resolveEditableTrade } from "@/lib/trade-lineage";

type Holding = any;
type Trade = any;
type Draft = { id: number; action: "BUY" | "SELL"; tradeDate: string; quantity: string; price: string; notes: string };
let draftId = 1;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const money = (value: unknown, currency = "INR") => new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value || 0));
const num = (value: unknown) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 4 });

function newDraft(): Draft { return { id: draftId++, action: "BUY", tradeDate: today(), quantity: "", price: "", notes: "" }; }

export default function StockPosition() {
  const { portfolioId, snapshotId, holdingId } = useParams<{
    portfolioId: string;
    snapshotId: string;
    holdingId: string;
  }>();
  const { toast } = useToast();
  const client = useQueryClient();
  const [drafts, setDrafts] = useState<Draft[]>([newDraft()]);
  const [showErrors, setShowErrors] = useState(false);
  const [editing, setEditing] = useState<Trade | null>(null);
  const [deleting, setDeleting] = useState<Trade | null>(null);
  const holdingsQuery = useQuery<Holding[]>({
    queryKey: ["stock-position-holdings", snapshotId],
    queryFn: () => api.getSnapshotHoldings(snapshotId),
    enabled: !!snapshotId,
  });
  const holding = holdingsQuery.data?.find((item) => item.id === holdingId);
  const tradesQuery = useQuery<Trade[]>({ queryKey: ["trade-transactions"], queryFn: api.getTradeTransactions });
  const trades = useMemo(() => !holding ? [] : (tradesQuery.data || [])
    .filter((trade) => stockTradeMatchesPosition(trade, { holdingId, portfolioId, holding }))
    .sort((a, b) =>
      String(b.tradeDate || "").localeCompare(String(a.tradeDate || "")) ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || ""))),
  [tradesQuery.data, holding, holdingId, portfolioId]);
  const errors = drafts.map((draft) => validateStockTradeDraft(draft, today()));
  const saveBatch = useMutation({
    mutationFn: () => {
      if (!holding || !portfolioId) throw new Error("This position is missing its portfolio identity.");
      const transactions = drafts.map((draft) => ({
        action: draft.action,
        quantity: Number(draft.quantity),
        price: Number(draft.price), tradeDate: assetDateToIso(draft.tradeDate), notes: draft.notes.trim() || undefined,
      }));
      return api.recordStockHistory(portfolioId, snapshotId, holdingId, transactions);
    },
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["trade-transactions"] });
      client.invalidateQueries({ queryKey: ["stock-position-holdings", snapshotId] });
      setDrafts([newDraft()]); setShowErrors(false); toast({ title: "Share history saved", description: `${drafts.length} transaction ${drafts.length === 1 ? "was" : "were"} recorded without changing the current balance.` });
    },
    onError: (error: Error) => toast({ title: "Batch was not saved", description: error.message, variant: "destructive" }),
  });
  const updateTrade = useMutation({
    mutationFn: (trade: Trade) => api.updateTradeTransaction(trade.id, { action: trade.action, tradeDate: trade.tradeDate, quantity: Number(trade.quantity), price: trade.price === "" ? null : Number(trade.price), notes: trade.notes || null }),
    onSuccess: () => { client.invalidateQueries({ queryKey: ["trade-transactions"] }); client.invalidateQueries({ queryKey: ["stock-position-holdings", snapshotId] }); setEditing(null); toast({ title: "Correction recorded", description: editing?.entryMode === "HISTORY_ONLY" ? "The original history row is retained and the current balance is unchanged." : "The original row is retained and the corrected transaction has been applied to the current balance." }); },
    onError: (error: Error) => toast({ title: "Correction failed", description: error.message, variant: "destructive" }),
  });
  const deleteTrade = useMutation({
    mutationFn: (id: string) => api.deleteTradeTransaction(id),
    onSuccess: () => { client.invalidateQueries({ queryKey: ["trade-transactions"] }); client.invalidateQueries({ queryKey: ["stock-position-holdings", snapshotId] }); setDeleting(null); toast({ title: "Transaction reversed", description: deleting?.entryMode === "HISTORY_ONLY" ? "The audit record is retained and the current balance is unchanged." : "The audit record is retained and its effect has been removed from the current balance." }); },
    onError: (error: Error) => toast({ title: "Could not reverse trade", description: error.message, variant: "destructive" }),
  });
  if (holdingsQuery.isLoading) return <div className="space-y-5"><Skeleton className="h-8 w-72" /><Skeleton className="h-44 w-full" /><Skeleton className="h-72 w-full" /></div>;
  if (holdingsQuery.isError) return <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-7"><h1 className="text-lg font-semibold">Position data is unavailable</h1><p className="mt-1 text-sm text-muted-foreground">The register could not be read. No ledger changes were made.</p><Button className="mt-4" onClick={() => holdingsQuery.refetch()}>Try again</Button></div>;
  if (!holding) return <div className="rounded-lg border bg-card p-8"><h1 className="text-lg font-semibold">Position not found</h1><p className="mt-1 text-sm text-muted-foreground">This position may belong to a superseded snapshot.</p><Link href="/portfolio" className="mt-4 inline-flex text-sm font-medium text-primary">Return to Direct Stocks</Link></div>;
  const gain = Number(holding.gainValue ?? Number(holding.currentValue || 0) - Number(holding.purchaseValue || 0));
  const activeTrades = activeTradeRows(trades);
  const ledgerUnits = activeTrades.reduce((total, trade) => {
    const quantity = Number(trade.quantity) || 0;
    return total + (trade.action === "BUY" ? quantity : trade.action === "SELL" ? -quantity : 0);
  }, 0);
  const holdingUnits = Number(holding.quantity) || 0;
  const unitDifference = ledgerUnits - holdingUnits;
  const historyTallies = Math.abs(unitDifference) <= Math.max(0.000001, Math.abs(holdingUnits) * 0.00001);
  return <div className="mx-auto max-w-[1500px] space-y-5 pb-10 animate-in fade-in duration-300">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
      <div><Link href="/portfolio" className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[.13em] text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" /> Direct stocks</Link>
        <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-semibold tracking-tight">{holding.companyName}</h1><Badge variant="outline" className="font-mono">{holding.ticker || "UNLISTED"}</Badge>{holding.livePriced && <Badge className="bg-emerald-800 hover:bg-emerald-800">Live price</Badge>}</div>
        <p className="mt-1 text-sm text-muted-foreground">{holding.entityName || "Unassigned entity"} <span className="px-1.5">/</span> {holding.portfolioName || "Direct Equity"} <span className="px-1.5">/</span> ISIN {holding.isin || "not recorded"}</p></div>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link href={`/research?company=${encodeURIComponent(holding.companyName)}${holding.ticker ? `&ticker=${encodeURIComponent(holding.ticker)}` : ""}&from=${encodeURIComponent(`/portfolio/stock/${portfolioId}/${snapshotId}/${holdingId}`)}`}>
            <Search className="mr-1.5 size-3.5" /> Open research
          </Link>
        </Button>
        <div className="rounded-md border border-border bg-muted/40 px-4 py-2 text-right"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground">Position value</p><p className="font-mono text-lg font-semibold" data-private>{money(holding.currentValue, holding.currency)}</p></div>
      </div>
    </div>
    <section className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-6">
      {[["Units", num(holding.quantity)], ["Average cost", money(holding.avgCost, holding.currency)], ["Market price", money(holding.marketPrice, holding.currency)], ["Invested value", money(holding.purchaseValue, holding.currency)], ["Unrealized gain", `${gain >= 0 ? "+" : ""}${money(gain, holding.currency)} · ${Number(holding.gainPct || 0).toFixed(2)}%`], ["Since-inception XIRR", holding.irr == null ? "—" : `${Number(holding.irr).toFixed(2)}%`]].map(([label, value], index) => <div key={label} className="bg-card px-4 py-3"><p className="text-[10px] font-semibold uppercase tracking-[.12em] text-muted-foreground">{label}</p><p data-private data-testid={label === "Since-inception XIRR" ? "text-stock-position-xirr" : undefined} className={`mt-1 font-mono text-sm font-medium ${index === 4 ? gain >= 0 ? "text-emerald-700" : "text-destructive" : index === 5 && holding.irr != null ? Number(holding.irr) >= 0 ? "text-emerald-700" : "text-destructive" : ""}`}>{value}</p></div>)}
    </section>
    <section className="rounded-lg border border-border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/30 px-5 py-3"><div><h2 className="font-semibold">Record share history</h2><p className="text-xs text-muted-foreground">Add past or newly completed transactions. Current units and valuation will not change.</p></div><Button variant="outline" size="sm" onClick={() => setDrafts((rows) => [...rows, newDraft()])}><Plus className="mr-1.5 size-3.5" /> Add row</Button></div>
      <div className="overflow-x-auto"><div className="min-w-[920px] p-4"><div className="grid grid-cols-[100px_138px_1fr_1fr_1fr_1.4fr_76px] gap-3 px-2 pb-2 text-[10px] font-semibold uppercase tracking-[.12em] text-muted-foreground"><span>Action</span><span>Date</span><span>Quantity</span><span>Price</span><span>Total value</span><span>Memo</span><span /></div>
      {drafts.map((draft, index) => <div key={draft.id} className={`mb-2 rounded-md border p-2 ${showErrors && errors[index].length ? "border-destructive/60 bg-destructive/5" : "border-border bg-background"}`}><div className="grid grid-cols-[100px_138px_1fr_1fr_1fr_1.4fr_76px] items-center gap-3">
        <div className="flex rounded border p-0.5"><button onClick={() => setDrafts(rows => rows.map(row => row.id === draft.id ? {...row, action:"BUY"} : row))} className={`flex-1 rounded px-2 py-1 text-xs font-semibold ${draft.action === "BUY" ? "bg-emerald-800 text-white" : "text-muted-foreground"}`}>BUY</button><button onClick={() => setDrafts(rows => rows.map(row => row.id === draft.id ? {...row, action:"SELL"} : row))} className={`flex-1 rounded px-2 py-1 text-xs font-semibold ${draft.action === "SELL" ? "bg-destructive text-white" : "text-muted-foreground"}`}>SELL</button></div>
        {(["tradeDate","quantity","price"] as const).map(field => <Input key={field} type={field === "tradeDate" ? "date" : "number"} value={draft[field]} onChange={(event) => setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,[field]:event.target.value} : row))} className="h-9 font-mono text-xs" />)}
        <div className="h-9 rounded-md border bg-muted/30 px-3 py-2 text-right font-mono text-xs" data-private>{Number(draft.quantity) > 0 && Number(draft.price) > 0 ? money(Number(draft.quantity) * Number(draft.price), holding.currency) : "—"}</div>
        <Input value={draft.notes} placeholder="Broker note or rationale" onChange={(event) => setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,notes:event.target.value} : row))} className="h-9 text-xs" />
        <div className="flex gap-1"><Button variant="ghost" size="icon" title="Duplicate row" onClick={() => setDrafts(rows => { const i=rows.indexOf(draft); return [...rows.slice(0,i+1), {...draft,id:draftId++}, ...rows.slice(i+1)]; })}><Copy className="size-3.5" /></Button><Button variant="ghost" size="icon" disabled={drafts.length === 1} title="Remove row" onClick={() => setDrafts(rows => rows.filter(row => row.id !== draft.id))}><X className="size-3.5" /></Button></div>
      </div>{showErrors && errors[index].map(error => <p key={error} className="mt-1 pl-[113px] text-xs text-destructive">{error}</p>)}</div>)}</div></div>
      <div className="flex items-center justify-between border-t bg-muted/20 px-5 py-3"><p className="text-xs text-muted-foreground">Stock, portfolio, and owner are verified and locked by the server. This is record-only.</p><Button disabled={saveBatch.isPending} onClick={() => {setShowErrors(true); if (!errors.some(row => row.length)) saveBatch.mutate();}}><Save className="mr-2 size-4" />{saveBatch.isPending ? "Saving history…" : `Save ${drafts.length} transaction${drafts.length === 1 ? "" : "s"}`}</Button></div>
    </section>
    <section className="rounded-lg border border-border bg-card"><div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3"><div><h2 className="font-semibold">Transaction audit trail</h2><p className="text-xs text-muted-foreground">Corrections create a replacement; reversals remain visible. You can correct an old row again—the latest active version will open.</p></div><div className="flex items-center gap-2"><Badge variant={historyTallies ? "default" : "destructive"} data-testid="badge-stock-history-tally">{historyTallies ? "History tallies" : `${num(Math.abs(unitDifference))} unit difference`}</Badge><Badge variant="outline">{trades.length} entries</Badge></div></div>
      {tradesQuery.isLoading ? (
        <div className="p-5"><Skeleton className="h-24 w-full" /></div>
      ) : trades.length === 0 ? (
        <div className="p-8 text-center">
          <p className="font-medium">No recorded share history</p>
          <p className="mt-1 text-sm text-muted-foreground">Add purchases and sales above without changing the current position balance.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-muted/30 text-left text-[10px] uppercase tracking-[.12em] text-muted-foreground">
              <tr><th className="px-5 py-3">Date</th><th className="py-3">Action</th><th className="py-3 text-right">Quantity</th><th className="py-3 text-right">Price</th><th className="py-3 text-right">Amount</th><th className="py-3 text-right">Realized gain</th><th className="py-3">Audit status</th><th className="px-5 py-3" /></tr>
            </thead>
            <tbody>{trades.map(trade => {
              const isReversal = !!trade.reversalOfTransactionId;
              const isReplacement = !!trade.correctionOfTransactionId;
              const hasBeenReversed = trades.some((candidate) => candidate.reversalOfTransactionId === trade.id);
               const editableTrade = resolveEditableTrade(trade, trades);
               const canEdit = !!editableTrade;
               const canReverse = !isReversal && !hasBeenReversed;
              return <tr key={trade.id} className="border-t border-border/70 hover:bg-muted/25">
                <td className="px-5 py-3 font-mono text-xs">{formatAssetDate(trade.tradeDate)}</td>
                <td><Badge variant="outline" className={trade.action === "BUY" ? "border-emerald-700/40 text-emerald-800" : "border-destructive/40 text-destructive"}>{trade.action}</Badge></td>
                <td className="text-right font-mono text-xs" data-private>{num(trade.quantity)}</td>
                <td className="text-right font-mono text-xs" data-private>{money(trade.price, trade.currency)}</td>
                <td className="text-right font-mono text-xs" data-private>{money(trade.amount ?? Number(trade.quantity) * Number(trade.price), trade.currency)}</td>
                <td className={`text-right font-mono text-xs ${Number(trade.realizedGain) >= 0 ? "text-emerald-700" : "text-destructive"}`} data-private>{trade.realizedGain == null ? "—" : money(trade.realizedGain, trade.currency)}</td>
                <td>{isReversal ? <Badge variant="secondary">Reversal</Badge> : hasBeenReversed ? <Badge variant="secondary">Superseded</Badge> : isReplacement ? <Badge variant="secondary">Replacement</Badge> : trade.entryMode === "HISTORY_ONLY" ? <Badge className="bg-slate-700 hover:bg-slate-700">History only</Badge> : <Badge variant="outline">Balance applied</Badge>}</td>
                <td className="px-5"><div className="flex justify-end gap-1">
                   <Button size="icon" variant="ghost" disabled={!canEdit} title={canEdit ? editableTrade?.id === trade.id ? "Correct transaction" : "Correct the latest active version of this transaction" : "This transaction was reversed without a replacement"} onClick={() => editableTrade && setEditing({...editableTrade, tradeDate: editableTrade.tradeDate?.slice(0,10) || "", quantity:String(editableTrade.quantity || ""), price: editableTrade.price == null ? "" : String(editableTrade.price), notes:editableTrade.notes || ""})}><FilePenLine className="size-3.5" /></Button>
                   <Button size="icon" variant="ghost" disabled={!canReverse} title={canReverse ? "Reverse transaction" : "Only the latest active transaction can be reversed"} onClick={() => setDeleting(trade)}><Trash2 className="size-3.5 text-destructive" /></Button>
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}
    </section>
    {editing && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/30 p-4"><div className="w-full max-w-lg rounded-lg border bg-card shadow-xl"><div className="border-b px-5 py-4"><h2 className="font-semibold">Correct transaction</h2><p className="mt-1 text-xs text-muted-foreground">{editing.entryMode === "HISTORY_ONLY" ? "A replacement entry will be created without changing the current balance." : "The original effect will be reversed, then the corrected transaction will be applied to the current balance."}</p></div><div className="grid gap-3 p-5 sm:grid-cols-2"><Input type="date" value={editing.tradeDate} onChange={e=>setEditing({...editing,tradeDate:e.target.value})} /><Input type="number" value={editing.quantity} onChange={e=>setEditing({...editing,quantity:e.target.value})} /><Input type="number" value={editing.price} onChange={e=>setEditing({...editing,price:e.target.value})} /><Input value={editing.notes} placeholder="Correction memo" onChange={e=>setEditing({...editing,notes:e.target.value})} /></div><div className="flex justify-end gap-2 border-t px-5 py-3"><Button variant="ghost" onClick={()=>setEditing(null)}>Cancel</Button><Button disabled={updateTrade.isPending} onClick={()=>updateTrade.mutate(editing)}>{updateTrade.isPending ? "Saving…" : "Save correction"}</Button></div></div></div>}
    <ConfirmDialog open={!!deleting} onOpenChange={(open)=>!open&&setDeleting(null)} title="Reverse this transaction?" description={deleting?.entryMode === "HISTORY_ONLY" ? "A reversal remains visible in the audit trail. The current position balance will not change." : "A reversal remains visible in the audit trail and removes this transaction's effect from the current balance."} confirmLabel="Reverse transaction" variant="destructive" onConfirm={()=>deleting&&deleteTrade.mutate(deleting.id)} />
  </div>;
}