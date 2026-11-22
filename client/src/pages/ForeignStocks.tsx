import { useEntityFilter, resolveEntitySelection } from "@/contexts/EntityFilterContext";
import { dbsExchangePeer } from "@shared/dbs-exchange-review";
import { submitWithDiscrepancyReview } from "@/lib/report-discrepancy-submit";
import { useState, useRef, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "@/lib/api";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { ValuationCoverageNotice, summarizeValuations } from "@/components/ValuationStatus";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Plus, Globe, ArrowRight, ArrowLeftRight, TrendingUp, Upload, FileSpreadsheet, CheckCircle, Users, LayoutGrid, List } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { formatAssetDate } from "@shared/asset-date";
import { isLrsCouponInstrument } from "@shared/lrs-entry";
import { lrsCouponTermsCaption, LRS_RECORDED_RETURN_COVERAGE } from "@shared/lrs-coupon-coverage";
import { dbsStatementReportingTotalsMatch } from "@shared/dbs-statement-totals";
import { DbsStatementVault } from "@/components/DbsStatementVault";
import { LrsEntryDialog } from "@/components/LrsEntryDialog";
import { LrsRecordHistoryDialog } from "@/components/LrsRecordHistoryDialog";
import { LrsStatementHistory } from "@/components/LrsStatementHistory";
import { LrsHistoryWorkspace } from "@/components/LrsHistoryWorkspace";
import { LrsDiagnosticsPanel, type LrsDiagnostics, type LrsHeadlineDiagnostics } from "@/components/LrsDiagnosticsPanel";
import { ActionsMenu } from "@/components/ActionsMenu";
import { lrsApi, LRS_INVESTMENT_TYPES, LRS_TYPE_GROUPS } from "@/lib/lrs-api";
import { isLrsCashBalanceType, LRS_CASH_XIRR_REASON, toLrsDisplayInvestmentType } from "@shared/lrs-entry";

// Retry only temporary read failures. Authentication and validation failures
// need user action, not another burst of expensive LRS requests.
const retryLrsRead = (failures: number, error: Error) =>
  failures < 2 && (() => {
    const status = "status" in error ? Number(error.status) : Number(/^(\d{3}):/.exec(error.message)?.[1]);
    return !Number.isFinite(status) || status === 429 || status >= 500;
  })();
const lrsReadDelay = (attempt: number) => Math.min(1000 * attempt, 2000);

export default function ForeignStocks() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmHoldingId, setConfirmHoldingId] = useState<string | null>(null);
  const [showWealthImport, setShowWealthImport] = useState(false);
  const [wealthStep, setWealthStep] = useState<"upload" | "preview" | "done">("upload");
  const [wealthParsed, setWealthParsed] = useState<any>(null);
  const [wealthParseSessionId, setWealthParseSessionId] = useState<string | null>(null);
  const [wealthSelected, setWealthSelected] = useState<Set<string>>(new Set());
  const [wealthEntitySelections, setWealthEntitySelections] = useState<Record<string, string>>({});
  const [wealthTransactionSelections, setWealthTransactionSelections] = useState<Set<string>>(new Set());
  const [wealthSettlementClarifications, setWealthSettlementClarifications] = useState<Record<string, { outcome?: string; movement?: string; note: string }>>({});
  const [wealthUnavailableAcknowledgments, setWealthUnavailableAcknowledgments] = useState<Set<string>>(new Set());
  const [wealthReconciliationChecked, setWealthReconciliationChecked] = useState(false);
  const [wealthReconciliationReceipt, setWealthReconciliationReceipt] = useState<string | null>(null);
  const [wealthReconciliationFingerprint, setWealthReconciliationFingerprint] = useState<string | null>(null);
  const [wealthUploading, setWealthUploading] = useState(false);
  const [wealthConfirming, setWealthConfirming] = useState(false);
  const [wealthResult, setWealthResult] = useState<any[]>([]);
  const [wealthRetryFile, setWealthRetryFile] = useState<File | null>(null);
  const [wealthUploadLimitError, setWealthUploadLimitError] = useState<string | null>(null);
  const [wealthUploadErrorCode, setWealthUploadErrorCode] = useState<string | null>(null);
  const wealthFileRef = useRef<HTMLInputElement>(null);
  const wealthUploadInFlight = useRef(false);
  const wealthReconciliationRevision = useRef(0);

  function invalidateWealthReconciliation() {
    wealthReconciliationRevision.current += 1;
    setWealthReconciliationChecked(false);
    setWealthReconciliationReceipt(null);
    setWealthReconciliationFingerprint(null);
  }

  const [newPortfolio, setNewPortfolio] = useState({
    name: "",
    manager: "",
    description: "",
    market: "US",
    currency: "USD",
    entityId: "",
  });

  const { data: allPortfolios, isLoading, isError: portfoliosError, refetch: refetchPortfolios } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
    retry: retryLrsRead,
    retryDelay: lrsReadDelay,
  });
  const globalEntityFilter = useEntityFilter();

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const foreignPortfolios = (allPortfolios || []).filter((p: any) =>
    p.type === "FOREIGN_STOCKS" && (globalEntityFilter.matchesId(p.entityId) || globalEntityFilter.matchesName(p.entityName)));

  // ── List view state ──────────────────────────────────────────────
  // Page-local scope filter (same options as the master sidebar filter):
  // "all" | "group:<id>" | "entity:<id>". Defaults to viewing the whole.
  const [localScope, setLocalScope] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"list" | "cards">("list");
  const [entryDialog, setEntryDialog] = useState<{ open: boolean; entry?: any }>({ open: false });
  const [advisorDialog, setAdvisorDialog] = useState(false);
  const [advisorDraft, setAdvisorDraft] = useState("");
  const [advisorToDelete, setAdvisorToDelete] = useState<any>(null);
  const [advisorFilter, setAdvisorFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [historyHolding, setHistoryHolding] = useState<any>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [transactionPickerOpen, setTransactionPickerOpen] = useState(false);
  const [transactionHoldingId, setTransactionHoldingId] = useState("");
  const [setupDrafts, setSetupDrafts] = useState<Record<string, { advisorId: string; investmentType: string }>>({});

  const { data: fg } = useQuery<{ groups: any[]; members: any[] }>({
    queryKey: ["/api/family-groups"],
    queryFn: async () => {
      const r = await fetch("/api/family-groups", { credentials: "include" });
      if (!r.ok) return { groups: [], members: [] };
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
  });
  const fgGroups = useMemo(() => (fg?.groups || []).slice().sort((a: any, b: any) => a.displayOrder - b.displayOrder), [fg]);

  const { data: lrsHoldings, isLoading: holdingsLoading, isError: holdingsError, refetch: refetchHoldings } = useQuery({
    queryKey: ["lrs-holdings"],
    queryFn: async () => {
      const r = await fetch("/api/portfolios/lrs-holdings", { credentials: "include" });
      if (!r.ok) throw Object.assign(new Error("Failed to load LRS holdings"), { status: r.status });
      return r.json();
    },
    staleTime: 60000,
    retry: retryLrsRead,
    retryDelay: lrsReadDelay,
  });
  // Accept both the existing array response and the provenance-enriched
  // `{ holdings, valuationCoverage }` response during backend rollout.
  const lrsRows: any[] = Array.isArray(lrsHoldings) ? lrsHoldings : (lrsHoldings as any)?.holdings || [];
  const lrsPayloadCoverage = (lrsHoldings as any)?.valuationCoverage || (lrsHoldings as any)?.coverage;
  const { data: lrsAdvisors = [], isLoading: advisorsLoading, isError: advisorsError } = useQuery({ queryKey: ["lrs-advisors"], queryFn: lrsApi.advisors });
  const advisorMutation = useMutation({
    mutationFn: (payload: { action: "add" | "rename" | "delete"; id?: string; name?: string }) =>
      payload.action === "add" ? lrsApi.addAdvisor(payload.name!) : payload.action === "rename" ? lrsApi.renameAdvisor(payload.id!, payload.name!) : lrsApi.deleteAdvisor(payload.id!),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["lrs-advisors"] }); queryClient.invalidateQueries({ queryKey: ["lrs-holdings"] }); queryClient.invalidateQueries({ queryKey: ["family"] }); queryClient.invalidateQueries({ queryKey: ["family-groups"] }); setAdvisorDraft(""); setAdvisorToDelete(null); toast({ title: "Advisor list updated" }); },
    onError: (e: any) => toast({ title: "Could not update advisor", description: e.message, variant: "destructive" }),
  });

  const localFilter = useMemo(
    () => resolveEntitySelection(localScope, entities || [], fgGroups, fg?.members || []),
    [localScope, entities, fgGroups, fg],
  );
  const aggregateEntityIds = useMemo(() => (entities || [])
    .filter((entity: any) =>
      (globalEntityFilter.matchesId(entity.id) || globalEntityFilter.matchesName(entity.name)) &&
      (localFilter.matchesId(entity.id) || localFilter.matchesName(entity.name)))
    .map((entity: any) => entity.id)
    .sort(), [entities, globalEntityFilter, localFilter]);
  const aggregateQueryString = useMemo(() => {
    const params = new URLSearchParams();
    const entityScopeApplied = globalEntityFilter.entityIds !== null || localFilter.entityIds !== null;
    if (entityScopeApplied) {
      // Presence means "apply entity scope"; an empty value deliberately
      // selects none rather than accidentally broadening to the whole family.
      params.set("entityIds", aggregateEntityIds.join(","));
      const includesUnassigned =
        (globalEntityFilter.entityIds === null || globalEntityFilter.includeUnassigned) &&
        (localFilter.entityIds === null || localFilter.includeUnassigned);
      if (includesUnassigned) params.set("includeUnassigned", "true");
    }
    if (advisorFilter !== "all") params.set("advisorId", advisorFilter);
    if (typeFilter !== "all") params.set("investmentType", typeFilter);
    return params.toString();
  }, [aggregateEntityIds, advisorFilter, typeFilter, globalEntityFilter, localFilter]);
  const { data: aggregateXirr, isLoading: aggregateXirrLoading, isFetching: aggregateXirrFetching, error: aggregateXirrError, refetch: refetchAggregateXirr } = useQuery<{
    rateUnit: "percentage-points";
    currency: "INR";
    headline: { status: "calculated" | "unavailable"; value: number | null; reason: string | null };
    categories: Record<string, { status: "calculated" | "unavailable"; value: number | null; reason: string | null }>;
    diagnostics?: LrsDiagnostics;
  }>({
    queryKey: ["lrs-aggregate-xirr", aggregateQueryString],
    enabled: lrsHoldings !== undefined,
    queryFn: async () => {
      const response = await fetch(`/api/lrs/aggregate-xirr${aggregateQueryString ? `?${aggregateQueryString}` : ""}`, {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to load aggregate LRS XIRR");
      return response.json();
    },
    staleTime: 60_000,
    retry: false,
  });
  const {
    data: lrsHeadline,
    isLoading: lrsHeadlineQueryLoading,
    isFetching: lrsHeadlineFetching,
    error: lrsHeadlineQueryError,
    refetch: refetchLrsHeadline,
  } = useQuery<LrsHeadlineDiagnostics>({
    queryKey: ["lrs-headline", aggregateQueryString],
    // The register loads first. Returns and summary reuse its server-side read
    // without blocking the table or starting an initial unscoped summary.
    enabled: lrsHoldings !== undefined,
    queryFn: async () => {
      const response = await fetch(`/api/lrs/headline${aggregateQueryString ? `?${aggregateQueryString}` : ""}`, {
        credentials: "include",
      });
      if (!response.ok) throw Object.assign(new Error("Failed to load the authoritative LRS headline"), { status: response.status });
      return response.json();
    },
    staleTime: 60_000,
    retry: retryLrsRead,
    retryDelay: lrsReadDelay,
  });
  const lrsHeadlineLoading = holdingsLoading || lrsHeadlineQueryLoading;
  const lrsHeadlineError = lrsHeadlineQueryError ||
    (holdingsError && lrsHoldings === undefined ? new Error("LRS holdings could not be loaded.") : null);
  const diagnosticReviewLineages = useMemo(() => (aggregateXirr?.diagnostics?.lineages || []).filter(lineage =>
    (lineage.reviewFlags || []).length > 0 || (lineage.warnings || []).length > 0
  ), [aggregateXirr]);
  const unavailableDiagnosticCount = useMemo(() => (aggregateXirr?.diagnostics?.lineages || [])
    .filter(lineage => lineage.status === "unavailable").length, [aggregateXirr]);

  const scopedHoldings = useMemo(() => {
    return lrsRows
      .map((h: any) => ({
        ...h,
        investmentType: toLrsDisplayInvestmentType(h.investmentType, h.name || h.companyName),
      }))
      .filter((h: any) =>
        // Master sidebar filter still applies, then the page-local scope on top.
        (globalEntityFilter.matchesId(h.entityId) || globalEntityFilter.matchesName(h.entityName)) &&
        (localFilter.matchesId(h.entityId) || localFilter.matchesName(h.entityName)));
  }, [lrsRows, globalEntityFilter, localFilter]);
  const filteredHoldings = useMemo(() => scopedHoldings.filter((h: any) =>
    (advisorFilter === "all" || (advisorFilter === "unassigned" ? !h.advisorId : h.advisorId === advisorFilter)) &&
    (typeFilter === "all" || h.investmentType === typeFilter)), [scopedHoldings, advisorFilter, typeFilter]);
  const lrsValuationCoverage = useMemo(
    () => Array.isArray(lrsHoldings)
      ? summarizeValuations(filteredHoldings)
      : lrsPayloadCoverage || summarizeValuations(filteredHoldings),
    [lrsHoldings, filteredHoldings, lrsPayloadCoverage],
  );
  const { data: categoryXirr, isLoading: categoryXirrLoading, error: categoryXirrError } = useQuery<{
    overall?: {
      status: "calculated" | "unavailable"; value: number | null; reason: string | null;
      includedHoldingCount: number; excludedElnCount: number;
      exclusions: Array<{ holdingId: string; name: string | null; reason: string | null }>;
    };
    holdingReturns: Record<string, { status: "calculated" | "unavailable"; value: number | null; reason: string | null; valuationDate: string | null; includedFlowCount: number }>;
    categories: Record<string, {
      status: "calculated" | "unavailable"; value: number | null; reason: string | null;
      notApplicable?: boolean;
    }>;
  }>({
    // Refresh after the authoritative list changes as well as after filter changes.
     queryKey: ["lrs-category-xirr", aggregateQueryString, lrsRows],
    queryFn: async () => {
      const response = await fetch(`/api/lrs/category-xirr${aggregateQueryString ? `?${aggregateQueryString}` : ""}`, {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Could not load asset-class XIRRs. Please refresh to retry.");
      return response.json();
    },
    enabled: lrsHoldings !== undefined,
    staleTime: 60_000,
    retry: false,
  });
  const nativeTotals = useMemo(() => filteredHoldings.reduce((out: Record<string, number>, h: any) => {
    const currency = h.currency || "INR";
    out[currency] = (out[currency] || 0) + Number(h.currentValue || 0);
    return out;
  }, {}), [filteredHoldings]);

  // Chevron view: map filtered holdings to the shared ChevronHoldingsTable rows.
  const chevronRows = useMemo<ChevronRow[]>(() => {
    return (filteredHoldings || []).map((h: any) => {
      const currency = h.investmentCurrency || h.currency || "INR";
      const storedCurrency = String(h.currency || "").trim().toUpperCase();
      const storedValuesAreNative = storedCurrency === String(currency).trim().toUpperCase();
      const rateToInr = Number(h.fxRateToInr);
      const validRate = Number.isFinite(rateToInr) && rateToInr > 0;
      const nativeCurrentValue = h.nativeCurrentValue ?? (storedValuesAreNative ? h.currentValue : null);
      const nativeMarketPrice = h.nativeMarketPrice ?? (storedValuesAreNative ? h.marketPrice : null);
      const nativePurchaseValue = h.nativePurchaseValue ?? (storedValuesAreNative ? h.purchaseValue ?? null : null);
      const nativeAvgCost = h.nativeAvgCost ?? (storedValuesAreNative ? h.avgCost ?? null : null);
      const purchaseValueInr = h.purchaseValueInr ?? (validRate && nativePurchaseValue != null ? Number(nativePurchaseValue) * rateToInr : null);
      const currentValueInr = h.currentValueInr ?? (validRate && nativeCurrentValue != null ? Number(nativeCurrentValue) * rateToInr : null);
      const nativeGainValue = h.nativeGainValue ?? (nativeCurrentValue != null && nativePurchaseValue != null
        ? Number(nativeCurrentValue) - Number(nativePurchaseValue)
        : null);
      const evidence = h.calculatedXirr ?? h.xirrEvidence;
      const inrReturn = categoryXirr?.holdingReturns?.[h.id];
      const reportedXirr = h.statementReportedXirr ?? h.statedXirr;
      return ({
      id: h.id,
      name: h.name || h.companyName,
      priceChart: h.investmentType === "ORDINARY SHARES"
        ? { ticker: typeof h.priceChartTicker === "string" ? h.priceChartTicker : null }
        : undefined,
      nameCaption: isLrsCouponInstrument(h.investmentType) ? [
        lrsCouponTermsCaption(h),
        inrReturn?.status === "calculated"
          ? `${evidence?.couponFlows?.filter((p: any) => p.treatment === "included").length ?? evidence?.couponPayments?.filter((p: any) => !p.afterValuation).length ?? 0} recorded coupons included · XIRR in INR`
          : "XIRR (INR) unavailable — review history / dated FX",
      ].join(" · ") : null,
      subLabel: h.entityName ?? null,
      groupId: `lrs-type:${h.investmentType || "Unassigned"}`,
      groupLabel: h.investmentType || "Unassigned",
      irr: inrReturn?.status === "calculated" ? inrReturn.value : null,
      quantity: h.quantity ?? null,
      avgCost: nativeAvgCost,
      avgCostInr: h.avgCostInr ?? (validRate && nativeAvgCost != null ? Number(nativeAvgCost) * rateToInr : null),
      marketPrice: nativeMarketPrice,
      marketPriceInr: validRate && nativeMarketPrice != null ? Number(nativeMarketPrice) * rateToInr : null,
      valuation: h.valuation ?? null,
      valuationSource: h.isManualEntry ? "manual" : h.livePriced ? "market-close" : "statement",
      priceDate: h.valuation?.asOfDate ?? h.valuationDate ?? h.asOfDate ?? null,
      purchaseDate: h.purchaseDate ?? null,
      purchaseValue: nativePurchaseValue,
      purchaseValueInr,
      currentValue: nativeCurrentValue,
      currentValueInr,
       currentValueNote: h.nativeValueReviewReason ?? null,
      gainValue: nativeGainValue,
      gainValueInr: h.gainValueInr ?? (currentValueInr != null && purchaseValueInr != null ? currentValueInr - purchaseValueInr : null),
      gainPct: h.gainPct ?? (
        nativePurchaseValue != null && Number(nativePurchaseValue) > 0 && nativeCurrentValue != null
          ? ((Number(nativeCurrentValue) - Number(nativePurchaseValue)) / Number(nativePurchaseValue)) * 100
          : null
      ),
      performance: {
        rateUnit: "percentage-points" as const,
        reportedXirr: null,
        calculatedXirr: inrReturn?.status === "calculated" ? inrReturn.value : null,
        calculationStatus: inrReturn?.status === "calculated" ? "ok" as const : "unavailable" as const,
        unavailableReason: isLrsCashBalanceType(h.investmentType) ? LRS_CASH_XIRR_REASON : categoryXirrError?.message || inrReturn?.reason || "Calculating INR cash flows; complete dated history and FX are required.",
        asOfDate: inrReturn?.valuationDate ?? null,
        includedFlowCount: inrReturn?.includedFlowCount,
      },
      currency,
      entityName: h.entityName ?? null,
      isin: h.isin ?? h.rawRowJson?.ISIN ?? null,
      folio: h.accountId ?? null,
      folioEditable: true,
      provenance: h.isManualEntry ? "Manual register entry" : "Imported statement",
      editDisabledReason: h.isManualEntry ? "Use “Edit investment details” to update this manual register entry." : null,
      menuActions: [
        { label: h.isManualEntry ? "Edit investment details" : "Edit metadata", onClick: () => setEntryDialog({ open: true, entry: h }) },
        { label: isLrsCouponInstrument(h.investmentType) ? "Purchase / sale / coupon history" : "Purchase / sale / dividend history", onClick: () => setHistoryHolding(h) },
        { label: "Remove from current values", destructive: true, onClick: () => setConfirmHoldingId(h.id) },
      ],
      extraFields: {
        ...(h.rawRowJson && typeof h.rawRowJson === "object" ? h.rawRowJson : {}),
        Advisor: h.advisorName || "Unassigned",
        "XIRR reporting currency": "INR — each cash flow converted at its dated exchange rate",
        "Statement-reported return (original currency; not comparable to INR XIRR)": reportedXirr == null ? "Not provided" : `${reportedXirr}% — currency basis not independently verified`,
        "Investment type": h.investmentType || "Unassigned",
        "Valuation date": h.valuationDate || h.asOfDate || null,
        "Coupon rate": h.couponRate ?? null,
        ...(isLrsCouponInstrument(h.investmentType) ? {
          "Coupon terms": lrsCouponTermsCaption(h),
          "Calculated XIRR coverage": evidence?.reason || evidence?.coverageExplanation || LRS_RECORDED_RETURN_COVERAGE,
          "XIRR valuation date": evidence?.valuationDate || "Missing",
          "Recorded coupon receipts": evidence?.couponFlows?.length
            ? evidence.couponFlows.map((p: any) => `${p.date}: ${p.currency} ${p.net ?? "Unknown net amount"} — ${p.treatment === "included" ? "Included (net of withholding)" : p.treatment === "after-valuation" ? "Excluded: after valuation" : "Recorded; XIRR unavailable"}`).join("; ")
            : evidence?.couponPayments?.length
              ? evidence.couponPayments.map((p: any) => `${p.date}: ${currency} ${p.netAmount ?? "Unknown net amount"} — ${p.afterValuation ? "Excluded: after valuation" : evidence.status === "calculated" ? "Included (net of withholding)" : "Recorded; XIRR unavailable"}`).join("; ")
              : "No coupon receipts recorded",
        } : {}),
        "Maturity date": h.maturityDate ?? null,
        Notes: h.notes ?? null,
      },
      detailActions: [
        ...(h.snapshotId ? [{ label: "Reconstruct history", onClick: () => { window.location.href = `/portfolio/stock/${h.portfolioId}/${h.snapshotId}/${h.id}`; } }] : []),
        { label: "Open portfolio", onClick: () => { window.location.href = `/foreign-stocks/${h.portfolioId}`; } },
      ],
      });
    });
  }, [filteredHoldings, categoryXirr, categoryXirrError]);
  const categoryAggregateXirr = useMemo(() => Object.fromEntries(
    Array.from(new Set<string>(filteredHoldings.map((row: any) => row.investmentType || "Unassigned")))
      .map(category => {
        if (isLrsCashBalanceType(category)) return [`lrs-type:${category}`, {
          status: "unavailable" as const, value: null, label: "N/A — Cash balance",
          reason: LRS_CASH_XIRR_REASON, description: LRS_CASH_XIRR_REASON,
        }];
        const result = categoryXirr?.categories?.[category];
        return [`lrs-type:${category}`, {
          status: result?.status || "unavailable" as const,
          value: result?.value ?? null,
          reason: result?.notApplicable ? result.reason || "XIRR is not applicable to this asset class."
            : categoryXirrError?.message || result?.reason || "Calculating asset-class XIRR from dated cash flows.",
          label: result?.notApplicable ? "N/A" : categoryXirrLoading ? "Loading…" : "Unavailable",
          description: `XIRR in INR for current holdings in this asset class, using dated cash flows and dated exchange rates. ${LRS_RECORDED_RETURN_COVERAGE}`,
        }];
      }),
  ), [filteredHoldings, categoryXirr, categoryXirrLoading, categoryXirrError]);

  const visibleSummary = useMemo(() => ({
    totalValueInr: Number(lrsHeadline?.totalValueInr || 0),
    missingInrValuations: Number(lrsHeadline?.missingInrValuations || 0),
    totalStocks: Number(lrsHeadline?.holdingsCount || 0),
    portfolioCount: Number(lrsHeadline?.portfolioCount || 0),
    currencies: [...new Set(chevronRows.map(row => String(row.currency || "").toUpperCase()).filter(Boolean))].sort(),
  }), [chevronRows, lrsHeadline]);

  const fmtCr = (val: number) => {
    if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return `₹${val.toLocaleString("en-IN")}`;
  };
  const valuationIncomplete = visibleSummary.missingInrValuations > 0;
  // Realised, fully exited lineages still contribute to aggregate XIRR even
  // when no current holding row remains visible.
  const showForeignSummary = allPortfolios !== undefined && foreignPortfolios.length > 0;
  const invalidateLrsValues = () => {
    queryClient.invalidateQueries({ queryKey: ["lrs-holdings"] });
    queryClient.invalidateQueries({ queryKey: ["lrs-headline"] });
    queryClient.invalidateQueries({ queryKey: ["lrs-aggregate-xirr"] });
    queryClient.invalidateQueries({ queryKey: ["lrs-category-xirr"] });
    queryClient.invalidateQueries({ queryKey: ["lrs-statement-history-dates"] });
    queryClient.invalidateQueries({ queryKey: ["lrs-statement-history-bridge"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    queryClient.invalidateQueries({ queryKey: ["family"] });
  };

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPortfolio({ ...data, type: "FOREIGN_STOCKS" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      invalidateLrsValues();
      queryClient.invalidateQueries({ queryKey: ["family"] });
      queryClient.invalidateQueries({ queryKey: ["family-groups"] });
      setShowCreate(false);
      setNewPortfolio({ name: "", manager: "", description: "", market: "US", currency: "USD", entityId: "" });
      toast({ title: "LRS portfolio created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePortfolio(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      invalidateLrsValues();
      toast({ title: "LRS portfolio deleted" });
    },
  });
  const deleteHoldingMutation = useMutation({
    mutationFn: (id: string) => lrsApi.deleteEntry(id),
    onSuccess: () => {
      invalidateLrsValues();
      setConfirmHoldingId(null);
      toast({ title: "Entry removed from current values" });
    },
    onError: (e: any) => toast({ title: "Could not remove entry", description: e.message, variant: "destructive" }),
  });
  const assignmentMutation = useMutation({
    mutationFn: ({ id, assignment }: { id: string; assignment: { advisorId: string; investmentType: string }; continueToHistory?: any }) => lrsApi.saveEntry(id, assignment),
    onSuccess: (_saved, variables) => { invalidateLrsValues(); toast({ title: "Investment assignment saved" }); if (variables.continueToHistory) setHistoryHolding({ ...variables.continueToHistory, ...variables.assignment }); },
    onError: (e: any) => toast({ title: "Could not save assignment", description: e.message, variant: "destructive" }),
  });

  async function handleWealthUpload(file: File, aiReviewFallback = false) {
    if (wealthUploadInFlight.current) return;
    wealthUploadInFlight.current = true;
    setWealthUploading(true);
    setWealthRetryFile(file);
    setWealthUploadLimitError(null);
    setWealthUploadErrorCode(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (aiReviewFallback) formData.append("aiReviewFallback", "true");
      const res = await fetch("/api/snapshots/upload-wealth-register", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) {
        const error = new Error(data.message || "Upload failed") as Error & { code?: string };
        error.code = data.code;
        throw error;
      }
      if (!Array.isArray(data.groups) || data.groups.length === 0) {
        throw new Error("No importable LRS holdings or summary value were found in this report.");
      }
      setWealthRetryFile(null);
      setWealthUploadLimitError(null);
      setWealthUploadErrorCode(null);
      if (wealthFileRef.current) wealthFileRef.current.value = "";
      setWealthParsed(data);
      setWealthParseSessionId(data.parseSessionId);
      setWealthSelected(new Set(data.groups.map((g: any) => g.groupKey || g.subcategory)));
      setWealthEntitySelections(Object.fromEntries(data.groups
        .filter((g: any) => g.entityResolution?.entityId)
        .map((g: any) => [g.groupKey || g.subcategory, g.entityResolution.entityId])));
      setWealthTransactionSelections(new Set((data.transactionEvents || []).map((row: any) => row.canonicalRowId)));
      setWealthSettlementClarifications({});
      invalidateWealthReconciliation();
      setWealthReconciliationChecked(data.sourceKind !== "dbs-investment-statement");
      setWealthStep("preview");
    } catch (err: any) {
      if (err?.code === "DBS_PDF_PROCESSING_LIMIT" || err?.code === "DBS_LAYOUT_UNRECOGNIZED") {
        setWealthUploadLimitError(err.message);
        setWealthUploadErrorCode(err.code);
      } else {
        setWealthRetryFile(null);
        setWealthUploadLimitError(null);
        setWealthUploadErrorCode(null);
      }
      toast({ title: "Upload failed", description: err.message, variant: "destructive" });
    } finally {
      wealthUploadInFlight.current = false;
      setWealthUploading(false);
    }
  }

  async function handleWealthConfirm() {
    if (!wealthParsed || !wealthParseSessionId) return;
    setWealthConfirming(true);
    try {
      const selectedGroups = Array.from(wealthSelected);
      const selectedTransactionRowIds = Array.from(wealthTransactionSelections);
      let reconciliationReceipt = wealthReconciliationReceipt;
      let reconciliationFingerprint = wealthReconciliationFingerprint;
      if (wealthParsed.sourceKind === "dbs-investment-statement") {
        const recheckRes = await fetch("/api/snapshots/recheck-wealth-register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            parseSessionId: wealthParseSessionId,
            selectedGroups,
            selectedTransactionRowIds,
            entitySelections: wealthEntitySelections,
            settlementClarifications: wealthSettlementClarifications,
          }),
        });
        const recheckData = await recheckRes.json();
        if (!recheckRes.ok) throw new Error(recheckData.message || "Could not recheck reconciliation");
        reconciliationReceipt = recheckData.reconciliationReceipt || null;
        reconciliationFingerprint = recheckData.reconciliationFingerprint || null;
        setWealthParsed((current: any) => ({ ...current, groups: current.groups.map((group: any) =>
          recheckData.reconciliations?.[group.groupKey]
            ? { ...group, reconciliation: recheckData.reconciliations[group.groupKey] }
            : group) }));
        setWealthReconciliationReceipt(reconciliationReceipt);
        setWealthReconciliationFingerprint(reconciliationFingerprint);
        setWealthReconciliationChecked(true);
      }
      const data = await submitWithDiscrepancyReview(review => fetch("/api/snapshots/confirm-wealth-register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...review,
          parseSessionId: wealthParseSessionId,
          selectedGroups,
          selectedTransactionRowIds,
          unavailableReconciliationKeys: Array.from(wealthUnavailableAcknowledgments),
          entitySelections: wealthEntitySelections,
          settlementClarifications: wealthSettlementClarifications,
          reconciliationReceipt,
          reconciliationFingerprint,
        }),
      }));
      setWealthResult(data.created);
      setWealthStep("done");
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["/api/lrs/statements"] });
      queryClient.invalidateQueries({ queryKey: ["lrs-statement-history-dates"] });
      queryClient.invalidateQueries({ queryKey: ["lrs-statement-history-bridge"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      invalidateLrsValues();
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setWealthConfirming(false);
    }
  }
  async function recheckWealthReconciliation() {
    if (!wealthParseSessionId || !wealthParsed) return;
    const revision = wealthReconciliationRevision.current;
    const sessionId = wealthParseSessionId;
    setWealthConfirming(true);
    try {
      const res = await fetch("/api/snapshots/recheck-wealth-register", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parseSessionId: wealthParseSessionId, selectedGroups: Array.from(wealthSelected), selectedTransactionRowIds: Array.from(wealthTransactionSelections), entitySelections: wealthEntitySelections, settlementClarifications: wealthSettlementClarifications }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not recheck reconciliation");
      // Never let a response for an older selection/session re-enable import.
      if (revision !== wealthReconciliationRevision.current || sessionId !== wealthParseSessionId) return;
      setWealthParsed((current: any) => ({ ...current, groups: current.groups.map((group: any) =>
        data.reconciliations?.[group.groupKey] ? { ...group, reconciliation: data.reconciliations[group.groupKey] } : group) }));
      setWealthUnavailableAcknowledgments(new Set());
      setWealthReconciliationReceipt(data.reconciliationReceipt || null);
      setWealthReconciliationFingerprint(data.reconciliationFingerprint || null);
      setWealthReconciliationChecked(true);
    } catch (err: any) { toast({ title: "Recheck failed", description: err.message, variant: "destructive" }); }
    finally { setWealthConfirming(false); }
  }

  function resetWealthDialog() {
    invalidateWealthReconciliation();
    setWealthStep("upload");
    setWealthParsed(null);
    setWealthParseSessionId(null);
    setWealthSelected(new Set());
    setWealthEntitySelections({});
    setWealthTransactionSelections(new Set());
    setWealthSettlementClarifications({});
    setWealthUnavailableAcknowledgments(new Set());
    setWealthResult([]);
    setWealthRetryFile(null);
    setWealthUploadLimitError(null);
    setWealthUploadErrorCode(null);
    if (wealthFileRef.current) wealthFileRef.current.value = "";
  }

  const dbsStatementTotalsMatch = wealthParsed?.sourceKind !== "dbs-investment-statement" ||
    dbsStatementReportingTotalsMatch(wealthParsed);
  const wealthImportBlockers: string[] = [];
  if (wealthParsed) {
    const selected = wealthParsed.groups.filter((g: any) => wealthSelected.has(g.groupKey || g.subcategory));
    const selectedTransactions = (wealthParsed.transactionEvents || []).filter((row: any) =>
      wealthTransactionSelections.has(row.canonicalRowId));
    if (!dbsStatementTotalsMatch && !wealthParsed.reportWarnings?.some((issue: string) => issue.startsWith("DBS section totals "))) wealthImportBlockers.push("The section totals are missing or incomplete; upload the full statement.");
    if (!selected.length) wealthImportBlockers.push("Select at least one section.");
    if (wealthParsed.sourceKind === "dbs-investment-statement" && wealthParsed.reportDate === "2025-04-30" &&
      (wealthSelected.size !== wealthParsed.groups.length || wealthTransactionSelections.size !== (wealthParsed.transactionEvents || []).length)) {
      wealthImportBlockers.push("Keep every section and transaction selected for the April opening.");
    }
    if (selected.some((g: any) => g.entityResolution?.needsReview && !wealthEntitySelections[g.groupKey || g.subcategory])) {
      wealthImportBlockers.push("Confirm the family entity using the selector inside each selected section.");
    }
    if (selectedTransactions.some((row: any) => row.settlementStatus === "UNPRICED" &&
      (!wealthSettlementClarifications[row.canonicalRowId]?.outcome || (wealthSettlementClarifications[row.canonicalRowId]?.note || "").trim().length < 5))) {
      wealthImportBlockers.push("Clarify each unpriced redemption and add a note of at least five characters.");
    }
    if (selectedTransactions.some((row: any) => row.settlementStatus === "NEEDS_ACTION" &&
      (!wealthSettlementClarifications[row.canonicalRowId]?.movement || (wealthSettlementClarifications[row.canonicalRowId]?.note || "").trim().length < 5))) {
      wealthImportBlockers.push("Choose the unit movement for each unknown transaction and add a note of at least five characters.");
    }
    if (wealthParsed.sourceKind === "dbs-investment-statement" && !wealthReconciliationChecked) {
      wealthImportBlockers.push("Click Check reconciliation after completing your selections.");
    }
    if (selected.some((g: any) => g.reconciliation?.status === "MISMATCH")) {
      wealthImportBlockers.push("The selected transactions conflict with saved position history. Review the affected history before applying; a report-total acknowledgement cannot replace protected positions.");
    }
    if (selected.some((g: any) => g.reconciliation?.status === "UNAVAILABLE" &&
      !wealthUnavailableAcknowledgments.has(g.reconciliation.key))) {
      wealthImportBlockers.push("After checking reconciliation, tick the history-only acknowledgment inside a section with unavailable opening evidence.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-foreign-stocks-title">LRS</h1>
          <p className="text-muted-foreground text-sm mt-1">Track and analyze your international investments</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <DbsStatementVault />
          <AssetEntryMenu>
           <Button variant="outline" data-testid="button-import-lrs" onClick={() => { resetWealthDialog(); setShowWealthImport(true); }}>
            <Upload className="size-4 mr-2" /> Import LRS
          </Button>
           <Button variant="ghost" onClick={() => setAdvisorDialog(true)} data-testid="button-manage-lrs-advisors">
              1. Advisors
            </Button>
            <Button onClick={() => {
              setTransactionHoldingId("");
              setTransactionPickerOpen(true);
            }} data-testid="button-add-lrs-entry">
               <ArrowLeftRight className="size-4 mr-2" /> Record new transaction
           </Button>
           <Dialog open={showCreate} onOpenChange={setShowCreate}>
          <DialogTrigger asChild>
            <Button variant="outline" size="sm" data-testid="button-add-foreign">
              <Plus className="size-4 mr-2" /> Add Portfolio
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add LRS Portfolio</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div>
                <Label>Portfolio Name *</Label>
                <Input
                  data-testid="input-foreign-name"
                  placeholder="e.g., US Growth, Global Tech"
                  value={newPortfolio.name}
                  onChange={(e) => setNewPortfolio({ ...newPortfolio, name: e.target.value })}
                />
              </div>
              <div>
                <Label>Investing Entity</Label>
                <Select value={newPortfolio.entityId} onValueChange={(v) => setNewPortfolio({ ...newPortfolio, entityId: v })}>
                  <SelectTrigger data-testid="select-foreign-entity">
                    <SelectValue placeholder="Select entity (optional)..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(entities || []).map((e: any) => (
                      <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Broker / Platform</Label>
                <Input
                  data-testid="input-foreign-manager"
                  placeholder="e.g., Interactive Brokers, Vested, INDmoney"
                  value={newPortfolio.manager}
                  onChange={(e) => setNewPortfolio({ ...newPortfolio, manager: e.target.value })}
                />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea
                  data-testid="input-foreign-description"
                  placeholder="Brief description of this portfolio"
                  value={newPortfolio.description}
                  onChange={(e) => setNewPortfolio({ ...newPortfolio, description: e.target.value })}
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Market</Label>
                  <Select value={newPortfolio.market} onValueChange={(v) => setNewPortfolio({ ...newPortfolio, market: v })}>
                    <SelectTrigger data-testid="select-foreign-market">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="US">US</SelectItem>
                      <SelectItem value="UK">UK</SelectItem>
                      <SelectItem value="Europe">Europe</SelectItem>
                      <SelectItem value="Global">Global</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Currency</Label>
                  <Select value={newPortfolio.currency} onValueChange={(v) => setNewPortfolio({ ...newPortfolio, currency: v })}>
                    <SelectTrigger data-testid="select-foreign-currency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="USD">USD</SelectItem>
                      <SelectItem value="SGD">SGD</SelectItem>
                      <SelectItem value="EUR">EUR</SelectItem>
                      <SelectItem value="GBP">GBP</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button
                data-testid="button-create-foreign"
                className="w-full"
                disabled={!newPortfolio.name.trim() || createMutation.isPending}
                onClick={() => createMutation.mutate(newPortfolio)}
              >
                {createMutation.isPending ? "Creating..." : "Create LRS Portfolio"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
          </AssetEntryMenu>
        </div>
      </div>
      <Dialog open={transactionPickerOpen} onOpenChange={setTransactionPickerOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Record new transaction</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Choose the investment for a purchase, sale/redemption or bond/ELN coupon payment. Dated history updates calculated XIRR. Coupons do not change units or bank balances.</p>
          {scopedHoldings.length > 0 ? <div className="space-y-2">
            <Label htmlFor="lrs-transaction-holding">Investment</Label>
            <Select value={transactionHoldingId} onValueChange={setTransactionHoldingId}>
              <SelectTrigger id="lrs-transaction-holding" data-testid="lrs-transaction-holding"><SelectValue placeholder="Select an investment" /></SelectTrigger>
              <SelectContent>{scopedHoldings.map((holding: any) => <SelectItem key={holding.id} value={holding.id}>{holding.name || holding.companyName} — {holding.entityName || "Unknown owner"} — {holding.currency || "INR"}</SelectItem>)}</SelectContent>
            </Select>
          </div> : <p className="rounded-md border bg-muted/40 p-3 text-sm">No investment is set up yet. Set one up before recording its first purchase.</p>}
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="outline" data-testid="lrs-transaction-new-investment" onClick={() => {
              setTransactionPickerOpen(false);
              setEntryDialog({ open: true });
            }}>Set up new investment</Button>
            <Button data-testid="lrs-transaction-continue" disabled={!transactionHoldingId} onClick={() => {
              const holding = scopedHoldings.find((item: any) => item.id === transactionHoldingId);
              if (!holding) return;
              setTransactionPickerOpen(false);
              setHistoryHolding(holding);
            }}>Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <LrsEntryDialog open={entryDialog.open} entry={entryDialog.entry} entities={entities || []} onOpenManageAdvisors={() => setAdvisorDialog(true)} onSaved={async (id) => {
        const response = await fetch("/api/portfolios/lrs-holdings", { credentials: "include" });
        const currentPayload = response.ok ? await response.json() : lrsHoldings;
        const current = Array.isArray(currentPayload) ? currentPayload : currentPayload?.holdings || lrsRows;
        const holding = current.find((item: any) => item.id === id) || (entryDialog.entry?.id === id ? entryDialog.entry : null);
        if (holding) {
          setHistoryHolding(holding);
        }
      }} onOpenChange={(open) => setEntryDialog(open ? entryDialog : { open: false })} />
      <LrsRecordHistoryDialog open={!!historyHolding} holding={historyHolding} inrReturn={categoryXirr?.holdingReturns?.[historyHolding?.id]} onOpenChange={(open) => { if (!open) setHistoryHolding(null); }} onReopenCurrent={(holding) => setHistoryHolding(holding)} onOpenSetup={() => { const entry = historyHolding; setHistoryHolding(null); setEntryDialog({ open: true, entry }); }} />
      <LrsDiagnosticsPanel
        open={diagnosticsOpen}
        onOpenChange={setDiagnosticsOpen}
        diagnostics={aggregateXirr?.diagnostics}
        headline={lrsHeadline}
        headlineLoading={lrsHeadlineLoading}
        headlineError={lrsHeadlineError as Error | null}
        loading={aggregateXirrLoading}
        refreshing={aggregateXirrFetching || lrsHeadlineFetching}
        error={aggregateXirrError as Error | null}
        onRefresh={() => { void refetchAggregateXirr(); void refetchLrsHeadline(); }}
          editableHoldingIds={new Set(lrsRows.map((holding: any) => holding.id))}
        onEditHistory={(holdingId) => {
          const holding = lrsRows.find((item: any) => item.id === holdingId);
          if (!holding) return;
          setDiagnosticsOpen(false);
          setHistoryHolding(holding);
        }}
      />
      <Dialog open={advisorDialog} onOpenChange={setAdvisorDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Manage advisors</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Keep the person or institution responsible for each investment visible in the register.</p>
          <div className="flex gap-2"><Input value={advisorDraft} onChange={e => setAdvisorDraft(e.target.value)} placeholder="New advisor name" /><Button disabled={!advisorDraft.trim() || advisorMutation.isPending} onClick={() => advisorMutation.mutate({ action: "add", name: advisorDraft.trim() })}>Add</Button></div>
          <div className="divide-y rounded-md border">
            {advisorsLoading ? <p className="p-3 text-sm text-muted-foreground">Loading advisors...</p> : advisorsError ? <p className="p-3 text-sm text-destructive">Advisors could not be loaded. Retry the page before making changes.</p> : lrsAdvisors.length === 0 ? <p className="p-3 text-sm text-muted-foreground">No advisors yet. Unassigned remains available.</p> : lrsAdvisors.map((advisor: any) => <div key={advisor.id} className="flex items-center gap-2 p-2"><Input aria-label={`Rename ${advisor.name}`} defaultValue={advisor.name} disabled={advisorMutation.isPending} className="h-8" onBlur={e => { const name = e.target.value.trim(); if (name && name !== advisor.name) advisorMutation.mutate({ action: "rename", id: advisor.id, name }); }} /><ActionsMenu triggerLabel={`Actions for ${advisor.name}`} items={[{ label: "Delete advisor", destructive: true, disabled: advisorMutation.isPending, onSelect: () => setAdvisorToDelete(advisor) }]} /></div>)}
          </div>
        </DialogContent>
      </Dialog>

      {/* Wealth Register Import Dialog */}
      <Dialog open={showWealthImport} onOpenChange={(open) => { if (!open) { resetWealthDialog(); } setShowWealthImport(open); }}>
        <DialogContent className="max-w-xl max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="size-5 text-blue-500" /> Import LRS / Wealth Register
            </DialogTitle>
          </DialogHeader>

          <div className="min-h-0 overflow-y-auto overscroll-contain pr-1" data-testid="wealth-import-scroll">
          {wealthStep === "upload" && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                 Upload your DBS Wealth Register Report in Excel or PDF format, or a DBS Consolidated Investment Statement PDF containing Portfolio Details. Older statements retain their statement dates and can support historical Dashboard Bridge positions without replacing newer statements.
              </p>
              <div
                className={`border-2 border-dashed border-muted rounded-lg p-8 text-center transition-colors ${wealthUploading ? "cursor-not-allowed opacity-70" : "cursor-pointer hover:border-primary/50"}`}
                onClick={() => { if (!wealthUploading) wealthFileRef.current?.click(); }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (wealthUploadInFlight.current) return;
                  const f = e.dataTransfer.files[0];
                  if (f) handleWealthUpload(f);
                }}
                data-testid="dropzone-wealth-register"
              >
                {wealthUploading ? (
                  <p className="text-muted-foreground text-sm">Parsing file...</p>
                ) : (
                  <>
                    <Upload className="size-8 mx-auto text-muted-foreground mb-3" />
                    <p className="text-sm font-medium">Click to upload or drag & drop</p>
                     <p className="text-xs text-muted-foreground mt-1">Excel (.xlsx, .xls) or PDF</p>
                  </>
                )}
              </div>
              <input
                ref={wealthFileRef}
                type="file"
                 accept=".xlsx,.xls,.pdf,application/pdf"
                className="hidden"
                data-testid="input-wealth-file"
                onChange={(e) => {
                   if (wealthUploadInFlight.current) return;
                  const f = e.target.files?.[0];
                  if (f) handleWealthUpload(f);
                }}
              />
              {wealthUploadLimitError && wealthRetryFile && (
                <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 space-y-3">
                  <p className="text-sm text-destructive">{wealthUploadLimitError}</p>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={wealthUploading}
                    onClick={() => handleWealthUpload(
                      wealthRetryFile,
                      wealthUploadErrorCode === "DBS_LAYOUT_UNRECOGNIZED",
                    )}
                  >
                    {wealthUploading
                      ? "Reviewing..."
                      : wealthUploadErrorCode === "DBS_LAYOUT_UNRECOGNIZED"
                        ? "Use AI review fallback"
                        : `Retry ${wealthRetryFile.name}`}
                  </Button>
                </div>
              )}
            </div>
          )}

          {wealthStep === "preview" && wealthParsed && (
            <div className="space-y-4">
              <div className="bg-muted/40 rounded-md px-3 py-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Report: </span>{wealthParsed.reportTitle}
                {wealthParsed.reportDate && <span className="ml-2">· {formatAssetDate(wealthParsed.reportDate)}</span>}
                {wealthParsed.reportingTotal != null && (
                  <span className="ml-2 font-medium text-foreground">
                    · Statement total {wealthParsed.reportingCurrency || "SGD"} {Number(wealthParsed.reportingTotal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                )}
              </div>
               <p className="text-sm text-muted-foreground">Select classified sections to import. Each remains under LRS as a separate portfolio.</p>
              {wealthParsed.errors?.length > 0 && (
                <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {wealthParsed.errors.map((message: string) => <p key={message}>{message}</p>)}
                </div>
              )}
              {!dbsStatementTotalsMatch && (
                <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  The section totals differ from the printed statement total. Review the report differences when confirming; no balancing entries will be created. Missing essential totals still require a complete report.
                </div>
              )}
              {wealthParsed.sourceKind === "dbs-investment-statement" && wealthParsed.reportDate === "2025-04-30" && (
                <div className="rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-sm text-blue-950">
                  <p className="font-medium">April 2025 is the reconciled starting position.</p>
                  <p className="mt-1 text-xs">We check every section against the printed Total Asset, retain older statements without comparing them to this opening, and reconcile later months from here. Keep every section and transaction selected.</p>
                </div>
              )}
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {wealthParsed.groups.map((g: any) => {
                  const groupKey = g.groupKey || g.subcategory;
                  const checked = wealthSelected.has(groupKey);
                   const nativeTotals = g.reportingTotal != null
                     ? { [g.reportingCurrency || wealthParsed.reportingCurrency || "SGD"]: g.reportingTotal }
                     : g.nativeTotals || g.holdings.reduce((totals: Record<string, number>, h: any) => {
                     const currency = h.currency || g.currency || "INR";
                     totals[currency] = (totals[currency] || 0) + (h.currentValue || 0);
                     return totals;
                   }, {});
                  const summaryOnly = g.holdings.length === 1 && g.holdings[0]?.rawRowJson?.summaryOnly;
                   const typeLabel = g.classification || (g.assetType === "MUTUAL_FUND" ? "Mutual Fund"
                    : g.assetType === "DIRECT_EQUITY" ? "Direct Equity"
                     : "LRS");
                  const displayName = g.assetType === "FOREIGN_STOCKS" ? `LRS – ${g.subcategory}` : g.subcategory;
                  return (
                     <div
                      key={groupKey}
                      className={`flex items-start gap-3 p-3 rounded-md border cursor-pointer transition-colors ${checked ? "border-primary/50 bg-primary/5" : "border-muted"}`}
                       onClick={() => {
                        const next = new Set(wealthSelected);
                         if (checked) next.delete(groupKey); else next.add(groupKey);
                         invalidateWealthReconciliation();
                        setWealthSelected(next);
                      }}
                      data-testid={`wealth-group-${g.subcategory.replace(/\s+/g, "-")}`}
                    >
                      <Checkbox checked={checked} className="mt-0.5" onCheckedChange={() => {}} />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium leading-tight">{displayName}</p>
                         <p className="text-xs text-muted-foreground mt-0.5">
                          {summaryOnly ? "Summary total only" : `${g.holdings.length} holding${g.holdings.length !== 1 ? "s" : ""}`}
                           {Object.entries(nativeTotals).map(([currency, amount]) => (
                             <span key={currency} className="ml-2 font-medium text-foreground">
                               {currency} {Number(amount).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                             </span>
                           ))}
                        </p>
                         {g.destinationModule && <p className="text-xs text-muted-foreground mt-1">Destination: {g.destinationModule}</p>}
                          {g.reconciliation && <div className={`mt-2 rounded border px-2 py-1.5 text-xs ${g.reconciliation.status === "RECONCILED" ? "border-emerald-300 bg-emerald-50 text-emerald-900" : g.reconciliation.status === "MISMATCH" ? "border-destructive/40 bg-destructive/5 text-destructive" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
                            <p className="font-medium">Reconciliation: {g.reconciliation.status === "RECONCILED" ? "reconciled" : g.reconciliation.status === "MISMATCH" ? "mismatch" : "opening evidence unavailable"}</p>
                            {g.reconciliation.exceptions?.map((message: string) => <p key={message}>{message}</p>)}
                            {g.reconciliation.status === "UNAVAILABLE" && <label className="mt-1 flex items-start gap-2" onClick={(event) => event.stopPropagation()}>
                              <Checkbox checked={wealthUnavailableAcknowledgments.has(g.reconciliation.key)} onCheckedChange={(accepted) => setWealthUnavailableAcknowledgments(current => {
                                const next = new Set(current);
                                const statementKeys = wealthParsed.groups
                                  .filter((group: any) =>
                                    wealthSelected.has(group.groupKey || group.subcategory) &&
                                    group.reconciliation?.status === "UNAVAILABLE")
                                  .map((group: any) => group.reconciliation.key);
                                statementKeys.forEach((key: string) => {
                                  if (accepted) next.add(key); else next.delete(key);
                                });
                                return next;
                              })} />
                              <span>I understand this saves reviewed history-only evidence and does not claim reconciliation passed.</span>
                            </label>}
                          </div>}
                         {g.entityResolution?.needsReview && (
                           <div className="mt-2" onClick={(event) => event.stopPropagation()}>
                             <Label className="text-xs">Confirm entity for {g.entityResolution.extractedName || "this statement"}</Label>
                             <Select
                               value={wealthEntitySelections[groupKey] || ""}
                                onValueChange={(entityId) => {
                                   invalidateWealthReconciliation();
                                   setWealthEntitySelections((current): Record<string, string> => {
                                     const next: Record<string, string> = { ...current, [groupKey]: entityId };
                                    wealthParsed.groups.forEach((group: any) => {
                                      const candidateKey = group.groupKey || group.subcategory;
                                      if (wealthSelected.has(candidateKey) && group.entityResolution?.needsReview) {
                                        next[candidateKey] = entityId;
                                      }
                                    });
                                    return next;
                                  });
                                  setWealthUnavailableAcknowledgments(new Set());
                                }}
                             >
                               <SelectTrigger className="h-8 mt-1"><SelectValue placeholder="Select entity" /></SelectTrigger>
                               <SelectContent>
                                 {(entities || []).map((entity: any) => (
                                   <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>
                                 ))}
                               </SelectContent>
                             </Select>
                           </div>
                         )}
                      </div>
                      <Badge variant="outline" className="text-xs shrink-0">{typeLabel}</Badge>
                    </div>
                  );
                })}
              </div>
              {wealthParsed.sourceKind === "dbs-investment-statement" && wealthParsed.transactionEvents?.some((row: any) =>
                wealthTransactionSelections.has(row.canonicalRowId) &&
                ["UNPRICED", "NEEDS_ACTION", "PENDING"].includes(row.settlementStatus)) && (
                <section className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-2" aria-label="DBS statement review" data-testid="dbs-statement-review">
                  <h3 className="text-sm font-semibold">DBS statement review</h3>
                  <p className="text-xs">Only these items need review. DBS’s printed holdings and settled cash are kept as stated; no missing payment is invented.</p>
                  {wealthParsed.transactionEvents.filter((row: any) =>
                    wealthTransactionSelections.has(row.canonicalRowId) &&
                    ["UNPRICED", "NEEDS_ACTION", "PENDING"].includes(row.settlementStatus)).map((row: any) => (
                    <div key={row.canonicalRowId} className="flex items-start justify-between gap-2 text-xs">
                      <span>{formatAssetDate(row.transactionDate)} · {row.securityName || row.cashAccount || "Investment cash"}:
                        {" "}{row.settlementStatus === "PENDING" ? "DBS marks this pending; no input needed until the next statement."
                          : row.settlementStatus === "UNPRICED" ? "The settlement amount is not printed. Please identify the outcome below."
                          : "The printed transaction type needs your classification below."}</span>
                      {row.settlementStatus !== "PENDING" && <button type="button" className="shrink-0 underline font-medium"
                        onClick={() => document.getElementById(`dbs-review-${row.canonicalRowId}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                        Enter details
                      </button>}
                    </div>
                  ))}
                </section>
              )}
              {wealthParsed.transactionEvents?.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Investment transactions</p>
                  <div className="max-h-52 space-y-1 overflow-y-auto rounded-md border p-2">
                    {wealthParsed.transactionEvents.map((row: any) => {
                      const checked = wealthTransactionSelections.has(row.canonicalRowId);
                      return <div key={row.canonicalRowId} id={`dbs-review-${row.canonicalRowId}`} className="flex items-start gap-2 rounded p-2 text-xs hover:bg-muted/40">
                        <Checkbox aria-label={`Include ${row.action} on ${formatAssetDate(row.transactionDate)}`} checked={checked} onCheckedChange={() => setWealthTransactionSelections(current => {
                          const next = new Set(current);
                          if (checked) next.delete(row.canonicalRowId); else next.add(row.canonicalRowId);
                            invalidateWealthReconciliation();
                           setWealthUnavailableAcknowledgments(new Set());
                          return next;
                        })} />
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{formatAssetDate(row.transactionDate)} · {row.action} · {row.securityName || row.cashAccount || "Investment cash"}</span>
                          <span className="mt-0.5 block text-muted-foreground">
                            {row.quantity ? `${row.quantity} units · ` : ""}{row.currency} {row.settlementStatus === "PENDING"
                              ? row.legKind === "SECURITY" ? "security movement pending" : `${Math.abs(Number(row.nativeCredit ?? row.nativeDebit ?? 0)).toLocaleString()} printed, not settled`
                              : row.signedCashAmount == null ? "amount unavailable" : Math.abs(Number(row.signedCashAmount)).toLocaleString()} · {row.legKind}
                            {row.settlementStatus === "PENDING" ? ` · Pending settlement (not in closing ${row.legKind === "SECURITY" ? "holdings" : "cash"})` : row.settlementStatus === "UNPRICED" ? " · Unpriced redemption (return unavailable)" : row.settlementStatus === "NEEDS_ACTION" ? " · Action needs your review" : ""}
                            {row.reference ? ` · Ref ${row.reference}` : ""}
                          </span>
                          {row.warnings?.map((warning: string) => <span key={warning} className="block text-amber-700">{warning}</span>)}
                          {(row.settlementStatus === "UNPRICED" || row.settlementStatus === "NEEDS_ACTION") && checked && <span className="mt-2 block rounded border border-amber-300 bg-amber-50 p-2" onClick={event => event.stopPropagation()}>
                            <span className="mb-1 block font-medium">{row.settlementStatus === "NEEDS_ACTION" ? "What unit movement does this unfamiliar transaction describe?" : "How did this transaction settle? The statement does not show a cash amount."}</span>
                            {row.settlementStatus === "NEEDS_ACTION" && <select className="mb-2 w-full rounded border bg-background p-1" aria-label={`Unit movement for ${row.securityName}`}
                              value={wealthSettlementClarifications[row.canonicalRowId]?.movement || ""}
                              onChange={event => {
                                const movement = event.target.value;
                                const peer = dbsExchangePeer(row, wealthParsed.transactionEvents);
                                const exchange = ["EXCHANGE_IN", "EXCHANGE_OUT"].includes(movement) && peer;
                                setWealthSettlementClarifications(current => ({ ...current,
                                  [row.canonicalRowId]: { ...current[row.canonicalRowId], movement,
                                    note: exchange ? `Confirmed non-cash exchange with ${peer.securityCode}; reference ${row.reference}.` : current[row.canonicalRowId]?.note || "" },
                                  ...(exchange ? { [peer.canonicalRowId]: { ...current[peer.canonicalRowId],
                                    movement: movement === "EXCHANGE_IN" ? "EXCHANGE_OUT" : "EXCHANGE_IN",
                                    note: `Confirmed non-cash exchange with ${row.securityCode}; reference ${row.reference}.` } } : {}),
                                }));
                                if (exchange) setWealthTransactionSelections(current => new Set([...current, row.canonicalRowId, peer.canonicalRowId]));
                                invalidateWealthReconciliation();
                              }}>
                              <option value="">Choose the documented movement</option>
                              {row.legKind === "CASH" ? <>
                                {(row.nativeCredit != null
                                  ? [["CASH_TRANSFER_IN", "Cash transfer in"], ["DIVIDEND", "Dividend"], ["INTEREST", "Coupon / interest"], ["FX_IN", "FX credit"], ["REDEMPTION", "Redemption receipt"]]
                                  : [["CASH_TRANSFER_OUT", "Cash transfer out"], ["FEE", "Fee"], ["FX_OUT", "FX debit"], ["BUY", "Purchase payment"]])
                                  .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                              </> : <>
                                <option value="BUY">Units purchased (printed cash payment only)</option>
                                <option value="SELL">Units sold</option>
                                <option value="REDEMPTION">Note terminated / redemption</option>
                                <option value="DELIVERY_IN">Shares delivered by knock-in (no cash purchase)</option>
                                {dbsExchangePeer(row, wealthParsed.transactionEvents) && <>
                                  <option value="EXCHANGE_OUT">Fund exchange — outgoing units (no cash)</option>
                                  <option value="EXCHANGE_IN">Fund exchange — incoming units (no cash)</option>
                                </>}
                              </>}
                            </select>}
                            {["EXCHANGE_IN", "EXCHANGE_OUT"].includes(wealthSettlementClarifications[row.canonicalRowId]?.movement || "") && <span className="block mb-2">
                              Both same-reference exchange legs are linked. The other leg has the opposite direction. No cash payment or cost transfer is created.
                            </span>}
                            {row.settlementStatus === "UNPRICED" && <>
                            <select className="w-full rounded border bg-background p-1" aria-label={`Settlement outcome for ${row.securityName}`}
                              value={wealthSettlementClarifications[row.canonicalRowId]?.outcome || ""}
                              onChange={event => {
                                const outcome = event.target.value;
                                setWealthSettlementClarifications(current => ({ ...current, [row.canonicalRowId]: { ...current[row.canonicalRowId], outcome, note: current[row.canonicalRowId]?.note || "" } }));
                                invalidateWealthReconciliation();
                              }}>
                              <option value="">Choose an outcome</option>
                              <option value="cash">Cash redemption / knockout (amount not shown)</option>
                              <option value="delivery">Shares delivered / knock-in</option>
                              <option value="unknown">Still unclear from this statement</option>
                            </select>
                            </>}
                            <input className="mt-2 w-full rounded border bg-background p-1" aria-label={`Settlement evidence for ${row.securityName}`}
                              placeholder="Describe the supporting statement entry, shares delivered, or why it is unclear"
                              maxLength={500} value={wealthSettlementClarifications[row.canonicalRowId]?.note || ""}
                              onChange={event => {
                                const note = event.target.value;
                                setWealthSettlementClarifications(current => ({ ...current, [row.canonicalRowId]: { ...current[row.canonicalRowId], outcome: current[row.canonicalRowId]?.outcome || "", note } }));
                                invalidateWealthReconciliation();
                              }} />
                            <span className="mt-1 block text-muted-foreground">Your answer is retained for review. Missing cash payments or share deliveries are never created from this answer.</span>
                          </span>}
                        </span>
                        <Badge variant="outline">{Math.round(Number(row.confidence || 0) * 100)}%</Badge>
                      </div>;
                    })}
                  </div>
                </div>
              )}
              <DialogFooter className="sticky bottom-0 z-10 -mx-1 gap-2 border-t bg-background px-1 py-3 sm:space-x-0">
                <Button variant="outline" onClick={() => setWealthStep("upload")}>Back</Button>
                {wealthParsed.sourceKind === "dbs-investment-statement" && <Button variant="outline" disabled={wealthConfirming} onClick={recheckWealthReconciliation}>{wealthReconciliationChecked ? "Recheck reconciliation" : "Check reconciliation"}</Button>}
                <Button
                  data-testid="button-confirm-wealth-import"
                    disabled={wealthConfirming || wealthImportBlockers.length > 0}
                  onClick={handleWealthConfirm}
                >
                    {wealthConfirming ? "Importing..." : !dbsStatementTotalsMatch ? "Import blocked" : `Import ${wealthSelected.size} Section${wealthSelected.size !== 1 ? "s" : ""}`}
                </Button>
              </DialogFooter>
              {wealthImportBlockers.length > 0 && (
                <div role="status" data-testid="wealth-import-blockers" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <p className="font-medium">Before you can import</p>
                  <ul className="mt-1 list-disc space-y-1 pl-4">
                    {wealthImportBlockers.map(message => <li key={message}>{message}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}

          {wealthStep === "done" && (
            <div className="space-y-4">
              <div className="flex flex-col items-center py-4 gap-3">
                <CheckCircle className="size-12 text-green-500" />
                <p className="text-base font-semibold">Import successful</p>
                 <p className="text-sm text-muted-foreground text-center">{wealthResult.length} classified LRS section{wealthResult.length !== 1 ? "s" : ""} processed.</p>
              </div>
              <div className="space-y-1.5">
                {wealthResult.map((r: any) => (
                  <div key={r.portfolioName} className="flex items-center justify-between bg-muted/40 rounded px-3 py-2 text-sm" data-testid={`wealth-result-${r.portfolioName}`}>
                    <span className="font-medium">{r.portfolioName}</span>
                     <div className="flex items-center gap-2">
                       {r.classification && <Badge variant="outline">{r.classification}</Badge>}
                       <Badge variant="secondary">{r.holdings} items · LRS · {r.status || "imported"}</Badge>
                     </div>
                  </div>
                ))}
              </div>
              <DialogFooter>
                <Button onClick={() => { setShowWealthImport(false); resetWealthDialog(); }}>Done</Button>
              </DialogFooter>
            </div>
          )}
          </div>
        </DialogContent>
      </Dialog>

      {showForeignSummary && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" data-testid="foreign-summary-banner">
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">{valuationIncomplete ? "INR valuation coverage" : "Total Value (INR)"}</p>
              {lrsHeadlineLoading ? (
                <p className="text-lg font-semibold text-muted-foreground">Loading authoritative total…</p>
              ) : lrsHeadlineError ? (
                <div role="alert" className="text-sm text-destructive">LRS total could not be loaded: {(lrsHeadlineError as Error).message}</div>
              ) : valuationIncomplete ? (
                <div data-testid="foreign-summary-incomplete">
                  <p className="text-lg font-bold tracking-tight text-amber-800">Complete INR total unavailable</p>
                  <p className="mt-1 text-xs text-muted-foreground">Known INR subtotal</p>
                   <p className="font-mono text-base font-semibold" data-testid="text-foreign-known-value" data-private>{fmtCr(visibleSummary.totalValueInr)}</p>
                   <p className="mt-2 text-xs text-amber-900">{visibleSummary.missingInrValuations} holding{visibleSummary.missingInrValuations === 1 ? "" : "s"} missing an INR valuation</p>
                </div>
              ) : (
                 <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-total-value" data-private><AmountWithTooltip value={visibleSummary.totalValueInr} display={fmtCr(visibleSummary.totalValueInr)} /></p>
              )}
              {!lrsHeadlineLoading && !lrsHeadlineError && (lrsHeadline?.nativeValueReviewCount ?? 0) > 0 && (
                <p className="mt-2 text-xs text-amber-800 dark:text-amber-400" role="status" data-testid="lrs-native-value-review" data-private>
                  Includes {fmtCr(lrsHeadline!.nativeValueReviewInr)} across {lrsHeadline!.nativeValueReviewCount} INR-only statement holding{lrsHeadline!.nativeValueReviewCount === 1 ? "" : "s"} with no native-currency current value. Check the flagged rows against their source statements; this is not proof of zero holdings.
                </p>
              )}
               <p className="text-xs text-muted-foreground mt-1">
                 {lrsHeadlineLoading ? "Loading portfolio count…" : lrsHeadlineError ? "Portfolio count unavailable" : `Across ${visibleSummary.portfolioCount} portfolios · same source as Dashboard`}
               </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5 pb-4">
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground uppercase tracking-wider">Aggregate XIRR (INR)</p>
                <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setDiagnosticsOpen(true)} data-testid="button-lrs-diagnostics">
                  Diagnostics
                </Button>
              </div>
              {categoryXirrLoading ? (
                <p className="text-lg font-semibold text-muted-foreground">Loading…</p>
              ) : categoryXirr?.overall?.status === "calculated" && categoryXirr.overall.value != null ? (
                <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-aggregate-xirr">
                  {categoryXirr.overall.value.toFixed(2)}%
                </p>
              ) : (
                <div data-testid="foreign-aggregate-xirr-incomplete">
                  <p className="text-lg font-bold tracking-tight text-amber-800">Unavailable</p>
                  {unavailableDiagnosticCount > 0 ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {unavailableDiagnosticCount} holding{unavailableDiagnosticCount === 1 ? "" : "s"} unavailable. See Diagnostics for details.
                    </p>
                  ) : (
                    <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">
                      {categoryXirr?.overall?.reason || "Complete dated history and FX coverage are required."}
                    </p>
                  )}
                </div>
              )}
              <p className="text-xs text-muted-foreground mt-1">Money-weighted from INR cash flows · ELNs excluded</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Total Stocks</p>
               <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-total-stocks">{holdingsLoading ? "Loading…" : holdingsError && lrsHoldings === undefined ? "Unavailable" : visibleSummary.totalStocks}</p>
              <p className="text-xs text-muted-foreground mt-1">Holdings across all portfolios</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Currencies</p>
               <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-currencies">{holdingsLoading ? "Loading…" : holdingsError && lrsHoldings === undefined ? "Unavailable" : visibleSummary.currencies.join(", ") || "—"}</p>
              <p className="text-xs text-muted-foreground mt-1">Active currencies</p>
            </CardContent>
          </Card>
        </div>
      )}
      {Object.keys(nativeTotals).length > 0 && (
        <div data-testid="lrs-native-totals">
          <div className="flex flex-wrap gap-2">
            {Object.entries(nativeTotals).map(([currency, value]) => (
              <div key={currency} className="rounded-md border bg-card px-3 py-2">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Holdings subtotal · {currency}</p>
                <p className="font-mono text-sm font-semibold" data-private>{Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>
              </div>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            These subtotals are in their shown currencies (including statement values stored in INR). They cannot be added together; Total Value converts each holding to INR using its verified rate.
          </p>
        </div>
      )}
      <ValuationCoverageNotice coverage={lrsValuationCoverage} />
      <Card className="mb-4" data-testid="lrs-overall-xirr">
        <CardContent className="pt-4 pb-4">
          <p className="text-sm font-medium">Overall XIRR (INR) — ELNs excluded</p>
          <p className="text-xl font-semibold mt-1">
            {categoryXirrLoading ? "Loading…" : categoryXirr?.overall?.status === "calculated" && categoryXirr.overall.value != null
              ? `${categoryXirr.overall.value.toFixed(2)}%` : "Unavailable"}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Combined dated cash flows, not an average of position returns. Cash balances remain in portfolio value but are not investments for XIRR.
            {categoryXirr?.overall ? ` ${categoryXirr.overall.includedHoldingCount} positions included; ${categoryXirr.overall.excludedElnCount} ELNs excluded.` : ""}
          </p>
          {categoryXirrError && <p className="text-xs text-amber-800 mt-1">XIRR could not be loaded.</p>}
          {categoryXirr?.overall?.reason && <p className="text-xs text-amber-800 mt-1">{categoryXirr.overall.reason}</p>}
          {!!categoryXirr?.overall?.exclusions.length && (
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer">Positions excluded — see history or exchange-rate reasons ({categoryXirr.overall.exclusions.length})</summary>
              <ul className="mt-2 space-y-1">
                {categoryXirr.overall.exclusions.map(row => <li key={row.holdingId}>{row.name || row.holdingId}: {row.reason}</li>)}
              </ul>
            </details>
          )}
        </CardContent>
      </Card>
      <LrsHistoryWorkspace
        entityIds={globalEntityFilter.entityIds === null && localFilter.entityIds === null ? null : aggregateEntityIds}
        includeUnassigned={(globalEntityFilter.entityIds === null || globalEntityFilter.includeUnassigned) &&
          (localFilter.entityIds === null || localFilter.includeUnassigned)}
        advisorId={advisorFilter}
        investmentType={typeFilter}
        entities={entities || []}
        onImportHistorical={() => { resetWealthDialog(); setShowWealthImport(true); }}
      />
      {diagnosticReviewLineages.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950" data-testid="lrs-diagnostics-review-notice" role="alert">
          <div>
            <p className="font-semibold">Stored transaction evidence needs review</p>
            <p className="mt-0.5">
              {diagnosticReviewLineages.map(lineage => {
                const warnings = [...new Set([...(lineage.reviewFlags || []), ...(lineage.warnings || [])])]
                  .map(warning => warning === "possible_unrecorded_corporate_action_review"
                    ? "possible unrecorded corporate action"
                    : warning)
                  .join("; ");
                return `${lineage.name || "Unnamed holding"}: ${warnings}`;
              }).join(" · ")}. Values and XIRR have not been corrected or estimated.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setDiagnosticsOpen(true)}>Review diagnostics</Button>
        </div>
      )}

      {/* Scope filter + view toggle */}
      {foreignPortfolios.length > 0 && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-muted-foreground" />
            <Select value={localScope} onValueChange={setLocalScope}>
              <SelectTrigger className="w-[240px]" data-testid="select-lrs-scope">
                <SelectValue placeholder="View as..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Whole family — everything</SelectItem>
                {fgGroups.length > 0 && (
                  <>
                    {fgGroups.map((g: any) => (
                      <SelectItem key={g.id} value={`group:${g.id}`}>{g.name}</SelectItem>
                    ))}
                  </>
                )}
                {(entities || []).map((e: any) => (
                  <SelectItem key={e.id} value={`entity:${e.id}`}>{e.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Select value={advisorFilter} onValueChange={setAdvisorFilter}><SelectTrigger className="w-[180px]" data-testid="select-lrs-advisor"><SelectValue placeholder="All advisors" /></SelectTrigger><SelectContent><SelectItem value="all">All advisors</SelectItem><SelectItem value="unassigned">Unassigned</SelectItem>{lrsAdvisors.map((a: any) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent></Select>
            <Select value={typeFilter} onValueChange={setTypeFilter}><SelectTrigger className="w-[220px]" data-testid="select-lrs-investment-type"><SelectValue placeholder="All investment types" /></SelectTrigger><SelectContent><SelectItem value="all">All investment types</SelectItem>{LRS_INVESTMENT_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select>
          </div>
          {advisorsError && <p className="w-full text-xs text-destructive">Advisor filter is unavailable until advisors can be loaded. Unassigned entries remain visible in All advisors.</p>}
          <div className="ml-auto flex items-center rounded-md border border-border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("list")}
              data-testid="button-lrs-view-list"
            >
              <List className="size-3.5" /> List
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "cards" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("cards")}
              data-testid="button-lrs-view-cards"
            >
              <LayoutGrid className="size-3.5" /> Portfolios
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading portfolios...</div>
      ) : portfoliosError && allPortfolios === undefined ? (
        <Card><CardContent className="py-12 text-center" role="alert">
          <p className="font-medium">LRS portfolios could not be loaded. Your holdings have not been confirmed as empty.</p>
          <Button className="mt-4" variant="outline" onClick={() => void refetchPortfolios()}>Retry loading portfolios</Button>
        </CardContent></Card>
      ) : foreignPortfolios.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Globe className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No LRS portfolios yet</h3>
            <p className="text-muted-foreground text-sm text-center max-w-md mb-4">
              Add your international equity holdings to track them alongside your Indian portfolio.
              You can import holdings from Excel just like your other portfolios.
            </p>
            <Button data-testid="button-add-lrs-entry-empty" onClick={() => setEntryDialog({ open: true })}>
              <Plus className="size-4 mr-2" /> Record your first investment
            </Button>
          </CardContent>
        </Card>
      ) : viewMode === "cards" ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {foreignPortfolios.filter((p: any) => filteredHoldings.some((h: any) => h.portfolioId === p.id)).map((p: any, serialIndex: number) => (
            <ForeignCard key={p.id} serialNumber={serialIndex + 1} portfolio={p} onDelete={() => setConfirmDeleteId(p.id)} />
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            {holdingsLoading ? (
              <div className="text-center py-12 text-muted-foreground">Loading holdings...</div>
            ) : holdingsError && lrsHoldings === undefined ? (
              <div className="text-center py-12" role="alert">
                <p className="font-medium">LRS holdings could not be loaded. This is not an empty portfolio.</p>
                <Button className="mt-4" variant="outline" onClick={() => void refetchHoldings()}>Retry loading holdings</Button>
              </div>
            ) : (
              <>
                <details className="border-b px-4 py-3">
                  <summary className="cursor-pointer text-sm font-medium">Investment setup</summary>
                  <p className="mt-2 text-xs text-muted-foreground">Assign only an existing advisor and a predefined investment type. To correct imported holding values, use the row chevron’s audited correction editor below.</p>
                  <div className="mt-3 grid gap-3">
                    {filteredHoldings.map((holding: any) => {
                      const assignment = setupDrafts[holding.id] || { advisorId: holding.advisorId || "", investmentType: holding.investmentType || "" };
                      const setAssignment = (patch: Partial<typeof assignment>) => setSetupDrafts(current => ({ ...current, [holding.id]: { ...assignment, ...patch } }));
                      return <div key={holding.id} className="grid items-end gap-2 rounded-md border p-3 md:grid-cols-[minmax(150px,1fr)_220px_220px_auto]">
                        <span className="truncate text-sm font-medium">{holding.name || holding.companyName}</span>
                        <div><Label htmlFor={`lrs-setup-type-${holding.id}`} className="text-xs">Investment type</Label><Select value={assignment.investmentType} onValueChange={investmentType => setAssignment({ investmentType })}><SelectTrigger id={`lrs-setup-type-${holding.id}`} data-testid={`lrs-setup-type-${holding.id}`}><SelectValue placeholder="Select type" /></SelectTrigger><SelectContent><SelectGroup><SelectLabel>Equity</SelectLabel>{LRS_TYPE_GROUPS.EQUITY.map(type => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectGroup><SelectGroup><SelectLabel>Fixed income</SelectLabel>{LRS_TYPE_GROUPS["FIXED INCOME"].map(type => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectGroup><SelectGroup><SelectLabel>Alternative funds</SelectLabel>{LRS_TYPE_GROUPS.ALTERNATIVE.map(type => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectGroup><SelectGroup><SelectLabel>Cash balances</SelectLabel>{LRS_TYPE_GROUPS.CASH.map(type => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectGroup></SelectContent></Select></div>
                        <div><Label htmlFor={`lrs-setup-advisor-${holding.id}`} className="text-xs">Advisor</Label><Select value={assignment.advisorId} onValueChange={advisorId => setAssignment({ advisorId })}><SelectTrigger id={`lrs-setup-advisor-${holding.id}`} data-testid={`lrs-setup-advisor-${holding.id}`}><SelectValue placeholder="Select advisor" /></SelectTrigger><SelectContent>{lrsAdvisors.map((advisor: any) => <SelectItem key={advisor.id} value={advisor.id}>{advisor.name}</SelectItem>)}</SelectContent></Select></div>
                        <div className="flex gap-2"><Button data-testid={`lrs-setup-save-${holding.id}`} disabled={!assignment.advisorId || !assignment.investmentType || assignmentMutation.isPending} onClick={() => assignmentMutation.mutate({ id: holding.id, assignment })}>Save assignment</Button><Button variant="outline" disabled={!assignment.advisorId || !assignment.investmentType || assignmentMutation.isPending} onClick={() => assignmentMutation.mutate({ id: holding.id, assignment, continueToHistory: holding })}>Continue to history</Button></div>
                      </div>;
                    })}
                  </div>
                </details>
                <p className="mb-3 text-xs text-muted-foreground" data-testid="lrs-return-coverage"><strong>Holding and asset-class XIRR coverage:</strong> {LRS_RECORDED_RETURN_COVERAGE} Open a coupon instrument’s history to review included and excluded receipts.</p>
                {Object.entries(categoryXirr?.categories || {}).some(([category, result]) => !isLrsCashBalanceType(category) && result.status === "unavailable" && !result.notApplicable) && (
                  <details className="mb-3 rounded-md border border-amber-300/50 bg-amber-50/30 p-3 text-sm" data-testid="lrs-category-xirr-issues">
                    <summary className="cursor-pointer font-medium">Asset-class XIRRs need review — see the reasons</summary>
                    <p className="mt-2 text-muted-foreground">A subtotal requires consistent dated cash flows for every holding in that asset class. Individual displayed returns alone are not enough.</p>
                    {Object.entries(categoryXirr?.categories || {}).filter(([category, result]) => !isLrsCashBalanceType(category) && result.status === "unavailable" && !result.notApplicable).map(([category, result]) => (
                      <div key={category} className="mt-3">
                        <p className="font-medium">{category}</p>
                        <p className="mt-1 break-words text-muted-foreground">{result.reason}</p>
                      </div>
                    ))}
                  </details>
                )}
                <ChevronHoldingsTable rows={chevronRows} groupXirr={categoryAggregateXirr} testIdPrefix="lrs" showInrColumns editEndpoint={(id) => `/api/holding-corrections/equity_holding/${id}`} editMethod="POST" correctionFamily="equity_holding" editNotice="Correct imported investment details here. This creates an audited correction overlay; use “Edit metadata” only for advisor and type." editSaveLabel="Record correction" editFields={[{ key: "name", apiKey: "companyName" }, { key: "quantity", apiKey: "quantity" }, { key: "avgCost", apiKey: "avgCost" }, { key: "marketPrice", apiKey: "marketPrice" }, { key: "purchaseValue", apiKey: "purchaseValue" }, { key: "currentValue", apiKey: "currentValue" }, { key: "purchaseDate", apiKey: "purchaseDate", label: "Purchase Date" }, { key: "isin", apiKey: "isin" }, { key: "folio", apiKey: "accountId", label: "Account ID" }]} />
              </>
            )}
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title="Are you sure you want to delete this portfolio?"
        description="This will permanently remove this portfolio and all its snapshots and holdings. This action cannot be undone."
        confirmLabel="Delete Portfolio"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />
      <ConfirmDialog
        open={!!confirmHoldingId}
        onOpenChange={(open) => { if (!open) setConfirmHoldingId(null); }}
        title="Remove this entry from current values?"
        description="This removes the holding from the current LRS view. It is not a sale and does not delete the preserved statement or transaction history."
        confirmLabel="Remove entry"
        onConfirm={() => confirmHoldingId && deleteHoldingMutation.mutate(confirmHoldingId)}
      />
      <ConfirmDialog
        open={!!advisorToDelete}
        onOpenChange={(open) => { if (!open) setAdvisorToDelete(null); }}
        title={`Delete ${advisorToDelete?.name || "this advisor"}?`}
        description="An advisor in use cannot be deleted. Reassign its entries first."
        confirmLabel="Delete advisor"
        onConfirm={() => advisorToDelete && advisorMutation.mutate({ action: "delete", id: advisorToDelete.id })}
      />
    </div>
  );
}

function ForeignCard({ portfolio, onDelete, serialNumber }: { portfolio: any; onDelete: () => void; serialNumber: number }) {
  const { data: summary } = useQuery({
    queryKey: ["/api/portfolios", portfolio.id, "summary"],
    queryFn: () => api.getPortfolioSummary(portfolio.id),
    staleTime: 60000,
  });

  const isInr = portfolio.currency === "INR";
  const currencySymbol = portfolio.currency === "GBP" ? "£" : portfolio.currency === "EUR" ? "€" : portfolio.currency === "SGD" ? "S$" : portfolio.currency === "INR" ? "₹" : "$";

  const formatVal = (val: number) => {
    if (isInr) {
      if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
      if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
      return `₹${val.toLocaleString("en-IN")}`;
    }
    if (val >= 1e9) return `${currencySymbol}${(val / 1e9).toFixed(0)}B`;
    if (val >= 1e6) return `${currencySymbol}${(val / 1e6).toFixed(0)}M`;
    if (val >= 1e3) return `${currencySymbol}${(val / 1e3).toFixed(0)}K`;
    return `${currencySymbol}${val.toLocaleString("en-US")}`;
  };

  return (
    <Card className="group hover:border-primary/30 transition-colors" data-testid={`card-foreign-${portfolio.id}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <div className="size-9 rounded-lg bg-blue-500/10 flex items-center justify-center">
              <Globe className="size-4 text-blue-500" />
            </div>
            <div>
              <CardTitle className="text-base"><AssetSerialNumber number={serialNumber} />{portfolio.name}</CardTitle>
              {portfolio.entityName && <p className="text-xs text-muted-foreground">{portfolio.entityName}</p>}
              {portfolio.manager && <p className="text-[10px] text-muted-foreground/70">{portfolio.manager}</p>}
            </div>
          </div>
          <span className="text-[11px] text-muted-foreground">Use source correction</span>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {portfolio.description && (
          <p className="text-xs text-muted-foreground line-clamp-2">{portfolio.description}</p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Value</p>
            <p className="text-sm font-semibold" data-testid={`text-foreign-value-${portfolio.id}`} data-private>
              {summary?.totalValue ? (
                <AmountWithTooltip
                  value={summary.totalValue}
                  currency={portfolio.currency}
                  display={formatVal(summary.totalValue)}
                />
              ) : "--"}
            </p>
          </div>
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Stocks</p>
            <p className="text-sm font-semibold" data-testid={`text-foreign-stocks-${portfolio.id}`}>
              {summary?.uniqueCompanies || 0}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="bg-muted px-1.5 py-0.5 rounded">{portfolio.market || "US"}</span>
          <span className="bg-muted px-1.5 py-0.5 rounded">{portfolio.currency || "USD"}</span>
          {summary?.latestSnapshot && (
            <span className="ml-auto">as of {formatAssetDate(summary.latestSnapshot.asOfDate)}</span>
          )}
        </div>

        <Link href={`/foreign-stocks/${portfolio.id}`}>
          <Button variant="outline" size="sm" className="w-full mt-2" data-testid={`button-view-foreign-${portfolio.id}`}>
            View Portfolio <ArrowRight className="size-3.5 ml-2" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}
