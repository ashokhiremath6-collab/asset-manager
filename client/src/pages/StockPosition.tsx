import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { ArrowLeft, CalendarDays, Copy, Download, LockKeyhole, Plus, Save, Search, ShieldCheck, X, } from "lucide-react";
import { api } from "@/lib/api";
import { antelopusPurchases, antelopusClosingCost, canPrepareReviewedAntelopus } from "@/lib/reviewed-antelopus-history";
import { trackEvent } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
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
import { normalizeInvestmentCurrency, resolveInvestmentCurrency } from "@shared/investment-currency";
import type { DatedFxRate } from "@/lib/api";
import { HoldingTransactionHistory } from "@/components/HoldingTransactionHistory";
import { ReviewedStockHistories } from "@/components/ReviewedStockHistories";
import { ValuationStatus } from "@/components/ValuationStatus";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type Holding = any;
type Trade = any;
type DraftAction = "BUY" | "SELL" | "SUBSCRIPTION" | "REDEMPTION" | "DIVIDEND" | "INTEREST" | "FEE" | "SPLIT";
type Draft = { id: number; sourceId?: string; currency: string; action: DraftAction; tradeDate: string; quantity: string; price: string; amount: string; settlement?: string; withholdingTax: string; notes: string };
let draftId = 1;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const money = (value: unknown, currency = "INR") => new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value || 0));
const num = (value: unknown) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 4 });

function newDraft(currency = ""): Draft { return { id: draftId++, currency, action: "BUY", tradeDate: today(), quantity: "", price: "", amount: "", withholdingTax: "", notes: "" }; }

const fxKey = (currency: string, date: string) => `${currency}:${date}`;
const validFxDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !!assetDateToIso(value) && value <= today();

function nativeAmount(draft: Draft): number | null {
  if (draft.action === "SPLIT") return null;
  if (["DIVIDEND", "INTEREST", "FEE"].includes(draft.action)) {
    const gross = Number(draft.amount);
    if (!(gross > 0)) return null;
    return gross - (["DIVIDEND", "INTEREST"].includes(draft.action) ? Number(draft.withholdingTax || 0) : 0);
  }
  const quantity = Number(draft.quantity);
  const price = Number(draft.price);
  if (draft.settlement?.trim()) return Number(draft.settlement) > 0 ? Number(draft.settlement) : null;
  return quantity > 0 && price > 0 ? quantity * price : null;
}

function FxEquivalent({ amount, currency, result }: {
  amount: number | null;
  currency: string;
  result?: { data?: DatedFxRate; isLoading: boolean; isError: boolean };
}) {
  if (amount == null) return <span>—</span>;
  if (currency === "INR") return <span>{money(amount, "INR")}</span>;
  if (!result) return <span className="text-muted-foreground">Choose a valid date</span>;
  if (result.isLoading) return <span className="text-muted-foreground">FX loading…</span>;
  if (result.isError) return <span className="text-destructive">FX lookup failed</span>;
  const fx = result.data;
  if (!fx || fx.status !== "available" || !(Number(fx.rateToInr) > 0)) {
    return <span className="text-destructive">INR unavailable{fx?.message ? ` · ${fx.message}` : ""}</span>;
  }
  return <span>{money(amount * Number(fx.rateToInr), "INR")} <span className="block text-[10px] text-muted-foreground">@ {Number(fx.rateToInr).toLocaleString("en-IN", { maximumFractionDigits: 6 })} · {fx.date ? formatAssetDate(fx.date) : "date unavailable"} · {fx.source}</span></span>;
}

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
  const [currencyChangeReviewed, setCurrencyChangeReviewed] = useState(false);
  const [reviewingLockedHistory, setReviewingLockedHistory] = useState(false);
  const [lockedHistoryApprovalOpen, setLockedHistoryApprovalOpen] = useState(false);
  const [applyPurchaseCost, setApplyPurchaseCost] = useState(false);
  const [replacePosition, setReplacePosition] = useState(false);
  const [closingShares, setClosingShares] = useState("");
  const [closingCost, setClosingCost] = useState("");
  const [replacementReason, setReplacementReason] = useState("");
  const holdingsQuery = useQuery<Holding[]>({
    queryKey: ["stock-position-holdings", snapshotId],
    queryFn: () => api.getSnapshotHoldings(snapshotId),
    enabled: !!snapshotId,
    staleTime: 60_000,
  });
  const holding = holdingsQuery.data?.find((item) => item.id === holdingId);
  const performanceQuery = useQuery<any>({
    queryKey: ["holding-performance", holdingId],
    queryFn: () => api.getHoldingPerformance(holdingId),
    enabled: !!holdingId,
  });
  const portfoliosQuery = useQuery<any[]>({ queryKey: ["/api/portfolios"], queryFn: api.getPortfolios });
  const portfolio = portfoliosQuery.data?.find(item => item.id === portfolioId);
  const isLrs = portfolio?.type === "FOREIGN_STOCKS";
  const isDirectEquity = portfolio?.type === "DIRECT_EQUITY";
  const hasStockHistoryProtection = isDirectEquity || (holding as any)?.reviewedStockHistory === true;
  const historyLockQuery = useQuery({
    queryKey: ["stock-history-lock", portfolioId, snapshotId, holdingId],
    queryFn: () => api.getStockHistoryLock(portfolioId, snapshotId, holdingId),
    enabled: !!portfolioId && !!snapshotId && !!holdingId && hasStockHistoryProtection,
    staleTime: 30_000,
  });
  const historyLock = historyLockQuery.data;
  const lockedHistory = hasStockHistoryProtection && historyLock?.locked === true;
  const historyControlsDisabled = hasStockHistoryProtection && (
    historyLockQuery.isLoading || historyLockQuery.isFetching || historyLockQuery.isError || (lockedHistory && !reviewingLockedHistory)
  );
  const investmentCurrency = resolveInvestmentCurrency(holding, portfolio);
  const investmentCurrencyLabel = investmentCurrency || "currency unavailable";
  const tradesQuery = useQuery<Trade[]>({
    queryKey: ["trade-transactions", "position", holdingId],
    queryFn: () => api.getPositionTransactions(holdingId),
    enabled: !!holdingId,
  });
  const trades = useMemo(() => !holding ? [] : (tradesQuery.data || [])
    .filter((trade) => stockTradeMatchesPosition(trade, { holdingId, portfolioId, holding }))
    .sort((a, b) =>
      String(b.tradeDate || "").localeCompare(String(a.tradeDate || "")) ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || ""))),
  [tradesQuery.data, holding, holdingId, portfolioId]);
  const activeHistoryTrades = useMemo(
    () => activeTradeRows(trades).filter(trade =>
      trade.isCurrentVersion !== false &&
      trade.reconciliationLockExcluded !== true &&
      isEditableStockHistoryRow(trade)),
    [trades],
  );
  const activeHistoryVersion = activeHistoryTrades.map(trade => trade.id).sort().join("|");
  const historyLinkIssues = [...new Set(activeTradeRows(trades)
    .map(trade => trade.historyLinkIssue).filter((issue): issue is string => !!issue))];
  const historyLinkWarning = historyLinkIssues.length > 0 ? <div role="alert"
    className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"
    data-testid="position-history-link-issue">
    <p className="font-medium">Saved history needs review before it can be used for XIRR.</p>
    {historyLinkIssues.map(issue => <p key={issue} className="mt-1">{issue}</p>)}
    <p className="mt-1">The original entries remain visible below. Review the existing records; do not add duplicate transactions.</p>
  </div> : null;
  useEffect(() => {
    if (!tradesQuery.isSuccess || historyDirty || applyPurchaseCost) return;
    const rows = activeHistoryTrades
      .slice()
      .sort((a, b) => String(a.tradeDate || "").localeCompare(String(b.tradeDate || "")) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
      .map(trade => ({
        id: draftId++,
        sourceId: trade.id,
        settlement: isDirectEquity && ["BUY", "SELL"].includes(trade.action) ? String(trade.amount ?? "") : undefined,
        currency: normalizeInvestmentCurrency(trade.currency) || "",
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
    setDrafts(rows.length ? rows : [{
      ...newDraft(investmentCurrency || ""),
      tradeDate: assetDateToIso(holding?.purchaseDate) || "",
    }]);
    setExpectedActiveIds(activeHistoryTrades.map(trade => trade.id));
    setCurrencyChangeReviewed(false);
  }, [activeHistoryVersion, tradesQuery.isSuccess, historyDirty, applyPurchaseCost, investmentCurrency, holding?.purchaseDate, isDirectEquity]);
  const hasLegacyCurrencyRows = !!investmentCurrency && drafts.some(draft =>
    draft.currency !== investmentCurrency
  );
  const draftInputCurrency = (draft: Draft) =>
    currencyChangeReviewed && investmentCurrency && draft.currency !== investmentCurrency
      ? investmentCurrency
      : draft.currency;
  const fxRequests = useMemo(() => {
    const requests = new Map<string, { currency: string; date: string }>();
    for (const draft of drafts) {
      const currency = normalizeInvestmentCurrency(draftInputCurrency(draft));
      if (currency && currency !== "INR" && validFxDate(draft.tradeDate)) {
        requests.set(fxKey(currency, draft.tradeDate), { currency, date: draft.tradeDate });
      }
    }
    for (const trade of trades) {
      const currency = normalizeInvestmentCurrency(trade.currency);
      const date = String(trade.tradeDate || "").slice(0, 10);
      if (currency && currency !== "INR" && validFxDate(date)) {
        requests.set(fxKey(currency, date), { currency, date });
      }
    }
    const holdingCurrency = normalizeInvestmentCurrency(holding?.currency);
    if (holdingCurrency && holdingCurrency !== "INR" && holdingCurrency === investmentCurrency) {
      requests.set(fxKey(holdingCurrency, today()), { currency: holdingCurrency, date: today() });
    }
    return Array.from(requests.values());
  }, [drafts, trades, holding?.currency, investmentCurrency, currencyChangeReviewed]);
  const fxQueries = useQueries({
    queries: fxRequests.map(request => ({
      queryKey: ["dated-fx-rate", request.currency, request.date],
      queryFn: () => api.getDatedFxRate(request.currency, request.date),
      staleTime: 60 * 60 * 1000,
      retry: false,
    })),
  });
  const fxByKey = new Map(fxRequests.map((request, index) => [fxKey(request.currency, request.date), fxQueries[index]]));
  const errors = drafts.map((draft) => {
    const rowErrors = validateStockTradeDraft(draft, today());
    if (isLrs && (draft.action === "DIVIDEND" || draft.action === "INTEREST")) {
      const gross = Number(draft.amount);
      const tax = Number(draft.withholdingTax || 0);
      if (!Number.isFinite(tax) || tax < 0 || tax >= gross) rowErrors.push("Withholding tax must be zero or less than the gross payment.");
    }
    return rowErrors;
  });
  const invalidateHistoryViews = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["stock-history-lock", portfolioId, snapshotId, holdingId] }),
      client.invalidateQueries({ queryKey: ["trade-transactions"] }),
      client.invalidateQueries({ queryKey: ["stock-position-holdings", snapshotId] }),
      client.invalidateQueries({ queryKey: ["holding-performance", holdingId] }),
    ]);
  };
  const lockSavedHistory = useMutation({
    mutationFn: () => {
      if (!portfolioId || !snapshotId || !holdingId) throw new Error("This position is missing its identity.");
      return api.lockStockHistory(portfolioId, snapshotId, holdingId, historyLock?.activeTransactionIds ?? activeHistoryTrades.map(trade => trade.id));
    },
    onSuccess: async () => {
      await invalidateHistoryViews();
      toast({ title: "History protected", description: "Saved history is protected. No transaction entries or quotes were changed." });
    },
    onError: (error: Error) => toast({ title: "History was not protected", description: error.message, variant: "destructive" }),
  });
  const confirmHistory = useMutation({
    mutationFn: () => {
      if (!holding || !portfolioId) throw new Error("This position is missing its portfolio identity.");
      if (!investmentCurrency) throw new Error("The investment currency is missing or invalid. Confirmation is disabled until it is corrected.");
      const transactions = drafts.map((draft) => ({
        sourceId: draft.sourceId,
        action: draft.action,
        quantity: ["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? 0 : Number(draft.quantity),
        price: ["DIVIDEND", "INTEREST", "FEE", "SPLIT"].includes(draft.action) ? null : Number(draft.price),
        amount: ["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? Number(draft.amount)
          : isDirectEquity && draft.settlement?.trim() ? Number(draft.settlement) : undefined,
        grossAmount: ["DIVIDEND", "INTEREST"].includes(draft.action) ? Number(draft.amount) : undefined,
        withholdingTax: isLrs && ["DIVIDEND", "INTEREST"].includes(draft.action) ? Number(draft.withholdingTax || 0) : undefined,
        taxJurisdiction: isLrs && Number(draft.withholdingTax || 0) > 0 ? "Singapore" : undefined,
        tradeDate: assetDateToIso(draft.tradeDate), notes: draft.notes.trim() || undefined,
      }));
      if (hasLegacyCurrencyRows && !currencyChangeReviewed) {
        throw new Error(`Review every legacy amount before changing the input currency to ${investmentCurrency}.`);
      }
      return api.confirmStockHistory(
        portfolioId,
        snapshotId,
        holdingId,
        expectedActiveIds,
        transactions,
        investmentCurrency,
        hasLegacyCurrencyRows && currencyChangeReviewed ? true : undefined,
        lockedHistory && reviewingLockedHistory && historyLock
          ? { confirmLockedHistoryChange: true, expectedLockVersion: historyLock.version }
          : undefined,
        applyPurchaseCost && purchaseCostMismatch ? { expectedPurchaseValue: Number(holding.purchaseValue) } : undefined,
        replacePosition ? { confirm: true, expectedQuantity: Number(holding.quantity),
          expectedPurchaseValue: Number(holding.purchaseValue), quantity: Number(closingShares),
          purchaseValue: Number(closingCost), reason: replacementReason.trim() } : undefined,
      );
    },
    onSuccess: async () => {
      trackEvent("transaction_history_reconstructed", {
        transaction_count: drafts.length,
        asset_scope: isLrs ? "lrs" : "direct_equity",
        reconciled: true,
      });
      setHistoryDirty(false);
      setApplyPurchaseCost(false);
      setReplacePosition(false);
      setShowErrors(false);
      setReviewingLockedHistory(false);
      setLockedHistoryApprovalOpen(false);
      await invalidateHistoryViews();
      toast({ title: "Full history confirmed", description: `${drafts.length} reconciled transaction${drafts.length === 1 ? " was" : "s were"} recorded. ${replacePosition ? "Closing shares and purchase cost were corrected together. Previous records remain in the audit trail." : "The current holding quantity was unchanged."}` });
    },
    onError: (error: Error) => {
      setLockedHistoryApprovalOpen(false);
      if (hasStockHistoryProtection) {
        void client.invalidateQueries({ queryKey: ["stock-history-lock", portfolioId, snapshotId, holdingId] });
      }
      toast({ title: "History was not confirmed", description: error.message, variant: "destructive" });
    },
  });
  if (holdingsQuery.isLoading || portfoliosQuery.isLoading) return <div className="space-y-5"><Skeleton className="h-8 w-72" /><Skeleton className="h-44 w-full" /><Skeleton className="h-72 w-full" /></div>;
  if (holdingsQuery.isError) return <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-7"><h1 className="text-lg font-semibold">Position data is unavailable</h1><p className="mt-1 text-sm text-muted-foreground">The register could not be read. No ledger changes were made.</p><Button className="mt-4" onClick={() => holdingsQuery.refetch()}>Try again</Button></div>;
  if (!holding) return <div className="rounded-lg border bg-card p-8"><h1 className="text-lg font-semibold">Position not found</h1><p className="mt-1 text-sm text-muted-foreground">This position may belong to a superseded snapshot.</p><Link href="/portfolio" className="mt-4 inline-flex text-sm font-medium text-primary">Return to Direct Stocks</Link></div>;
  if (portfolio?.type === "MUTUAL_FUND" || portfolio?.type === "EQUITY_MF") {
    return <main className="space-y-4" data-testid="fund-transaction-history-page">
      <Link href="/mutual-funds" className="text-sm text-primary">← Mutual Funds</Link>
      <h1 className="text-2xl font-semibold">{holding.companyName}</h1>
      <p className="text-sm text-muted-foreground">Fund transaction history — edit individual transactions below. No stock-history reconstruction is required.</p>
      {historyLinkWarning}
      <HoldingTransactionHistory trades={trades} allTrades={tradesQuery.data || []} loading={tradesQuery.isLoading} error={tradesQuery.isError} money={(amount, currency) => money(amount, currency ?? undefined)} />
    </main>;
  }
  const gain = Number(holding.gainValue ?? Number(holding.currentValue || 0) - Number(holding.purchaseValue || 0));
  const holdingUnits = Number(holding.quantity) || 0;
  const reviewedUnits = replacePosition ? Number(closingShares) : holdingUnits;
  const historyReconciliation = reconcileStockHistory(drafts, reviewedUnits);
  const ledgerUnits = historyReconciliation.netQuantity;
  const unitDifference = historyReconciliation.difference;
  const historyTallies = historyReconciliation.reconciled && (!replacePosition ||
    (reviewedUnits > 0 && closingCost.trim() !== "" && Number.isFinite(Number(closingCost))
      && Number(closingCost) >= 0 && replacementReason.trim().length > 0
      && drafts.every(d => d.action === "SPLIT" || nativeAmount(d) != null)));
  const singlePurchase = drafts.length === 1 && drafts[0].action === "BUY"
    && Math.abs(Number(drafts[0].quantity) - holdingUnits) <= 1e-6
    ? nativeAmount(drafts[0]) : null;
  const purchaseCostMismatch = isDirectEquity && !!investmentCurrency && singlePurchase != null
    && Number.isFinite(Number(holding.purchaseValue))
    && Math.abs(singlePurchase - Number(holding.purchaseValue)) > 0.02;
  const canLockSavedHistory = hasStockHistoryProtection
    && historyLock?.canLock === true
    && !historyLock.locked
    && activeHistoryTrades.length > 0;
  const holdingCurrency = normalizeInvestmentCurrency(holding.currency);
  const projectedInvestmentCurrency = normalizeInvestmentCurrency(holding.investmentCurrency) || investmentCurrency;
  const hasNumber = (value: unknown) => value !== null && value !== undefined && Number.isFinite(Number(value));
  const hasProjectedInrValue = hasNumber(holding.currentValueInr);
  const hasNativeProjection = !!projectedInvestmentCurrency
    && projectedInvestmentCurrency !== "INR"
    && (hasNumber(holding.nativeMarketPrice) || hasNumber(holding.nativeCurrentValue));
  const currentFx = holdingCurrency && holdingCurrency !== "INR" && holdingCurrency === investmentCurrency
    ? fxByKey.get(fxKey(holdingCurrency, today()))
    : undefined;
  const holdingMoney = (value: unknown) => holdingCurrency ? money(value, holdingCurrency) : "Currency unavailable";
  const positionValue = hasProjectedInrValue
    ? money(holding.currentValueInr, "INR")
    : holdingCurrency ? money(holding.currentValue, holdingCurrency) : "Currency unavailable";
  const displayedMarketPrice = hasNativeProjection && hasNumber(holding.nativeMarketPrice)
    ? money(holding.nativeMarketPrice, projectedInvestmentCurrency!)
    : holdingMoney(holding.marketPrice);
  return <div className="mx-auto max-w-[1500px] space-y-5 pb-10 animate-in fade-in duration-300">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
        <div><Link href={isLrs ? "/foreign-stocks" : "/portfolio"} className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[.13em] text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" /> {isLrs ? "LRS" : "Direct stocks"}</Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{holding.companyName}</h1>
          <Badge variant="outline" className="font-mono">{holding.ticker || (holding.livePriced ? "LISTED" : "UNLISTED")}</Badge>
          {lockedHistory && <Badge className="gap-1 border-emerald-700/30 bg-emerald-50 text-emerald-800 hover:bg-emerald-50" variant="outline" data-testid="stock-history-locked-badge"><ShieldCheck className="size-3" /> Protected history</Badge>}
          <ValuationStatus
            valuation={holding.valuation}
            source={holding.valuationSource || (holding.livePriced ? "market-close" : "statement")}
            asOfDate={holding.valuation?.asOfDate || holding.asOfDate}
            stale={holding.valuationStale}
          />
        </div>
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
        <div className="rounded-md border border-border bg-muted/40 px-4 py-2 text-right"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground">Position value</p><p className="font-mono text-lg font-semibold" data-private>{positionValue}</p><ValuationStatus valuation={holding.valuation} source={holding.valuationSource || (holding.livePriced ? "market-close" : "statement")} asOfDate={holding.valuation?.asOfDate || holding.asOfDate} stale={holding.valuationStale} className="justify-end" compact />{hasNativeProjection && hasNumber(holding.nativeCurrentValue) && <p className="mt-1 font-mono text-[11px]" data-private data-testid="stock-position-native-current">{money(holding.nativeCurrentValue, projectedInvestmentCurrency!)}</p>}{!hasProjectedInrValue && holdingCurrency && holdingCurrency !== "INR" && holdingCurrency === investmentCurrency && <p className="mt-1 font-mono text-[11px]" data-testid="stock-position-current-inr"><FxEquivalent amount={Number(holding.currentValue)} currency={holdingCurrency} result={currentFx} /></p>}</div>
      </div>
    </div>
    {lockedHistory && <p className="text-xs text-emerald-800" data-testid="stock-history-locked-date">
      Saved history protected{historyLock?.throughDate ? ` through ${formatAssetDate(historyLock.throughDate)}` : historyLock?.confirmedAt ? ` on ${formatAssetDate(historyLock.confirmedAt.slice(0, 10))}` : ""}. Quotes and market valuations remain live.
    </p>}
    <ReviewedStockHistories holdingId={holdingId} />
    <section className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-6">
      {(() => {
        // Prefer the calculation bundled with the displayed valuation. A separate
        // request may observe a different cache version; null is not an imported return.
        const xirr = holding.performance ? holding.performance.calculatedXirr : performanceQuery.data?.calculatedXirr;
        return [["Units", num(holding.quantity)], ["Average cost", holdingMoney(holding.avgCost)], ["Market price", displayedMarketPrice], ["Invested value", holdingMoney(holding.purchaseValue)], ["Unrealized gain", `${gain >= 0 ? "+" : ""}${holdingMoney(gain)} · ${Number(holding.gainPct || 0).toFixed(2)}%`], ["Since-inception XIRR", xirr == null ? "—" : `${Number(xirr).toFixed(2)}%`]].map(([label, value], index) => <div key={label} className="bg-card px-4 py-3"><p className="text-[10px] font-semibold uppercase tracking-[.12em] text-muted-foreground">{label}</p><p data-private data-testid={label === "Since-inception XIRR" ? "text-stock-position-xirr" : undefined} className={`mt-1 font-mono text-sm font-medium ${index === 4 ? gain >= 0 ? "text-emerald-700" : "text-destructive" : index === 5 && xirr != null ? Number(xirr) >= 0 ? "text-emerald-700" : "text-destructive" : ""}`}>{value}</p></div>);
      })()}
    </section>
    {holding.performance && <p className="text-xs text-muted-foreground" data-testid="stock-xirr-basis">
      {holding.performance.asOfDate ? `XIRR valuation date: ${formatAssetDate(holding.performance.asOfDate)}. ` : ""}
      {holding.performance.calculatedXirr == null ? holding.performance.unavailableReason : holding.performance.calculationBasis}
    </p>}
    {hasNativeProjection && <section className="rounded-lg border border-sky-700/25 bg-sky-50/60 px-4 py-3 text-sm" data-testid="stock-live-fx-provenance"><p className="font-semibold">Live pricing in {projectedInvestmentCurrency}</p><p className="mt-1 font-mono text-xs" data-private>{hasNumber(holding.nativeMarketPrice) ? `Native price ${money(holding.nativeMarketPrice, projectedInvestmentCurrency!)}` : "Native price unavailable"}{hasNumber(holding.nativeCurrentValue) ? ` · Native value ${money(holding.nativeCurrentValue, projectedInvestmentCurrency!)}` : ""}</p><p className="mt-1 text-xs text-muted-foreground">{hasNumber(holding.fxRateToInr) ? `FX ${Number(holding.fxRateToInr).toLocaleString("en-IN", { maximumFractionDigits: 6 })}` : "FX unavailable"}{holding.fxRateDate ? ` · ${formatAssetDate(holding.fxRateDate)}` : ""}{holding.fxRateSource ? ` · ${holding.fxRateSource}` : ""}</p></section>}
    {holding.livePricingUnavailableReason && <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="stock-live-pricing-unavailable">{holding.livePricingUnavailableReason}</div>}
    <section className="rounded-lg border border-border bg-card shadow-sm">
      {historyLinkWarning}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/30 px-5 py-3"><div><h2 className="font-semibold">Reconstruct complete {isLrs ? "investment" : "share"} history</h2><p className="text-xs text-muted-foreground">Enter new prices and cash amounts in {investmentCurrencyLabel}. Nothing is recorded until the transactions reconcile and you confirm.{hasStockHistoryProtection ? " A confirmed full history is automatically protected." : ""}</p></div><div className="flex flex-wrap items-center gap-2">
        {canLockSavedHistory && <Button variant="outline" size="sm" disabled={lockSavedHistory.isPending || historyControlsDisabled} onClick={() => lockSavedHistory.mutate()} data-testid="stock-lock-saved-history"><LockKeyhole className="mr-1.5 size-3.5" />{lockSavedHistory.isPending ? "Protecting…" : "Lock saved history"}</Button>}
        {lockedHistory && <Button variant={reviewingLockedHistory ? "secondary" : "outline"} size="sm" disabled={confirmHistory.isPending || historyLockQuery.isFetching} onClick={() => { setReviewingLockedHistory(value => !value); setApplyPurchaseCost(false); }} data-testid="stock-review-locked-history">{reviewingLockedHistory ? "Stop review" : "Review locked history"}</Button>}
        <Button variant="outline" size="sm" disabled={!investmentCurrency || historyControlsDisabled} onClick={() => { setDrafts((rows) => [...rows, newDraft(investmentCurrency || "")]); setHistoryDirty(true); }}><Plus className="mr-1.5 size-3.5" /> Add transaction</Button>
        {isDirectEquity && <Button variant="outline" size="sm" disabled={historyControlsDisabled} data-testid="stock-start-replacement" onClick={() => { setDrafts([newDraft(investmentCurrency || "")]); setHistoryDirty(true); setApplyPurchaseCost(false); }}>Start replacement history</Button>}
        {isDirectEquity && canPrepareReviewedAntelopus(holding) && <Button variant="outline" size="sm" disabled={historyControlsDisabled} data-testid="stock-load-approved-antelopus" onClick={() => {
          setDrafts(antelopusPurchases.map(row => ({ ...newDraft("INR"), ...row,
            notes: "User-approved three-purchase broker history as of 22-Oct-2026; actual settlement, no duplicate contract-note purchase" })));
          setClosingShares("8600"); setClosingCost(antelopusClosingCost);
          setReplacementReason("User-approved three purchases from broker history as of 22-Oct-2026; supersede old entries, no contract-note re-upload");
          setReplacePosition(true); setApplyPurchaseCost(false); setHistoryDirty(true); setShowErrors(false);
        }}>Load approved 3 purchases</Button>}
      </div></div>
      {hasStockHistoryProtection && historyLockQuery.isError && <div className="border-b border-amber-500/40 bg-amber-50 px-5 py-3 text-sm text-amber-950" role="status" data-testid="stock-history-lock-unavailable">History protection status is unavailable. Reconstruction is disabled until its lock status can be verified.</div>}
      {lockedHistory && !reviewingLockedHistory && <div className="border-b border-emerald-700/20 bg-emerald-50/70 px-5 py-3 text-sm text-emerald-950" data-testid="stock-history-locked-notice"><p className="font-medium">Saved history is protected.</p><p className="mt-0.5 text-xs">Existing entries are unchanged, and quotes are not frozen. Select “Review locked history” to prepare a replacement; approval is required before the replacement is saved and protected atomically.</p></div>}
      {lockedHistory && reviewingLockedHistory && <div className="border-b border-amber-500/40 bg-amber-50 px-5 py-3 text-sm text-amber-950" data-testid="stock-history-locked-review-notice"><p className="font-medium">Reviewing protected history</p><p className="mt-0.5 text-xs">Edits remain unsaved until you approve the replacement. The current protected history stays intact if you cancel.</p></div>}
      {!investmentCurrency && <div className="border-b border-destructive/30 bg-destructive/5 px-5 py-3 text-sm text-destructive" data-testid="stock-missing-currency">Investment currency is missing or invalid. Correct the holding or portfolio currency before entering or confirming history.</div>}
      {isDirectEquity && <div className="border-b px-5 py-3 text-sm">
        <p className="mb-2 text-xs text-muted-foreground">“Start replacement history” clears only the unsaved form. Add every purchase, sale and dividend from the complete broker ledger. Existing records remain unchanged until confirmation.</p>
        <label className="flex items-center gap-2"><Checkbox checked={replacePosition} disabled={historyControlsDisabled} data-testid="stock-replace-position" onCheckedChange={value => { setReplacePosition(value === true); setApplyPurchaseCost(false); setHistoryDirty(true); }} />Correct closing shares and purchase cost with this history</label>
        {replacePosition && <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label>Correct closing shares<Input aria-label="Correct closing shares" type="number" min="0" value={closingShares} disabled={historyControlsDisabled} onChange={e => setClosingShares(e.target.value)} /></label>
          <label>Closing purchase cost (INR)<Input aria-label="Closing purchase cost" type="number" min="0" step="any" value={closingCost} disabled={historyControlsDisabled} onChange={e => setClosingCost(e.target.value)} /></label>
          <label>Reason for replacement<Input aria-label="Reason for replacement" value={replacementReason} disabled={historyControlsDisabled} onChange={e => setReplacementReason(e.target.value)} /></label>
          <p className="text-xs text-muted-foreground sm:col-span-3">Saved position: {num(holdingUnits)} shares, cost {money(holding.purchaseValue, investmentCurrencyLabel)}. Reviewed position: {closingShares || "—"} shares, cost {closingCost.trim() ? money(closingCost, investmentCurrencyLabel) : "—"}. Purchase cost is the cost of shares still held, not total purchases minus sales proceeds. Confirmation saves the position and full history together; market values continue to use dated prices.</p>
        </div>}
      </div>}
      <fieldset disabled={historyControlsDisabled} className="contents"><div className="overflow-x-auto"><div className="min-w-[1160px] p-4"><div className="grid grid-cols-[172px_138px_1fr_1fr_1fr_1fr_1.4fr_76px] gap-3 px-2 pb-2 text-[10px] font-semibold uppercase tracking-[.12em] text-muted-foreground"><span>Action</span><span>Date</span><span>Quantity</span><span>Price / gross payout (native)</span><span>Tax withheld (native)</span><span>Native net / INR report</span><span>Memo</span><span /></div>
      {drafts.map((draft, index) => {
        const inputCurrency = draftInputCurrency(draft);
        return <div key={draft.id} className={`mb-2 rounded-md border p-2 ${showErrors && errors[index].length ? "border-destructive/60 bg-destructive/5" : "border-border bg-background"}`}><div className="grid grid-cols-[172px_138px_1fr_1fr_1fr_1fr_1.4fr_76px] items-center gap-3">
        <div className="flex flex-wrap rounded border p-0.5">{((isLrs ? ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "DIVIDEND", "INTEREST", "FEE", "SPLIT"] : ["BUY", "SELL", "DIVIDEND"]) as DraftAction[]).map(action => <button key={action} onClick={() => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row, action} : row)); setHistoryDirty(true); }} className={`flex-1 rounded px-1.5 py-1 text-[9px] font-semibold ${draft.action === action ? action === "BUY" || action === "SUBSCRIPTION" ? "bg-emerald-800 text-white" : action === "SELL" || action === "REDEMPTION" || action === "FEE" ? "bg-destructive text-white" : "bg-sky-700 text-white" : "text-muted-foreground"}`}>{action}</button>)}</div>
        <TransactionDatePicker value={draft.tradeDate} testId={`date-picker-stock-transaction-${index}`} onChange={(tradeDate) => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,tradeDate} : row)); setHistoryDirty(true); }} />
        {["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? <div className="h-9 rounded-md border bg-muted/30 px-3 py-2 text-center text-xs text-muted-foreground">No unit change</div> : <Input type="number" value={draft.quantity} onChange={(event) => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,quantity:event.target.value} : row)); setHistoryDirty(true); }} className="h-9 font-mono text-xs" />}
        {draft.action === "SPLIT" ? <div className="h-9 rounded-md border bg-muted/30 px-3 py-2 text-center text-xs text-muted-foreground">Zero cash</div> : <div><Input type="number" value={["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? draft.amount : draft.price} placeholder={["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? `Gross payout (${inputCurrency || "currency unavailable"})` : `Price per unit (${inputCurrency || "currency unavailable"})`} aria-label={["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? `Gross payout in ${inputCurrency || "currency unavailable"}` : `Price per unit in ${inputCurrency || "currency unavailable"}`} onChange={(event) => { const field = ["DIVIDEND", "INTEREST", "FEE"].includes(draft.action) ? "amount" : "price"; setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,[field]:event.target.value} : row)); setHistoryDirty(true); }} className="h-9 font-mono text-xs" /><p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">{inputCurrency || "Currency unavailable"}</p></div>}
        {isLrs && ["DIVIDEND", "INTEREST"].includes(draft.action) ? <div><Input type="number" min="0" value={draft.withholdingTax} placeholder={`Singapore tax (${inputCurrency || "currency unavailable"})`} aria-label={`Singapore tax withheld in ${inputCurrency || "currency unavailable"}`} onChange={(event) => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,withholdingTax:event.target.value} : row)); setHistoryDirty(true); }} className="h-9 font-mono text-xs" data-testid={`input-stock-withholding-${index}`} /><p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">{inputCurrency || "Currency unavailable"}</p></div> : <div className="h-9 rounded-md border bg-muted/30 px-3 py-2 text-center text-xs text-muted-foreground">—</div>}
         <div className="min-h-9 rounded-md border bg-muted/30 px-3 py-1.5 text-right font-mono text-xs" data-private data-testid={`stock-draft-equivalent-${index}`}>{isDirectEquity && ["BUY", "SELL"].includes(draft.action) ? <><Input aria-label={`Actual settlement amount for transaction ${index + 1}`} type="number" step="any" min="0" value={draft.settlement ?? ""} placeholder={String(Number(draft.quantity) * Number(draft.price) || "")} onChange={event => { setDrafts(rows => rows.map(row => row.id === draft.id ? { ...row, settlement: event.target.value } : row)); setHistoryDirty(true); }} /><span className="block text-[10px]">Actual settlement · INR</span></> : !inputCurrency ? <span className="text-destructive">Currency unavailable</span> : <><span className="block">{nativeAmount(draft) == null ? "—" : money(nativeAmount(draft), inputCurrency)}</span>{inputCurrency !== "INR" && <span className="block text-[11px]"><FxEquivalent amount={nativeAmount(draft)} currency={inputCurrency} result={validFxDate(draft.tradeDate) ? fxByKey.get(fxKey(inputCurrency, draft.tradeDate)) : undefined} /></span>}</>}</div>
        <Input value={draft.notes} placeholder="Broker note or rationale" onChange={(event) => { setDrafts(rows => rows.map(row => row.id === draft.id ? {...row,notes:event.target.value} : row)); setHistoryDirty(true); }} className="h-9 text-xs" />
        <div className="flex gap-1"><Button variant="ghost" size="icon" title="Duplicate row" onClick={() => { setDrafts(rows => { const i=rows.indexOf(draft); return [...rows.slice(0,i+1), {...draft,id:draftId++,sourceId:undefined}, ...rows.slice(i+1)]; }); setHistoryDirty(true); }}><Copy className="size-3.5" /></Button><Button variant="ghost" size="icon" disabled={drafts.length === 1} title="Remove row" onClick={() => { setDrafts(rows => rows.filter(row => row.id !== draft.id)); setHistoryDirty(true); }}><X className="size-3.5" /></Button></div>
      </div>{showErrors && errors[index].map(error => <p key={error} className="mt-1 pl-[113px] text-xs text-destructive">{error}</p>)}</div>;
      })}</div></div>
      {hasLegacyCurrencyRows && <div className="border-t border-amber-500/40 bg-amber-50 px-5 py-3 text-sm text-amber-950" data-testid="stock-currency-review-warning"><p className="font-semibold">Currency review required</p><p className="mt-0.5 text-xs">One or more draft rows use a stored or unknown currency different from this investment's {investmentCurrency} input currency. They have not been relabelled or converted automatically. Edit any differing amounts to their correct {investmentCurrency} native values before confirming.</p><label className="mt-2 flex items-start gap-2 font-medium"><Checkbox checked={currencyChangeReviewed} onCheckedChange={checked => { const reviewed = checked === true; setCurrencyChangeReviewed(reviewed); if (reviewed) setHistoryDirty(true); }} data-testid="stock-currency-review-checkbox" /><span>I reviewed every submitted price and amount in {investmentCurrency}, including rows previously stored in another currency.</span></label></div>}</fieldset>
      {purchaseCostMismatch && !replacePosition && !historyControlsDisabled && <label className="flex items-start gap-2 border-t px-5 py-3 text-sm">
        <Checkbox checked={applyPurchaseCost} disabled={confirmHistory.isPending}
          onCheckedChange={value => setApplyPurchaseCost(value === true)} data-testid="stock-apply-purchase-price" />
        <span>Apply this purchase price to the position: {money(Number(drafts[0].price), investmentCurrencyLabel)} per share · invested value {money(singlePurchase, investmentCurrencyLabel)}. Quantity and market value stay unchanged.</span>
      </label>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/20 px-5 py-3"><div className="text-xs"><p className={historyTallies ? "font-medium text-emerald-700" : "font-medium text-destructive"}>Net history: {num(ledgerUnits)} units · {replacePosition ? "Reviewed closing position" : "Current position"}: {num(reviewedUnits)} units · {historyTallies ? "Reconciled" : `Difference: ${num(Math.abs(unitDifference))}`}</p><p className="mt-0.5 text-muted-foreground">Prices and cash amounts are submitted in {investmentCurrencyLabel}. Confirmation is atomic and preserves the previous entries in the audit trail.</p></div><Button disabled={historyControlsDisabled || historyLockQuery.isFetching || confirmHistory.isPending || !investmentCurrency || (!historyDirty && !(applyPurchaseCost && purchaseCostMismatch)) || !historyTallies || errors.some(row => row.length) || (hasLegacyCurrencyRows && !currencyChangeReviewed)} onClick={() => {setShowErrors(true); if (investmentCurrency && historyTallies && !errors.some(row => row.length) && (!hasLegacyCurrencyRows || currencyChangeReviewed)) { if (lockedHistory && reviewingLockedHistory) setLockedHistoryApprovalOpen(true); else confirmHistory.mutate(); }}}><Save className="mr-2 size-4" />{confirmHistory.isPending ? "Confirming…" : `Confirm full history`}</Button></div>
    </section>
      <AlertDialog open={lockedHistoryApprovalOpen} onOpenChange={setLockedHistoryApprovalOpen}>
        <AlertDialogContent data-testid="stock-locked-history-approval">
          <AlertDialogHeader>
            <AlertDialogTitle>Approve replacement of protected history?</AlertDialogTitle>
            <AlertDialogDescription>
              This will submit the reconciled history you reviewed, replace the active history version, and protect the new version atomically. The existing entries remain in the audit trail. Cancel leaves the saved history untouched. Market prices are not edited.
              {applyPurchaseCost && purchaseCostMismatch && <> The position's purchase price and invested value will also be updated to the reviewed single purchase; its quantity remains unchanged.</>}
              {replacePosition && <> Closing shares will change from {num(holdingUnits)} to {num(reviewedUnits)}, with closing purchase cost {money(closingCost, investmentCurrencyLabel)}. The dated market value will be recalculated for those shares.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmHistory.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirmHistory.isPending || !historyLock || !lockedHistory}
              onClick={(event) => {
                event.preventDefault();
                if (historyLock?.locked && reviewingLockedHistory) confirmHistory.mutate();
              }}
              data-testid="stock-approve-locked-history-replacement"
            >
              {confirmHistory.isPending ? "Saving…" : "Approve and replace"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
               <tr><th className="px-5 py-3">Date</th><th className="py-3">Action</th><th className="py-3 text-right">Quantity</th><th className="py-3 text-right">Price (native)</th><th className="py-3 text-right">Gross (native)</th><th className="py-3 text-right">Tax (native)</th><th className="py-3 text-right">Net (native)</th><th className="py-3 text-right">Net (INR)</th><th className="py-3">FX applied</th><th className="py-3 text-right">Realized gain</th><th className="py-3">Audit status</th><th className="px-5 py-3" /></tr>
            </thead>
            <tbody>{trades.map(trade => {
              const isReversal = !!trade.reversalOfTransactionId;
              const isReplacement = !!trade.correctionOfTransactionId;
              const hasBeenReversed = trade.historySuperseded || trades.some((candidate) => candidate.reversalOfTransactionId === trade.id);
               const tradeCurrency = normalizeInvestmentCurrency(trade.currency);
               const tradeDate = String(trade.tradeDate || "").slice(0, 10);
               const tradeNet = Number(trade.amount ?? Number(trade.quantity) * Number(trade.price));
               const tradeFx = !tradeCurrency || tradeCurrency === "INR" ? undefined : fxByKey.get(fxKey(tradeCurrency, tradeDate));
               const availableFx = tradeFx?.data?.status === "available" && Number(tradeFx.data.rateToInr) > 0
                 ? tradeFx.data
                 : undefined;
              return <tr key={trade.id} className="border-t border-border/70 hover:bg-muted/25">
                <td className="px-5 py-3 font-mono text-xs">{formatAssetDate(trade.tradeDate)}</td>
                 <td><Badge variant="outline" className={trade.action === "BUY" ? "border-emerald-700/40 text-emerald-800" : trade.action === "DIVIDEND" ? "border-sky-700/40 text-sky-700" : "border-destructive/40 text-destructive"}>{trade.action}</Badge></td>
                 <td className="text-right font-mono text-xs" data-private>{trade.action === "DIVIDEND" ? "—" : num(trade.quantity)}</td>
                  <td className="text-right font-mono text-xs" data-private>{trade.action === "DIVIDEND" ? "—" : tradeCurrency ? money(trade.price, tradeCurrency) : "Currency unavailable"}</td>
                  <td className="text-right font-mono text-xs" data-private>{tradeCurrency ? money(trade.grossAmount ?? trade.amount ?? Number(trade.quantity) * Number(trade.price), tradeCurrency) : "Currency unavailable"}</td>
                  <td className="text-right font-mono text-xs" data-private>{Number(trade.withholdingTax || 0) > 0 ? tradeCurrency ? money(trade.withholdingTax, tradeCurrency) : "Currency unavailable" : "—"}</td>
                  <td className="text-right font-mono text-xs" data-private>{tradeCurrency ? money(tradeNet, tradeCurrency) : "Currency unavailable"}</td>
                  <td className="text-right font-mono text-xs" data-private data-testid={`stock-audit-inr-${trade.id}`}>{!tradeCurrency ? "INR unavailable" : tradeCurrency === "INR" ? money(tradeNet, "INR") : availableFx ? money(tradeNet * Number(availableFx.rateToInr), "INR") : tradeFx?.isLoading ? "FX loading…" : tradeFx?.isError ? "FX lookup failed" : "INR unavailable"}</td>
                  <td className="pl-3 text-xs" data-testid={`stock-audit-fx-${trade.id}`}>{!tradeCurrency ? "Currency unavailable" : tradeCurrency === "INR" ? "INR · 1" : availableFx ? `${Number(availableFx.rateToInr).toLocaleString("en-IN", { maximumFractionDigits: 6 })} · ${availableFx.date ? formatAssetDate(availableFx.date) : "date unavailable"} · ${availableFx.source}` : tradeFx?.isLoading ? "Loading…" : tradeFx?.isError ? "Lookup failed" : tradeFx?.data?.message || "Unavailable"}</td>
                 <td className={`text-right font-mono text-xs ${Number(trade.realizedGain) >= 0 ? "text-emerald-700" : "text-destructive"}`} data-private>{trade.realizedGain == null ? "—" : tradeCurrency ? money(trade.realizedGain, tradeCurrency) : "Currency unavailable"}</td>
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