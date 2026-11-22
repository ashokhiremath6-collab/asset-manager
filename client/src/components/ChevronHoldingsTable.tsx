import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, ChevronDown, ChevronRight, MoreVertical, Pencil, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { saveHoldingDate } from "@/lib/save-holding-date";
import { useToast } from "@/hooks/use-toast";
import { isFuturePurchaseDate, purchaseDateToIso, todayIsoInIst } from "@/lib/purchaseDate";
import { assetDateInputValue, formatAssetDate } from "@shared/asset-date";
import { benchmarkXirrColour, comparableBenchmarkXirr } from "@shared/asset-performance";
import { HoldingTransactionHistory, type FundRoundoff } from "@/components/HoldingTransactionHistory";
import { isFundOpeningEvidence } from "@shared/fund-opening-history";
import { MfStatementHistoryReview } from "@/components/MfStatementHistoryReview";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import {
  AssetPerformanceComparisonCard,
  type AssetPerformanceComparison,
} from "@/components/AssetPerformanceComparison";
import { ManualCashFlowDialog, type ManualCashFlowTarget } from "@/components/ManualCashFlowDialog";
import { manualCashFlowEndpoint } from "@/lib/manualCashFlowEndpoint";
import { InvestmentHistoryAccess } from "@/components/InvestmentHistoryAccess";
import { ValuationStatus, type ValuationLike } from "@/components/ValuationStatus";
import { isLiquidBeesHolding, isLiquidBeesResidual } from "@shared/liquid-bees-residual";
import { DemergerCostCorrection } from "@/components/DemergerCostCorrection";

/**
 * Shared "chevron" grouped holdings table (Asset Vantage style), used by all
 * asset-section pages so fonts, columns and behavior stay uniform.
 *
 * Rows are pre-filtered by the caller; this component groups them, renders
 * collapsible section rows with value-weighted IRR / allocation / subtotals,
 * holding rows with the entity in small letters under the name, and a
 * grand-total footer.
 */
export interface ChevronRow {
  id: string;
  entityId?: string | null;
  statementHistoryHoldingId?: string;
  roundoff?: FundRoundoff | null;
  deleteDisabledReason?: string | null;
  deleteRequestBody?: Record<string, unknown>;
  deleteConfirmText?: string;
  /** Main description of the investment. */
  name: string;
  /** A public chart for a listed holding; never inferred from the holding's name. */
  priceChart?: { ticker: string | null };
  description?: string | null;
  /** Optional investment-specific information directly below the name. */
  nameCaption?: string | null;
  /** Small letters below the name (typically the entity). */
  subLabel?: string | null;
  /** An explicit label promotes the subtitle above explanatory captions. */
  subLabelTitle?: string;
  /** Optional prominent owner control for holdings whose owner is corrected in this table. */
  ownerLabel?: string | null;
  ownerEditable?: boolean;
  groupId: string;
  groupLabel: string;
  irr?: number | null;
  currentHoldingsXirr?: number | null;
  currentHoldingsXirrReason?: string | null;
  /** Purchase date shown right after IRR. */
  purchaseDate?: string | null;
  /** Opens an explicit date-only correction instead of inline editing. */
  onEditPurchaseDate?: () => void;
  /** Saved non-cash allotment date, display-only; never replaces purchaseDate. */
  demergerAllotmentDate?: string | null;
  statementDate?: string | null;
  quantity?: number | null;
  avgCost?: number | null;
  avgCostInr?: number | null;
  marketPrice?: number | null;
  marketPriceInr?: number | null;
  /** Shown in small text under the market price (e.g. valuation date). */
  priceDate?: string | null;
  priceNote?: string | null;
  priceStatus?: "current" | "stale" | "undated" | "unavailable" | "statement";
  /** Authoritative current valuation provenance. */
  valuation?: ValuationLike | null;
  /** Legacy source marker retained while older endpoints roll out valuation. */
  valuationSource?: "live" | "cached" | "nav" | "market-close" | "statement" | "manual";
  purchaseValue?: number | null;
  /** Imported pre-redemption cost, distinct from the cost basis of the remaining units. */
  sourcePurchaseValue?: number | null;
  purchaseValueInr?: number | null;
  currentValue?: number | null;
  currentValueInr?: number | null;
  /** Visible when the source supplied an INR mark without a native valuation. */
  currentValueNote?: string | null;
  gainValue?: number | null;
  gainValueInr?: number | null;
  gainPct?: number | null;
  /** Explicitly pre-statement entries remain in capital/AUM, but not in gain totals or their cost denominator. */
  excludeFromGainTotals?: boolean;
  currency?: string | null;
  /** Overrides the default row click (which opens the detail dialog). */
  onClick?: () => void;
  /** ISIN / scheme code shown in the detail dialog when known. */
  isin?: string | null;
  /** Offer a focused ISIN editor using this table's existing correction endpoint. */
  isinEditable?: boolean;
  /** Entity that owns this holding — used to narrow trade-history matching. */
  entityName?: string | null;
  /** Extra label→value pairs shown in the detail dialog (e.g. raw imported columns). */
  extraFields?: Record<string, string | number | null | undefined>;
  /** Folio / account number shown in the detail dialog. */
  folio?: string | null;
  /** When true, the folio can be edited in the dialog (row id must be an equity_holdings id — PATCHes /api/holdings/:id). */
  folioEditable?: boolean;
  /** Action buttons rendered in the detail dialog footer (e.g. "Open portfolio", "Edit"). */
  detailActions?: Array<{ label: string; onClick: () => void }>;
  /** Compact actions rendered directly on the holding row. */
  rowActions?: Array<{ label: string; onClick: () => void }>;
  /** Contextual actions rendered inside the row's three-dot overflow menu. */
  menuActions?: Array<{ label: string; onClick: () => void; destructive?: boolean }>;
  /** Identifies the record behind this row so edits can be reviewed responsibly. */
  provenance?: string | null;
  /** Aggregate and ledger-derived rows expose their correction path rather than a misleading edit action. */
  editDisabledReason?: string | null;
  /** Source-specific calculated-vs-reported performance evidence. */
  performance?: AssetPerformanceComparison;
  /** Optional lazy endpoint returning AssetPerformanceComparison-compatible fields. */
  performanceEndpoint?: string;
  /** Manual-ledger record that can receive an atomic batch of dated cash flows. */
  manualCashFlowTarget?: ManualCashFlowTarget;
  /** Existing asset-specific entry/import controls; no new accounting path. */
  historyTools?: React.ReactNode;
  /** Display-only position in the currently filtered and sorted table. */
  serialNumber?: number;
}

function fmtMoney(val: number, cur?: string | null) {
  const c = (cur || "INR").toUpperCase();
  if (c === "INR") {
    if (Math.abs(val) >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (Math.abs(val) >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return `₹${Math.round(val).toLocaleString("en-IN")}`;
  }
  const sym = c === "GBP" ? "£" : c === "EUR" ? "€" : c === "SGD" ? "S$" : c === "USD" ? "$" : `${c} `;
  if (Math.abs(val) >= 1e6) return `${sym}${(val / 1e6).toFixed(2)}M`;
  if (Math.abs(val) >= 1e3) return `${sym}${(val / 1e3).toFixed(1)}K`;
  return `${sym}${val.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

// Keep neutral figures high-contrast while retaining a clear positive/negative
// signal for return and gain/loss values.
const posNeg = (v: number) =>
  v >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400";

/** Full (unabbreviated) money for the detail dialog, e.g. ₹1,12,16,712.82 */
function fmtMoneyFull(val: number, cur?: string | null) {
  const c = (cur || "INR").toUpperCase();
  const sym = c === "INR" ? "₹" : c === "GBP" ? "£" : c === "EUR" ? "€" : c === "SGD" ? "S$" : c === "USD" ? "$" : `${c} `;
  const locale = c === "INR" ? "en-IN" : "en-US";
  return `${sym}${val.toLocaleString(locale, { maximumFractionDigits: 2 })}`;
}

/** Detail dialog: everything we know about one holding + its recorded trades. */
function HoldingDetailDialog({ row, onClose, purchaseDateLabel = "Purchase Date", onEdit, onEditOwner, onDelete, readOnly = false }: { row: ChevronRow | null; onClose: () => void; purchaseDateLabel?: string; onEdit?: (row: ChevronRow) => void; onEditOwner?: (row: ChevronRow) => void; onDelete?: (row: ChevronRow) => void; readOnly?: boolean }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [editingFolio, setEditingFolio] = useState(false);
  const [folioDraft, setFolioDraft] = useState("");
  const [savedFolio, setSavedFolio] = useState<string | null>(null);
  const folioMutation = useMutation({
    mutationFn: async (folio: string) =>
      (await apiRequest("PATCH", `/api/holdings/${row!.id}`, { accountId: folio || null })).json(),
    onSuccess: (_data, folio) => {
      toast({ title: "Folio number saved" });
      setSavedFolio(folio || null);
      setEditingFolio(false);
      queryClient.invalidateQueries();
    },
    onError: (e: any) => toast({ title: "Could not save folio number", description: String(e?.message || e), variant: "destructive" }),
  });
  const isFund = !!row?.statementHistoryHoldingId;
  const { data: allTrades = [], isLoading: tradesLoading, isError: tradesError } = useQuery<any[]>({
    queryKey: ["trade-transactions", isFund ? row?.statementHistoryHoldingId : "all"],
    queryFn: async () => (await apiRequest("GET", isFund
      ? `/api/trade-transactions?positionHoldingId=${encodeURIComponent(row!.statementHistoryHoldingId!)}`
      : "/api/trade-transactions")).json(),
    enabled: !!row && !readOnly,
  });
  const performanceEndpoint = row?.performanceEndpoint
    || (row?.manualCashFlowTarget ? manualCashFlowEndpoint(row.manualCashFlowTarget, "performance") : undefined);
  const { data: remotePerformance, isLoading: performanceLoading } = useQuery<AssetPerformanceComparison>({
    queryKey: ["asset-performance", performanceEndpoint],
    queryFn: async () => (await apiRequest("GET", performanceEndpoint!)).json(),
    enabled: !!performanceEndpoint && !readOnly,
  });
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // Exact normalized-name match only (no substring matching — holdings often
  // share name prefixes), further narrowed by entity when both sides know it.
  const trades = useMemo(() => {
    if (!row) return [];
    if (row.statementHistoryHoldingId) return allTrades.filter((t: any) =>
      t.resolvedHoldingId === row.id || (t.resolvedHoldingId === undefined && t.appliedHoldingId === row.id));
    const target = norm(row.name);
    const rowEntity = row.entityName ? norm(row.entityName) : null;
    return allTrades.filter((t: any) => {
      if (norm(t.name || "") !== target) return false;
      if (rowEntity && t.entityName && norm(t.entityName) !== rowEntity) return false;
      return true;
    });
  }, [allTrades, row]);

  if (!row) return null;
  const historyAction = row.detailActions?.find((action) =>
    /reconstruct|investment history|transaction history/i.test(action.label));
  const cur = row.currency || "INR";
  const terminalUnitValue = row.quantity != null && Number.isFinite(row.quantity) && row.quantity > 0
    && row.currentValue != null && Number.isFinite(row.currentValue) && row.currentValue >= 0
    ? row.currentValue / row.quantity
    : row.marketPrice != null && Number.isFinite(row.marketPrice) && row.marketPrice > 0
      ? row.marketPrice
      : null;
  const gain = row.gainValue ?? ((row.currentValue ?? 0) - (row.purchaseValue ?? 0));
  const performance: AssetPerformanceComparison = remotePerformance || row.performance || {
    rateUnit: "percentage-points",
    reportedXirr: row.irr ?? null,
    reportedAsOfDate: row.priceDate ?? null,
    calculatedXirr: null,
    calculationStatus: "unavailable",
    unavailableReason: "This asset does not yet have complete authoritative dated cash-flow history. The stored return is kept separate and no XIRR is inferred from purchase value.",
  };
  const fields: Array<[string, React.ReactNode]> = readOnly ? [
    ...(row.purchaseDate ? [[purchaseDateLabel, formatAssetDate(row.purchaseDate)] as [string, React.ReactNode]] : []),
    ...(row.statementDate ? [["Statement / valuation date", formatAssetDate(row.statementDate)] as [string, React.ReactNode]] : []),
    ...(row.quantity != null ? [["Quantity / Units", row.quantity.toLocaleString("en-IN", { maximumFractionDigits: 4 })] as [string, React.ReactNode]] : []),
    ...(row.avgCost != null ? [["Average Cost", fmtMoneyFull(row.avgCost, cur)] as [string, React.ReactNode]] : []),
    ...(row.marketPrice != null ? [["Current Market Price", fmtMoneyFull(row.marketPrice, cur)] as [string, React.ReactNode]] : []),
    ...(row.purchaseValue != null ? [["Purchase Value", fmtMoneyFull(row.purchaseValue, cur)] as [string, React.ReactNode]] : []),
    ...(row.currentValue != null ? [["Current Value", <span>{fmtMoneyFull(row.currentValue, cur)}{row.priceDate ? ` (as on ${formatAssetDate(row.priceDate)})` : ""}</span>] as [string, React.ReactNode]] : []),
    ...(row.gainValue != null ? [["Un-realized Gain/Loss", <span className={posNeg(row.gainValue)}>{fmtMoneyFull(row.gainValue, cur)}{row.gainPct != null ? ` (${row.gainPct.toFixed(2)}%)` : ""}</span>] as [string, React.ReactNode]] : []),
    ...Object.entries(row.extraFields || {}).filter(([, value]) => value != null).map(([label, value]) => [label, String(value)] as [string, React.ReactNode]),
  ] : [
    [row.demergerAllotmentDate ? "Original investment date" : isFund ? "Earliest purchase date (import)" : purchaseDateLabel,
      formatAssetDate(row.purchaseDate)],
    ...(row.demergerAllotmentDate
      ? [["Demerger allotment date", formatAssetDate(row.demergerAllotmentDate)]] as Array<[string, React.ReactNode]>
      : []),
    ...(isFund && row.sourcePurchaseValue != null && row.sourcePurchaseValue > (row.purchaseValue ?? 0)
      ? [["Imported total purchase cost", fmtMoneyFull(row.sourcePurchaseValue, cur)]] as Array<[string, React.ReactNode]>
      : []),
    [isFund && row.sourcePurchaseValue != null && row.sourcePurchaseValue > (row.purchaseValue ?? 0)
      ? "Remaining cost basis" : "Purchase Value", row.purchaseValue != null ? fmtMoneyFull(row.purchaseValue, cur) : "—"],
    ["Current Value", row.currentValue != null ? (
      <span className="inline-flex flex-col items-end gap-0.5">
        <span>{fmtMoneyFull(row.currentValue, cur)}{row.priceDate ? ` (as on ${formatAssetDate(row.priceDate)})` : ""}</span>
        <ValuationStatus valuation={row.valuation} source={row.valuationSource} asOfDate={row.priceDate} stale={row.priceStatus === "stale"} />
      </span>
    ) : "—"],
    ["Quantity / Units", row.quantity != null ? row.quantity.toLocaleString("en-IN", { maximumFractionDigits: 4 }) : "—"],
    ["Average Cost", row.avgCost != null ? fmtMoneyFull(row.avgCost, cur) : "—"],
    ["Current Market Price", row.marketPrice != null ? fmtMoneyFull(row.marketPrice, cur) : "—"],
    ["Un-realized Gain/Loss", row.purchaseValue != null && row.currentValue != null
      ? <span className={posNeg(gain)}>{fmtMoneyFull(gain, cur)}{row.gainPct != null ? ` (${row.gainPct.toFixed(2)}%)` : ""}</span> : "—"],
  ];
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={`${isFund ? "sm:max-w-5xl" : "max-w-2xl"} max-h-[90vh] overflow-y-auto`} data-testid="dialog-holding-detail">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">{row.name}</DialogTitle>
          {row.subLabelTitle && <p className="text-sm font-medium">{row.subLabelTitle}: {row.subLabel || "Unassigned"}</p>}
          {row.nameCaption && <p className="text-xs text-muted-foreground">{row.nameCaption}</p>}
          {row.description && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{row.description}</p>}
          {(row.subLabel || row.groupLabel) && (
            <div className="text-xs text-muted-foreground">
              {[row.subLabelTitle ? null : row.subLabel, row.groupLabel].filter(Boolean).join(" · ")}
            </div>
          )}
        </DialogHeader>
        {row.priceChart && (
          row.priceChart.ticker && /^[a-z0-9][a-z0-9.-]*$/i.test(row.priceChart.ticker) ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="outline" size="sm">
                <a href={`https://finance.yahoo.com/quote/${encodeURIComponent(row.priceChart.ticker)}/chart/`}
                  target="_blank" rel="noopener noreferrer"
                  aria-label="Price movement on Yahoo Finance (opens in a new tab)">
                  Price movement <ArrowUpRight className="size-3.5" aria-hidden="true" />
                </a>
              </Button>
              <span className="text-xs text-muted-foreground">Yahoo Finance · {row.priceChart.ticker}</span>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Price chart unavailable — no verified market ticker.</p>
          )
        )}
        {!readOnly && row.ownerEditable && (
          <div className="flex items-center justify-between gap-3 rounded-md border p-3" data-testid="holding-detail-owner">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Owner</p>
              <p className="truncate text-sm font-medium">{row.ownerLabel || "Unassigned"}</p>
            </div>
            {onEditOwner && <Button variant="outline" size="sm" onClick={() => { onClose(); onEditOwner(row); }} data-testid="button-detail-edit-owner">
              {row.ownerLabel ? "Change owner" : "Add owner"}
            </Button>}
          </div>
        )}
        {!readOnly && !isFund && (
          <div className="rounded-md border bg-muted/30 p-3">
            <InvestmentHistoryAccess name={row.name} onOpen={historyAction ? () => { onClose(); historyAction.onClick(); } : undefined}>
              {row.manualCashFlowTarget ? (
                <ManualCashFlowDialog target={row.manualCashFlowTarget}
                  trigger={<Button variant="outline">Open cash-flow history / record entries</Button>} />
              ) : <>
                {row.historyTools}
                {row.statementHistoryHoldingId && <MfStatementHistoryReview holdingId={row.statementHistoryHoldingId} onReconciled={onClose} />}
                {(row.detailActions || []).filter(a => /statement|portfolio|fund page|cash flow/i.test(a.label)).map(a => (
                  <Button key={a.label} variant="outline" onClick={() => { onClose(); a.onClick(); }}>{a.label}</Button>
                ))}
                <HoldingTransactionHistory trades={trades} allTrades={allTrades} loading={tradesLoading} error={tradesError} money={fmtMoneyFull} />
              </>}
            </InvestmentHistoryAccess>
            <p className="mt-2 text-xs text-muted-foreground">Review this investment’s history. No data changes until you explicitly save or confirm.</p>
          </div>
        )}
        {(row.provenance || row.editDisabledReason) && (
          <div className="rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            {row.provenance && <p><span className="font-medium text-foreground">Record source:</span> {row.provenance}</p>}
            {row.editDisabledReason && <p className={row.provenance ? "mt-1" : ""}>{row.editDisabledReason}</p>}
          </div>
        )}
        <div className="divide-y divide-border text-sm">
          {fields.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 py-2">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground shrink-0">{label}</div>
              <div className="font-mono text-xs text-right" data-private>{value}</div>
            </div>
          ))}
          {!readOnly && (row.folio != null || row.folioEditable) && (
            <div className="flex items-center justify-between gap-4 py-2">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground shrink-0">Folio Number</div>
              {editingFolio ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    value={folioDraft}
                    onChange={(e) => setFolioDraft(e.target.value)}
                    className="h-7 w-44 text-xs font-mono"
                    placeholder="e.g. 12345678/90"
                    maxLength={60}
                    autoFocus
                    data-testid="input-folio"
                  />
                  <Button size="sm" className="h-7 px-2 text-xs" disabled={folioMutation.isPending} onClick={() => folioMutation.mutate(folioDraft.trim())} data-testid="button-save-folio">
                    {folioMutation.isPending ? "Saving…" : "Save"}
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditingFolio(false)}>Cancel</Button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs" data-private>{savedFolio ?? row.folio ?? "—"}</span>
                  {row.folioEditable && (
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() => { setFolioDraft(savedFolio ?? row.folio ?? ""); setEditingFolio(true); }}
                      title="Edit folio number"
                      data-testid="button-edit-folio"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        {!readOnly && <div className="border-t pt-4">
          <AssetPerformanceComparisonCard
            performance={performance}
            isLoading={performanceLoading}
          />
        </div>}
        {!readOnly && row.manualCashFlowTarget && (
          <div className="flex justify-end">
            <ManualCashFlowDialog
              target={row.manualCashFlowTarget}
              trigger={<Button variant="outline" size="sm" data-testid="button-detail-record-cash-flows">Record cash flows</Button>}
            />
          </div>
        )}
        {!readOnly && (isFund ? <section className="mt-4 space-y-3 rounded-md border p-3" data-testid="fund-transactions">
          <div>
            <h3 className="text-base font-semibold">Transactions</h3>
            <p className="text-xs text-muted-foreground">
              Enter purchases, redemptions, switches and income here. Imported position totals are not substitute transaction rows.
            </p>
          </div>
          {!tradesLoading && !tradesError && trades.some(t => !t.historySuperseded && ["SELL", "SWITCH_OUT"].includes(t.action))
            && !trades.some(t => !t.historySuperseded && ["BUY", "SWITCH_IN"].includes(t.action))
            && !trades.some(t => !t.historySuperseded && isFundOpeningEvidence(t))
            && <p role="status" className="rounded border border-amber-500/50 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              Purchase lots are missing from the recorded transactions. Add the dated purchases from the source statement; do not re-enter the redemptions.
            </p>}
          <div className="flex flex-wrap items-center gap-2">
            {row.historyTools}
            <MfStatementHistoryReview holdingId={row.statementHistoryHoldingId!} onReconciled={onClose} />
          </div>
          <HoldingTransactionHistory trades={trades} allTrades={allTrades} loading={tradesLoading} error={tradesError} money={fmtMoneyFull} showRunningBalance terminalUnits={row.quantity} terminalUnitValue={terminalUnitValue} currency={row.currency} roundoff={row.roundoff} />
        </section> : <HoldingTransactionHistory trades={trades} allTrades={allTrades} loading={tradesLoading} error={tradesError} money={fmtMoneyFull} />)}
        {!readOnly && ((row.detailActions?.length || 0) > 0 || onEdit || onDelete) && (
          <div className="flex justify-end gap-2 mt-2">
            {onDelete && (
              <DeleteActionMenu
                itemLabel="holding"
                onDelete={() => { onClose(); onDelete(row); }}
                triggerLabel="Holding actions"
                triggerTestId="button-detail-actions"
                menuItemTestId="menu-detail-delete"
              />
            )}
            {onEdit && (
              <Button variant="outline" size="sm" onClick={() => { onClose(); onEdit(row); }} data-testid="button-detail-edit">
                <Pencil className="size-3.5 mr-1.5" /> Edit
              </Button>
            )}
            {(row.detailActions || []).filter((a) => a !== historyAction).map((a) => (
              <Button key={a.label} variant="outline" size="sm" onClick={() => { onClose(); a.onClick(); }} data-testid={`button-detail-action-${a.label.toLowerCase().replace(/\s+/g, "-")}`}>
                {a.label}
              </Button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One editable field in the row "⋮ → Edit entry" dialog. */
export interface ChevronEditField {
  /** Which ChevronRow value pre-fills the input. */
  key: "name" | "description" | "entityId" | "folio" | "isin" | "purchaseDate" | "quantity" | "avgCost" | "marketPrice" | "purchaseValue" | "currentValue" | "irr";
  /** Field name sent in the PATCH/PUT body (backing table's column, e.g. "companyName"). */
  apiKey: string;
  label?: string;
}

const EDIT_FIELD_DEFAULTS: Record<ChevronEditField["key"], { label: string; numeric: boolean }> = {
  name: { label: "Name", numeric: false },
  description: { label: "Additional description", numeric: false },
  entityId: { label: "Entity", numeric: false },
  folio: { label: "Folio Number", numeric: false },
  isin: { label: "ISIN", numeric: false },
  purchaseDate: { label: "Purchase Date", numeric: false },
  quantity: { label: "Quantity / Units", numeric: true },
  avgCost: { label: "Average Cost", numeric: true },
  marketPrice: { label: "Current Market Price", numeric: true },
  purchaseValue: { label: "Purchase Value", numeric: true },
  currentValue: { label: "Current Value", numeric: true },
  irr: { label: "XIRR %", numeric: true },
};

/** Generic edit dialog: pre-fills from the row, PATCHes only changed fields. */
export function EditRowDialog({ row, fields: configuredFields, endpoint, method, onClose, notice, saveLabel = "Save correction", correctionFamily }: {
  row: ChevronRow;
  fields: ChevronEditField[];
  endpoint: (id: string) => string;
  method: "PATCH" | "PUT" | "POST";
  onClose: () => void;
  notice?: string;
  saveLabel?: string;
  correctionFamily?: string;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const initial = useMemo(() => {
    const m: Record<string, string> = {};
    for (const f of configuredFields) {
      const v = (row as any)[f.key];
      m[f.key] = f.key === "purchaseDate" ? assetDateInputValue(v) : v == null ? "" : String(v);
    }
    return m;
  }, [row, configuredFields]);
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  const [reason, setReason] = useState("");
  const purchaseDateOnly = !!correctionFamily && configuredFields.length === 1 && configuredFields[0].key === "purchaseDate";
  const [dateReview, setDateReview] = useState<{ version: number; display: string; draft: string }>();
  const hasEntityField = configuredFields.some((field) => field.key === "entityId");
  const { data: entityChoices = [], isLoading: entitiesLoading, error: entitiesError, refetch: retryEntities } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["holding-correction-entities"],
    queryFn: async ({ signal }) => (await apiRequest("GET", "/api/entities", undefined, AbortSignal.any([signal, AbortSignal.timeout(15_000)]))).json(),
    enabled: hasEntityField,
  });
  const { data: correctionState, isLoading: correctionStateLoading, isFetching: correctionStateFetching, error: correctionStateError, refetch: retryCorrectionState } = useQuery<{
    version: number;
    sourceKind?: string;
    canDirectEdit?: boolean;
    correctionEndpoint?: string;
    editableIdentityFields?: string[];
    effectiveValues?: { purchaseDate?: string | null };
  }>({
    queryKey: ["holding-correction", correctionFamily, row.id],
    queryFn: async ({ signal }) => (await apiRequest("GET", `/api/holding-corrections/${correctionFamily}/${row.id}`, undefined, AbortSignal.any([signal, AbortSignal.timeout(15_000)]))).json(),
    enabled: !!correctionFamily,
  });
  const currentDateDisplay = assetDateInputValue(correctionState?.effectiveValues?.purchaseDate);
  const transactionDerived = correctionState?.sourceKind === "TRANSACTION_DERIVED";
  const fields = transactionDerived
    ? configuredFields.filter(field => correctionState.editableIdentityFields?.includes(field.apiKey))
    : configuredFields;
  const saveMut = useMutation({
    mutationFn: async (body: Record<string, any>) => {
      const url = correctionFamily ? `/api/holding-corrections/${correctionFamily}/${row.id}` : endpoint(row.id);
      const payload = correctionFamily
        ? { expectedVersion: dateReview?.version ?? correctionState?.version ?? 0, reason: reason.trim(), changes: body }
        : body;
      const result = await (await apiRequest(correctionFamily ? "POST" : method, url, payload, AbortSignal.timeout(45_000))).json();
      if (purchaseDateOnly && result.effectiveValues?.purchaseDate !== body.purchaseDate) {
        throw new Error("The saved date could not be confirmed. Check the holding before saving again.");
      }
      return result;
    },
    onSuccess: () => {
      toast({ title: purchaseDateOnly ? "Purchase date saved" : "Changes saved" });
      queryClient.invalidateQueries();
      onClose();
    },
    onError: (e: any) => toast({
      title: e?.name === "TimeoutError" ? "Could not confirm changes" : "Could not save changes",
      description: e?.name === "TimeoutError"
        ? "Save confirmation timed out. Your draft is still here. Check the holding history before retrying: the request may already have saved."
        : purchaseDateOnly && String(e?.message).startsWith("409:")
          ? "This holding changed while you were editing. Close and reopen it to review the latest date before saving."
          : String(e?.message || e),
      variant: "destructive",
    }),
  });
  const save = () => {
    const body: Record<string, any> = {};
    for (const f of fields) {
      const raw = (purchaseDateOnly ? dateReview?.draft ?? currentDateDisplay : draft[f.key] ?? "").trim();
      const original = purchaseDateOnly ? dateReview?.display ?? currentDateDisplay : initial[f.key] ?? "";
      if (raw === original.trim()) continue; // only send changes
      const def = EDIT_FIELD_DEFAULTS[f.key];
      if (def.numeric) {
        if (raw === "") { body[f.apiKey] = null; continue; }
        const n = Number(raw.replace(/,/g, ""));
        if (!isFinite(n)) {
          toast({ title: `${f.label || def.label} must be a number`, variant: "destructive" });
          return;
        }
        if (n < 0 && ["quantity", "avgCost", "marketPrice", "purchaseValue", "currentValue"].includes(f.key)) {
          toast({ title: `${f.label || def.label} must not be negative`, variant: "destructive" });
          return;
        }
        body[f.apiKey] = n;
      } else if (f.key === "name") {
        if (!raw) { toast({ title: "Name cannot be empty", variant: "destructive" }); return; }
        body[f.apiKey] = raw;
      } else if (f.key === "purchaseDate") {
        if (purchaseDateOnly && !raw) {
          toast({ title: "Enter a purchase date", description: "A blank field will not remove the saved date.", variant: "destructive" });
          return;
        }
        if (!raw) { body[f.apiKey] = null; continue; }
        const iso = purchaseDateToIso(raw);
        if (!iso) {
          toast({ title: "Enter a valid date", description: "Use DD-MM-YY.", variant: "destructive" });
          return;
        }
        if (iso > todayIsoInIst()) {
          toast({ title: "Future purchase date", description: "Purchase date cannot be in the future.", variant: "destructive" });
          return;
        }
        if (purchaseDateOnly && iso === purchaseDateToIso(original)) continue;
        body[f.apiKey] = iso;
      } else if (f.key === "isin") {
        if (!raw && (initial[f.key] ?? "").trim()) {
          toast({ title: "ISIN cannot be cleared", description: "An existing ISIN is authoritative and must remain present.", variant: "destructive" });
          return;
        }
        if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(raw.toUpperCase())) {
          toast({ title: "Enter a valid ISIN", description: "Use the 12-character ISIN from your statement: two letters, nine letters or digits, and a final digit.", variant: "destructive" });
          return;
        }
        body[f.apiKey] = raw.toUpperCase() || null;
      } else {
        body[f.apiKey] = raw || null;
      }
    }
    if (Object.keys(body).length === 0) { onClose(); return; }
    if (correctionFamily && reason.trim().length < 3) {
      toast({ title: "Add a correction reason", description: "Record why this source value needs to change.", variant: "destructive" });
      return;
    }
    saveMut.mutate(body);
  };
  const historyAction = row.detailActions?.find((action) =>
    /reconstruct|investment history|transaction history/i.test(action.label));
  if (correctionFamily && transactionDerived && fields.length === 0) {
    return (
      <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent className="max-w-md" data-testid="dialog-edit-transaction-derived-holding">
          <DialogHeader>
            <DialogTitle className="pr-6 leading-snug">Update investment history</DialogTitle>
          </DialogHeader>
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-sm leading-relaxed">
            This holding is calculated from its transaction ledger. Change its purchase date, quantity, or cost by updating the investment history so the holding is not duplicated.
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
            {historyAction && (
              <Button size="sm" onClick={() => { onClose(); historyAction.onClick(); }} data-testid="button-open-investment-history">
                Open investment history
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={`w-[calc(100vw-2rem)] ${configuredFields.length > 4 ? "max-w-2xl" : "max-w-md"} max-h-[90dvh] overflow-y-auto`} data-testid="dialog-edit-holding">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">{purchaseDateOnly ? "Edit purchase date for" : configuredFields.length === 1 && configuredFields[0].key === "isin" ? `${row.isin ? "Edit" : "Add"} ISIN for` : "Correct"} “{row.name}”</DialogTitle>
          {purchaseDateOnly && <p className="text-sm text-muted-foreground">Owner: {row.entityName || "Unassigned"}</p>}
        </DialogHeader>
        {correctionStateError && <div role="alert" className="rounded-md border border-destructive/40 p-3 text-sm">
          Could not load the edit history. Your draft is kept; reload the history before saving.
          <Button type="button" variant="outline" size="sm" className="mt-2" disabled={correctionStateFetching} onClick={() => void retryCorrectionState()} data-testid="button-retry-edit-history">
            {correctionStateFetching ? "Loading…" : "Retry loading history"}
          </Button>
        </div>}
        <div className="rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">Audit note.</span> {transactionDerived
            ? "All holding details are shown together. ISIN, folio/account details and any additional description are editable; the demat/account reference is optional for direct stocks. These changes do not rewrite transactions. Fields marked read-only are protected because this holding is linked to investment history."
            : notice || "Only changed values are submitted. This correction is retained with the source record and may update valuations, returns, and allocation totals."}
        </div>
        {transactionDerived && correctionFamily === "equity_holding" &&
          <DemergerCostCorrection holdingId={row.id} onSaved={onClose} />}
        <div className={`grid gap-3 ${configuredFields.length > 4 ? "sm:grid-cols-2" : ""}`}>
          {configuredFields.map((f) => {
            const def = EDIT_FIELD_DEFAULTS[f.key];
            const readOnly = transactionDerived && !fields.includes(f);
            return (
              <div key={f.key} className={f.key === "description" ? "sm:col-span-full" : undefined}>
                <label htmlFor={`holding-edit-${f.key}`} className="block text-[11px] uppercase tracking-wide text-muted-foreground mb-1">{f.label || def.label}{readOnly && <span className="ml-2 normal-case tracking-normal">(read-only)</span>}</label>
                {f.key === "description" ? (
                  <Textarea
                    id="holding-edit-description"
                    value={draft.description ?? ""}
                    onChange={(e) => setDraft(d => ({ ...d, description: e.target.value }))}
                    readOnly={readOnly}
                    disabled={!!correctionFamily && correctionStateLoading}
                    placeholder="e.g. Fund strategy, investment purpose or other useful details"
                    maxLength={2000}
                    rows={3}
                    className="text-sm"
                    data-testid="input-edit-description"
                  />
                ) : f.key === "entityId" ? (
                  <>
                    <Select
                      value={draft.entityId || "__none__"}
                      onValueChange={(value) => setDraft((d) => ({ ...d, entityId: value === "__none__" ? "" : value }))}
                      disabled={readOnly || entitiesLoading || !!entitiesError || (!!correctionFamily && correctionStateLoading)}
                    >
                      <SelectTrigger id="holding-edit-entityId" className="h-8 text-sm" data-testid="select-edit-entity">
                        <SelectValue placeholder="Choose an entity" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Unassigned</SelectItem>
                        {entityChoices.map((entity) => (
                          <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {entitiesError && (
                      <div role="alert" className="mt-1 text-xs text-destructive">
                        Could not load entities. <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => void retryEntities()}>Retry</Button>
                      </div>
                    )}
                  </>
                ) : (
                  <Input
                    id={`holding-edit-${f.key}`}
                    value={purchaseDateOnly ? dateReview?.draft ?? currentDateDisplay : readOnly ? initial[f.key] ?? "" : draft[f.key] ?? ""}
                    readOnly={readOnly}
                    disabled={purchaseDateOnly ? !correctionState || correctionStateFetching || !!correctionStateError || saveMut.isPending : !!correctionFamily && correctionStateLoading}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (purchaseDateOnly && correctionState) {
                        setDateReview(review => ({ ...(review ?? { version: correctionState.version, display: currentDateDisplay }), draft: value }));
                      } else {
                        setDraft(d => ({ ...d, [f.key]: f.key === "isin" ? value.toUpperCase() : value }));
                      }
                    }}
                    inputMode={def.numeric ? "decimal" : "text"}
                    className={`h-8 text-sm font-mono ${readOnly ? "bg-muted text-muted-foreground" : ""}`}
                    data-testid={`input-edit-${f.key}`}
                    placeholder={f.key === "purchaseDate" ? "DD-MM-YY" : f.key === "folio" ? "e.g. 12345678/90" : f.key === "isin" ? "e.g. INF000A01023" : undefined}
                    maxLength={f.key === "purchaseDate" ? 10 : f.key === "folio" ? 60 : f.key === "isin" ? 12 : undefined}
                  />
                )}
                {f.key === "isin" && (
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    Enter the exact 12-character ISIN from your statement. This identifies the security or fund plan; it is not the folio number.
                  </p>
                )}
              </div>
            );
          })}
          {correctionFamily && (
            <div className="sm:col-span-full">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">Correction reason</div>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} className="h-8 text-sm" placeholder="e.g. Statement value transcribed incorrectly" data-testid="input-correction-reason" maxLength={1000} />
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 mt-2">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={saveMut.isPending || (hasEntityField && (entitiesLoading || !!entitiesError)) || (!!correctionFamily && (correctionStateLoading || correctionStateFetching || !!correctionStateError || !correctionState))} onClick={save} data-testid="button-save-edit">
            {saveMut.isPending ? "Saving…" : saveLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ChevronHoldingsTable({ rows, testIdPrefix = "chevron", purchaseDateEndpoint, purchaseDateMethod = "PATCH", deleteEndpoint, deleteConfirmText, editEndpoint, editFields, editMethod = "PATCH", editNotice, editSaveLabel, correctionFamily, hideColumns, rowSort = "value", purchaseDateLabel = "Purchase Date", simpleColumns, showSerialNumbers = true, showInrColumns = false, showBenchmark = false, groupXirr, xirrLabel, showCurrentHoldingsXirr = false, requireCompleteFinancialTotals = false, showStatementDate = false, statementDateLabel = "Last Statement Date", renderStatementDate, readOnly = false }: {
  rows: ChevronRow[];
  /** Scoped presentation mode: no edit/delete/history endpoints or row callbacks. */
  readOnly?: boolean;
  testIdPrefix?: string;
  xirrLabel?: string;
  showCurrentHoldingsXirr?: boolean;
  /** Historical unknown costs/gains must never become fabricated zero totals. */
  requireCompleteFinancialTotals?: boolean;
  /** Header label for the purchase-date column (e.g. "Date of Inception" for PMS). */
  purchaseDateLabel?: string;
  showStatementDate?: boolean;
  statementDateLabel?: string;
  renderStatementDate?: (row: ChevronRow) => ReactNode;
  /**
   * When provided, the Purchase Date cell becomes editable inline. Given a row
   * id, returns the URL to PATCH with `{ purchaseDate }` (row ids must be the
   * backing table's ids, e.g. `/api/holdings/:id` or `/api/iifl-investments/:id`).
   */
  purchaseDateEndpoint?: (id: string) => string;
  purchaseDateMethod?: "PATCH" | "PUT";
  /**
   * When provided, each holding row gets a "⋮" menu with a Delete action.
   * Given a row id, returns the URL to DELETE (row ids must be the backing
   * table's ids, e.g. `/api/holdings/:id` or `/api/portfolios/:id`).
   */
  deleteEndpoint?: (id: string) => string;
  /** Confirm-dialog body shown before deleting (defaults to a generic warning). */
  deleteConfirmText?: string;
  /**
   * When provided (with editFields), each holding row's "⋮" menu gets an Edit
   * action opening a dialog; changed fields are sent to this URL.
   */
  editEndpoint?: (id: string) => string;
  /** Which row fields are editable and the backing table's field names. */
  editFields?: ChevronEditField[];
  /** HTTP method for saving edits (real estate uses PUT). */
  editMethod?: "PATCH" | "PUT" | "POST";
  /** Explains provenance and downstream impact in the shared correction dialog. */
  editNotice?: string;
  editSaveLabel?: string;
  /** Generic append-only correction family, e.g. `equity_holding`. */
  correctionFamily?: string;
  /** Columns that don't apply to this page (e.g. PMS mandates have no quantity/price). */
  hideColumns?: Array<"quantity" | "avgCost" | "marketPrice">;
  /** Row order within each section: descending current value (default) or alphabetical by name. */
  rowSort?: "value" | "name";
  /** A deliberately minimal list view for simple assets such as bank balances. */
  simpleColumns?: "nameCurrent";
  /** Number rows in their current filtered and sorted display order. Defaults to true. */
  showSerialNumbers?: boolean;
  /** Show separate INR display columns beside native monetary columns. */
  showInrColumns?: boolean;
  showBenchmark?: boolean;
  /** Authoritative cash-flow aggregates keyed by groupId; avoids averaging holding XIRRs. */
  groupXirr?: Record<string, { status: "calculated" | "unavailable"; value: number | null; reason: string | null; label?: string; description?: string; partial?: boolean; positionCount?: number; totalPositionCount?: number; currentHoldingsXirr?: number | null; currentHoldingsXirrReason?: string | null; currentHoldingsXirrCoverage?: string }>;
}) {
  const hide = new Set(hideColumns || []);
  const midColsVisible = (["quantity", "avgCost", "marketPrice"] as const).filter(k => !hide.has(k)).length + Number(showStatementDate);
  const inrMidColsVisible = showInrColumns
    ? (["avgCost", "marketPrice"] as const).filter(k => !hide.has(k)).length
    : 0;
  const editablePurchaseDate = !readOnly && (!!purchaseDateEndpoint || (
    !!correctionFamily && ["debt_fund", "fixed_income", "private_investment"].includes(correctionFamily)
  ));
  const deletable = !readOnly && !!deleteEndpoint;
  const editable = !readOnly && !!editEndpoint && (editFields?.length || 0) > 0;
  const hasRowMenu = !readOnly && (deletable || editable || rows.some((row) =>
    (row.rowActions?.length || 0) > 0 || (row.menuActions?.length || 0) > 0));
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [detailRow, setDetailRow] = useState<ChevronRow | null>(null);
  const [deleteRow, setDeleteRow] = useState<ChevronRow | null>(null);
  const [editRow, setEditRow] = useState<ChevronRow | null>(null);
  const [ownerEditRow, setOwnerEditRow] = useState<ChevronRow | null>(null);
  const [isinEditRow, setIsinEditRow] = useState<ChevronRow | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dateInput, setDateInput] = useState("");
  const originalDateRef = useRef<string>("");
  const cancelEditRef = useRef(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const deleteMut = useMutation({
    mutationFn: async (row: ChevronRow) => {
      await apiRequest("DELETE", deleteEndpoint!(row.id), row.deleteRequestBody);
      return row.id;
    },
    onSuccess: async () => {
      setDeleteRow(null);
      await queryClient.invalidateQueries({ predicate: query => String(query.queryKey[0]).includes("/holdings") || String(query.queryKey[0]).includes("/short-term-funds") });
      await queryClient.invalidateQueries();
      toast({ title: "Entry deleted" });
    },
    onError: (err: any) => {
      toast({ title: "Could not delete entry", description: err?.message, variant: "destructive" });
    },
  });

  const saveDateMut = useMutation({
    mutationFn: async ({ id, purchaseDate }: { id: string; purchaseDate: string | null }) => {
      await saveHoldingDate(apiRequest, {
        id, purchaseDate, correctionFamily,
        method: purchaseDateMethod,
        endpoint: purchaseDateEndpoint?.(id) || "",
      });
      return id;
    },
    onSuccess: (id) => {
      setEditingId((cur) => (cur === id ? null : cur));
      queryClient.invalidateQueries();
      toast({ title: "Purchase date saved" });
    },
    onError: (err: any) => {
      toast({ title: "Could not save purchase date", description: err?.message, variant: "destructive" });
    },
  });

  const startEdit = (h: ChevronRow) => {
    if (saveDateMut.isPending) return;
    cancelEditRef.current = false;
    const displayDate = assetDateInputValue(h.purchaseDate);
    originalDateRef.current = displayDate;
    setDateInput(displayDate);
    setEditingId(h.id);
  };
  // Single commit path: Enter/Escape just blur; blur decides save vs cancel.
  const commitEdit = (id: string) => {
    if (cancelEditRef.current) { setEditingId((cur) => (cur === id ? null : cur)); return; }
    const trimmed = dateInput.trim();
    if (trimmed === originalDateRef.current.trim()) { setEditingId((cur) => (cur === id ? null : cur)); return; }
    if (saveDateMut.isPending) return;
    const iso = trimmed ? purchaseDateToIso(trimmed) : null;
    if (trimmed && !iso) {
      toast({
        title: "Enter a valid purchase date",
        description: "Use DD-MM-YY.",
        variant: "destructive",
      });
      return;
    }
    if (isFuturePurchaseDate(trimmed)) {
      toast({
        title: "Future purchase date",
        description: "Purchase date cannot be in the future.",
        variant: "destructive",
      });
      return;
    }
    saveDateMut.mutate({ id, purchaseDate: iso });
  };

  const { groups, grand, singleCurrency } = useMemo(() => {
    // Totals are aggregated per currency — never summed across currencies.
    const addTo = (m: Record<string, number>, cur: string, v: number) => { m[cur] = (m[cur] || 0) + v; };
    const curOf = (h: ChevronRow) => (h.currency || "INR").toUpperCase();
    const byGroup = new Map<string, any>();
    for (const h of rows) {
      let g = byGroup.get(h.groupId);
      if (!g) {
        g = { id: h.groupId, label: h.groupLabel || "Unassigned", rows: [] as ChevronRow[], invested: {} as Record<string, number>, current: {} as Record<string, number>, gain: {} as Record<string, number>, gainCost: {} as Record<string, number>, gainCostInr: 0, investedInr: 0, currentInr: 0, gainInr: 0, irrW: 0, irrA: 0 };
        byGroup.set(h.groupId, g);
      }
      g.rows.push(h);
      const cur = curOf(h);
      addTo(g.invested, cur, h.purchaseValue || 0);
      addTo(g.current, cur, h.currentValue || 0);
      if (!h.excludeFromGainTotals) {
        addTo(g.gain, cur, h.gainValue ?? ((h.currentValue || 0) - (h.purchaseValue || 0)));
        addTo(g.gainCost, cur, h.purchaseValue || 0);
        g.gainCostInr += Number(h.purchaseValueInr || 0);
        g.gainInr += Number(h.gainValueInr || 0);
      }
      g.investedInr += Number(h.purchaseValueInr || 0);
      g.currentInr += Number(h.currentValueInr || 0);
      if (typeof h.irr === "number" && (h.currentValue || 0) > 0) {
        g.irrA += h.irr * (h.currentValue as number); g.irrW += h.currentValue as number;
      }
    }
    const currencies = new Set(rows.map(curOf));
    const singleCurrency = currencies.size <= 1 ? (currencies.values().next().value || "INR") : null;
    const sumAll = (m: Record<string, number>) => Object.values(m).reduce((s, v) => s + v, 0);
    const groups = Array.from(byGroup.values());
    const grand = { invested: {} as Record<string, number>, current: {} as Record<string, number>, gain: {} as Record<string, number>, gainCost: {} as Record<string, number>, gainCostInr: 0, investedInr: 0, currentInr: 0, gainInr: 0, currentRaw: 0 };
    for (const g of groups) {
      g.rows.sort((a: ChevronRow, b: ChevronRow) =>
        rowSort === "name"
          ? (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" })
          : showInrColumns
            ? (b.currentValueInr || 0) - (a.currentValueInr || 0)
            : (b.currentValue || 0) - (a.currentValue || 0));
      const aggregateXirr = groupXirr?.[g.id];
      g.irr = groupXirr !== undefined
        ? (aggregateXirr?.status === "calculated" ? aggregateXirr.value : null)
        : g.irrW > 0 ? g.irrA / g.irrW : null;
      g.irrUnavailableReason = aggregateXirr?.status === "unavailable"
        ? aggregateXirr.reason
        : groupXirr !== undefined ? "Aggregate XIRR is loading or unavailable." : null;
      g.irrLabel = aggregateXirr?.label;
      g.irrDescription = aggregateXirr?.description;
      g.irrCoverage = aggregateXirr?.partial
        ? `Partial · ${aggregateXirr.positionCount}/${aggregateXirr.totalPositionCount}` : null;
      g.currentHoldingsXirr = aggregateXirr?.currentHoldingsXirr;
      g.currentHoldingsXirrReason = aggregateXirr?.currentHoldingsXirrReason;
      const gainRows = g.rows.filter((r: ChevronRow) => !r.excludeFromGainTotals);
      g.missingCost = requireCompleteFinancialTotals && gainRows.some((r: ChevronRow) => r.purchaseValue == null);
      g.missingGain = requireCompleteFinancialTotals && (!gainRows.length || gainRows.some((r: ChevronRow) => r.gainValue == null));
      const inv = sumAll(g.invested);
      const gainCost = sumAll(g.gainCost);
      g.gainPct = showInrColumns && g.gainCostInr > 0
        ? (g.gainInr / g.gainCostInr) * 100
        : singleCurrency && gainCost > 0 ? (sumAll(g.gain) / gainCost) * 100 : null;
      if (g.missingCost || g.missingGain) g.gainPct = null;
      g.currentRaw = sumAll(g.current);
      g.investedRaw = inv;
      for (const [c, v] of Object.entries(g.invested)) addTo(grand.invested, c, v as number);
      for (const [c, v] of Object.entries(g.current)) addTo(grand.current, c, v as number);
      for (const [c, v] of Object.entries(g.gain)) addTo(grand.gain, c, v as number);
      for (const [c, v] of Object.entries(g.gainCost)) addTo(grand.gainCost, c, v as number);
      grand.gainCostInr += g.gainCostInr;
      grand.investedInr += g.investedInr;
      grand.currentInr += g.currentInr;
      grand.gainInr += g.gainInr;
    }
    groups.sort((a, b) => showInrColumns
      ? b.currentInr - a.currentInr
      : b.currentRaw - a.currentRaw);
    if (showSerialNumbers) {
      let serialNumber = 1;
      for (const group of groups) {
        group.rows = group.rows.map((row: ChevronRow) => ({
          ...row,
          serialNumber: serialNumber++,
        }));
      }
    }
    grand.currentRaw = sumAll(grand.current);
    // Allocation % is a ratio, valid only when everything shares one currency.
    for (const g of groups) g.allocationPct = showInrColumns && grand.currentInr > 0
      ? (g.currentInr / grand.currentInr) * 100
      : singleCurrency && grand.currentRaw > 0 ? (g.currentRaw / grand.currentRaw) * 100 : null;
    return { groups, grand, singleCurrency };
  }, [rows, rowSort, showSerialNumbers, showInrColumns, groupXirr, requireCompleteFinancialTotals]);

  const renderTotals = (m: Record<string, number>) => {
    const parts = Object.entries(m).filter(([, v]) => v !== 0 || Object.keys(m).length === 1);
    if (parts.length === 0) return "—";
    return (
      <span className="inline-flex flex-col items-end gap-0.5 align-middle leading-tight">
        {parts.map(([currency, value]) => (
          <span key={currency} className="block">
        <AmountWithTooltip
          value={value}
          currency={currency.toUpperCase()}
          display={fmtMoney(value, currency)}
        />
          </span>
        ))}
      </span>
    );
  };
  const sumAllOf = (m: Record<string, number>) => Object.values(m).reduce((s, v) => s + v, 0);

  const toggle = (id: string) =>
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  if (rows.length === 0) {
    return <div className="text-center py-12 text-muted-foreground text-sm">No holdings match this filter.</div>;
  }

  if (simpleColumns === "nameCurrent") {
    return (
      <div className="overflow-x-auto">
        <table className="holdings-readable w-full text-sm">
          <thead className="sticky top-0 z-20 bg-card">
            <tr className="border-b border-border/60">
              <th className="px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Bank Name</th>
              <th className="px-4 py-2.5 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Current Value</th>
            </tr>
          </thead>
          <tbody>
            {[...rows].sort((a, b) =>
              rowSort === "name"
                ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
                : (b.currentValue || 0) - (a.currentValue || 0),
            ).map((h, serialIndex) => (
              <tr
                key={h.id}
                className="border-b border-border/20 last:border-0 hover:bg-muted/40 transition-colors cursor-pointer"
                data-testid={`row-${testIdPrefix}-holding-${h.id}`}
                onClick={readOnly ? () => setDetailRow(h) : h.onClick || (() => setDetailRow(h))}
              >
                <td className="px-4 py-3 font-medium">{showSerialNumbers && <span className="mr-2 font-mono text-xs text-muted-foreground" data-testid="asset-serial-number" aria-label={`Serial number ${serialIndex + 1}`}>{serialIndex + 1}.</span>}{h.name}</td>
                <td className="px-4 py-3 text-right font-mono text-sm font-semibold tabular-nums whitespace-nowrap" data-private data-testid={`text-${testIdPrefix}-value-${h.id}`}>
                  {h.currentValue != null ? (
                    <span className="inline-flex flex-col items-end gap-0.5">
                      <AmountWithTooltip value={h.currentValue} currency={(h.currency || "INR").toUpperCase()} display={fmtMoney(h.currentValue, h.currency)} />
                      <ValuationStatus valuation={h.valuation} source={h.valuationSource} asOfDate={h.priceDate} stale={h.priceStatus === "stale"} className="max-w-[10rem] justify-end font-sans font-normal" />
                    </span>
                  ) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border/60 bg-muted/40">
              <td className="px-4 py-3 font-bold text-xs uppercase tracking-wider">Total</td>
              <td className="px-4 py-3 text-right font-mono text-sm font-bold tabular-nums whitespace-nowrap" data-private data-testid={`text-${testIdPrefix}-list-total`}>
                {renderTotals(grand.current)}
              </td>
            </tr>
          </tfoot>
        </table>
        <HoldingDetailDialog
          key={detailRow?.id ?? "none"}
          row={detailRow ? rows.find(row => row.id === detailRow.id) || detailRow : null}
          onClose={() => setDetailRow(null)}
          purchaseDateLabel={purchaseDateLabel}
          readOnly={readOnly}
          onEdit={editable && !detailRow?.editDisabledReason ? (r) => setEditRow(r) : undefined}
          onEditOwner={editable && detailRow?.ownerEditable && editFields?.some(field => field.key === "entityId") && !detailRow.editDisabledReason ? (r) => setOwnerEditRow(r) : undefined}
          onDelete={deletable && !detailRow?.deleteDisabledReason ? (r) => setDeleteRow(r) : undefined}
        />
        {editRow && editEndpoint && editFields && (
          <EditRowDialog
            row={editRow}
            fields={editFields}
            endpoint={editEndpoint}
            method={editMethod}
            notice={editNotice}
            saveLabel={editSaveLabel}
            correctionFamily={correctionFamily}
            onClose={() => setEditRow(null)}
          />
        )}
        {ownerEditRow && editEndpoint && editFields && (
          <EditRowDialog
            key={`owner-${ownerEditRow.id}`}
            row={ownerEditRow}
            fields={editFields.filter(field => field.key === "entityId")}
            endpoint={editEndpoint}
            method={editMethod}
            notice={editNotice}
            saveLabel="Save owner"
            correctionFamily={correctionFamily}
            onClose={() => setOwnerEditRow(null)}
          />
        )}
        <ConfirmDialog
          open={!!deleteRow}
          onOpenChange={(open) => { if (!open) setDeleteRow(null); }}
          title={deleteRow ? `Delete "${deleteRow.name}"?` : "Delete entry?"}
          description={deleteRow?.deleteConfirmText || deleteConfirmText || "This permanently removes this entry and its value from the totals. This action cannot be undone."}
          confirmLabel={deleteMut.isPending ? "Deleting…" : "Delete"}
          onConfirm={() => { if (deleteRow && !deleteMut.isPending) deleteMut.mutate(deleteRow); }}
        />
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Holdings table — scroll horizontally for more columns"
      tabIndex={0}
      className={`w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain ${
        showInrColumns ? "max-h-[calc(100vh-12rem)] overflow-y-auto" : ""
      }`}>
      <table className={`holdings-readable w-full text-sm ${showInrColumns ? "table-fixed min-w-[1800px]" : "min-w-[1100px]"}`}>
        <thead className="bg-card">
          <tr className="border-b border-border/60">
            {([
              [showSerialNumbers ? "S.No. / Holding" : "", null], [xirrLabel || (testIdPrefix === "lrs" ? "XIRR (INR) %" : "XIRR %"), null],
              ...(showCurrentHoldingsXirr ? [["Current Holdings XIRR", null]] : []),
              ...(showBenchmark ? [["Benchmark XIRR %", null]] : []),
              [purchaseDateLabel, null],
              ...(showStatementDate ? [[statementDateLabel, null]] : []),
              ["Quantity / Units", "quantity"],
              [showInrColumns ? "Average Cost (Native)" : "Average Cost", "avgCost"],
              ...(showInrColumns && !hide.has("avgCost") ? [["Average Cost (INR)", null]] : []),
              [showInrColumns ? "Current Market Price (Native)" : "Current Market Price", "marketPrice"],
              ...(showInrColumns && !hide.has("marketPrice") ? [["Current Market Price (INR)", null]] : []),
              [showInrColumns ? "Purchase Value (Native)" : "Purchase Value", null],
              ...(showInrColumns ? [["Purchase Value (INR)", null]] : []),
              [showInrColumns ? "Current Value (Native)" : "Current Value", null],
              ...(showInrColumns ? [["Current Value (INR)", null]] : []),
              [showInrColumns ? "Un-realized Gain/Loss (Native)" : "Un-realized Gain/Loss", null],
              ...(showInrColumns ? [["Un-realized Gain/Loss (INR)", null]] : []),
              ["Gain/Loss %", null], ["Alloc %", null],
              ...(hasRowMenu ? [["", null]] : []),
            ] as Array<[string, string | null]>)
              .filter(([, key]) => !key || !hide.has(key as any))
              .map(([label], i) => (
              <th key={i} className={`sticky top-0 z-20 bg-card px-1 py-1 text-[10px] font-semibold uppercase tracking-normal text-foreground/80 leading-tight ${i === 0 ? "w-[220px] text-left" : "w-[96px] text-right"}`}>
                <span className={`${i === 0 ? "" : "ml-auto block max-w-[88px] whitespace-normal break-words"}`}>
                  {label
                    .replace("Average Cost", "Avg Cost")
                    .replace("Current Market Price", "Market Price")
                    .replace("Un-realized Gain/Loss", "Unrealized G/L")}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((g: any) => {
            const isCollapsed = collapsed.has(g.id);
            return (
              <Fragment key={g.id}>
                <tr
                  className="border-b border-border/40 bg-muted/30 hover:bg-muted/50 transition-colors cursor-pointer"
                  onClick={() => toggle(g.id)}
                  data-testid={`row-${testIdPrefix}-group-${g.id}`}
                >
                  <td className="px-1.5 py-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                      {g.label}
                      <span className="text-xs font-normal text-muted-foreground ml-1">({g.rows.length})</span>
                    </span>
                  </td>
                  <td
                    className="px-1.5 py-2 text-right font-mono text-xs font-semibold tabular-nums"
                    title={(g.irr != null ? g.irrDescription : g.irrUnavailableReason) || undefined}
                  >
                    {g.irr != null ? `${g.irr.toFixed(2)}%` : g.irrLabel || "—"}
                    {g.irrCoverage && <div className="mt-0.5 text-[10px] font-normal text-amber-800 dark:text-amber-300">{g.irrCoverage}</div>}
                  </td>
                  {showCurrentHoldingsXirr && <td className="px-1.5 py-2 text-right font-mono text-xs font-semibold tabular-nums"
                    title={g.currentHoldingsXirrReason || "Combined dated cash flows from the current investment cycles; not an average."}>
                    {g.currentHoldingsXirr != null ? `${g.currentHoldingsXirr.toFixed(2)}%` : "—"}
                    {groupXirr?.[g.id]?.currentHoldingsXirrCoverage && <div className="mt-0.5 text-[10px] font-normal text-amber-800 dark:text-amber-300">
                      {groupXirr[g.id].currentHoldingsXirrCoverage}
                    </div>}
                  </td>}
                  {Array.from({ length: 1 + midColsVisible + inrMidColsVisible + Number(showBenchmark) }, (_, i) => <td key={i} />)}
                  <td className="px-1.5 py-2 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private>
                    {g.missingCost ? "Unavailable" : g.investedRaw > 0 ? renderTotals(g.invested) : "—"}
                  </td>
                  {showInrColumns && <td className="px-1.5 py-2 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private>{fmtMoney(g.investedInr, "INR")}</td>}
                  <td className="px-1.5 py-2 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private>
                    {readOnly && g.rows.every((r: ChevronRow) => r.currentValue == null) ? "Unavailable" : <>{renderTotals(g.current)}{readOnly && g.rows.some((r: ChevronRow) => r.currentValue == null) && <span className="block text-[10px] font-normal">Known subtotal</span>}</>}
                  </td>
                  {showInrColumns && <td className="px-1.5 py-2 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private>{fmtMoney(g.currentInr, "INR")}</td>}
                  <td className={`px-1.5 py-2 text-right font-mono text-xs font-semibold whitespace-nowrap ${posNeg(sumAllOf(g.gain))}`} data-private>
                    {g.missingGain ? "Unavailable" : g.investedRaw > 0 ? renderTotals(g.gain) : "—"}
                  </td>
                  {showInrColumns && <td className={`px-1.5 py-2 text-right font-mono text-xs font-semibold whitespace-nowrap ${posNeg(g.gainInr)}`} data-private>{fmtMoney(g.gainInr, "INR")}</td>}
                  <td className={`px-1.5 py-2 text-right font-mono text-xs font-semibold tabular-nums ${posNeg(g.gainPct ?? 0)}`}>
                    {g.gainPct != null ? `${g.gainPct.toFixed(2)}%` : "—"}
                  </td>
                  <td className="px-1.5 py-2 text-right font-mono text-xs tabular-nums text-foreground">
                    {readOnly && rows.some(r => r.currentValue == null) ? "—" : g.allocationPct != null ? `${g.allocationPct.toFixed(2)}%` : "—"}
                  </td>
                  {hasRowMenu && <td />}
                </tr>
                {!isCollapsed && g.rows.map((h: ChevronRow) => (
                  <tr
                    key={h.id}
                    className="border-b border-border/20 last:border-0 hover:bg-muted/40 transition-colors cursor-pointer"
                    data-testid={`row-${testIdPrefix}-holding-${h.id}`}
                    onClick={readOnly ? () => setDetailRow(h) : h.onClick || (() => setDetailRow(h))}
                  >
                    <td className="px-1.5 py-1.5 pl-9">
                      <div className="flex items-start gap-2">
                        {showSerialNumbers && (
                          <span className="w-6 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground" data-testid="asset-serial-number" aria-label={`Serial number ${h.serialNumber}`}>
                            {h.serialNumber}.
                          </span>
                        )}
                        <div>
                          <div className="font-medium leading-tight max-w-[340px]">{h.name}</div>
                          {h.subLabelTitle && (
                            <div className="text-xs font-medium text-foreground mt-1 max-w-[340px] break-words"
                              data-testid={`text-${testIdPrefix}-holder-${h.id}`}>
                              <span className="text-muted-foreground">{h.subLabelTitle}:</span> {h.subLabel || "Unassigned"}
                            </div>
                          )}
                          {h.nameCaption && (
                            <div className="text-[11px] text-muted-foreground mt-0.5">{h.nameCaption}</div>
                          )}
                          {h.folio && (
                            <div className="text-[11px] text-muted-foreground mt-0.5"
                              data-testid={`text-${testIdPrefix}-folio-${h.id}`}>
                              Folio: {h.folio}
                            </div>
                          )}
                          {h.subLabel && !h.subLabelTitle && (
                            <div className="text-[11px] text-muted-foreground lowercase mt-0.5">{h.subLabel.toLowerCase()}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-1.5 py-1.5 text-right">
                      {h.irr != null ? (
                        <span data-testid={`text-${testIdPrefix}-xirr-${h.id}`} title={h.performance?.historyReviewNote || undefined} className={`font-mono text-xs tabular-nums ${showBenchmark ? benchmarkXirrColour(h.irr, comparableBenchmarkXirr(h.performance)) : posNeg(h.irr)}`}>{h.irr.toFixed(2)}%</span>
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                    {showCurrentHoldingsXirr && <td className="px-1.5 py-1.5 text-right" title={h.currentHoldingsXirrReason || "Purchases, partial sales and dividends since the last full exit, plus the current dated value."}>
                      {h.currentHoldingsXirr != null
                        ? <span data-testid={`text-${testIdPrefix}-current-xirr-${h.id}`} className={`font-mono text-xs tabular-nums ${posNeg(h.currentHoldingsXirr)}`}>{h.currentHoldingsXirr.toFixed(2)}%</span>
                        : <span className="text-muted-foreground">—</span>}
                    </td>}
                    {showBenchmark && <td className="px-1.5 py-1.5 text-right text-xs" data-testid={`text-${testIdPrefix}-benchmark-${h.id}`}
                      title={comparableBenchmarkXirr(h.performance) == null ? h.performance?.benchmark?.unavailableReason || "Official TRI history for matching dates and cash flows is not connected. No proxy benchmark is used." : "Official TRI, using the same investment cash flows and valuation date."}>
                      <div className="font-mono tabular-nums">{comparableBenchmarkXirr(h.performance)?.toFixed(2) != null ? `${comparableBenchmarkXirr(h.performance)!.toFixed(2)}%` : "Unavailable"}</div>
                      {h.performance?.benchmark?.name && <div className="text-[10px] text-muted-foreground">{h.performance.benchmark.name}</div>}
                    </td>}
                    <td
                      className="px-1.5 py-1.5 text-right font-mono text-xs tabular-nums text-foreground whitespace-nowrap"
                      onClick={editablePurchaseDate ? (e) => e.stopPropagation() : undefined}
                    >
                      {h.demergerAllotmentDate ? (
                        <div title="The new shares were allotted on this date. The original investment date is retained for XIRR; no new purchase was recorded.">
                          <div data-testid={`text-${testIdPrefix}-demerger-allotment-date-${h.id}`}>
                            {formatAssetDate(h.demergerAllotmentDate)}
                          </div>
                          <div className="text-[10px] font-sans text-muted-foreground">Demerger allotment</div>
                          <div className="mt-1 text-[10px] font-sans text-muted-foreground">
                            Original investment: <span className="font-mono">{formatAssetDate(h.purchaseDate)}</span>
                          </div>
                        </div>
                      ) : !readOnly && h.onEditPurchaseDate ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded px-1 text-primary underline underline-offset-2 hover:bg-muted"
                          onClick={(e) => { e.stopPropagation(); h.onEditPurchaseDate?.(); }}
                          aria-label={`${h.purchaseDate ? "Edit" : "Add"} purchase date for ${h.name}`}
                          data-testid={`button-${testIdPrefix}-purchase-date-${h.id}`}
                        >
                          {h.purchaseDate ? formatAssetDate(h.purchaseDate) : "Add date"}
                          <Pencil className="size-3" aria-hidden="true" />
                        </button>
                      ) : editablePurchaseDate && editingId === h.id ? (
                        <div>
                          <input
                            type="text"
                            autoFocus
                            value={dateInput}
                            onChange={(e) => setDateInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                              if (e.key === "Escape") { cancelEditRef.current = true; e.currentTarget.blur(); }
                            }}
                            onBlur={() => commitEdit(h.id)}
                            placeholder="DD-MM-YY"
                            disabled={saveDateMut.isPending}
                            aria-invalid={isFuturePurchaseDate(dateInput)}
                            className={`w-28 px-1 py-0.5 text-xs font-mono text-right bg-background border rounded focus:outline-none focus:ring-1 ${isFuturePurchaseDate(dateInput) ? "border-destructive focus:ring-destructive" : "border-border focus:ring-primary"}`}
                            data-testid={`input-${testIdPrefix}-purchase-date-${h.id}`}
                          />
                          {isFuturePurchaseDate(dateInput) && <div className="mt-0.5 text-[10px] font-sans text-destructive">Future date not allowed</div>}
                        </div>
                      ) : editablePurchaseDate ? (
                        h.purchaseDate ? (
                          <button
                            type="button"
                            onClick={() => startEdit(h)}
                            className="group inline-flex items-center gap-1 hover:text-foreground"
                            title="Click to edit purchase date"
                            data-testid={`button-${testIdPrefix}-purchase-date-${h.id}`}
                          >
                            {formatAssetDate(h.purchaseDate)}
                            <Pencil className="size-3 opacity-0 group-hover:opacity-70 transition-opacity" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startEdit(h)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-dashed border-border text-[10px] font-sans text-muted-foreground/70 hover:text-foreground hover:border-foreground/40 transition-colors"
                            title="Set purchase date"
                            data-testid={`button-${testIdPrefix}-purchase-date-${h.id}`}
                          >
                            <Pencil className="size-2.5" /> Add date
                          </button>
                        )
                      ) : (
                        formatAssetDate(h.purchaseDate)
                      )}
                    </td>
                    {showStatementDate && (
                      <td className="px-1.5 py-1.5 text-right font-mono text-xs tabular-nums whitespace-nowrap" data-testid={`text-${testIdPrefix}-statement-date-${h.id}`}>
                        {renderStatementDate ? renderStatementDate(h) : formatAssetDate(h.statementDate)}
                      </td>
                    )}
                    {!hide.has("quantity") && (
                    <td className="px-1.5 py-1.5 text-right font-mono text-xs tabular-nums text-foreground">
                      {h.quantity != null ? (isLiquidBeesHolding(h) || (h.quantity !== 0 && Math.round(h.quantity) === 0)
                        ? h.quantity.toLocaleString("en-IN", { maximumFractionDigits: 6 })
                        : Math.round(h.quantity).toLocaleString("en-IN")) : "—"}
                      {isLiquidBeesResidual(h) && <span className="block text-[10px] font-sans text-muted-foreground" title="Fractional Liquid BeES units retained after selling the whole units.">Residual holding</span>}
                      {h.quantity != null && h.quantity !== 0 && Math.round(h.quantity) === 0 && !isLiquidBeesResidual(h)
                        && <span className="block text-[10px] font-sans text-muted-foreground">Fractional units</span>}
                    </td>
                    )}
                    {!hide.has("avgCost") && (
                    <td className="px-1.5 py-1.5 text-right font-mono text-xs tabular-nums text-foreground whitespace-nowrap" data-private>
                      {h.avgCost != null ? h.avgCost.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                    </td>
                    )}
                    {showInrColumns && !hide.has("avgCost") && <td className="px-1.5 py-1.5 text-right font-mono text-xs tabular-nums whitespace-nowrap" data-private>{h.avgCostInr != null ? fmtMoney(h.avgCostInr, "INR") : "—"}</td>}
                    {!hide.has("marketPrice") && (
                    <td className="px-1.5 py-1.5 text-right whitespace-nowrap">
                      <div className="font-mono text-xs tabular-nums text-foreground" data-private>
                        {h.marketPrice != null ? h.marketPrice.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                      </div>
                      {h.priceDate && <div className="text-[10px] text-foreground">({formatAssetDate(h.priceDate)})</div>}
                      {h.priceNote && <div className={`text-[10px] whitespace-normal max-w-40 ${h.priceStatus === "current" ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"}`}>{h.priceNote}</div>}
                    </td>
                    )}
                    {showInrColumns && !hide.has("marketPrice") && <td className="px-1.5 py-1.5 text-right font-mono text-xs tabular-nums whitespace-nowrap" data-private>{h.marketPriceInr != null ? fmtMoney(h.marketPriceInr, "INR") : "—"}</td>}
                    <td className="px-1.5 py-1.5 text-right font-mono text-xs whitespace-nowrap text-foreground" data-private>
                      {h.purchaseValue != null ? (
                        <AmountWithTooltip value={h.purchaseValue} currency={(h.currency || "INR").toUpperCase()} display={fmtMoney(h.purchaseValue, h.currency)} />
                      ) : "—"}
                    </td>
                    {showInrColumns && <td className="px-1.5 py-1.5 text-right font-mono text-xs whitespace-nowrap" data-private data-testid={`text-${testIdPrefix}-purchase-inr-${h.id}`}>{h.purchaseValueInr != null ? fmtMoney(h.purchaseValueInr, "INR") : "—"}</td>}
                    <td className="px-1.5 py-1.5 text-right whitespace-nowrap" data-private data-testid={`text-${testIdPrefix}-value-${h.id}`}>
                      <div className="font-mono text-xs font-semibold">
                        {h.currentValue != null ? (
                          <AmountWithTooltip value={h.currentValue} currency={(h.currency || "INR").toUpperCase()} display={fmtMoney(h.currentValue, h.currency)} />
                        ) : "—"}
                      </div>
                      {h.priceDate && h.currentValue != null && (
                        <div className="text-[10px] font-sans text-foreground leading-tight">as on {formatAssetDate(h.priceDate)}</div>
                      )}
                      {h.currentValue != null && (h.valuation || h.valuationSource || h.priceStatus) && (
                        <ValuationStatus
                          valuation={h.valuation}
                          source={h.valuationSource}
                          asOfDate={h.priceDate}
                          stale={h.priceStatus === "stale"}
                          className="max-w-[10rem] justify-end font-sans"
                        />
                      )}
                      {h.currentValueNote && <div role="status" className="max-w-48 whitespace-normal text-[10px] font-sans text-amber-800 dark:text-amber-400">{h.currentValueNote}</div>}
                    </td>
                    {showInrColumns && <td className="px-1.5 py-1.5 text-right font-mono text-xs font-semibold whitespace-nowrap" data-private data-testid={`text-${testIdPrefix}-value-inr-${h.id}`}>{h.currentValueInr != null ? fmtMoney(h.currentValueInr, "INR") : "—"}</td>}
                    <td className={`px-1.5 py-1.5 text-right font-mono text-xs whitespace-nowrap ${posNeg(h.gainValue ?? 0)}`} data-private data-testid={showInrColumns ? `text-${testIdPrefix}-gain-native-${h.id}` : undefined}>
                      {h.gainValue != null ? (
                        <AmountWithTooltip value={h.gainValue} currency={(h.currency || "INR").toUpperCase()} display={fmtMoney(h.gainValue, h.currency)} />
                      ) : "—"}
                    </td>
                    {showInrColumns && <td className={`px-1.5 py-1.5 text-right font-mono text-xs whitespace-nowrap ${posNeg(h.gainValueInr ?? 0)}`} data-private data-testid={`text-${testIdPrefix}-gain-inr-${h.id}`}>{h.gainValueInr != null ? fmtMoney(h.gainValueInr, "INR") : "—"}</td>}
                    <td className="px-1.5 py-1.5 text-right">
                      {h.gainPct != null ? (
                        <span className={`font-mono text-xs tabular-nums ${posNeg(h.gainPct)}`}>{h.gainPct.toFixed(2)}%</span>
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="px-1.5 py-1.5 text-right font-mono text-xs tabular-nums text-foreground">
                      {readOnly && rows.some(r => r.currentValue == null) ? "—" : showInrColumns && grand.currentInr > 0 && h.currentValueInr != null
                        ? `${((h.currentValueInr / grand.currentInr) * 100).toFixed(2)}%`
                        : singleCurrency && grand.currentRaw > 0 && h.currentValue != null ? `${((h.currentValue / grand.currentRaw) * 100).toFixed(2)}%` : "—"}
                    </td>
                    {hasRowMenu && (
                      <td className="px-1 py-1.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center justify-end gap-1">
                          {(h.rowActions || []).map((action) => (
                            <Button
                              key={action.label}
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-[11px]"
                              onClick={action.onClick}
                              data-testid={`button-${testIdPrefix}-row-action-${action.label.toLowerCase().replace(/\s+/g, "-")}-${h.id}`}
                            >
                              {action.label}
                            </Button>
                          ))}
                          {(editable || deletable || (h.menuActions?.length || 0) > 0) && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                                  aria-label={`${h.name} actions`}
                                  title="More actions"
                                  data-testid={`button-${testIdPrefix}-row-menu-${h.id}`}
                                >
                                  <MoreVertical className="size-3.5" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {(h.menuActions || []).map((action) => (
                                  <DropdownMenuItem
                                    key={action.label}
                                    className={action.destructive ? "text-red-600 focus:text-red-600" : undefined}
                                    onClick={action.onClick}
                                    data-testid={`menuitem-${testIdPrefix}-${action.label.toLowerCase().replace(/\s+/g, "-")}-${h.id}`}
                                  >
                                    {action.label}
                                  </DropdownMenuItem>
                                ))}
                                {editable && !h.editDisabledReason && (
                                  <DropdownMenuItem
                                    onClick={() => setEditRow(h)}
                                    data-testid={`menuitem-${testIdPrefix}-edit-${h.id}`}
                                  >
                                    <Pencil className="size-3.5 mr-2" /> Edit entry
                                  </DropdownMenuItem>
                                )}
                                {editable && h.isinEditable && !h.editDisabledReason && editFields?.some((field) => field.key === "isin") && (
                                  <DropdownMenuItem
                                    onClick={() => setIsinEditRow(h)}
                                    data-testid={`menuitem-${testIdPrefix}-isin-${h.id}`}
                                  >
                                    <Pencil className="size-3.5 mr-2" /> {h.isin ? "Edit ISIN" : "Add ISIN"}
                                  </DropdownMenuItem>
                                )}
                                {deletable && (
                                  <DropdownMenuItem
                                    className="text-red-600 focus:text-red-600"
                                    disabled={!!h.deleteDisabledReason}
                                    title={h.deleteDisabledReason || undefined}
                                    onClick={() => setDeleteRow(h)}
                                    data-testid={`menuitem-${testIdPrefix}-delete-${h.id}`}
                                  >
                                    <Trash2 className="size-3.5 mr-2" /> Delete entry
                                  </DropdownMenuItem>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-border/60 bg-muted/40">
            <td className="px-1.5 py-2 font-bold text-xs uppercase tracking-wider">Total</td>
            {Array.from({ length: 2 + midColsVisible + inrMidColsVisible + Number(showBenchmark) + Number(showCurrentHoldingsXirr) }, (_, i) => <td key={i} />)}
            <td className="px-1.5 py-2 text-right font-mono text-xs font-bold whitespace-nowrap" data-private>
              {requireCompleteFinancialTotals && rows.some(r => !r.excludeFromGainTotals && r.purchaseValue == null) ? "Unavailable"
                : sumAllOf(grand.invested) > 0 ? renderTotals(grand.invested) : "—"}
            </td>
            {showInrColumns && <td className="px-1.5 py-2 text-right font-mono text-xs font-bold whitespace-nowrap" data-private>{fmtMoney(grand.investedInr, "INR")}</td>}
            <td className="px-1.5 py-2 text-right font-mono text-xs font-bold whitespace-nowrap" data-private data-testid={`text-${testIdPrefix}-list-total`}>
              {readOnly && rows.every(r => r.currentValue == null) ? "Unavailable" : <>{renderTotals(grand.current)}{readOnly && rows.some(r => r.currentValue == null) && <span className="block text-[10px] font-normal">Known subtotal</span>}</>}
            </td>
            {showInrColumns && <td className="px-1.5 py-2 text-right font-mono text-xs font-bold whitespace-nowrap" data-private data-testid={`text-${testIdPrefix}-list-total-inr`}>{fmtMoney(grand.currentInr, "INR")}</td>}
            <td className={`px-1.5 py-2 text-right font-mono text-xs font-bold whitespace-nowrap ${posNeg(sumAllOf(grand.gain))}`} data-private>
              {requireCompleteFinancialTotals && (!rows.some(r => !r.excludeFromGainTotals) || rows.some(r => !r.excludeFromGainTotals && r.gainValue == null)) ? "Unavailable"
                : sumAllOf(grand.gainCost) > 0 ? renderTotals(grand.gain) : "—"}
            </td>
            {showInrColumns && <td className={`px-1.5 py-2 text-right font-mono text-xs font-bold whitespace-nowrap ${posNeg(grand.gainInr)}`} data-private>{fmtMoney(grand.gainInr, "INR")}</td>}
            <td className={`px-1.5 py-2 text-right font-mono text-xs font-bold tabular-nums ${posNeg(grand.currentRaw - sumAllOf(grand.invested))}`}>
              {requireCompleteFinancialTotals && (!rows.some(r => !r.excludeFromGainTotals) || rows.some(r => !r.excludeFromGainTotals && (r.purchaseValue == null || r.gainValue == null))) ? "—" : showInrColumns && grand.gainCostInr > 0
                ? `${((grand.gainInr / grand.gainCostInr) * 100).toFixed(2)}%`
                : singleCurrency && sumAllOf(grand.gainCost) > 0 ? `${(((rows.some(r => r.excludeFromGainTotals) ? sumAllOf(grand.gain) : grand.currentRaw - sumAllOf(grand.invested)) / sumAllOf(grand.gainCost)) * 100).toFixed(2)}%` : "—"}
            </td>
            <td />
            {hasRowMenu && <td />}
          </tr>
        </tfoot>
      </table>
      <HoldingDetailDialog
        key={detailRow?.id ?? "none"}
        row={detailRow ? rows.find(row => row.id === detailRow.id) || detailRow : null}
        onClose={() => setDetailRow(null)}
        purchaseDateLabel={purchaseDateLabel}
        readOnly={readOnly}
        onEdit={editable && !detailRow?.editDisabledReason ? (r) => setEditRow(r) : undefined}
        onEditOwner={editable && detailRow?.ownerEditable && editFields?.some(field => field.key === "entityId") && !detailRow.editDisabledReason ? (r) => setOwnerEditRow(r) : undefined}
        onDelete={deletable && !detailRow?.deleteDisabledReason ? (r) => setDeleteRow(r) : undefined}
      />
      {editRow && editable && (
        <EditRowDialog
          key={editRow.id}
          row={editRow}
          fields={editFields!}
          endpoint={editEndpoint!}
          method={editMethod}
          notice={editNotice}
          saveLabel={editSaveLabel}
          correctionFamily={correctionFamily}
          onClose={() => setEditRow(null)}
        />
      )}
      {ownerEditRow && editable && (
        <EditRowDialog
          key={`owner-${ownerEditRow.id}`}
          row={ownerEditRow}
          fields={editFields!.filter(field => field.key === "entityId")}
          endpoint={editEndpoint!}
          method={editMethod}
          notice={editNotice}
          saveLabel="Save owner"
          correctionFamily={correctionFamily}
          onClose={() => setOwnerEditRow(null)}
        />
      )}
      {isinEditRow && editable && (
        <EditRowDialog
          key={`isin-${isinEditRow.id}`}
          row={isinEditRow}
          fields={editFields!.filter((field) => field.key === "isin")}
          endpoint={editEndpoint!}
          method={editMethod}
          notice={editNotice}
          saveLabel="Save ISIN"
          correctionFamily={correctionFamily}
          onClose={() => setIsinEditRow(null)}
        />
      )}
      <ConfirmDialog
        open={!!deleteRow}
        onOpenChange={(open) => { if (!open) setDeleteRow(null); }}
        title={deleteRow ? `Delete "${deleteRow.name}"?` : "Delete entry?"}
        description={deleteRow?.deleteConfirmText || deleteConfirmText || "This permanently removes this entry and its value from the totals. This action cannot be undone."}
        confirmLabel={deleteMut.isPending ? "Deleting…" : "Delete"}
        onConfirm={() => { if (deleteRow && !deleteMut.isPending) deleteMut.mutate(deleteRow); }}
      />
    </div>
  );
}
