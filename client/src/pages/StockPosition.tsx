import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { ArrowLeft, CalendarDays, Copy, Download, Plus, Save, Search, X, } from "lucide-react";
import { api } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import {
  stockTradeMatchesPosition,
  validateStockTradeDraft,
} from "@/lib/stock-position";
import { activeTradeRows } from "@/lib/trade-lineage";
import { isEditableStockHistoryRow, reconcileStockHistory } from "@shared/stock-history-reconciliation";

type Holding = any;
type Trade = any;
type DraftAction = "BUY" | "SELL" | "SUBSCRIPTION" | "REDEMPTION" | "DIVIDEND" | "INTEREST" | "FEE" | "SPLIT";
type Draft = { id: number; sourceId?: string; action: DraftAction; tradeDate: string; quantity: string; price: string; amount: string; withholdingTax: string; notes: string };
let draftId = 1;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const money = (value: unknown, currency = "INR") => new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value || 0));
const num = (value: unknown) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 4 });

function newDraft(): Draft { return { id: draftId++, action: "BUY", tradeDate: today(), quantity: "", price: "", amount: "", withholdingTax: "", notes: "" }; }

function parseDraftDate(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function formatDraftDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function TransactionDatePicker({ value, onChange, testId }: {
  value: string;
  onChange: (value: string) => void;
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = parseDraftDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="h-9 w-full justify-between px-3 font-mono text-xs font-normal"
          aria-label="Choose transaction date"
          data-testid={testId}
        >
          <span>{selected ? formatAssetDate(value) : "Select date"}</span>
          <CalendarDays className="size-3.5 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          captionLayout="dropdown"
          startMonth={new Date(1950, 0)}
          endMonth={new Date(new Date().getFullYear() + 1, 11)}
          onSelect={(date) => {
            if (!date) return;
            onChange(formatDraftDate(date));
            setOpen(false);
          }}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}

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
  const [expectedActiveIds, setExpectedActiveIds] = useState<string[]>([]);
  const [historyDirty, setHistoryDirty] = useState(false);
  const holdingsQuery = useQuery<Holding[]>({
    queryKey: ["stock-position-holdings", snapshotId],
    queryFn: () => api.getSnapshotHoldings(snapshotId),
    enabled: !!snapshotId,
  });
  const holding = holdingsQuery.data?.find((item) => item.id === holdingId);
  const portfoliosQuery = useQuery<any[]>({ queryKey: ["/api/portfolios"], queryFn: api.getPortfolios });
  const portfolio = portfoliosQuery.data?.find(item => item.id === portfolioId);
  const isLrs = portfolio?.type === "FOREIGN_STOCKS";
  const tradesQuery = useQuery<Trade[]>({ queryKey: ["trade-transactions"], queryFn: api.getTradeTransactions });
  const trades = useMemo(() => !holding ? [] : (tradesQuery.data || [])
    .filter((trade) => stockTradeMatchesPosition(trade, { holdingId, portfolioId, holding }))
    .sort((a, b) =>
      String(b.tradeDate || "").localeCompare(String(a.tradeDate || "")) ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || ""))),
  [tradesQuery.data, holding, holdingId, portfolioId]);
  const activeHistoryTrades = useMemo(
    () => activeTradeRows(trades).filter(isEditableStockHistoryRow),
    [trades],
  );
  const activeHistoryVersion = activeHistoryTrades.map(trade => trade.id).sort().join("|");
  useEffect(() => {
    if (!tradesQuery.isSuccess || historyDirty) return;
    const rows = activeHistoryTrades
      .slice()
      .sort((a, b) => String(a.tradeDate || "").localeCompare(String(b.tradeDate || "")) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
      .map(trade => ({
        id: draftId++,
        sourceId: trade.id,
        action: trade.action as DraftAction,
        tradeDate: trade.tradeDate?.slice(0, 10) || "",
        quantity: String(trade.quantity ?? ""),
        price: trade.price == null ? "" : String(trade.price),
        amount: trade.grossAmount != null
          ? String(trade.grossAmount)
          : trade.amount == null ? "" : String(Number(trade.amount) + Number(trade.withholdingTax || 0)),
        withholdingTax: trade.withholdingTax == null ? "" : String(trade.withholdingTax),
        notes: trade.notes || "",
      }));
    setDrafts(rows.length ? rows : [newDraft()]);
    setExpectedActiveIds(activeHistoryTrades.map(trade => trade.id));
  }, [activeHistoryVersion, tradesQuery.isSuccess, historyDirty]);
  const errors = drafts.map((draft) => {
    const rowErrors = validateStockTradeDraft(draft, today());
    if (isLrs && (draft.action === "DIVIDEND" || draft.action === "INTEREST")) {
      const gross = Number(draft.amount);
      const tax = Number(draft.withholdingTax || 0);
      if (!Number.isFinite(tax) || tax < 0 || tax >= gross) rowErrors.push("Withholding tax must be zero or less than the gross payment.");
    }
    return rowErrors;
  });
  const confirmHistory = useMutation({
    mutationFn: () => {
      if (!holding || !portfolioId) throw new Error("This position is missing its portfolio identity.");
      const transactions = drafts.map((draft) => ({
        sourceId: draft.sourceId,
        action: draft.action,
        quantity: ["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? 0 : Number(draft.quantity),
        price: ["DIVIDEND", "INTEREST", "FEE", "SPLIT"].includes(draft.action) ? null : Number(draft.price),
        amount: ["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? Number(draft.amount) : undefined,
        grossAmount: ["DIVIDEND", "INTEREST"].includes(draft.action) ? Number(draft.amount) : undefined,
        withholdingTax: isLrs && ["DIVIDEND", "INTEREST"].includes(draft.action) ? Number(draft.withholdingTax || 0) : undefined,
        taxJurisdiction: isLrs && Number(draft.withholdingTax || 0) > 0 ? "Singapore" : undefined,
        tradeDate: assetDateToIso(draft.tradeDate), notes: draft.notes.trim() || undefined,
      }));
      return api.confirmStockHistory(portfolioId, snapshotId, holdingId, expectedActiveIds, transactions);
    },
    onSuccess: async () => {
      trackEvent("transaction_history_reconstructed", {
        transaction_count: drafts.length,
        asset_scope: isLrs ? "lrs" : "direct_equity",
        reconciled: true,
      });
      setHistoryDirty(false);
      setShowErrors(false);
      await client.invalidateQueries({ queryKey: ["trade-transactions"] });
      await client.invalidateQueries({ queryKey: ["stock-position-holdings", snapshotId] });
      toast({ title: "Full history confirmed", description: `${drafts.length} reconciled transaction${drafts.length === 1 ? " was" : "s were"} recorded. Since-inception XIRR has been refreshed.` });
    },
    onError: (error: Error) => toast({ title: "History was not confirmed", description: error.message, variant: "destructive" }),
  });
  if (holdingsQuery.isLoading) return <div className="space-y-5"><Skeleton className="h-8 w-72" /><Skeleton className="h-44 w-full" /><Skeleton className="h-72 w-full" /></div>;
  if (holdingsQuery.isError) return <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-7"><h1 className="text-lg font-semibold">Position data is unavailable</h1><p className="mt-1 text-sm text-muted-foreground">The register could not be read. No ledger changes were made.</p><Button className="mt-4" onClick={() => holdingsQuery.refetch()}>Try again</Button></div>;
  if (!holding) return <div className="rounded-lg border bg-card p-8"><h1 className="text-lg font-semibold">Position not found</h1><p className="mt-1 text-sm text-muted-foreground">This position may belong to a superseded snapshot.</p><Link href="/portfolio" className="mt-4 inline-flex text-sm font-medium text-primary">Return to Direct Stocks</Link></div>;
  const gain = Number(holding.gainValue ?? Number(holding.currentValue || 0) - Number(holding.purchaseValue || 0));
  const holdingUnits = Number(holding.quantity) || 0;
  const historyReconciliation = reconcileStockHistory(drafts, holdingUnits);
  const ledgerUnits = historyReconciliation.netQuantity;
  const unitDifference = historyReconciliation.difference;
  const historyTallies = historyReconciliation.reconciled;
  return <div className="mx-auto max-w-[1500px] space-y-5 pb-10 animate-in fade-in duration-300">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
        <div><Link href={isLrs ? "/foreign-stocks" : "/portfolio"} className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[.13em] text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" /> {isLrs ? "LRS" : "Direct stocks"}</Link>
        <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-semibold tracking-tight">{holding.companyName}</h1><Badge variant="outline" className="font-mono">{holding.ticker || (holding.livePriced ? "LISTED" : "UNLISTED")}</Badge>{holding.livePriced && <Badge className="bg-emerald-800 hover:bg-emerald-800">Live price</Badge>}</div>
        <p className="mt-1 text-sm text-muted-foreground">{holding.entityName || "Unassigned entity"} <span className="px-1.5">/</span> {holding.portfolioName || "Direct Equity"} <span className="px-1.5">/</span> ISIN {holding.isin || holding.rawRowJson?.ISIN || "not recorded"}</p></div>
      <div className="flex items-center gap-2">
        {isLrs && (
          <Button variant="outline" size="sm" asChild>
            <a href="/api/reports/withholding-tax?format=csv" data-testid="download-lrs-withholding-tax">
              <Download className="mr-1.5 size-3.5" /> Withholding tax statement
            </a>
          </Button>
        )}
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/30 px-5 py-3"><div><h2 className="font-semibold">Reconstruct complete {isLrs ? "investment" : "share"} history</h2><p className="text-xs text-muted-foreground">Edit the full active history here. Nothing is recorded until the transactions reconcile and you confirm.</p></div><Button variant="outline" size="sm" onClick={() => { setDrafts((rows) => [...rows, newDraft()]); setHistoryDirty(true); }}><Plus className="mr-1.5 size-3.5" /> Add transaction</Button></div>
      <div className="overflow-x-auto"><div className="min-w-[1160px] p-4"><div className="grid grid-cols-[172px_138px_1fr_1fr_1fr_1fr_1.4fr_76px] gap-3 px-2 pb-2 text-[10px] font-semibold uppercase tracking-[.12em] text-muted-foreground"><span>Action</span><span>Date</span><span>Quantity</span><span>Price / gross payout</span><span>Tax withheld</span><span>Net value</span><span>Memo</span><span /></div>
      {drafts.map((draft, index) => <div key={draft.id} className={`mb-2 rounded-md border p-2 ${showErrors && errors[index].length ? "border-destructive/60 bg-destructive/5" : "border-border bg-background"}`}><div className="grid grid-cols-[172px_138px_1fr_1fr_1fr_1fr_1.4fr_76px] items-center gap-3">
        <div className="flex flex-wrap rounded border p-0.5">{((isLrs ? ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "DIVIDEND", "INTEREST", "FEE", "SPLIT"] : ["BUY", "SELL", "DIVIDEND"]) as DraftAction[]).map(action => <button key={action} onClick={() => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row, action} : row)); setHistoryDirty(true); }} className={`flex-1 rounded px-1.5 py-1 text-[9px] font-semibold ${draft.action === action ? action === "BUY" || action === "SUBSCRIPTION" ? "bg-emerald-800 text-white" : action === "SELL" || action === "REDEMPTION" || action === "FEE" ? "bg-destructive text-white" : "bg-sky-700 text-white" : "text-muted-foreground"}`}>{action}</button>)}</div>
        <TransactionDatePicker value={draft.tradeDate} testId={`date-picker-stock-transaction-${index}`} onChange={(tradeDate) => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,tradeDate} : row)); setHistoryDirty(true); }} />
        {["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? <div className="h-9 rounded-md border bg-muted/30 px-3 py-2 text-center text-xs text-muted-foreground">No unit change</div> : <Input type="number" value={draft.quantity} onChange={(event) => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,quantity:event.target.value} : row)); setHistoryDirty(true); }} className="h-9 font-mono text-xs" />}
        {draft.action === "SPLIT" ? <div className="h-9 rounded-md border bg-muted/30 px-3 py-2 text-center text-xs text-muted-foreground">Zero cash</div> : <Input type="number" value={["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? draft.amount : draft.price} placeholder={["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? "Cash amount" : "Price per unit"} onChange={(event) => { const field = ["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? "amount" : "price"; setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,[field]:event.target.value} : row)); setHistoryDirty(true); }} className="h-9 font-mono text-xs" />}
        {isLrs && ["DIVIDEND", "INTEREST"].includes(draft.action) ? <Input type="number" min="0" value={draft.withholdingTax} placeholder="Singapore tax" onChange={(event) => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,withholdingTax:event.target.value} : row)); setHistoryDirty(true); }} className="h-9 font-mono text-xs" data-testid={`input-stock-withholding-${index}`} /> : <div className="h-9 rounded-md border bg-muted/30 px-3 py-2 text-center text-xs text-muted-foreground">—</div>}
        <div className="h-9 rounded-md border bg-muted/30 px-3 py-2 text-right font-mono text-xs" data-private>{["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? Number(draft.amount) > 0 ? money(Number(draft.amount) - (isLrs && ["DIVIDEND", "INTEREST"].includes(draft.action) ? Number(draft.withholdingTax || 0) : 0), holding.currency) : "—" : draft.action === "SPLIT" ? "—" : Number(draft.quantity) > 0 && Number(draft.price) > 0 ? money(Number(draft.quantity) * Number(draft.price), holding.currency) : "—"}</div>
        <Input value={draft.notes} placeholder="Broker note or rationale" onChange={(event) => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,notes:event.target.value} : row)); setHistoryDirty(true); }} className="h-9 text-xs" />
        <div className="flex gap-1"><Button variant="ghost" size="icon" title="Duplicate row" onClick={() => { setDrafts(rows => { const i=rows.indexOf(draft); return [...rows.slice(0,i+1), {...draft,id:draftId++,sourceId:undefined}, ...rows.slice(i+1)]; }); setHistoryDirty(true); }}><Copy className="size-3.5" /></Button><Button variant="ghost" size="icon" disabled={drafts.length === 1} title="Remove row" onClick={() => { setDrafts(rows => rows.filter(row => row.id !== draft.id)); setHistoryDirty(true); }}><X className="size-3.5" /></Button></div>
      </div>{showErrors && errors[index].map(error => <p key={error} className="mt-1 pl-[113px] text-xs text-destructive">{error}</p>)}</div>)}</div></div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/20 px-5 py-3"><div className="text-xs"><p className={historyTallies ? "font-medium text-emerald-700" : "font-medium text-destructive"}>Net history: {num(ledgerUnits)} units · Current position: {num(holdingUnits)} units · {historyTallies ? "Reconciled" : `Difference: ${num(Math.abs(unitDifference))}`}</p><p className="mt-0.5 text-muted-foreground">Confirmation is atomic and preserves the previous entries in the audit trail.</p></div><Button disabled={confirmHistory.isPending || !historyDirty || !historyTallies || errors.some(row => row.length)} onClick={() => {setShowErrors(true); if (historyTallies && !errors.some(row => row.length)) confirmHistory.mutate();}}><Save className="mr-2 size-4" />{confirmHistory.isPending ? "Confirming…" : `Confirm full history`}</Button></div>
    </section>
     <section className="rounded-lg border border-border bg-card"><div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3"><div><h2 className="font-semibold">Transaction audit trail</h2><p className="text-xs text-muted-foreground">Confirmed reconstructions append a new active version; all previous evidence remains visible.</p></div><div className="flex items-center gap-2"><Badge variant="outline">{trades.length} entries</Badge></div></div>
      {tradesQuery.isLoading ? (
        <div className="p-5"><Skeleton className="h-24 w-full" /></div>
      ) : trades.length === 0 ? (
        <div className="p-8 text-center">
          <p className="font-medium">No recorded share history</p>
          <p className="mt-1 text-sm text-muted-foreground">Add purchases, sales, and dividend payouts above without changing the current position balance.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-muted/30 text-left text-[10px] uppercase tracking-[.12em] text-muted-foreground">
              <tr><th className="px-5 py-3">Date</th><th className="py-3">Action</th><th className="py-3 text-right">Quantity</th><th className="py-3 text-right">Price</th><th className="py-3 text-right">Gross</th><th className="py-3 text-right">Tax withheld</th><th className="py-3 text-right">Net amount</th><th className="py-3 text-right">Realized gain</th><th className="py-3">Audit status</th><th className="px-5 py-3" /></tr>
            </thead>
            <tbody>{trades.map(trade => {
              const isReversal = !!trade.reversalOfTransactionId;
              const isReplacement = !!trade.correctionOfTransactionId;
              const hasBeenReversed = trades.some((candidate) => candidate.reversalOfTransactionId === trade.id);
              return <tr key={trade.id} className="border-t border-border/70 hover:bg-muted/25">
                <td className="px-5 py-3 font-mono text-xs">{formatAssetDate(trade.tradeDate)}</td>
                 <td><Badge variant="outline" className={trade.action === "BUY" ? "border-emerald-700/40 text-emerald-800" : trade.action === "DIVIDEND" ? "border-sky-700/40 text-sky-700" : "border-destructive/40 text-destructive"}>{trade.action}</Badge></td>
                 <td className="text-right font-mono text-xs" data-private>{trade.action === "DIVIDEND" ? "—" : num(trade.quantity)}</td>
                 <td className="text-right font-mono text-xs" data-private>{trade.action === "DIVIDEND" ? "—" : money(trade.price, trade.currency)}</td>
                 <td className="text-right font-mono text-xs" data-private>{money(trade.grossAmount ?? trade.amount ?? Number(trade.quantity) * Number(trade.price), trade.currency)}</td>
                 <td className="text-right font-mono text-xs" data-private>{Number(trade.withholdingTax || 0) > 0 ? money(trade.withholdingTax, trade.currency) : "—"}</td>
                 <td className="text-right font-mono text-xs" data-private>{money(trade.amount ?? Number(trade.quantity) * Number(trade.price), trade.currency)}</td>
                <td className={`text-right font-mono text-xs ${Number(trade.realizedGain) >= 0 ? "text-emerald-700" : "text-destructive"}`} data-private>{trade.realizedGain == null ? "—" : money(trade.realizedGain, trade.currency)}</td>
                <td>{isReversal ? <Badge variant="secondary">Reversal</Badge> : hasBeenReversed ? <Badge variant="secondary">Superseded</Badge> : isReplacement ? <Badge variant="secondary">Replacement</Badge> : trade.entryMode === "HISTORY_ONLY" ? <Badge className="bg-slate-700 hover:bg-slate-700">History only</Badge> : <Badge variant="outline">Balance applied</Badge>}</td>
                 <td className="px-5" />
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}
    </section>
  </div>;
}