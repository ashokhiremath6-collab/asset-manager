import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { DatedMfHistoryPanel } from "@/components/DatedMfHistoryPanel";
import { PromoterHistoryPanel } from "@/components/PromoterHistoryPanel";
import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { iiflStatementNameKey, iiflStatementOwnerKey, iiflStatementReviewKey, suggestIiflStatementTarget, isIiflBrokerCash, IIFL_BROKER_CASH_TARGET, IIFL_NEW_CASH_REVIEW_KEY } from "@shared/iifl-statement-update";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { ManualCashFlowEntryPanel } from "@/components/ManualCashFlowEntryPanel";
import { IiflHistoricalReportReader } from "@/components/IiflHistoricalReportReader";
import { IiflOwnershipCorrectionDialog } from "@/components/IiflOwnershipCorrectionDialog";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { isFuturePurchaseDate, todayIsoInIst } from "@/lib/purchaseDate";
import { ContractNotePanel } from "@/components/ContractNotePanel";
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { EquityLineTradeDialog } from "@/components/EquityLineTradeDialog";
import { FundRedemptionImport } from "@/components/FundRedemptionImport";
import { Briefcase, Building2, Wallet, Clock, Plus, Edit2, Loader2, Upload, FileText, TrendingUp, TrendingDown, List, LayoutGrid, Copy, Trash2 } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { ChevronHoldingsTable, EditRowDialog, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { ValuationCoverageNotice, ValuationStatus, summarizeValuations } from "@/components/ValuationStatus";
import type { EquityLineHolding } from "@shared/schema";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { calculateBlendedMfXirr } from "@shared/mf-xirr";
import { calculateXIRR } from "@shared/xirr";

function fmtINR(val: number | null | undefined) {
  if (val == null) return "—";
  return "₹" + Math.round(val).toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

// Per-unit values (avg cost, market price) must NOT be rounded — keep their
// full stored precision, unlike whole-number monetary amounts.
function fmtUnit(val: number | null | undefined) {
  if (val == null) return "—";
  return "₹" + val.toLocaleString("en-IN", { maximumFractionDigits: 20 });
}

function fmtQty(val: number | null | undefined) {
  if (val == null) return "—";
  return val.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function gainPct(purchase?: number | null, current?: number | null): number | null {
  if (purchase == null || current == null || purchase === 0) return null;
  return ((current - purchase) / purchase) * 100;
}

interface BucketConfig {
  bucket: "PROMOTER" | "IIFL" | "CASH" | "STF";
  title: string;
  subtitle: string;
  apiBase: string;
  queryKey: string;
  icon: React.ComponentType<{ className?: string }>;
  itemLabel: string;
  /** When set, the chevron view groups all rows under this single sub-heading (entity moves to the sub-label). */
  sectionLabel?: string;
}

type IiflEntityOption = { id: string; name: string };
const UNRESOLVED_IIFL_OWNER = "__unresolved__";
const UNASSIGNED_IIFL_OWNER = "__unassigned__";

function normalizeOwnerName(name: string | null | undefined) {
  return (name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function suggestedIiflOwner(sourceOwnerName: string | null | undefined, entities: IiflEntityOption[]) {
  const normalized = normalizeOwnerName(sourceOwnerName);
  if (!normalized) return null;
  const matches = entities.filter((entity) => normalizeOwnerName(entity.name) === normalized);
  return matches.length === 1 ? matches[0] : null;
}

function ownerSelectionIsReviewed(selection: string | undefined, entities: IiflEntityOption[]) {
  return selection === UNASSIGNED_IIFL_OWNER || entities.some((entity) => entity.id === selection);
}

function IiflOwnerReview({ index, sourceOwnerName, ownerSelection, entities, onChange }: {
  index: number;
  sourceOwnerName: string | null | undefined;
  ownerSelection: string | undefined;
  entities: IiflEntityOption[];
  onChange: (value: string) => void;
}) {
  const suggested = suggestedIiflOwner(sourceOwnerName, entities);
  const unresolved = !ownerSelectionIsReviewed(ownerSelection, entities);
  return (
    <div className="min-w-44 space-y-1">
      <Select value={ownerSelection || UNRESOLVED_IIFL_OWNER} onValueChange={onChange}>
        <SelectTrigger data-testid={`select-iifl-row-owner-${index}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={UNRESOLVED_IIFL_OWNER} disabled>Choose an owner</SelectItem>
          {entities.map((entity) => <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>)}
          <SelectItem value={UNASSIGNED_IIFL_OWNER}>Unassigned</SelectItem>
        </SelectContent>
      </Select>
      <p className={`text-[10px] ${unresolved ? "text-amber-700" : "text-muted-foreground"}`}
        data-testid={`source-owner-iifl-${index}`}>
        Source owner: {sourceOwnerName?.trim() || "Not identified"}
      </p>
      {suggested && <p className="text-[10px] text-muted-foreground">Suggested exact match: {suggested.name}; confirm in the owner list.</p>}
      {unresolved && <p className="text-[10px] text-amber-700">Owner unresolved — choose an owner or explicitly select Unassigned.</p>}
    </div>
  );
}

import { ApprovedFundRestoration } from "@/components/ApprovedFundRestoration";
import { ReviewedStockHistories } from "@/components/ReviewedStockHistories";

function EquityHoldingsPage({ config }: { config: BucketConfig }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [redemptionFile, setRedemptionFile] = useState<File | null>(null);
  const [showContractNote, setShowContractNote] = useState(false);
  const [showStatement, setShowStatement] = useState(false);
  const [showHistoricalReports, setShowHistoricalReports] = useState(false);
  const [showOwnershipCorrection, setShowOwnershipCorrection] = useState(false);
  const [purchaseDateHolding, setPurchaseDateHolding] = useState<EquityLineHolding | null>(null);
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");
  const Icon = config.icon;

  const { data: holdingsPayload, isLoading } = useQuery<EquityLineHolding[] | { holdings?: EquityLineHolding[]; valuationCoverage?: unknown; coverage?: unknown }>({
    queryKey: [config.queryKey],
    queryFn: () => fetch(config.apiBase).then((r) => r.json()),
    refetchInterval: 60_000,
    staleTime: 60_000,
  });
  const entitiesQuery = useQuery<IiflEntityOption[]>({
    queryKey: ["/api/entities"],
    queryFn: async () => {
      const response = await fetch("/api/entities");
      if (!response.ok) throw new Error("Could not load tenant entities");
      return response.json();
    },
    enabled: config.bucket === "IIFL",
  });
  const iiflEntities = entitiesQuery.data || [];
  const storedLineHoldings: EquityLineHolding[] = Array.isArray(holdingsPayload)
    ? holdingsPayload
    : holdingsPayload?.holdings || [];
  // Keep fully redeemed Short Term Funds in the source and trade history,
  // without displaying an exhausted zero-unit position as a current holding.
  const allLineHoldings = storedLineHoldings.filter(h => config.bucket !== "STF" ||
    !(h.quantity === 0 && h.purchaseValue === 0 && h.currentValue === 0));
  const payloadValuationCoverage = Array.isArray(holdingsPayload) ? undefined : holdingsPayload?.valuationCoverage || holdingsPayload?.coverage;
  const globalEntityFilter = useEntityFilter();
  const holdings = allLineHoldings.filter((h) => globalEntityFilter.matchesName((h as any).entityName));
  const valuationCoverage = holdings.length > 0
    ? summarizeValuations(holdings)
    : payloadValuationCoverage;
  const isBankCash = config.bucket === "CASH";
  const isIifl = config.bucket === "IIFL";
  const { data: workspace } = useQuery<{ myRole?: string }>({
    queryKey: ["/api/workspace/members"],
    enabled: isIifl,
  });
  const canEditPurchaseDate = (holding: EquityLineHolding) => isIifl
    && ["owner", "admin", "analyst"].includes(workspace?.myRole?.toLowerCase() ?? "")
    && !isIiflBrokerCash(holding.name)
    && !/^(bank|bank balance|bank account)(?:$|\s*\[)/i.test(holding.name.trim());
  const stfGroupXirr = config.bucket === "STF" ? Object.fromEntries(
    [...new Set(holdings.map(h => config.sectionLabel || h.entityName || "Unassigned"))].map(groupId => {
      const members = holdings.filter(h => (config.sectionLabel || h.entityName || "Unassigned") === groupId);
      const complete = members.every(h => (h as any).performance?.calculationStatus === "ok")
        && new Set(members.map(h => (h as any).performance?.asOfDate)).size === 1;
      const rate = complete ? calculateXIRR(members.flatMap(h =>
        ((h as any).performance?.aggregateFlows || []).map((flow: { date: string; amount: number }) =>
          ({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount })))) : null;
      return [groupId, { status: rate == null ? "unavailable" as const : "calculated" as const,
        value: rate == null ? null : rate * 100,
        reason: rate == null ? "Each fund needs usable history and a common dated ending value." : null }];
    }),
  ) : undefined;
  const iiflBlendedXirr = calculateBlendedMfXirr(
    holdings.map((holding) => ({ irr: holding.irrPct, currentValue: holding.currentValue })),
  );

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      fetch(`${config.apiBase}/${id}`, { method: "DELETE" }).then((r) => {
        if (!r.ok) throw new Error("Delete failed");
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [config.queryKey] });
      toast({ title: "Holding deleted" });
    },
  });

  const totalCurrent = holdings.reduce((s, h) => s + (h.currentValue || 0), 0);
  const totalPurchase = holdings.reduce((s, h) => s + (h.purchaseValue || 0), 0);
  const totalGain = totalCurrent - totalPurchase;
  const totalGainPct = totalPurchase > 0 ? (totalGain / totalPurchase) * 100 : null;

  return (
    <div className="min-w-0 w-full max-w-6xl mx-auto p-6 space-y-6" data-testid={`page-equity-${config.bucket.toLowerCase()}`}>
      {config.bucket === "STF" && <ApprovedFundRestoration kind="hdfc-overnight" />}
      {config.bucket === "PROMOTER" && <ReviewedStockHistories portfolioType="PROMOTER" />}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Icon className="h-6 w-6" />
            {config.title}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">{config.subtitle}</p>
        </div>
        <AssetEntryMenu>
          <Dialog open={showImport} onOpenChange={setShowImport}>
            <DialogTrigger asChild>
              <Button variant="outline" data-testid="button-open-import">
                <Upload className="h-4 w-4 mr-2" />
                Import
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>Import {config.title}</DialogTitle>
                <DialogDescription>
                  {config.bucket === "STF"
                    ? "Upload a Wealth Register holdings snapshot or an Excel redemption statement. Sales open a separate transaction review and do not replace holdings."
                    : "Upload the Wealth Register Excel (.xlsx) or a CSV. Review the extracted rows before importing."}
                </DialogDescription>
              </DialogHeader>
              <ImportPanel
                config={config}
                iiflEntities={iiflEntities}
                onRedemption={file => { setShowImport(false); setRedemptionFile(file); }}
                onDone={() => {
                  setShowImport(false);
                  queryClient.invalidateQueries({ queryKey: [config.queryKey] });
                }}
              />
            </DialogContent>
          </Dialog>
          {(config.bucket === "PROMOTER" || config.bucket === "IIFL" || config.bucket === "STF") && (
          <Dialog open={showContractNote} onOpenChange={setShowContractNote}>
            <DialogTrigger asChild>
              <Button variant="outline" data-testid="button-open-contract-note">
                <FileText className="h-4 w-4 mr-2" />
                Contract Note
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl max-h-[85dvh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Import Contract Note</DialogTitle>
                <DialogDescription>
                  {config.bucket === "STF"
                    ? "Upload a Kotak PDF contract note for exchange-traded liquid or short-term funds. Review trades, final cash amounts and owner before saving history, then separately review any current holding changes. AMC statements use the fund-statement workflow."
                    : "Upload a broker contract note and review its trades and owner before saving history. Current holdings change only after a separate reviewed application."}
                </DialogDescription>
              </DialogHeader>
              <ContractNotePanel
                target={{ bucket: config.bucket as "PROMOTER" | "IIFL" | "STF" }}
                invalidateKeys={[config.queryKey]}
                onDone={() => {
                  setShowContractNote(false);
                  queryClient.invalidateQueries({ queryKey: [config.queryKey] });
                  queryClient.invalidateQueries({ queryKey: ["/api/trade-transactions"] });
                }}
              />
            </DialogContent>
          </Dialog>
          )}
          {config.bucket === "IIFL" && (
            <>
              <Button variant="outline" onClick={() => setShowHistoricalReports(true)} data-testid="button-iifl-historical-reports">
                <FileText className="h-4 w-4 mr-2" />
                Historical statements
              </Button>
              <IiflHistoricalReportReader open={showHistoricalReports} onOpenChange={setShowHistoricalReports}
                matchesOwner={globalEntityFilter.matchesName} />
              <Button variant="outline" onClick={() => setShowStatement(true)} data-testid="button-add-statement">
                <FileText className="h-4 w-4 mr-2" />
                Add Current Holdings Statement
              </Button>
              <AddIiflStatementDialog
                open={showStatement}
                onOpenChange={setShowStatement}
                entities={iiflEntities}
                existingHoldings={allLineHoldings}
                onDone={() => {
                  setShowStatement(false);
                  queryClient.invalidateQueries();
                }}
              />
            </>
          )}
          <DeleteAllButton endpoint={config.apiBase} queryKey={config.queryKey} count={allLineHoldings.length} itemLabel={config.itemLabel} />
          {config.bucket === "IIFL" && (
            <>
              <Button variant="outline" onClick={() => setShowOwnershipCorrection(true)} data-testid="button-correct-iifl-ownership">
                <Building2 className="h-4 w-4 mr-2" />
                Correct ownership
              </Button>
              <IiflOwnershipCorrectionDialog
                open={showOwnershipCorrection}
                onOpenChange={setShowOwnershipCorrection}
                holdings={holdings.map((holding) => ({
                  id: holding.id, name: holding.name, entityName: holding.entityName,
                  currentValue: holding.currentValue, purchaseValue: holding.purchaseValue, purchaseDate: holding.purchaseDate,
                }))}
                owners={iiflEntities}
                ownersLoading={entitiesQuery.isLoading}
                ownersError={entitiesQuery.isError}
                onDone={async () => {
                  await Promise.all([
                    queryClient.invalidateQueries({ queryKey: [config.queryKey] }),
                    queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] }),
                    queryClient.invalidateQueries({ queryKey: ["/api/portfolio"] }),
                    queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] }),
                    queryClient.invalidateQueries({ queryKey: ["/api/family-groups"] }),
                    queryClient.invalidateQueries({ queryKey: ["/api/family-groups/summary"] }),
                  ]);
                }}
              />
            </>
          )}
          <Dialog open={showAdd} onOpenChange={setShowAdd}>
            <DialogTrigger asChild>
              <Button data-testid="button-add-holding">
                <Plus className="h-4 w-4 mr-2" />
                Add Holding
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{config.bucket === "STF" ? "Add Staggered Holdings" : "Add Holdings"}</DialogTitle>
                <DialogDescription>
                  {config.bucket === "STF"
                    ? "Add one or more staggered holding snapshots. These are additions to your current holdings, not buy, redemption, or switch transactions."
                    : "Add one or more holdings and save them together."}
                </DialogDescription>
              </DialogHeader>
              <HoldingForm
                config={config}
                onSave={() => {
                  setShowAdd(false);
                  queryClient.invalidateQueries({ queryKey: [config.queryKey] });
                }}
              />
            </DialogContent>
          </Dialog>
        </AssetEntryMenu>
      </div>
      {config.bucket === "STF" && <FundRedemptionImport file={redemptionFile}
        onClose={() => { setRedemptionFile(null); queryClient.invalidateQueries({ queryKey: [config.queryKey] }); }} />}

      <ValuationCoverageNotice coverage={valuationCoverage as any} />
      {config.bucket === "STF" && <DatedMfHistoryPanel shortTermFunds
        matches={row => globalEntityFilter.matchesName(row.entityName)}
        scopeLabel={globalEntityFilter.label} />}
      {(config.bucket === "PROMOTER" || isIifl) && <PromoterHistoryPanel
        assetClass={isIifl ? "IIFL" : "PROMOTER"}
        matches={name => globalEntityFilter.matchesName(name)}
        entityIds={globalEntityFilter.entityIds}
        includeUnassigned={globalEntityFilter.includeUnassigned}
        scopeLabel={globalEntityFilter.label} />}

      {(isIifl || config.bucket === "PROMOTER") && <ManualCashFlowEntryPanel
        title={isIifl ? "IIFL dated values and cash flows" : "Promoter cash-flow entry"}
        actionLabel={isIifl ? "Record IIFL cash flow / valuation" : "Record promoter cash flow / valuation"}
        targets={holdings.map(h => ({
          assetClass: config.bucket as "IIFL" | "PROMOTER", id: h.id,
          name: `${h.name}${h.entityName ? ` — ${h.entityName}` : ""}`, currency: "INR",
        }))}
      />}

      {config.bucket === "STF" && (
        <EquityLineTradeDialog
          apiBase={config.apiBase}
          queryKey={config.queryKey}
          holdings={allLineHoldings}
          presentation="inline"
        />
      )}

      <div className={`grid grid-cols-1 sm:grid-cols-2 ${isBankCash ? "md:grid-cols-2 max-w-xl" : isIifl ? "xl:grid-cols-5" : "xl:grid-cols-4"} gap-4`}>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">{isBankCash ? "Bank Accounts" : "Holdings"}</p>
            <p className="text-2xl font-bold tracking-tight mt-1.5" data-testid="text-total-holdings">{holdings.length}</p>
          </CardContent>
        </Card>
        {!isBankCash && <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Invested</p>
            <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-total-purchase" data-private>{fmtINR(totalPurchase)}</p>
          </CardContent>
        </Card>}
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current Value</p>
            <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-total-current" data-private>{fmtINR(totalCurrent)}</p>
          </CardContent>
        </Card>
        {!isBankCash && <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Unrealised Gain</p>
            <p className={`text-2xl font-bold font-mono tracking-tight mt-1.5 ${totalGain >= 0 ? "text-emerald-600" : "text-red-600"}`} data-testid="text-total-gain" data-private>
              {fmtINR(totalGain)}
            </p>
            {totalGainPct != null && (
              <p className={`text-xs mt-0.5 ${totalGain >= 0 ? "text-emerald-600" : "text-red-600"}`} data-testid="text-total-gain-pct">
                {totalGainPct >= 0 ? "+" : ""}{totalGainPct.toFixed(2)}%
              </p>
            )}
          </CardContent>
        </Card>}
        {isIifl && (
          <Card className="border-border/60">
            <CardContent className="px-5 py-4">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Blended XIRR</p>
              <p
                className={`text-2xl font-bold font-mono tracking-tight mt-1.5 ${
                  iiflBlendedXirr.xirr == null
                    ? "text-muted-foreground"
                    : iiflBlendedXirr.xirr >= 0
                      ? "text-emerald-600"
                      : "text-red-600"
                }`}
                data-testid="text-iifl-blended-xirr"
              >
                {iiflBlendedXirr.xirr == null ? "Unavailable" : `${iiflBlendedXirr.xirr.toFixed(2)}%`}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Current-value weighted across {iiflBlendedXirr.includedHoldings} of {holdings.length} holdings · INR
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      {!isBankCash && !isLoading && holdings.length > 0 && (
        <div className="flex justify-end">
          <div className="flex rounded-md border border-border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("chevron")}
              data-testid="button-eh-view-chevron"
            >
              <List className="size-3.5" /> Sections
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("flat")}
              data-testid="button-eh-view-flat"
            >
              <LayoutGrid className="size-3.5" /> Detailed
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : holdings.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Icon className="h-12 w-12 mx-auto text-muted-foreground/30 mb-3" />
            <p className="text-muted-foreground">No holdings yet.</p>
            <p className="text-sm text-muted-foreground mt-1">Add a holding manually or import from the Wealth Register Excel or a CSV file.</p>
          </CardContent>
        </Card>
      ) : viewMode === "chevron" ? (
        <Card>
          <CardContent className="p-0">
            <ChevronHoldingsTable
              testIdPrefix="eh"
              groupXirr={stfGroupXirr}
              deleteEndpoint={config.bucket === "STF" ? id => `${config.apiBase}/${id}` : undefined}
              deleteConfirmText="Remove this Short Term Funds holding from current holdings and totals? Its transaction records and an audit copy of the holding are retained. This is not a sale and creates no proceeds."
              editEndpoint={(id) => `${config.apiBase}/${id}`}
              editMethod="POST"
              correctionFamily="equity_line"
              editNotice="This holding is corrected through an append-only source record. The imported row remains unchanged; corrected values can change balances, returns, and totals."
              editFields={[{ key: "name", apiKey: "name" }, ...(!isBankCash ? [{ key: "isin" as const, apiKey: "isin" }, { key: "folio" as const, apiKey: "accountId" }, { key: "purchaseDate" as const, apiKey: "purchaseDate" }, { key: "marketPrice" as const, apiKey: "marketPrice" }] : []), { key: "quantity", apiKey: "quantity" }, { key: "avgCost", apiKey: "avgCost" }, { key: "purchaseValue", apiKey: "purchaseValue" }, { key: "currentValue", apiKey: "currentValue" }, { key: "irr", apiKey: "irrPct" }]}
              simpleColumns={isBankCash ? "nameCurrent" : undefined}
              rows={holdings.map((h): ChevronRow => ({
                id: h.id,
                name: h.name,
                 manualCashFlowTarget: isIifl || config.bucket === "PROMOTER"
                   ? { assetClass: config.bucket as "IIFL" | "PROMOTER", id: h.id, name: h.name, currency: "INR" }
                   : undefined,
                historyTools: config.bucket === "STF" ? <EquityLineTradeDialog initialHolding={{ id: h.id, entityName: h.entityName }} apiBase={config.apiBase} queryKey={config.queryKey} holdings={allLineHoldings} /> : undefined,
                detailActions: config.bucket === "PROMOTER" ? [{ label: "Review / import statement", onClick: () => setShowImport(true) }] : undefined,
                subLabel: config.sectionLabel ? (h.entityName || null) : null,
                groupId: config.sectionLabel || h.entityName || "Unassigned",
                groupLabel: config.sectionLabel || h.entityName || "Unassigned",
                irr: h.irrPct ?? null,
                performance: isBankCash
                  ? {
                      rateUnit: "percentage-points",
                      reportedXirr: null,
                      calculatedXirr: null,
                      calculationStatus: "not-applicable",
                      unavailableReason: "Ordinary bank cash is a balance, not an investment with investor cash flows, so XIRR is not applicable.",
                    }
                  : (h as any).performance ?? {
                      rateUnit: "percentage-points",
                      reportedXirr: h.irrPct ?? null,
                      calculatedXirr: null,
                      calculationStatus: "incomplete",
                      unavailableReason: "This source does not provide a complete authoritative dated transaction history, so no independent XIRR is calculated.",
                    },
                quantity: h.quantity ?? null,
                avgCost: h.avgCost ?? null,
                marketPrice: h.marketPrice ?? null,
                 valuation: (h as any).valuation ?? null,
                 valuationSource: (h as any).valuationSource || ((h as any).isManualEntry ? "manual" : "statement"),
                 priceDate: (h as any).valuation?.asOfDate || (h as any).asOfDate || null,
                priceNote: (h as any).priceMessage || null,
                 priceStatus: (h as any).valuation?.status || (h as any).priceStatus,
                purchaseDate: h.purchaseDate ?? null,
                onEditPurchaseDate: canEditPurchaseDate(h) ? () => setPurchaseDateHolding(h) : undefined,
                purchaseValue: h.purchaseValue ?? null,
                currentValue: h.currentValue ?? null,
                gainValue: (h.currentValue != null && h.purchaseValue != null) ? h.currentValue - h.purchaseValue : null,
                gainPct: gainPct(h.purchaseValue, h.currentValue),
                currency: "INR",
                entityName: h.entityName || null,
                isin: (h as any).isin ?? null,
                folio: (h as any).accountId ?? null,
                extraFields: (h as any).rawRowJson && typeof (h as any).rawRowJson === "object" ? (h as any).rawRowJson : undefined,
              }))}
            />
          </CardContent>
        </Card>
      ) : !isBankCash && (
        <div className="space-y-3">
          {holdings.map((h, serialIndex) => {
            const g = gainPct(h.purchaseValue, h.currentValue);
            return (
              <Card key={h.id} data-testid={`card-holding-${h.id}`}>
                <CardContent className="py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <AssetSerialNumber number={serialIndex + 1} /><h3 className="font-semibold truncate" data-testid={`text-holding-name-${h.id}`}>{h.name}</h3>
                        {h.entityName && <Badge variant="outline" className="text-xs">{h.entityName}</Badge>}
                      </div>
                      <div className="flex flex-wrap gap-x-6 gap-y-1 mt-2 text-xs text-muted-foreground" data-private>
                        {h.quantity != null && <span>Qty: {fmtQty(h.quantity)}</span>}
                        {h.avgCost != null && <span>Avg Cost: {fmtUnit(h.avgCost)}</span>}
                        {h.marketPrice != null && <span>Market Price: {fmtUnit(h.marketPrice)}</span>}
                        {isIifl && (canEditPurchaseDate(h) || h.purchaseDate) && <span>Purchase date: {formatAssetDate(h.purchaseDate)}</span>}
                        {(h as any).priceMessage && <span className="text-amber-700">{(h as any).priceMessage}</span>}
                        {h.source && <span className="italic">Source: {h.source}</span>}
                      </div>
                      {h.notes && <p className="text-xs text-muted-foreground mt-1.5 italic">{h.notes}</p>}
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-2.5" data-private>
                      <div className="flex items-start gap-6">
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Invested</div>
                          <div className="text-base font-semibold font-mono tabular-nums tracking-tight mt-0.5" data-testid={`text-holding-purchase-${h.id}`}>{fmtINR(h.purchaseValue)}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">XIRR</div>
                          <div
                            className={`text-base font-semibold font-mono tabular-nums tracking-tight mt-0.5 ${h.irrPct == null ? "text-muted-foreground" : h.irrPct >= 0 ? "text-emerald-600" : "text-red-600"}`}
                            data-testid={`text-holding-irr-${h.id}`}
                          >
                            {h.irrPct == null ? "—" : `${h.irrPct >= 0 ? "+" : ""}${h.irrPct.toFixed(2)}%`}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current</div>
                          <div className="text-lg font-bold font-mono tabular-nums tracking-tight mt-0.5" data-testid={`text-holding-value-${h.id}`}>{fmtINR(h.currentValue)}</div>
                          <ValuationStatus
                            valuation={(h as any).valuation}
                            source={(h as any).valuationSource || ((h as any).isManualEntry ? "manual" : "statement")}
                            asOfDate={(h as any).valuation?.asOfDate || (h as any).asOfDate}
                            stale={(h as any).valuation?.status === "stale" || (h as any).priceStatus === "stale"}
                            compact
                          />
                          {g != null && (
                            <div className={`text-xs font-mono tabular-nums flex items-center gap-1 justify-end mt-0.5 ${g >= 0 ? "text-emerald-600" : "text-red-600"}`} data-testid={`text-holding-gain-${h.id}`}>
                              {g >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                              {g >= 0 ? "+" : ""}{g.toFixed(2)}%
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-1 justify-end">
                        {canEditPurchaseDate(h) ? (
                          <Button type="button" variant="outline" size="sm" onClick={() => setPurchaseDateHolding(h)} data-testid={`button-iifl-card-date-${h.id}`}>
                            {h.purchaseDate ? "Edit purchase date" : "Add purchase date"}
                          </Button>
                        ) : !isIifl && <span className="text-[11px] text-muted-foreground">Use source correction</span>}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      {purchaseDateHolding && canEditPurchaseDate(purchaseDateHolding) && (
        <EditRowDialog
          key={purchaseDateHolding.id}
          row={{ id: purchaseDateHolding.id, name: purchaseDateHolding.name, entityName: purchaseDateHolding.entityName, groupId: "", groupLabel: "" }}
          fields={[{ key: "purchaseDate", apiKey: "purchaseDate" }]}
          endpoint={(id) => `${config.apiBase}/${id}`}
          method="POST"
          correctionFamily="equity_line"
          notice="Enter the original purchase date (DD-MM-YY). This saves an audited correction to the date only; units, values and recorded transactions stay unchanged."
          saveLabel="Save purchase date"
          onClose={() => setPurchaseDateHolding(null)}
        />
      )}
    </div>
  );
}

type ParsedRow = {
  name: string;
  entityName?: string | null;
  sourceOwnerName?: string | null;
  ownerSelection?: string;
  quantity?: number | null;
  avgCost?: number | null;
  marketPrice?: number | null;
  purchaseValue?: number | null;
  currentValue?: number | null;
  irrPct?: number | null;
  purchaseDate?: string | null;
  notes?: string | null;
  source?: string | null;
};

function ImportPanel({ config, iiflEntities, onDone, onRedemption }: {
  config: BucketConfig;
  iiflEntities: IiflEntityOption[];
  onDone: () => void;
  onRedemption: (file: File) => void;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [rows, setRows] = useState<ParsedRow[] | null>(null);
  const [fileName, setFileName] = useState("");

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParsing(true);
    setRows(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`${config.apiBase}/parse`, { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not parse file");
      if (data.kind === "redemption_statement") { onRedemption(file); return; }
      const parsed: ParsedRow[] = data.rows || [];
      if (parsed.length === 0) {
        toast({ title: "No holdings found", description: "Couldn't detect any holdings for this section in that file.", variant: "destructive" });
      }
      setRows(config.bucket === "IIFL"
        ? parsed.map((row) => ({
          ...row,
          sourceOwnerName: row.entityName || null,
          entityName: null,
          ownerSelection: UNRESOLVED_IIFL_OWNER,
        }))
        : parsed);
    } catch (err: any) {
      toast({ title: "Parse failed", description: err.message, variant: "destructive" });
    } finally {
      setParsing(false);
    }
  };

  const handleImport = async () => {
    if (!rows || rows.length === 0) return;
    if (config.bucket === "IIFL" && rows.some((row) => !ownerSelectionIsReviewed(row.ownerSelection, iiflEntities))) return;
    setImporting(true);
    try {
      const rowsToImport = config.bucket === "IIFL"
        ? rows.map((row) => {
          const { sourceOwnerName: _sourceOwnerName, ownerSelection, ...payloadRow } = row;
          return {
            ...payloadRow,
            entityName: ownerSelection === UNASSIGNED_IIFL_OWNER
              ? null
              : iiflEntities.find((entity) => entity.id === ownerSelection)?.name || null,
          };
        })
        : rows;
      const res = await fetch(`${config.apiBase}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: rowsToImport }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Import failed");
      toast({ title: `Imported ${data.imported} ${data.imported === 1 ? config.itemLabel : config.itemLabel + "s"}` });
      onDone();
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={handleFile}
          className="hidden"
          data-testid="input-import-file"
        />
        <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={parsing} data-testid="button-choose-file">
          {parsing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <FileText className="h-4 w-4 mr-2" />}
          {fileName || "Choose Excel or CSV file"}
        </Button>
        <p className="text-xs text-muted-foreground mt-2">
          Wealth Register exports are detected automatically. For a plain CSV/Excel, use columns like Name, Entity, Quantity, Avg Cost, Market Price, Purchase Value, Current Value, XIRR.
        </p>
      </div>

      {rows && rows.length > 0 && (
        <div className="space-y-3">
          <div className="border rounded-md max-h-72 overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr className="text-left">
                  <th className="px-2 py-1.5 font-semibold">Name</th>
                  {config.bucket === "IIFL" && <th className="px-2 py-1.5 font-semibold">Owner</th>}
                  <th className="px-2 py-1.5 font-semibold text-right">Qty</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Invested</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Current</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t" data-testid={`row-preview-${i}`}>
                    <td className="px-2 py-1.5">
                      <div className="font-medium">{r.name}</div>
                      {config.bucket !== "IIFL" && r.entityName && <div className="text-muted-foreground">{r.entityName}</div>}
                    </td>
                    {config.bucket === "IIFL" && <td className="px-2 py-1.5">
                      <IiflOwnerReview index={i} sourceOwnerName={r.sourceOwnerName} ownerSelection={r.ownerSelection}
                        entities={iiflEntities}
                        onChange={(value) => setRows((previous) => previous?.map((row, rowIndex) =>
                          rowIndex === i ? { ...row, ownerSelection: value } : row) || null)} />
                    </td>}
                    <td className="px-2 py-1.5 text-right font-mono">{fmtQty(r.quantity)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtINR(r.purchaseValue)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtINR(r.currentValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button onClick={handleImport}
            disabled={importing || (config.bucket === "IIFL" && rows.some((row) => !ownerSelectionIsReviewed(row.ownerSelection, iiflEntities)))}
            className="w-full" data-testid="button-confirm-import">
            {importing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Import {rows.length} {rows.length === 1 ? config.itemLabel : config.itemLabel + "s"}
          </Button>
        </div>
      )}
    </div>
  );
}

type HoldingFormValues = {
  name: string;
  entityName: string;
  quantity: string;
  avgCost: string;
  marketPrice: string;
  purchaseValue: string;
  currentValue: string;
  irrPct: string;
  purchaseDate: string;
  notes: string;
};

const emptyHoldingForm = (): HoldingFormValues => ({
  name: "",
  entityName: "",
  quantity: "",
  avgCost: "",
  marketPrice: "",
  purchaseValue: "",
  currentValue: "",
  irrPct: "",
  purchaseDate: "",
  notes: "",
});

function HoldingForm({ config, holding, onSave }: { config: BucketConfig; holding?: EquityLineHolding; onSave: () => void }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => { const r = await fetch("/api/entities", { credentials: "include" }); return r.json(); },
  });
  const initialForm: HoldingFormValues = {
    name: holding?.name || "",
    entityName: holding?.entityName || "",
    quantity: holding?.quantity?.toString() || "",
    avgCost: holding?.avgCost?.toString() || "",
    marketPrice: holding?.marketPrice?.toString() || "",
    purchaseValue: holding?.purchaseValue?.toString() || "",
    currentValue: holding?.currentValue?.toString() || "",
    irrPct: holding?.irrPct?.toString() || "",
    purchaseDate: holding?.purchaseDate || "",
    notes: holding?.notes || "",
  };
  const [rows, setRows] = useState(() => [{ key: 0, form: initialForm }]);
  const [nextKey, setNextKey] = useState(1);
  const dateStates = rows.map(({ form }) => {
    const canonical = assetDateToIso(form.purchaseDate);
    return {
      canonical,
      invalid: !!form.purchaseDate.trim() && !canonical,
      future: isFuturePurchaseDate(form.purchaseDate),
    };
  });
  const hasInvalidDate = dateStates.some((date) => date.invalid || date.future);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const invalidIndex = dateStates.findIndex((date) => date.invalid);
    if (invalidIndex >= 0) {
      toast({ title: "Invalid purchase date", description: `Row ${invalidIndex + 1}: use DD-MM-YY.`, variant: "destructive" });
      return;
    }
    const futureIndex = dateStates.findIndex((date) => date.future);
    if (futureIndex >= 0) {
      toast({ title: "Future purchase date", description: `Row ${futureIndex + 1}: purchase date cannot be in the future.`, variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const num = (v: string) => (v ? parseFloat(v) : null);
      const holdings = rows.map(({ form }, index) => ({
        name: form.name,
        entityName: form.entityName || null,
        quantity: num(form.quantity),
        avgCost: num(form.avgCost),
        marketPrice: num(form.marketPrice),
        purchaseValue: num(form.purchaseValue),
        currentValue: num(form.currentValue),
        irrPct: num(form.irrPct),
        purchaseDate: dateStates[index].canonical,
        notes: form.notes || null,
      }));
      const url = holding ? `${config.apiBase}/${holding.id}` : config.apiBase;
      const method = holding ? "PUT" : "POST";
      const body = holding ? holdings[0] : { holdings };
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await res.json().catch(() => null);
      if (!res.ok) throw new Error(result?.message || "Save failed");
      toast({ title: holding ? "Holding updated" : `${rows.length} ${rows.length === 1 ? "holding" : "holdings"} added` });
      onSave();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const updateRow = (index: number, key: keyof HoldingFormValues, value: string) =>
    setRows((current) => current.map((row, rowIndex) =>
      rowIndex === index ? { ...row, form: { ...row.form, [key]: value } } : row));

  const duplicateRow = (index: number) => {
    setRows((current) => [...current.slice(0, index + 1), { key: nextKey, form: { ...current[index].form } }, ...current.slice(index + 1)]);
    setNextKey((key) => key + 1);
  };

  const addRow = () => {
    setRows((current) => [...current, { key: nextKey, form: emptyHoldingForm() }]);
    setNextKey((key) => key + 1);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {rows.map(({ key, form }, index) => {
        const dateState = dateStates[index];
        const testId = (base: string) => index === 0 ? base : `${base}-${index}`;
        return (
      <div key={key} className="grid grid-cols-2 gap-3 rounded-md border p-4" data-testid={`holding-form-row-${index}`}>
        {!holding && (
          <div className="col-span-2 flex items-center justify-between">
            <p className="text-sm font-semibold">Holding {index + 1}</p>
            <div className="flex gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={() => duplicateRow(index)} data-testid={`button-duplicate-holding-${index}`}>
                <Copy className="h-4 w-4 mr-1" /> Duplicate
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={rows.length === 1} onClick={() => setRows((current) => current.filter((_, rowIndex) => rowIndex !== index))} data-testid={`button-remove-holding-${index}`}>
                <Trash2 className="h-4 w-4 mr-1" /> Remove
              </Button>
            </div>
          </div>
        )}
        <div className="col-span-2">
          <Label>Name *</Label>
          <Input value={form.name} onChange={(e) => updateRow(index, "name", e.target.value)} required data-testid={testId("input-holding-name")} />
        </div>
        <div className="col-span-2">
          <Label>Entity / Owner</Label>
          <Select value={form.entityName || "__none__"} onValueChange={(v) => updateRow(index, "entityName", v === "__none__" ? "" : v)}>
            <SelectTrigger data-testid={testId("select-holding-entity")}><SelectValue placeholder="Select entity..." /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">— Unassigned —</SelectItem>
              {entities.map((e) => <SelectItem key={e.id} value={e.name}>{e.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Quantity</Label>
          <Input type="number" step="any" value={form.quantity} onChange={(e) => updateRow(index, "quantity", e.target.value)} data-testid={testId("input-holding-quantity")} />
        </div>
        <div>
          <Label>XIRR %</Label>
          <Input type="number" step="any" value={form.irrPct} onChange={(e) => updateRow(index, "irrPct", e.target.value)} data-testid={testId("input-holding-irr")} />
        </div>
        <div>
          <Label>Avg Cost (per unit)</Label>
          <Input type="number" step="any" value={form.avgCost} onChange={(e) => updateRow(index, "avgCost", e.target.value)} data-testid={testId("input-holding-avgcost")} />
        </div>
        <div>
          <Label>Market Price (per unit)</Label>
          <Input type="number" step="any" value={form.marketPrice} onChange={(e) => updateRow(index, "marketPrice", e.target.value)} data-testid={testId("input-holding-marketprice")} />
        </div>
        <div>
          <Label>Purchase Value</Label>
          <Input type="number" step="any" value={form.purchaseValue} onChange={(e) => updateRow(index, "purchaseValue", e.target.value)} data-testid={testId("input-holding-purchase")} />
        </div>
        <div>
          <Label>Current Value</Label>
          <Input type="number" step="any" value={form.currentValue} onChange={(e) => updateRow(index, "currentValue", e.target.value)} data-testid={testId("input-holding-current")} />
        </div>
        <div className="col-span-2">
          <Label>Valuation / Purchase Date</Label>
          <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.purchaseDate)} onChange={(e) => updateRow(index, "purchaseDate", e.target.value)} data-testid={testId("input-holding-date")} />
          {dateState.invalid && <p className="mt-1 text-sm text-destructive">Enter a valid date as DD-MM-YY.</p>}
          {dateState.future && <p className="mt-1 text-sm text-destructive">Purchase date cannot be in the future.</p>}
        </div>
        <div className="col-span-2">
          <Label>Notes</Label>
          <Input value={form.notes} onChange={(e) => updateRow(index, "notes", e.target.value)} data-testid={testId("input-holding-notes")} />
        </div>
      </div>
        );
      })}
      {!holding && (
        <Button type="button" variant="outline" onClick={addRow} className="w-full" data-testid="button-add-holding-row">
          <Plus className="h-4 w-4 mr-2" /> Add another holding
        </Button>
      )}
      <Button type="submit" disabled={saving || hasInvalidDate} className="w-full" data-testid="button-save-holding">
        {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        {holding ? "Update Holding" : `Save ${rows.length} ${rows.length === 1 ? "Holding" : "Holdings"}`}
      </Button>
    </form>
  );
}

type IiflHoldingRow = {
  name: string;
  targetHoldingId?: string;
  duplicateHoldingIds?: string[];
  entityName?: string | null;
  sourceOwnerName?: string | null;
  ownerSelection?: string;
  quantity?: number | null;
  avgCost?: number | null;
  marketPrice?: number | null;
  purchaseValue?: number | null;
  currentValue?: number | null;
  irrPct?: number | null;
  asOfDate?: string | null;
};

function AddIiflStatementDialog({
  open,
  onOpenChange,
  entities,
  existingHoldings,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  entities: IiflEntityOption[];
  existingHoldings: EquityLineHolding[];
  onDone: () => void;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const parseRequestRef = useRef(0);
  const [step, setStep] = useState<"upload" | "review">("upload");
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fileName, setFileName] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [asOfDate, setAsOfDate] = useState<string>("");
  const [rows, setRows] = useState<IiflHoldingRow[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [confirmedUpdates, setConfirmedUpdates] = useState(false);
  const existingReviewState = JSON.stringify(existingHoldings.map(holding =>
    [iiflStatementReviewKey(holding), holding.currentValue]));
  useEffect(() => { setConfirmedUpdates(false); }, [existingReviewState]);

  const reset = () => {
    parseRequestRef.current += 1;
    setStep("upload");
    setParsing(false);
    setSaving(false);
    setFileName("");
    setSelectedFile(null);
    setPassword("");
    setNeedsPassword(false);
    setAsOfDate("");
    setRows([]);
    setErrors([]);
    setConfirmedUpdates(false);
    if (fileRef.current) fileRef.current.value = "";
  };

  const handleClose = (v: boolean) => {
    if (!v) reset();
    onOpenChange(v);
  };

  const parseFile = async (file: File, pdfPassword?: string) => {
    const requestId = ++parseRequestRef.current;
    setSelectedFile(file);
    setFileName(file.name);
    setParsing(true);
    setErrors([]);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (pdfPassword) fd.append("password", pdfPassword);
      const res = await fetch("/api/iifl-investments/statement/parse", { method: "POST", body: fd });
      const data = await res.json();
      if (requestId !== parseRequestRef.current) return;
      if (!res.ok) {
        if (data.code === "PASSWORD_REQUIRED") {
          setNeedsPassword(true);
          setErrors([data.message || "The PDF is password-protected. Enter its password to retry."]);
          return;
        }
        throw new Error(data.message || "Could not parse statement");
      }
      setNeedsPassword(false);
      setPassword("");
      const parsed: IiflHoldingRow[] = (data.holdings || []).map((row: IiflHoldingRow) => ({
        ...row,
        sourceOwnerName: row.sourceOwnerName || row.entityName || null,
        entityName: null,
        ownerSelection: UNRESOLVED_IIFL_OWNER,
      }));
      if (parsed.length === 0 && (!data.errors || data.errors.length === 0)) {
        setErrors(["No holdings found in the statement — please check the file or add positions manually."]);
      } else {
        if (data.errors?.length) setErrors(data.errors);
        setRows(parsed);
        if (data.asOfDate) setAsOfDate(data.asOfDate);
        if (parsed.length > 0) setStep("review");
      }
    } catch (err: any) {
      if (requestId !== parseRequestRef.current) return;
      setErrors([err.message || "Failed to parse statement"]);
      toast({ title: "Parse failed", description: err.message, variant: "destructive" });
    } finally {
      if (requestId === parseRequestRef.current) setParsing(false);
    }
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    parseRequestRef.current += 1;
    setStep("upload");
    setRows([]);
    setAsOfDate("");
    setPassword("");
    setNeedsPassword(false);
    setErrors([]);
    setSelectedFile(file);
    setFileName(file.name);
    void parseFile(file);
  };

  const updateRow = (i: number, field: keyof IiflHoldingRow, value: string) => {
    setConfirmedUpdates(false);
    setRows((prev) => {
      const next = [...prev];
      const num = ["quantity", "avgCost", "marketPrice", "purchaseValue", "currentValue", "irrPct"] as const;
      if ((num as readonly string[]).includes(field)) {
        const n = parseFloat(value);
        (next[i] as any)[field] = isFinite(n) ? n : null;
      } else {
        (next[i] as any)[field] = value || null;
      }
      return next;
    });
  };

  const removeRow = (i: number) => setRows((prev) => prev.filter((_, idx) => idx !== i));

  const selectStatementOwner = (index: number, ownerSelection: string) => {
    const entityName = ownerSelection === UNASSIGNED_IIFL_OWNER ? null
      : entities.find(entity => entity.id === ownerSelection)?.name ?? null;
    setConfirmedUpdates(false);
    setRows(previous => previous.map((row, i) => {
      if (i !== index) return row;
      const reviewed = { ...row, ownerSelection, entityName,
        targetHoldingId: suggestIiflStatementTarget(existingHoldings, row.name, entityName) };
      return { ...reviewed, duplicateHoldingIds: reviewed.targetHoldingId
        ? duplicateCandidates(reviewed).map(holding => holding.id) : [] };
    }));
  };
  const duplicateCandidates = (row: IiflHoldingRow) => existingHoldings.filter(holding =>
    holding.id !== row.targetHoldingId && holding.source === "IIFL Statement" &&
    iiflStatementOwnerKey(holding.entityName) === iiflStatementOwnerKey(row.entityName) &&
    iiflStatementNameKey(holding.name) === iiflStatementNameKey(row.name) &&
    Math.abs((holding.currentValue ?? 0) - (row.currentValue ?? 0)) <= 1);

  const handleSave = async () => {
    if (rows.length === 0) return;
    if (rows.some((row) => !ownerSelectionIsReviewed(row.ownerSelection, entities))) return;
    if (!confirmedUpdates || rows.some(row => !row.targetHoldingId)) return;
    if (rows.some(row => !(isIiflBrokerCash(row.name) && row.targetHoldingId === IIFL_BROKER_CASH_TARGET) &&
        !existingHoldings.some(holding => holding.id === row.targetHoldingId) ||
        (row.duplicateHoldingIds ?? []).some(id => !existingHoldings.some(holding => holding.id === id)))) {
      setConfirmedUpdates(false);
      toast({ title: "Investments changed", description: "Review the latest existing investments before saving.", variant: "destructive" });
      return;
    }
    const defaultIso = asOfDate ? assetDateToIso(asOfDate) : null;
    if (asOfDate && (!defaultIso || defaultIso > todayIsoInIst())) {
      toast({ title: "Invalid statement date", description: "Use DD-MM-YY and do not enter a future date.", variant: "destructive" });
      return;
    }
    const payload = rows.map((row) => {
      const { sourceOwnerName: _sourceOwnerName, ownerSelection, ...holding } = row;
      const rawDate = row.asOfDate || asOfDate || "";
      return {
        ...holding,
        entityName: ownerSelection === UNASSIGNED_IIFL_OWNER
          ? null
          : entities.find((entity) => entity.id === ownerSelection)?.name || null,
        asOfDate: rawDate ? assetDateToIso(rawDate) : null,
        reviewKey: row.targetHoldingId === IIFL_BROKER_CASH_TARGET
          ? IIFL_NEW_CASH_REVIEW_KEY
          : iiflStatementReviewKey(existingHoldings.find(existing => existing.id === row.targetHoldingId)!),
        duplicates: (row.duplicateHoldingIds ?? []).map(id => ({
          holdingId: id, reviewKey: iiflStatementReviewKey(existingHoldings.find(existing => existing.id === id)!),
        })),
      };
    });
    if (payload.some((row, index) => (rows[index].asOfDate || asOfDate) && (!row.asOfDate || row.asOfDate > todayIsoInIst()))) {
      toast({ title: "Invalid holding date", description: "Every As Of date must use DD-MM-YY and cannot be in the future.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/iifl-investments/statement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ holdings: payload, confirmValueUpdate: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Save failed");
      toast({ title: `Saved ${data.updated} value update${data.updated === 1 ? "" : "s"}`,
        description: `${data.archived} duplicate upload row${data.archived === 1 ? "" : "s"} archived.${data.cashBalancesRecorded ? ` ${data.cashBalancesRecorded} broker cash balance recorded.` : ""} No investments or contributions added.` });
      reset();
      onDone();
    } catch (err: any) {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Update values from IIFL Statement</DialogTitle>
          <DialogDescription>
            Upload a current IIFL / 360 ONE account statement to refresh existing investments. Select each original investment below. Cost, quantity basis, purchase date and capital history are preserved. For older reports, use Historical statements.
          </DialogDescription>
        </DialogHeader>

        {step === "upload" && (
          <div className="space-y-4">
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              onChange={handleFile}
              className="hidden"
              data-testid="input-statement-file"
            />
            <div
              className="border-2 border-dashed border-border rounded-lg p-10 text-center cursor-pointer hover:border-primary/60 transition-colors"
              onClick={() => fileRef.current?.click()}
              data-testid="dropzone-statement"
            >
              {parsing ? (
                <div className="flex flex-col items-center gap-3">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                  <p className="text-sm text-muted-foreground">AI is reading your statement…</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  <Upload className="h-8 w-8 text-muted-foreground/50" />
                  <div>
                    <p className="font-medium">{fileName || "Drop your IIFL statement here"}</p>
                    <p className="text-sm text-muted-foreground mt-1">PDF or screenshot (PNG / JPG / WebP)</p>
                  </div>
                </div>
              )}
            </div>
            {errors.length > 0 && (
              <div className="space-y-1">
                {errors.map((e, i) => (
                  <p key={i} className="text-sm text-destructive" data-testid={`error-parse-${i}`}>{e}</p>
                ))}
              </div>
            )}
            {needsPassword && selectedFile && (
              <div className="space-y-2 rounded-md border p-3">
                <p className="text-sm text-muted-foreground">
                  We tried the saved tenant PANs first. Enter the PDF password to retry this same file.
                </p>
                <label htmlFor="iifl-statement-password" className="text-sm font-medium">PAN/PDF password</label>
                <input
                  id="iifl-statement-password"
                  type="password"
                  autoComplete="off"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="w-full max-w-sm border rounded px-3 py-2 text-sm bg-background"
                  data-testid="input-iifl-statement-password"
                />
                <Button
                  onClick={() => { if (selectedFile) void parseFile(selectedFile, password); }}
                  disabled={parsing || !password}
                  data-testid="button-retry-iifl-statement-password"
                >
                  Retry same file
                </Button>
              </div>
            )}
          </div>
        )}

        {step === "review" && (
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-3 space-y-3">
              <p className="text-sm font-medium">Update existing investments — no new investments will be created</p>
              <p className="text-xs text-muted-foreground">
                Choose the owner in each statement row, then check its proposed original investment here.
                Only current values are updated. Existing cost, quantity basis, purchase date and cash flows stay unchanged.
                Investments absent from this statement stay unchanged.
                Broker cash is separate from investments and bank accounts; negative broker balances are retained as shown.
              </p>
              {rows.map((row, index) => {
                const cash = isIiflBrokerCash(row.name);
                const choices = existingHoldings.filter(holding =>
                  iiflStatementOwnerKey(holding.entityName) === iiflStatementOwnerKey(row.entityName) &&
                  isIiflBrokerCash(holding.name) === cash);
                const selected = choices.find(holding => holding.id === row.targetHoldingId);
                return (
                  <div key={index} className="rounded border bg-background p-3 space-y-2">
                    <p className="text-sm font-medium">{index + 1}. {row.name}</p>
                    <IiflOwnerReview index={index} sourceOwnerName={row.sourceOwnerName}
                      ownerSelection={row.ownerSelection} entities={entities}
                      onChange={value => selectStatementOwner(index, value)} />
                    <label className="block text-xs" htmlFor={`iifl-update-target-${index}`}>{cash ? "Cash balance to update" : "Existing investment to update"}</label>
                    <select id={`iifl-update-target-${index}`} className="w-full rounded border bg-background p-2 text-sm"
                      value={row.targetHoldingId || ""}
                      disabled={!ownerSelectionIsReviewed(row.ownerSelection, entities) || saving}
                      onChange={event => {
                        const targetHoldingId = event.target.value;
                        setConfirmedUpdates(false);
                        setRows(previous => previous.map((item, i) => i === index
                          ? { ...item, targetHoldingId, duplicateHoldingIds: targetHoldingId
                            ? duplicateCandidates({ ...item, targetHoldingId }).map(holding => holding.id) : [] } : item));
                      }}>
                      <option value="">{cash ? "Choose Cash — broker balance" : "Choose an existing investment — unmatched rows are not added"}</option>
                      {cash && choices.length === 0 && <option value={IIFL_BROKER_CASH_TARGET}>
                        Cash — IIFL broker balance (not an investment)
                      </option>}
                      {choices.map(holding => <option key={holding.id} value={holding.id}>
                        {holding.name} · {holding.source || "Existing record"} · {fmtINR(holding.currentValue || 0)}
                      </option>)}
                    </select>
                    {cash && row.targetHoldingId === IIFL_BROKER_CASH_TARGET && <p className="text-xs">
                      Record {fmtINR(row.currentValue ?? 0)} as this owner's dated broker cash balance.
                      No bank account, investment, purchase or contribution is created.
                    </p>}
                    {selected && <p className="text-xs">
                      Current value: {fmtINR(selected.currentValue || 0)} → {fmtINR(row.currentValue || 0)}.
                      Original cost retained: {fmtINR(selected.purchaseValue || 0)}.
                    </p>}
                    {row.targetHoldingId && duplicateCandidates(row).map(duplicate => (
                      <label key={duplicate.id} className="flex gap-2 items-start text-xs">
                        <input type="checkbox" disabled={saving}
                          checked={(row.duplicateHoldingIds ?? []).includes(duplicate.id)}
                          onChange={event => {
                            const checked = event.target.checked;
                            setConfirmedUpdates(false);
                            setRows(previous => previous.map((item, i) => i === index ? {
                              ...item, duplicateHoldingIds: checked
                                ? [...(item.duplicateHoldingIds ?? []), duplicate.id]
                                : (item.duplicateHoldingIds ?? []).filter(id => id !== duplicate.id),
                            } : item));
                          }} />
                        Archive duplicate upload: {duplicate.name} · {fmtINR(duplicate.currentValue || 0)}.
                        Its record and audit history will be retained, but it will no longer count in current totals.
                      </label>
                    ))}
                  </div>
                );
              })}
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={confirmedUpdates} disabled={saving}
                  onChange={event => setConfirmedUpdates(event.target.checked)} />
                I confirm the selected original investments, reviewed cash balances, and any checked duplicate uploads.
              </label>
            </div>
            {errors.length > 0 && (
              <div className="space-y-1">
                {errors.map((e, i) => (
                  <p key={i} className="text-xs text-amber-600" data-testid={`warn-parse-${i}`}>{e}</p>
                ))}
              </div>
            )}
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-2">
                <label className="text-sm font-medium">Statement Date</label>
                <input
                  type="text"
                  placeholder="DD-MM-YY"
                  value={assetDateInputValue(asOfDate)}
                  onChange={(e) => setAsOfDate(e.target.value)}
                  className="border rounded px-2 py-1 text-sm bg-background"
                  data-testid="input-statement-date"
                />
              </div>
              <p className="text-sm text-muted-foreground">{rows.length} holding{rows.length !== 1 ? "s" : ""} extracted — review and edit before saving.</p>
            </div>
            <div className="border rounded-md overflow-auto max-h-[50vh]">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 sticky top-0">
                  <tr className="text-left">
                    <th className="px-2 py-2 font-semibold min-w-[160px]">Security</th>
                    <th className="px-2 py-2 font-semibold min-w-[180px]">Owner</th>
                    <th className="px-2 py-2 font-semibold text-right">Qty</th>
                    <th className="px-2 py-2 font-semibold text-right">Avg Cost</th>
                    <th className="px-2 py-2 font-semibold text-right">Mkt Price</th>
                    <th className="px-2 py-2 font-semibold text-right">Invested</th>
                    <th className="px-2 py-2 font-semibold text-right">Current</th>
                    <th className="px-2 py-2 font-semibold text-right">XIRR %</th>
                    <th className="px-2 py-2 font-semibold text-right">As Of</th>
                    <th className="px-1 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-t hover:bg-muted/20" data-testid={`row-holding-${i}`}>
                      <td className="px-2 py-1.5">
                        <input
                          value={r.name}
                          onChange={(e) => updateRow(i, "name", e.target.value)}
                          className="w-full border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-primary rounded px-1 font-medium"
                          data-testid={`input-name-${i}`}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <span>{entities.find(entity => entity.id === r.ownerSelection)?.name ||
                          (r.ownerSelection === UNASSIGNED_IIFL_OWNER ? "Reviewed unassigned" : "Choose owner above")}</span>
                      </td>
                      {(["quantity", "avgCost", "marketPrice", "purchaseValue", "currentValue", "irrPct"] as const).map((field) => (
                        <td key={field} className="px-2 py-1.5 text-right">
                          <input
                            type="number"
                            readOnly={field !== "currentValue"}
                            title={field !== "currentValue" ? "Statement reference only. Original investment fields are preserved." : "New current value"}
                            step="any"
                            value={r[field] ?? ""}
                            onChange={(e) => updateRow(i, field, e.target.value)}
                            className="w-20 text-right border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-primary rounded px-1 font-mono"
                            data-testid={`input-${field}-${i}`}
                          />
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="text"
                          placeholder="DD-MM-YY"
                          value={assetDateInputValue(r.asOfDate || asOfDate || "")}
                          onChange={(e) => updateRow(i, "asOfDate", e.target.value)}
                          className="border-0 bg-transparent focus:outline-none focus:ring-1 focus:ring-primary rounded text-xs"
                          data-testid={`input-date-${i}`}
                        />
                      </td>
                      <td className="px-1 py-1.5 text-right">
                        <button
                          onClick={() => removeRow(i)}
                          className="text-destructive hover:text-destructive/80 p-1"
                          title="Remove"
                          data-testid={`button-remove-${i}`}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex gap-2 justify-between">
              <Button variant="outline" onClick={() => { reset(); }} data-testid="button-back-upload">
                ← Re-upload
              </Button>
              <Button onClick={handleSave}
                disabled={saving || !confirmedUpdates || rows.length === 0 ||
                  rows.some(row => !row.targetHoldingId || !ownerSelectionIsReviewed(row.ownerSelection, entities))}
                data-testid="button-confirm-statement">
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Save {rows.length} Value Update{rows.length !== 1 ? "s" : ""}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function PromoterInvestments() {
  return (
    <EquityHoldingsPage
      config={{
        bucket: "PROMOTER",
        title: "Promoter Investments",
        subtitle: "Promoter and founder shareholdings in listed companies",
        apiBase: "/api/promoter-investments",
        queryKey: "/api/promoter-investments",
        icon: Briefcase,
        itemLabel: "holding",
      }}
    />
  );
}

export function IIFL() {
  return (
    <EquityHoldingsPage
      config={{
        bucket: "IIFL",
        title: "IIFL",
        subtitle: "IIFL / 360 ONE managed investments and holdings",
        apiBase: "/api/iifl-investments",
        queryKey: "/api/iifl-investments",
        icon: Building2,
        itemLabel: "holding",
      }}
    />
  );
}

export function BankCash() {
  return (
    <EquityHoldingsPage
      config={{
        bucket: "CASH",
        title: "Bank Cash",
        subtitle: "Bank account balances and cash equivalents",
        apiBase: "/api/bank-cash",
        queryKey: "/api/bank-cash",
        icon: Wallet,
        itemLabel: "account",
      }}
    />
  );
}

export function ShortTermFunds() {
  return (
    <EquityHoldingsPage
      config={{
        bucket: "STF",
        title: "Short Term Funds",
        subtitle: "Liquid, overnight and short duration fund parking",
        apiBase: "/api/short-term-funds",
        queryKey: "/api/short-term-funds",
        icon: Clock,
        itemLabel: "fund",
        sectionLabel: "Liquid Funds",
      }}
    />
  );
}
