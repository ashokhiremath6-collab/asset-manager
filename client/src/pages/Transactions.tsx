import { Fragment, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { api } from "@/lib/api";
import { useLocation } from "wouter";
import { findDirectSnapshotUploadDate } from "@shared/historical-snapshot-cta";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { Search, Pencil, ArrowLeftRight, ChevronDown, AlertTriangle, Database, CalendarRange, CalendarPlus } from "lucide-react";
import { EditTradeTransactionDialog } from "@/components/EditTradeTransactionDialog";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { TransactionRemovalDialog } from "@/components/TransactionRemovalDialog";
import { MissingStockSaleCorrection } from "@/components/MissingStockSaleCorrection";
import { ContractNoteEvidenceLinks } from "@/components/ContractNoteEvidenceLinks";
import { currencySymbol, type CurrencyCode } from "@/lib/utils";
import {
  matchesIdentitySafeEntityScope,
  uniqueNamesForSelectedEntities,
  type IdentitySafeEntityScope,
} from "@shared/entity-scope";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { transactionLabel as formatTransactionLabel, transactionEventType } from "@shared/transaction-label";
import { matchesTransactionSearch } from "@shared/transaction-search";

type PeriodMode = "ytd" | "rolling" | "fy" | "custom";
const isoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const fyFor = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  const year = d.getUTCFullYear() - (d.getUTCMonth() < 3 ? 1 : 0);
  return `FY ${year}-${String(year + 1).slice(-2)}`;
};
const fyDates = (fy: string) => {
  const match = /^FY (\d{4})-\d{2}$/.exec(fy);
  if (!match) return { startDate: "", endDate: "" };
  const year = Number(match[1]);
  return { startDate: `${year}-04-01`, endDate: `${year + 1}-03-31` };
};
const isIsoDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return date.getUTCFullYear() === Number(value.slice(0, 4))
    && date.getUTCMonth() + 1 === Number(value.slice(5, 7))
    && date.getUTCDate() === Number(value.slice(8, 10));
};
function fmtMoney(v: number | null | undefined, cur: string) {
  if (v == null) return "Unavailable";
  const sym = currencySymbol((cur || "INR") as CurrencyCode);
  const abs = Math.abs(v);
  const s = cur === "INR" ? (abs >= 1e7 ? `${(abs / 1e7).toFixed(2)} Cr` : abs >= 1e5 ? `${(abs / 1e5).toFixed(2)} L` : abs.toLocaleString("en-IN", { maximumFractionDigits: 0 })) : abs.toLocaleString(undefined, { maximumFractionDigits: 0 });
  return `${v < 0 ? "−" : ""}${sym}${s}`;
}
function fmtPct(v: number | null | undefined) {
  return v == null || !Number.isFinite(v) ? "Unavailable" : `${v.toFixed(2)}%`;
}
const fmtDate = (value: string | null | undefined) => formatAssetDate(value);
const gainClass = (v: number | null | undefined) => v == null ? "text-muted-foreground" : v >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400";
const transactionLabel: Record<string, string> = {
  BUY: "Buy",
  SELL: "Sale",
  SUBSCRIPTION: "Subscription",
  REDEMPTION: "Redemption",
  SWITCH_IN: "Switch In",
  SWITCH_OUT: "Switch Out",
  DIVIDEND: "Dividends",
  SPLIT: "Splits",
  MERGER_IN: "Merger shares received",
  MERGER_OUT: "Merger shares surrendered",
  MERGER_CASH: "Fractional-share cash",
  INTEREST: "Interest / Coupon",
};

export default function Transactions() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const global = useEntityFilter();
  const [, navigate] = useLocation();
  const today = isoToday();
  const [search, setSearch] = useState("");
  const [ledgerAllDates, setLedgerAllDates] = useState(true);
  const [actionFilter, setActionFilter] = useState("all");
  const [entityFilter, setEntityFilter] = useState("all");
  const [periodMode, setPeriodMode] = useState<PeriodMode>("ytd");
  const [selectedFy, setSelectedFy] = useState("");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [showValuations, setShowValuations] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editTxn, setEditTxn] = useState<any | null>(null);
  const [switchOutId, setSwitchOutId] = useState("");
  const [switchInId, setSwitchInId] = useState("");

  const { data: txns, isLoading } = useQuery<any[]>({ queryKey: ["trade-transactions"], queryFn: api.getTradeTransactions });
  const entityOptions = useMemo(
    () => global.entities
      .filter(entity => !global.entityIds || global.entityIds.includes(entity.id))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name)),
    [global.entities, global.entityIds],
  );
  const localEntityIds = useMemo(() => {
    if (entityFilter === "all") return global.entityIds;
    if (global.entityIds && !global.entityIds.includes(entityFilter)) return [];
    return [entityFilter];
  }, [entityFilter, global.entityIds]);
  const localEntity = entityOptions.find(entity => entity.id === entityFilter);
  const includeUnassigned = entityFilter === "all" && global.includeUnassigned;
  const globalTransactionScope = useMemo<IdentitySafeEntityScope>(() => {
    const entityIds = global.entityIds ? new Set(global.entityIds) : null;
    return {
      entityIds,
      uniqueEntityNames: uniqueNamesForSelectedEntities(global.entities, entityIds),
      includeUnassigned: global.includeUnassigned,
    };
  }, [global.entities, global.entityIds, global.includeUnassigned]);
  const localTransactionScope = useMemo<IdentitySafeEntityScope | null>(() => {
    if (entityFilter === "all") return null;
    const entityIds = localEntity ? new Set([localEntity.id]) : new Set<string>();
    return {
      entityIds,
      uniqueEntityNames: uniqueNamesForSelectedEntities(global.entities, entityIds),
      includeUnassigned: false,
    };
  }, [entityFilter, localEntity, global.entities]);
  const period = useMemo(() => {
    if (periodMode === "custom") return {
      startDate: assetDateToIso(customStart) || "",
      endDate: assetDateToIso(customEnd) || "",
    };
    if (periodMode === "rolling") {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCFullYear(d.getUTCFullYear() - 1);
      return { startDate: d.toISOString().slice(0, 10), endDate: today };
    }
    if (periodMode === "fy" && selectedFy) {
      const dates = fyDates(selectedFy);
      return { ...dates, endDate: dates.endDate > today ? today : dates.endDate };
    }
    const fy = fyFor(today);
    return { startDate: fyDates(fy).startDate, endDate: today };
  }, [periodMode, customStart, customEnd, selectedFy, today]);
  const periodInvalid = !isIsoDate(period.startDate)
    || !isIsoDate(period.endDate)
    || period.startDate > period.endDate
    || period.endDate > today
    || (periodMode === "fy" && !selectedFy);
  const { data: summary, isFetching: summaryLoading, error: summaryError } = useQuery<any>({
    queryKey: ["gains-summary", period.startDate, period.endDate, localEntityIds, includeUnassigned],
    queryFn: () => api.getGainsSummary({ ...period, entityIds: localEntityIds, includeUnassigned }),
    enabled: !periodInvalid,
  });
  const {
    data: directHistory,
    isFetching: directHistoryLoading,
    error: directHistoryError,
  } = useQuery<any>({
    queryKey: ["direct-equity-complete-history", localEntityIds, includeUnassigned],
    queryFn: () => api.getDirectEquityCompleteHistory({
      entityIds: localEntityIds,
      includeUnassigned,
    }),
  });
  const scopedTransactions = useMemo(() => (txns || []).filter(t => {
    if (!matchesIdentitySafeEntityScope(t, globalTransactionScope)) return false;
    return !localTransactionScope ||
      matchesIdentitySafeEntityScope(t, localTransactionScope);
  }), [txns, globalTransactionScope, localTransactionScope]);
  const currentTransactionIds = useMemo(() => {
    const supersededIds = new Set<string>();
    for (const txn of (txns || [])) {
      if (txn.reversalOfTransactionId) supersededIds.add(txn.reversalOfTransactionId);
      if (txn.correctionOfTransactionId) supersededIds.add(txn.correctionOfTransactionId);
    }
    return new Set<string>((txns || [])
      .filter(txn => !txn.reversalOfTransactionId && !supersededIds.has(txn.id))
      .map(txn => txn.id));
  }, [txns]);
  const eligibleSwitchRows = useMemo(() => (txns || []).filter(txn =>
    currentTransactionIds.has(txn.id) &&
    (txn.action === "SWITCH_OUT" || txn.action === "SWITCH_IN") &&
    txn.switchLinkState !== "LINKED"
  ), [txns, currentTransactionIds]);
  const filtered = useMemo(() => scopedTransactions.filter(t => {
    if (!isIsoDate(String(t.tradeDate).slice(0, 10))) return false;
    if (!ledgerAllDates && (String(t.tradeDate).slice(0, 10) < period.startDate
      || String(t.tradeDate).slice(0, 10) > period.endDate)) return false;
    if (actionFilter !== "all" && transactionEventType(t) !== actionFilter) return false;
    return matchesTransactionSearch(t, search);
  }), [scopedTransactions, actionFilter, search, ledgerAllDates, period.startDate, period.endDate]);
  const grouped = useMemo(() => {
    const groups: Record<string, any[]> = {};
    filtered.slice().sort((a, b) => String(b.tradeDate).localeCompare(String(a.tradeDate))).forEach(t => {
      const fy = fyFor(t.tradeDate); (groups[fy] ||= []).push(t);
    });
    return Object.entries(groups).sort(([a], [b]) => b.localeCompare(a));
  }, [filtered]);
  const availableFys = useMemo(() => Array.from(new Set<string>(
    (summary?.availableFinancialYears || []).concat(
      scopedTransactions
        .map((txn) => String(txn.tradeDate).slice(0, 10))
        .filter(isIsoDate)
        .map(fyFor),
    ),
  )).sort().reverse(), [summary, scopedTransactions]);
  const deleteMut = useMutation({
    mutationFn: ({ id, options }: { id: string; options?: { historyOnly: boolean; reason: string } }) => api.deleteTradeTransaction(id, options),
    onSuccess: async (_data, variables) => {
      await queryClient.invalidateQueries({ predicate: query =>
        ["trade-transactions", "gains-summary", "direct-equity-complete-history", "direct-equity-consolidated-holdings",
          "holdings", "dashboard", "/api/dashboard", "/api/portfolios", "performance", "stock-holding-performance"].some(key => query.queryKey.includes(key)),
      });
      setConfirmDeleteId(null);
      toast({ title: variables.options?.historyOnly ? "History corrected" : "Transaction reversed",
        description: variables.options?.historyOnly ? "The mistaken record was reversed. Holdings were not changed." : "The audited reversal updated the affected holding balance." });
    },
    onError: (e: any) => toast({ title: "Could not delete", description: e?.message, variant: "destructive" }),
  });
  const linkSwitchMut = useMutation({
    mutationFn: () => api.linkSwitchTransactions({ switchOutTransactionId: switchOutId, switchInTransactionId: switchInId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
      setSwitchOutId("");
      setSwitchInId("");
      toast({ title: "Switch legs linked", description: "An audited correction linked the selected Switch Out and Switch In rows." });
    },
    onError: (e: any) => toast({ title: "Could not link switch legs", description: e?.message, variant: "destructive" }),
  });
  const currencies = useMemo(() => Array.from(new Set(Object.keys(summary?.periodGain || {}).concat(Object.keys(summary?.unrealizedChange || {}), Object.keys(summary?.realized?.totals || {}), Object.keys(summary?.valuations?.closing?.totals || {})))), [summary]);
  const periodLabel = periodMode === "ytd" ? `Current FY / YTD · ${fmtDate(period.startDate)} — ${fmtDate(period.endDate)}` : `${fmtDate(period.startDate)} — ${fmtDate(period.endDate)}`;
  const totals = summary?.periodGain || {};
  const directSnapshotIssue = useMemo(() => {
    const date = findDirectSnapshotUploadDate(summary, {
      openingDate: period.startDate,
      closingDate: period.endDate,
    });
    return date ? { date } : null;
  }, [summary, period.startDate, period.endDate]);

  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-2xl font-bold tracking-tight" data-testid="text-transactions-title">Transactions &amp; Gains</h1><p className="text-sm text-muted-foreground mt-1">Permanent ledger and period statement. Historical valuations are shown only where sourced.</p></div>
      <Badge variant="outline" className="h-7 gap-1.5 font-normal"><Database className="size-3.5" /> Audit ledger · {filtered.length} visible rows</Badge>
    </div>
    <Card data-testid="transaction-search-panel">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Find a transaction</CardTitle>
        <CardDescription>Search retained history, including fully redeemed holdings. Combine words, for example “Aditya redemption”.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Label htmlFor="transaction-quick-search">Fund, owner, folio, ISIN, date, amount or reference</Label>
        <div className="relative">
          <Search aria-hidden="true" className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input id="transaction-quick-search" type="search" value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search transactions…" className="pl-10" data-testid="input-transaction-quick-search" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={actionFilter === "all" ? "default" : "outline"} onClick={() => setActionFilter("all")}>All transaction types</Button>
          <Button size="sm" variant={actionFilter === "REDEMPTION" ? "default" : "outline"} onClick={() => setActionFilter("REDEMPTION")}>Redemptions only</Button>
          <Button size="sm" variant="outline" onClick={() => { setSearch(""); setActionFilter("all"); setEntityFilter("all"); setLedgerAllDates(true); }}>Clear search &amp; filters</Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={ledgerAllDates} onChange={e => setLedgerAllDates(e.target.checked)} />
          Search all dates, not just the statement period
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm text-muted-foreground" data-testid="transaction-search-count">
            {isLoading ? "Loading transactions…" : `${filtered.length} matching transactions`}
            {" · "}{ledgerAllDates ? "All dates" : periodLabel}
            {" · "}{entityFilter === "all" ? "Current workspace/entity scope" : localEntity?.name}
            {" · "}{actionFilter === "all" ? "All types" : transactionLabel[actionFilter] || actionFilter}
          </p>
          <Button size="sm" variant="link" onClick={() => document.querySelector('[data-testid="input-txn-search"]')?.scrollIntoView({ behavior: "smooth", block: "center" })}>View matching transactions</Button>
        </div>
        <p className="text-xs text-muted-foreground">Search filters the transaction ledger only. Gain calculations below still use the selected statement period.</p>
      </CardContent>
    </Card>
    <ContractNoteEvidenceLinks visibleManualIds={new Set(scopedTransactions.filter(row => !row.contractNoteImportId).map(row => row.id))} />
    <Card className="border-primary/20" data-testid="card-direct-equity-complete-history">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Complete Direct Stock History</CardTitle>
        <CardDescription>
          Manual history is authoritative. Contract-note matches are evidence only; genuinely missing trades are counted once. Terminal values come only from current open holdings.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5" data-private>
        {directHistoryLoading ? <Skeleton className="h-[180px] w-full rounded-lg" /> : directHistoryError ? (
          <p className="text-sm text-rose-700 dark:text-rose-400">The complete direct-stock reconciliation could not be loaded.</p>
        ) : !(directHistory?.currencies || []).length ? (
          <p className="text-sm text-muted-foreground">No identified direct-stock ledger history or current holdings are available for this entity scope.</p>
        ) : (directHistory.currencies || []).map((currencyReport: any) => {
          const total = currencyReport.consolidated;
          const quantityMismatch = (currencyReport.securities || []).filter((security: any) => security.quantityReconciliation?.status === "MISMATCH").length;
          return <div key={currencyReport.currency} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{currencyReport.currency}</Badge>
                <Badge variant={total.reconciliation?.status === "DISCREPANCY" ? "outline" : "secondary"}>
                  {total.reconciliation?.status === "DISCREPANCY" ? "History discrepancies" : "History reconciled"}
                </Badge>
                {!!total.reconciliation?.matchedContractRows && <Badge variant="outline">{total.reconciliation.matchedContractRows} imported trade{total.reconciliation.matchedContractRows === 1 ? "" : "s"} matched</Badge>}
                {!!quantityMismatch && <Badge variant="outline" className="border-amber-300 text-amber-700 dark:text-amber-400">{quantityMismatch} quantity mismatch{quantityMismatch === 1 ? "" : "es"}</Badge>}
              </div>
              <span className="text-xs text-muted-foreground">Terminal date {fmtDate(directHistory.terminalDate)}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Current open value", fmtMoney(total.terminalValue, currencyReport.currency), ""],
                ["Realised gain/loss", fmtMoney(total.realizedGain, currencyReport.currency), gainClass(total.realizedGain)],
                ["Unrealised gain/loss", fmtMoney(total.unrealizedGain, currencyReport.currency), gainClass(total.unrealizedGain)],
                ["Since-inception XIRR", fmtPct(total.xirrPct), gainClass(total.xirrPct)],
              ].map(([label, value, className]) => <div key={label} className="rounded-md border bg-muted/20 px-3 py-2">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
                <span className={`mt-1 block text-base font-semibold tabular-nums ${className}`}>{value}</span>
              </div>)}
            </div>
            {(total.reconciliation?.warnings || []).map((warning: string) => (
              <p key={warning} className="flex gap-1 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{warning}
              </p>
            ))}
            <div className="overflow-auto rounded-md border">
              <Table>
                <TableHeader><TableRow><TableHead>Security</TableHead><TableHead>Entity</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Ledger / current units</TableHead><TableHead className="text-right">Realised</TableHead><TableHead className="text-right">Unrealised</TableHead><TableHead className="text-right">XIRR</TableHead></TableRow></TableHeader>
                <TableBody>{(currencyReport.securities || []).map((security: any) => <TableRow key={`${security.entityId || "unassigned"}-${security.securityKey}`}>
                  <TableCell className="font-medium">{security.name}<span className="block font-mono text-[10px] text-muted-foreground">{security.securityKey}</span></TableCell>
                  <TableCell className="text-sm text-muted-foreground">{security.entityName}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <Badge variant="outline">{security.terminalValue > 0 ? "Open" : "Fully exited"}</Badge>
                      <Badge variant="outline" className={security.quantityReconciliation?.status === "MISMATCH" ? "border-amber-300 text-amber-700 dark:text-amber-400" : ""}>
                        Qty {String(security.quantityReconciliation?.status || "UNAVAILABLE").toLowerCase()}
                      </Badge>
                      {security.reconciliation?.status === "MATCHED" && <Badge variant="outline">Source matched</Badge>}
                      {security.reconciliation?.status === "DISCREPANCY" && <Badge variant="outline" className="border-amber-300 text-amber-700 dark:text-amber-400">Source conflict</Badge>}
                      <MissingStockSaleCorrection security={security} currency={currencyReport.currency}
                        transactions={(txns || []).filter(row => currentTransactionIds.has(row.id))}
                        pending={deleteMut.isPending}
                        onConfirm={(id, options) => deleteMut.mutateAsync({ id, options })} />
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{security.quantityReconciliation?.ledgerQuantity?.toLocaleString("en-IN")} / {security.quantityReconciliation?.currentQuantity?.toLocaleString("en-IN")}</TableCell>
                  <TableCell className={`text-right tabular-nums ${gainClass(security.realizedGain)}`}>{fmtMoney(security.realizedGain, currencyReport.currency)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${gainClass(security.unrealizedGain)}`}>{fmtMoney(security.unrealizedGain, currencyReport.currency)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${gainClass(security.xirrPct)}`}>{fmtPct(security.xirrPct)}</TableCell>
                </TableRow>)}</TableBody>
              </Table>
            </div>
          </div>;
        })}
        {!!directHistory?.snapshotQuantityChecks?.length && (() => {
          const checks = directHistory.snapshotQuantityChecks as any[];
          const matched = checks.filter((check) => check.status === "MATCHED").length;
          const mismatched = checks.filter((check) => check.status === "MISMATCH").length;
          const unavailable = checks.filter((check) => check.status === "UNAVAILABLE").length;
          return <div className="space-y-3 border-t pt-4" data-testid="section-year-end-quantity-reconciliation">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Year-end quantity bridges</h3>
                <p className="text-xs text-muted-foreground">Each closing statement quantity is checked against the prior statement plus unique ledger buys and sells in between.</p>
              </div>
              <div className="flex flex-wrap gap-1">
                <Badge variant="outline">{matched} matched</Badge>
                {!!mismatched && <Badge variant="outline" className="border-amber-300 text-amber-700 dark:text-amber-400">{mismatched} mismatched</Badge>}
                {!!unavailable && <Badge variant="outline">{unavailable} unavailable</Badge>}
              </div>
            </div>
            <div className="overflow-auto rounded-md border">
              <Table>
                <TableHeader><TableRow><TableHead>Period</TableHead><TableHead>Security</TableHead><TableHead>Entity</TableHead><TableHead className="text-right">Opening</TableHead><TableHead className="text-right">Buys</TableHead><TableHead className="text-right">Sells</TableHead><TableHead className="text-right">Expected / statement</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>{checks.map((check) => <TableRow key={`${check.portfolioId}-${check.entityId}-${check.securityKey}-${check.fromSnapshotId}-${check.toSnapshotId}`}>
                  <TableCell className="whitespace-nowrap text-xs">{fmtDate(check.fromDate)} → {fmtDate(check.toDate)}</TableCell>
                  <TableCell className="font-medium">{check.name}<span className="block font-mono text-[10px] text-muted-foreground">{check.securityKey}</span></TableCell>
                  <TableCell className="text-sm text-muted-foreground">{check.entityName}</TableCell>
                  <TableCell className="text-right tabular-nums">{check.openingQuantity.toLocaleString("en-IN")}</TableCell>
                  <TableCell className="text-right tabular-nums">{check.buys.toLocaleString("en-IN")}</TableCell>
                  <TableCell className="text-right tabular-nums">{check.sells.toLocaleString("en-IN")}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {check.expectedClosingQuantity.toLocaleString("en-IN")} / {check.actualClosingQuantity == null ? "unknown" : check.actualClosingQuantity.toLocaleString("en-IN")}
                  </TableCell>
                  <TableCell><Badge variant="outline" className={check.status === "MISMATCH" ? "border-amber-300 text-amber-700 dark:text-amber-400" : ""}>{check.status.toLowerCase()}</Badge></TableCell>
                </TableRow>)}</TableBody>
              </Table>
            </div>
          </div>;
        })()}
      </CardContent>
    </Card>
    <Card className="border-primary/20">
      <CardHeader className="pb-3"><CardTitle className="text-sm flex items-center gap-2"><CalendarRange className="size-4 text-primary" /> Statement period</CardTitle><CardDescription>Realized gains use trades in the interval; unrealized values are as-of the opening and closing dates.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {([["ytd", "Current FY / YTD"], ["rolling", "Rolling 1 year"], ["fy", "Selected Indian FY"], ["custom", "Custom dates"]] as [PeriodMode, string][]).map(([mode, label]) => <Button key={mode} size="sm" variant={periodMode === mode ? "default" : "outline"} onClick={() => setPeriodMode(mode)}>{label}</Button>)}
        </div>
        {periodMode === "fy" && <Select value={selectedFy} onValueChange={setSelectedFy}><SelectTrigger className="w-[220px]"><SelectValue placeholder="Choose financial year" /></SelectTrigger><SelectContent>{availableFys.map((fy: string) => <SelectItem key={fy} value={fy}>{fy} · Apr–Mar</SelectItem>)}</SelectContent></Select>}
        {periodMode === "custom" && <div className="flex flex-wrap items-end gap-3"><label className="text-xs text-muted-foreground">Start<Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(customStart)} onChange={e => setCustomStart(e.target.value)} /></label><label className="text-xs text-muted-foreground">End<Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(customEnd)} onChange={e => setCustomEnd(e.target.value)} /></label></div>}
        {periodInvalid && <p className="text-xs text-rose-700 dark:text-rose-400 flex items-center gap-1"><AlertTriangle className="size-3.5" />Enter a real range: start must be before end, and end cannot be after today ({fmtDate(today)}).</p>}
      </CardContent>
    </Card>
    <div className="grid gap-3 md:grid-cols-3">
      {currencies.length ? currencies.map((cur: string) => { const p = totals[cur] || {}; return <Card key={cur} data-testid={`card-period-gain-${cur}`}><CardHeader className="pb-2"><CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{cur} · Total period gain</CardTitle><CardDescription className="text-xs">{periodLabel}</CardDescription></CardHeader><CardContent data-private><div className={`text-2xl font-semibold tabular-nums ${gainClass(p.totalGain)}`}>{fmtMoney(p.totalGain, cur)}</div><div className="mt-3 grid grid-cols-3 gap-2 text-xs"><div><span className="text-muted-foreground block">Realized</span><b className={gainClass(p.realizedGain)}>{fmtMoney(p.realizedGain, cur)}</b></div><div><span className="text-muted-foreground block">Unrealized Δ</span><b className={gainClass(p.unrealizedChange)}>{fmtMoney(p.unrealizedChange, cur)}</b></div><div><span className="text-muted-foreground block">Opening → closing</span><b>{fmtMoney(summary?.unrealizedChange?.[cur]?.opening, cur)} → {fmtMoney(summary?.unrealizedChange?.[cur]?.closing, cur)}</b></div></div></CardContent></Card>; }) : <Card className="md:col-span-3"><CardContent className="py-7 text-sm text-muted-foreground">No period values are available for this scope and date range.</CardContent></Card>}
    </div>
    {summary && <Card><CardHeader className="pb-3"><div className="flex flex-wrap items-center justify-between gap-3"><div><CardTitle className="text-sm">Valuation evidence</CardTitle><CardDescription>Opening as of {fmtDate(summary.period?.openingDate || period.startDate)} · closing requested {fmtDate(summary.period?.endDate || period.endDate)}</CardDescription></div><div className="flex items-center gap-2">{directSnapshotIssue?.date && <Button variant="outline" size="sm" onClick={() => navigate(`/portfolio?historicalDate=${encodeURIComponent(directSnapshotIssue.date)}`)} data-testid="button-upload-missing-direct-snapshot"><CalendarPlus className="size-4 mr-1.5" />Upload Direct Stocks as of {fmtDate(directSnapshotIssue.date)}</Button>}<Button variant="ghost" size="sm" onClick={() => setShowValuations(!showValuations)}>{showValuations ? "Hide" : "Show"} sources <ChevronDown className={`size-4 ml-1 transition-transform ${showValuations ? "rotate-180" : ""}`} /></Button></div></div></CardHeader><CardContent className="pt-0">{(summary.warnings || []).map((w: string) => <p key={w} className="mb-2 text-xs text-amber-700 dark:text-amber-400 flex gap-1"><AlertTriangle className="size-3.5 shrink-0" />{w}</p>)}{(["Opening", "Closing"] as const).map((label, index) => { const valuation = index === 0 ? summary.valuations?.opening : summary.valuations?.closing; return <div key={label}><div className="flex flex-wrap items-center gap-2 text-xs mb-2"><Badge variant={valuation?.complete ? "secondary" : "outline"}>{label} · {valuation?.complete ? "complete" : "partial / unavailable"}</Badge><span className="text-muted-foreground">requested {fmtDate(valuation?.requestedDate || (index ? period.endDate : period.startDate))}</span>{(valuation?.warnings || []).map((w: string) => <span key={w} className="text-amber-700 dark:text-amber-400">{w}</span>)}</div>{showValuations && <div className="overflow-auto border-t pt-2"><Table><TableHeader><TableRow><TableHead>Point</TableHead><TableHead>Portfolio</TableHead><TableHead>Status</TableHead><TableHead>Snapshot / price dates</TableHead><TableHead className="text-right">Priced / unpriced</TableHead></TableRow></TableHeader><TableBody>{(valuation?.sources || []).map((source: any, sourceIndex: number) => <TableRow key={`${label}-${source.portfolioId}-${sourceIndex}`}><TableCell>{label} · {fmtDate(valuation?.requestedDate || "")}</TableCell><TableCell>{source.portfolioName}</TableCell><TableCell>{source.status}</TableCell><TableCell>{fmtDate(source.snapshotDate)} · {fmtDate(source.priceDateFrom)} to {fmtDate(source.priceDateTo)}</TableCell><TableCell className="text-right">{source.pricedCount ?? 0} / {source.unpricedCount ?? 0}</TableCell></TableRow>)}</TableBody></Table></div>}</div>; })}</CardContent></Card>}
    {summaryError && <Card className="border-rose-300"><CardContent className="py-4 text-sm text-rose-700 dark:text-rose-400">The period statement could not be loaded. Please retry by changing the period.</CardContent></Card>}
    {(summary?.realized?.byHolding || []).length > 0 && <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Realised by Holding</CardTitle>
        <CardDescription>Sales included in the selected period.</CardDescription>
      </CardHeader>
      <CardContent className="p-0" data-private>
        <Table>
          <TableHeader><TableRow><TableHead>Holding</TableHead><TableHead className="text-right">Sales</TableHead><TableHead className="text-right">Realised Gain/Loss</TableHead></TableRow></TableHeader>
          <TableBody>
            {summary.realized.byHolding.map((holding: any) => <TableRow key={`${holding.name}-${holding.currency}`}>
              <TableCell className="font-medium">{holding.name}</TableCell>
              <TableCell className="text-right">{holding.sellCount}</TableCell>
              <TableCell className={`text-right font-medium ${gainClass(holding.realizedGain)}`}>{fmtMoney(holding.realizedGain, holding.currency)}</TableCell>
            </TableRow>)}
          </TableBody>
        </Table>
      </CardContent>
    </Card>}
    {eligibleSwitchRows.length > 0 && <Card>
      <CardHeader className="pb-3"><CardTitle className="text-sm">Link previously entered switch legs</CardTitle><CardDescription>Choose eligible unlinked rows with the same date and positive NAV. Linking is an atomic audited correction.</CardDescription></CardHeader>
      <CardContent className="flex flex-wrap items-end gap-3">
        <div><Label className="mb-1 block text-xs">Switch Out</Label><Select value={switchOutId} onValueChange={setSwitchOutId}><SelectTrigger className="w-[260px]" data-testid="select-link-switch-out"><SelectValue placeholder="Choose Switch Out" /></SelectTrigger><SelectContent>{eligibleSwitchRows.filter(t => t.action === "SWITCH_OUT").map(t => <SelectItem key={t.id} value={t.id}>{fmtDate(t.tradeDate)} · {t.name}</SelectItem>)}</SelectContent></Select></div>
        <div><Label className="mb-1 block text-xs">Switch In</Label><Select value={switchInId} onValueChange={setSwitchInId}><SelectTrigger className="w-[260px]" data-testid="select-link-switch-in"><SelectValue placeholder="Choose Switch In" /></SelectTrigger><SelectContent>{eligibleSwitchRows.filter(t => t.action === "SWITCH_IN").map(t => <SelectItem key={t.id} value={t.id}>{fmtDate(t.tradeDate)} · {t.name}</SelectItem>)}</SelectContent></Select></div>
        <Button onClick={() => linkSwitchMut.mutate()} disabled={!switchOutId || !switchInId || linkSwitchMut.isPending} data-testid="button-link-switch">{linkSwitchMut.isPending ? "Linking…" : "Link switch legs"}</Button>
      </CardContent>
    </Card>}
    {filtered.length > 0 && <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">Ledger actions</CardTitle><CardDescription>Only current ledger heads can be corrected or reversed.</CardDescription></CardHeader>
      <CardContent className="space-y-2">
        {filtered.map(t => <div key={`actions-${t.id}`} className="flex items-center justify-between gap-2 border-b pb-2 text-sm" data-testid={`transaction-actions-${t.id}`}>
          <span className="min-w-0 truncate">{t.name} · {formatTransactionLabel(t)}</span>
          {currentTransactionIds.has(t.id) ? <div className="flex shrink-0 items-center gap-1">{t.contractNoteImportId && <Badge variant="outline" className="text-[10px]">from import</Badge>}<Button variant="ghost" size="icon" onClick={() => setEditTxn(t)} data-testid={`button-edit-txn-current-${t.id}`}><Pencil className="size-3.5" /></Button><DeleteActionMenu itemLabel="transaction record" onDelete={() => setConfirmDeleteId(t.id)} triggerLabel="Transaction record actions" triggerTestId={`button-delete-txn-current-${t.id}`} /></div> : <Badge variant="outline" data-testid={`badge-txn-audit-${t.id}`}>{t.reversalOfTransactionId ? "Reversal" : "Superseded"}</Badge>}
        </div>)}
      </CardContent>
    </Card>}
    <Card><CardHeader className="pb-3"><CardTitle className="text-sm flex items-center gap-2"><ArrowLeftRight className="size-4 text-primary" /> Transaction history</CardTitle><div className="flex flex-wrap gap-3 items-center pt-2"><div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input placeholder="Search holding, ticker, ISIN or notes" value={search} onChange={e => setSearch(e.target.value)} className="pl-10 w-[260px]" data-testid="input-txn-search" /></div><Select value={actionFilter} onValueChange={setActionFilter}><SelectTrigger className="w-[180px]" data-testid="select-txn-action"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All types</SelectItem>{Object.entries(transactionLabel).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select><Select value={entityFilter} onValueChange={setEntityFilter}><SelectTrigger className="w-[200px]" data-testid="select-txn-entity"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All page entities</SelectItem>{entityOptions.map(e => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent></Select></div></CardHeader><CardContent className="p-0">{isLoading ? <div className="p-4"><Skeleton className="h-[220px] w-full rounded-lg" /></div> : !grouped.length ? <p className="text-sm text-muted-foreground text-center py-10">No transactions match this view. The permanent ledger retains full exits and imported records.</p> : <div className="overflow-auto"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Fund / holding</TableHead><TableHead>Entity</TableHead><TableHead>Portfolio</TableHead><TableHead className="text-right">Units</TableHead><TableHead className="text-right">NAV / price</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Notes / link</TableHead><TableHead /></TableRow></TableHeader><TableBody data-private>{grouped.map(([fy, rows]) => <Fragment key={fy}><TableRow className="bg-muted/40 hover:bg-muted/40"><TableCell colSpan={10} className="py-2 text-xs font-semibold tracking-wide text-muted-foreground">{fy} · Indian financial year (Apr–Mar) <span className="font-normal">· {rows.length} entries</span></TableCell></TableRow>{rows.map(t => <TableRow key={t.id} data-testid={`row-txn-${t.id}`} className="transition-colors hover:bg-accent/40"><TableCell className="whitespace-nowrap text-sm">{fmtDate(t.tradeDate)}</TableCell><TableCell><Badge variant={t.action === "BUY" ? "secondary" : "outline"}>{formatTransactionLabel(t)}</Badge></TableCell><TableCell className="font-medium">{t.name}<span className="block text-[11px] text-muted-foreground">{t.ticker || t.isin || ""}</span></TableCell><TableCell className="text-sm text-muted-foreground">{t.entityName || "Unassigned"}</TableCell><TableCell className="text-sm text-muted-foreground">{t.portfolioName || "—"}</TableCell><TableCell className="text-right tabular-nums">{t.quantity?.toLocaleString("en-IN") || "—"}</TableCell><TableCell className="text-right tabular-nums">{t.price != null ? `${currencySymbol((t.currency || "INR") as CurrencyCode)}${t.price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "—"}</TableCell><TableCell className="text-right tabular-nums">{fmtMoney(t.amount, t.currency)}</TableCell><TableCell className="max-w-[220px] text-xs text-muted-foreground"><span className="line-clamp-2">{t.notes || ""}</span>{(t.switchPairId || t.rawIdentifiers?.switchPairId) && <span className="block whitespace-nowrap text-primary">Linked: {t.switchPairId || t.rawIdentifiers.switchPairId}</span>}</TableCell><TableCell>{t.contractNoteImportId ? <span className="text-[10px] text-muted-foreground whitespace-nowrap" title="Undo the import to reverse this entry.">from import</span> : <div className="flex items-center gap-1"><Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" onClick={() => setEditTxn(t)} data-testid={`button-edit-txn-${t.id}`}><Pencil className="size-3.5" /></Button><DeleteActionMenu itemLabel="transaction record" onDelete={() => setConfirmDeleteId(t.id)} triggerLabel="Transaction record actions" triggerTestId={`button-delete-txn-${t.id}`} className="h-7 w-7" /></div>}</TableCell></TableRow>)}</Fragment>)}</TableBody></Table></div>}</CardContent></Card>
    <EditTradeTransactionDialog txn={editTxn} open={!!editTxn} onOpenChange={o => { if (!o) setEditTxn(null); }} />
    {confirmDeleteId && txns?.find(row => row.id === confirmDeleteId) && <TransactionRemovalDialog
      key={confirmDeleteId} row={txns.find(row => row.id === confirmDeleteId)} pending={deleteMut.isPending}
      onClose={() => setConfirmDeleteId(null)}
      onConfirm={options => deleteMut.mutate({ id: confirmDeleteId, options })} />}
  </div>;
}