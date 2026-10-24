import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { canMoveStockToPrivateInvestment } from "@shared/stock-private-investment-move";
import { StockPrivateInvestmentMoveDialog } from "@/components/StockPrivateInvestmentMoveDialog";
import { resolveEntitySelection, useEntityFilter } from "@/contexts/EntityFilterContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { useState, useRef, useEffect, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { api } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { DatedStockHistoryPanel, DIRECT_STOCKS_FIRST_DATE } from "@/components/DatedStockHistoryPanel";
import { AssetEntryMenu, AssetEntryAction } from "@/components/AssetEntryMenu";
import { StockMergerDialog } from "@/components/StockMergerDialog";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableFooter } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Upload, FileSpreadsheet, Trash2, Search, AlertTriangle, CheckCircle, PieChart as PieChartIcon, ExternalLink, List, LayoutGrid, MoreVertical, CalendarPlus, Users, TrendingUp, Plus, RefreshCw } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { ValuationCoverageNotice, summarizeValuations } from "@/components/ValuationStatus";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { useToast } from "@/hooks/use-toast";
import { formatCurrency, formatCurrencyExact, formatCurrencyPlain, formatNumberOnly, formatMarketCap, detectCurrencyFromMarket, currencySymbol, type CurrencyCode } from "@/lib/utils";
import { ManualTradeDialog } from "@/components/ManualTradeDialog";
import { StockCategorySelector } from "@/components/StockCategorySelector";
import { StockCategoryManagerDialog } from "@/components/StockCategoryManagerDialog";
import { ContractNotePanel } from "@/components/ContractNotePanel";
import {
  snapshotDateToIso,
  sortSnapshotsByStatementDate,
} from "@shared/snapshot-date";
import { assetDateInputValue, formatAssetDate } from "@shared/asset-date";
import { filterSnapshotsForEntityScope } from "@/lib/snapshot-scope";
import {
  selectNewestDirectEquityHoldings,
  suppressAmbiguousLegacyStockCategoryAllocations,
} from "@/lib/direct-equity-consolidation";
import {
  isValidDirectStockDatedViewDate,
  mapDirectStockDatedRows,
  summarizeDirectStockDatedRows,
  directStockDatedGroupXirr,
  directStockDatedPairReturns,
} from "@/lib/direct-stock-dated-view";
import { selectHoldingXirr } from "@/lib/holding-xirr-display";
import { stockXirrColumns } from "@/lib/stock-xirr-columns";
import { COMBINED_STOCK_GROUPS, sliceStockGroup, stockGroupHistory } from "@/lib/stock-group-view";

function computeAnnualizedIRR(purchaseValue: number | null, currentValue: number | null, purchaseDate: string | null): number | null {
  if (!purchaseValue || !currentValue || !purchaseDate || purchaseValue <= 0) return null;
  // Dates arrive as "27-Jul-2026" display format or ISO; Safari's Date parser
  // rejects the former, so normalize dd-MMM-yyyy explicitly.
  let iso = purchaseDate;
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(purchaseDate.trim());
  if (m) {
    const months: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
    const mm = months[m[2].toLowerCase()];
    if (mm) iso = `${m[3]}-${mm}-${m[1].padStart(2, "0")}`;
  }
  const t0 = new Date(iso).getTime();
  if (isNaN(t0)) return null;
  const years = (Date.now() - t0) / (365.25 * 24 * 3600 * 1000);
  // Under a day held → annualizing intraday moves is meaningless noise.
  if (years < 1 / 365.25) return null;
  return (Math.pow(currentValue / purchaseValue, 1 / years) - 1) * 100;
}

const CAP_COLORS: Record<string, string> = {
  "Large Cap": "#6366f1",
  "Mid Cap": "#f59e0b",
  "Small Cap": "#06b6d4",
  "Unclassified": "#94a3b8",
};

interface PortfolioProps {
  entryMenuInParent?: boolean;
  portfolioId?: string;
  portfolioName?: string;
  portfolioMeta?: { manager?: string; market?: string; currency?: string; type?: string; entityName?: string };
}

export default function Portfolio({ portfolioId: propPortfolioId, portfolioName, portfolioMeta, entryMenuInParent }: PortfolioProps = {}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [currentPath, navigate] = useLocation();
  const portfolioCurrency: CurrencyCode = (portfolioMeta?.currency as CurrencyCode) || detectCurrencyFromMarket(portfolioMeta?.market);
  
  const [showUpload, setShowUpload] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [confirmDeleteSnapshot, setConfirmDeleteSnapshot] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sectorFilter, setSectorFilter] = useState("all");
  const globalEntityFilter = useEntityFilter();
  const [showNeedsReview, setShowNeedsReview] = useState(false);
  const [scopeOverride, setScopeOverride] = useState({ sidebar: globalEntityFilter.selection, value: "all" });
  const localScope = scopeOverride.sidebar === globalEntityFilter.selection ? scopeOverride.value : "all";
  const setLocalScope = (value: string) => setScopeOverride({ sidebar: globalEntityFilter.selection, value });
  useEffect(() => {
    setScopeOverride({ sidebar: globalEntityFilter.selection, value: "all" });
    setSelectedSnapshotId(null);
    setSectorFilter("all");
  }, [globalEntityFilter.selection]);
  const [viewMode, setViewMode] = useState<"list" | "portfolios">("list");
  const [holdingsListing, setHoldingsListing] = useState<"alphabetical" | "industry">("alphabetical");
  const [showContractNote, setShowContractNote] = useState(false);
  const [pendingContractNoteFile, setPendingContractNoteFile] = useState<File | null>(null);
  const [uploadMode, setUploadMode] = useState<"current" | "historical">("current");
  const [snapshotDate, setSnapshotDate] = useState("");
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [categoryHolding, setCategoryHolding] = useState<any | null>(null);
  const [privateMoveHoldingId, setPrivateMoveHoldingId] = useState<string | null>(null);
  const [stockCategoryFilter, setStockCategoryFilter] = useState("all");
  const [holdingsDate, setHoldingsDate] = useState("");
  const [stockPeriodStart, setStockPeriodStart] = useState(DIRECT_STOCKS_FIRST_DATE);
  const [stockPeriodMode, setStockPeriodMode] = useState(false);
  const [stockPeriodDraft, setStockPeriodDraft] = useState({ from: DIRECT_STOCKS_FIRST_DATE, to: "" });

  const { data: allPortfolios } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
    enabled: !propPortfolioId,
  });

  const directEquityPortfolio = !propPortfolioId
    ? (allPortfolios || []).find((p: any) => p.type === "DIRECT_EQUITY")
    : null;

  const portfolioId = propPortfolioId || directEquityPortfolio?.id || null;
  useEffect(() => {
    const applied = (event: Event) => {
      if ((event as CustomEvent<{ portfolioIds: string[] }>).detail?.portfolioIds.includes(portfolioId || "")) {
        setSelectedSnapshotId(null);
      }
    };
    window.addEventListener("contract-note-holdings-applied", applied);
    return () => window.removeEventListener("contract-note-holdings-applied", applied);
  }, [portfolioId]);
  const isPMS = portfolioMeta?.type === "PMS";
  const isMutualFundPortfolio = portfolioMeta?.type === "MUTUAL_FUND" || portfolioMeta?.type === "EQUITY_MF";
  const isDirectEquity = !portfolioMeta?.type || portfolioMeta.type === "DIRECT_EQUITY";
  const isSubPortfolio = !!portfolioMeta?.type && portfolioMeta.type !== "DIRECT_EQUITY";
  const historicalStocksView = isDirectEquity && !isSubPortfolio && (!!holdingsDate || stockPeriodMode);
  useEffect(() => {
    if (historicalStocksView) {
      setCategoryHolding(null);
      setShowCategoryManager(false);
      setShowContractNote(false);
      setPendingContractNoteFile(null);
      setConfirmDeleteSnapshot(false);
    }
  }, [historicalStocksView]);
  const { data: stockCategories } = useQuery<any[]>({
    queryKey: ["stock-categories", portfolioId],
    queryFn: () => api.getStockCategories(portfolioId!),
    enabled: !!portfolioId && isDirectEquity && !isSubPortfolio,
  });
  useEffect(() => {
    setStockCategoryFilter("all");
  }, [portfolioId]);
  useEffect(() => {
    if (
      stockCategoryFilter !== "all" &&
      !COMBINED_STOCK_GROUPS.some(group => group.id === stockCategoryFilter) &&
      stockCategories &&
      !stockCategories.some((category: any) => category.id === stockCategoryFilter)
    ) {
      setStockCategoryFilter("all");
    }
  }, [stockCategories, stockCategoryFilter]);
  const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const stockEndDate = holdingsDate || todayIso;
  const draftPeriodEnd = stockPeriodDraft.to || todayIso;
  const validDraftPeriod = isValidDirectStockDatedViewDate(stockPeriodDraft.from, todayIso, "1900-01-01")
    && isValidDirectStockDatedViewDate(draftPeriodEnd, todayIso, "1900-01-01")
    && stockPeriodDraft.from < draftPeriodEnd;
  const periodDatesPending = stockPeriodDraft.from !== stockPeriodStart || draftPeriodEnd !== stockEndDate;
  const [todayYear, todayMonth] = todayIso.split("-").map(Number);
  const latestFinancialYearEnd = `${todayMonth > 3 ? todayYear : todayYear - 1}-03-31`;
  const suggestedHistoricalDate = snapshotDateToIso(
    new URLSearchParams(currentPath.split("?")[1] || "").get("historicalDate"),
  );

  const { data: entitiesList } = useQuery({
    queryKey: ["/api/entities"],
    queryFn: api.getEntities,
    staleTime: 5 * 60 * 1000,
  });
  const { data: familyGroupData } = useQuery<{ groups: any[]; members: any[] }>({
    queryKey: ["/api/family-groups"],
    queryFn: async () => {
      const response = await fetch("/api/family-groups", { credentials: "include" });
      if (!response.ok) return { groups: [], members: [] };
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
    enabled: isDirectEquity,
  });
  const familyGroups = useMemo(
    () => (familyGroupData?.groups || []).slice().sort((a: any, b: any) => a.displayOrder - b.displayOrder),
    [familyGroupData],
  );
  const consolidatedFamilyGroup = familyGroups.find((group: any) => group.isConsolidated);
  const defaultFamilyGroup = familyGroups.find(
    (group: any) => group.name.trim().toLowerCase() === "hiremath family" && !group.isConsolidated,
  ) || consolidatedFamilyGroup;
  const effectiveLocalScope = localScope !== "all" ? localScope
    : globalEntityFilter.isActive ? globalEntityFilter.selection
    : defaultFamilyGroup ? `group:${defaultFamilyGroup.id}` : "all";
  const localEntityFilter = useMemo(
    () => resolveEntitySelection(effectiveLocalScope, entitiesList || [], familyGroups, familyGroupData?.members || []),
    [effectiveLocalScope, entitiesList, familyGroups, familyGroupData],
  );
  const localScopeActive = isDirectEquity && effectiveLocalScope !== "all";
  const directHistoryScope = localScopeActive ? localEntityFilter : globalEntityFilter;
  const stockMinimumDate = stockPeriodMode ? "1900-01-01" : DIRECT_STOCKS_FIRST_DATE;
  const validHistoricalStocksDate = isValidDirectStockDatedViewDate(stockEndDate, todayIso, stockMinimumDate)
    && (!stockPeriodMode || (isValidDirectStockDatedViewDate(stockPeriodStart, todayIso, stockMinimumDate) && stockPeriodStart < stockEndDate));
  const {
    data: datedStocksResponse,
    isFetching: loadingDatedStocks,
    isError: datedStocksError,
    error: datedStocksQueryError,
    refetch: retryDatedStocks,
  } = useQuery<any>({
    queryKey: [
      "direct-stock-dated-history",
      holdingsDate,
      stockPeriodMode,
      stockPeriodStart,
      directHistoryScope.entityIds,
      directHistoryScope.includeUnassigned,
    ],
    enabled: historicalStocksView && validHistoricalStocksDate,
    retry: false,
    staleTime: 0,
    queryFn: async () => {
      const params = new URLSearchParams({ from: stockPeriodMode ? stockPeriodStart : stockEndDate, to: stockEndDate });
      if (directHistoryScope.entityIds != null) {
        params.set("entityIds", directHistoryScope.entityIds.join(","));
      }
      if (directHistoryScope.includeUnassigned) params.set("includeUnassigned", "1");
      const response = await fetch(`/api/direct-stocks/dated-history?${params}`, { credentials: "include" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || "Could not load dated stock holdings.");
      return body;
    },
  });
  const {
    data: allDirectHistory,
    isLoading: loadingDirectHistoryQuery,
    isError: directHistoryError,
    isFetching: refreshingDirectHistory,
    refetch: refreshDirectHistory,
  } = useQuery<any>({
    queryKey: [
      "direct-equity-complete-history",
      directHistoryScope.entityIds,
      directHistoryScope.includeUnassigned,
    ],
    queryFn: () => api.getDirectEquityCompleteHistory({
      entityIds: directHistoryScope.entityIds,
      includeUnassigned: directHistoryScope.includeUnassigned,
    }),
    // Resolve the initial family/owner scope before starting the expensive
    // report, rather than requesting all owners and immediately requesting it again.
    enabled: isDirectEquity && !isSubPortfolio && !historicalStocksView && !!entitiesList && !!familyGroupData,
    // This calculated report must not inherit the app's infinite cache lifetime.
    // A corrected server calculation or history from another tab must replace
    // an older unavailable result when the user returns to this view.
    staleTime: 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const matchesSelectedName = (name: string | null | undefined) =>
    localScopeActive
      ? localEntityFilter.matchesName(name)
      : globalEntityFilter.matchesName(name);
  const matchesSelectedHolding = (holding: any) =>
    localScopeActive
      ? localEntityFilter.matchesId(holding.entityId) || localEntityFilter.matchesName(holding.entityName)
      : globalEntityFilter.matchesId(holding.entityId) || globalEntityFilter.matchesName(holding.entityName);

  const { data: snapshots, isLoading: loadingSnapshots } = useQuery({
    queryKey: portfolioId ? ["portfolio-snapshots", portfolioId] : ["snapshots-none"],
    queryFn: portfolioId ? () => api.getPortfolioSnapshots(portfolioId) : async () => [],
    enabled: !!portfolioId,
  });

  const orderedSnapshots = sortSnapshotsByStatementDate((snapshots || []) as any[]);
  const scopedSnapshots = filterSnapshotsForEntityScope(
    orderedSnapshots,
    globalEntityFilter.isActive || localScopeActive,
    matchesSelectedName,
  );
  const selectableSnapshots = globalEntityFilter.isActive || localScopeActive ? scopedSnapshots : orderedSnapshots;
  const activeSnapshotId = selectedSnapshotId && selectableSnapshots.some((snapshot: any) => snapshot.id === selectedSnapshotId)
    ? selectedSnapshotId
    : (selectableSnapshots[0]?.id ?? null);

  const { data: holdings, isLoading: loadingHoldings } = useQuery({
    queryKey: ["holdings", activeSnapshotId],
    queryFn: () => api.getSnapshotHoldings(activeSnapshotId!),
    enabled: !!activeSnapshotId,
    staleTime: activeSnapshotId && activeSnapshotId === selectableSnapshots[0]?.id ? 60_000 : Infinity,
  });

  const { data: consolidatedHoldings, isLoading: loadingConsolidatedHoldings,
    isError: consolidatedHoldingsError, refetch: retryConsolidatedHoldings } = useQuery({
    queryKey: [
      "direct-equity-consolidated-holdings",
      effectiveLocalScope,
      globalEntityFilter.isActive ? globalEntityFilter.label : "all",
      (allPortfolios || []).filter((p: any) => p.type === "DIRECT_EQUITY").map((p: any) => p.id).join(","),
      familyGroups.map((g: any) => g.id).join(","),
    ],
    queryFn: async () => {
      const snapshotIndex = await api.getDirectStockSnapshotIndex();
      const matchesScope = (holding: any) => {
        const inLocalScope = !localScopeActive ||
          localEntityFilter.matchesId(holding.entityId) ||
          localEntityFilter.matchesName(holding.entityName);
        // An explicit page scope overrides the sidebar's family branch.
        const inGlobalScope = localScopeActive ||
          globalEntityFilter.matchesId(holding.entityId) ||
          globalEntityFilter.matchesName(holding.entityName);
        return inLocalScope && inGlobalScope;
      };
      // Keep both reference and scoped owner slices for category-ambiguity
      // checks. Metadata includes removal markers so older rows stay retired.
      const neededSnapshotIds = new Set([
        ...selectNewestDirectEquityHoldings(snapshotIndex, () => true),
        ...selectNewestDirectEquityHoldings(snapshotIndex, matchesScope),
      ].map(h => h.snapshotId));
      const snapshotEntries = snapshotIndex.filter((entry: any) => neededSnapshotIds.has(entry.snapshotId));
      const candidates: any[] = [];
      // Limit concurrent requests so a large history loads promptly without
      // overwhelming the database or starting one network request per row.
      for (let index = 0; index < snapshotEntries.length; index += 4) {
        const batch = await Promise.all(snapshotEntries.slice(index, index + 4)
          .map(async (entry: any) => {
          // Join the refreshed holdings request rather than copying a stale
          // cache after a correction or deletion invalidates it.
          const snapshotHoldings = await queryClient.fetchQuery({
            queryKey: ["holdings", entry.snapshotId],
            queryFn: () => api.getSnapshotHoldings(entry.snapshotId),
            staleTime: 60_000,
          });
          return {
            snapshotId: entry.snapshotId,
            snapshotDate: entry.snapshotDate,
            snapshotCreatedAt: entry.snapshotCreatedAt,
            portfolioId: entry.portfolioId,
            portfolioName: entry.portfolioName,
            holdings: snapshotHoldings || [],
          };
        }));
        candidates.push(...batch);
      }

      const allCurrentHoldings = selectNewestDirectEquityHoldings(candidates, () => true);
      const scopedCurrentHoldings = selectNewestDirectEquityHoldings(candidates, matchesScope);
      return suppressAmbiguousLegacyStockCategoryAllocations(
        scopedCurrentHoldings,
        allCurrentHoldings,
      );
    },
    enabled: isDirectEquity && !isSubPortfolio && !!allPortfolios && !!entitiesList && !!familyGroupData,
    staleTime: 60_000,
  });

  const { data: classification, isLoading: loadingClassification } = useQuery({
    queryKey: ["classification", activeSnapshotId],
    queryFn: () => api.getSnapshotClassification(activeSnapshotId!),
    enabled: !!activeSnapshotId && !historicalStocksView,
    staleTime: 5 * 60 * 1000,
  });

  const isCasSnapshot = !!(
    snapshots?.find((s: any) => s.id === activeSnapshotId)?.sourceName?.includes("CAS Import") ||
    portfolioName?.includes("CAS Import")
  );
  const isCasMfSnapshot = isCasSnapshot && (
    portfolioName?.toLowerCase().includes("mutual fund") ||
    portfolioMeta?.type === "MUTUAL_FUND"
  );

  const { data: performance, isLoading: loadingPerformance } = useQuery({
    queryKey: ["performance", activeSnapshotId],
    queryFn: async () => {
      const res = await fetch(`/api/snapshots/${activeSnapshotId}/performance`, { credentials: "include" });
      if (!res.ok) return {};
      return res.json();
    },
    enabled: !!activeSnapshotId && isCasSnapshot && !historicalStocksView,
    staleTime: 15 * 60 * 1000,
  });

  const fmtPct = (v: number | null | undefined, sign = true) =>
    v != null ? `${sign && v >= 0 ? "+" : ""}${v.toFixed(2)}%` : "—";

  const backfillDatesMut = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/snapshots/${activeSnapshotId}/backfill-purchase-dates`, {
        method: "POST", credentials: "include",
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.message || "Failed to restore dates");
      return res.json() as Promise<{ filled: number; stillMissing: number }>;
    },
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["holdings", activeSnapshotId] });
      toast({
        title: r.filled > 0 ? `Restored ${r.filled} purchase date${r.filled === 1 ? "" : "s"}` : "No dates to restore",
        description: r.stillMissing > 0 ? `${r.stillMissing} holding${r.stillMissing === 1 ? "" : "s"} still need a date — no earlier record was found.` : undefined,
      });
    },
    onError: (e: any) => toast({ title: "Could not restore dates", description: e.message, variant: "destructive" }),
  });

  const deleteSnapshotMut = useMutation({
    mutationFn: api.deleteSnapshot,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: portfolioId ? ["portfolio-snapshots", portfolioId] : ["snapshots-none"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      toast({ title: "Snapshot deleted" });
      setSelectedSnapshotId(null);
    },
  });

  const [uploadedFileType, setUploadedFileType] = useState<string>("Excel");
  const [pdfPassword, setPdfPassword] = useState("");
  const [showPasswordDialog, setShowPasswordDialog] = useState(false);
  const [pendingPdfFile, setPendingPdfFile] = useState<File | null>(null);

  const prepareSnapshotPreview = (result: any) => {
    const detectedDate = snapshotDateToIso(result?.asOfDate);
    setPreview(result);
    setSnapshotDate(
      uploadMode === "historical" && suggestedHistoricalDate
        ? suggestedHistoricalDate
        : detectedDate || (uploadMode === "historical" ? "" : todayIso),
    );
    setShowUpload(true);
  };

  const uploadWithPassword = async (file: File, password?: string) => {
    setUploading(true);
    try {
      const result = await api.uploadSnapshot(file, password);
      prepareSnapshotPreview(result);
      setShowPasswordDialog(false);
      setPendingPdfFile(null);
      setPdfPassword("");
    } catch (err: any) {
      if (err.code === "PASSWORD_REQUIRED") {
        setPendingPdfFile(file);
        setShowPasswordDialog(true);
      } else if (err.code === "CONTRACT_NOTE_DETECTED" && portfolioId && !isPMS) {
        setPendingContractNoteFile(file);
        setShowContractNote(true);
        toast({
          title: "Contract note detected",
          description: "It was blocked from the holdings importer and moved to transaction review.",
        });
      } else {
        toast({ title: "Upload failed", description: err.message || "Unknown error", variant: "destructive" });
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const allFiles = Array.from(files);
    const allImages = allFiles.every(f => /\.(png|jpg|jpeg|webp)$/i.test(f.name));

    if (allImages && allFiles.length > 1) {
      setUploadedFileType("Screenshot");
      setUploading(true);
      try {
        const result = await api.uploadSnapshot(allFiles);
        prepareSnapshotPreview(result);
      } catch (err: any) {
        toast({ title: "Upload failed", description: err.message || "Unknown error", variant: "destructive" });
      } finally {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
      return;
    }

    const file = allFiles[0];
    const ext = file.name.toLowerCase();
    const isPdfFile = ext.endsWith(".pdf");
    const isScreenshot = /\.(png|jpg|jpeg|webp)$/.test(ext);
    setUploadedFileType(isScreenshot ? "Screenshot" : isPdfFile ? "PDF" : "Excel");
    await uploadWithPassword(file);
  };

  const handlePasswordSubmit = async () => {
    if (!pendingPdfFile || !pdfPassword.trim()) return;
    await uploadWithPassword(pendingPdfFile, pdfPassword.trim());
  };

  const handleConfirmImport = async () => {
    if (!preview) return;
    const canonicalDate = snapshotDateToIso(snapshotDate);
    if (!canonicalDate || canonicalDate > todayIso) {
      toast({
        title: "Choose a valid statement date",
        description: "The date must be a real date and cannot be in the future.",
        variant: "destructive",
      });
      return;
    }
    setUploading(true);
    try {
      const result = await api.confirmSnapshot({
        holdings: preview.preview,
        asOfDate: canonicalDate,
        historical: uploadMode === "historical",
        sourceName: uploadMode === "historical"
          ? `${portfolioName || "Direct Equity"} - Historical ${uploadedFileType} Snapshot`
          : portfolioName
            ? `${portfolioName} - ${uploadedFileType} Upload`
            : `${uploadedFileType} Upload`,
        portfolioId: portfolioId || null,
      });
      const savedPortfolioId = result?.snapshot?.portfolioId || portfolioId;
      if (savedPortfolioId) {
        queryClient.invalidateQueries({ queryKey: ["portfolio-snapshots", savedPortfolioId] });
      }
      queryClient.invalidateQueries({ queryKey: ["snapshots-none"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
       if (uploadMode === "current") setSelectedSnapshotId(null);
      trackEvent("snapshot_import_succeeded", {
        import_mode: uploadMode,
        file_type: uploadedFileType.toLowerCase(),
        holding_count: Number(preview.totalHoldings) || 0,
      });
      toast({
        title: uploadMode === "historical" ? "Historical snapshot saved" : "Snapshot imported successfully",
        description: uploadMode === "historical"
          ? `${preview.totalHoldings} holdings saved as of ${formatAssetDate(canonicalDate)}. Your newer current snapshot was not replaced.`
          : `${preview.totalHoldings} holdings saved`,
      });
      setShowUpload(false);
      setPreview(null);
      setSnapshotDate("");
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const startSnapshotUpload = (mode: "current" | "historical") => {
    setUploadMode(mode);
    setPreview(null);
    setSnapshotDate(mode === "historical" ? suggestedHistoricalDate || "" : todayIso);
    fileInputRef.current?.click();
  };

  const filterAndSliceHoldings = (source: any[], applyOwnerScope: boolean, historical = false) => source.flatMap((h: any) => {
    if (isRemovedStockHolding(h)) return [];
    if (applyOwnerScope && !matchesSelectedHolding(h)) return [];
    const categoryHolding = historical || stockCategoryFilter === "all"
      ? h
      : sliceStockGroup(h, stockCategoryFilter);
    if (!categoryHolding) return [];
    if (searchQuery && !categoryHolding.companyName.toLowerCase().includes(searchQuery.toLowerCase())) return [];
    if (sectorFilter !== "all" && (categoryHolding.sector || "Other") !== sectorFilter) return [];
    if (!historical && showNeedsReview && !categoryHolding.needsReview) return [];
    return [categoryHolding];
  });
  const historicalSourceHoldings = historicalStocksView
    && validHistoricalStocksDate
    && !loadingDatedStocks
    && !datedStocksError
    && datedStocksResponse?.to === stockEndDate
    && datedStocksResponse?.from === (stockPeriodMode ? stockPeriodStart : stockEndDate)
    ? mapDirectStockDatedRows(
      datedStocksResponse.investments || [],
      directHistoryScope.entityIds,
      directHistoryScope.includeUnassigned,
      holdingsListing,
      stockPeriodMode ? { from: stockPeriodStart, to: stockEndDate } : undefined,
    )
    : [];
  const historicalStocksReady = historicalStocksView
    && validHistoricalStocksDate
    && !loadingDatedStocks
    && !datedStocksError
    && datedStocksResponse?.to === stockEndDate
    && datedStocksResponse?.from === (stockPeriodMode ? stockPeriodStart : stockEndDate);
  const historicalFilteredHoldings = filterAndSliceHoldings(historicalSourceHoldings, false, true);
  const filteredHoldings = filterAndSliceHoldings(holdings || [], true);
  const consolidatedFilteredHoldings = filterAndSliceHoldings(consolidatedHoldings || [], false);
  const displayedHoldings = isDirectEquity && !isSubPortfolio
    ? historicalStocksView ? historicalFilteredHoldings : consolidatedFilteredHoldings
    : filteredHoldings;
  const historicalSummaries = summarizeDirectStockDatedRows(historicalFilteredHoldings);
  const periodPortfolioReturns = stockPeriodMode ? historicalSummaries.map(summary => {
    const rows = historicalFilteredHoldings.filter(row => row.currency === summary.currency)
      .map(row => ({ ...row, groupId: "period-portfolio" }));
    const result = directStockDatedGroupXirr(rows, true)["period-portfolio"];
    return { currency: summary.currency, value: result?.value ?? null,
      estimatedCount: result?.estimatedCount ?? 0,
      includedCount: result?.includedCount ?? 0, excludedCount: result?.excludedCount ?? rows.length };
  }) : [];
  const periodDemergerReturns = stockPeriodMode ? directStockDatedPairReturns(historicalFilteredHoldings) : [];
  const historicalCoverageCount = historicalFilteredHoldings.filter((holding: any) =>
    holding.incompleteHistoricalCoverage || holding.quantity == null || holding.currentValue == null).length;
  const historicalIndustryCurrencies = Array.from(new Set(
    historicalFilteredHoldings.filter((holding: any) => holding.currentValue != null)
      .map((holding: any) => (holding.currency || "INR").toUpperCase()),
  )).sort() as CurrencyCode[];
  const displayedValuationCoverage = useMemo(
    () => summarizeValuations(displayedHoldings),
    [displayedHoldings],
  );
  const selectedStockGroupName = COMBINED_STOCK_GROUPS.find(group => group.id === stockCategoryFilter)?.name
    || stockCategories?.find(category => category.id === stockCategoryFilter)?.name || "Selected group";
  const directHistory = stockCategoryFilter === "all" ? allDirectHistory
    : allDirectHistory ? stockGroupHistory(allDirectHistory, displayedHoldings) : undefined;
  const xirrColumns = stockXirrColumns(directHistory, displayedHoldings, holdingsListing,
    !searchQuery && sectorFilter === "all" && !showNeedsReview && stockCategoryFilter === "all" && !isSubPortfolio);
  const positionXirr = (h: any) => xirrColumns.positions.get(`${h.entityId || ""}:holding:${h.id}`);
  const loadingDirectHistory = loadingDirectHistoryQuery || (stockCategoryFilter !== "all" && loadingConsolidatedHoldings);
  const portfolioCardHoldings = historicalStocksView
    ? historicalFilteredHoldings
    : filterAndSliceHoldings(consolidatedHoldings || [], false);
  const directPortfolioCards = Array.from(
    portfolioCardHoldings
      .reduce((groups: Map<string, any>, holding: any) => {
      const label = holding.scopeLabel || holding.entityName || "Unassigned";
      const current = groups.get(label) || {
        label,
        holdings: 0,
        currentValue: 0,
        valuesByCurrency: {} as Record<string, number>,
        snapshotDate: holding.snapshotDate,
        portfolios: new Set<string>(),
      };
      current.holdings += 1;
      if (historicalStocksView) {
        const currency = (holding.currency || "INR").toUpperCase();
        if (holding.currentValue != null) {
          current.valuesByCurrency[currency] = (current.valuesByCurrency[currency] || 0) + holding.currentValue;
        }
      } else {
        current.currentValue += Number(holding.currentValue) || 0;
      }
      if (holding.portfolioName) current.portfolios.add(holding.portfolioName);
      groups.set(label, current);
      return groups;
    }, new Map<string, any>()).values(),
  );

  const entityOptions = Array.from(new Set((holdings || []).map((h: any) => h.entityName).filter(Boolean))).sort() as string[];
  const entityChoices = (entitiesList || []) as { id: string; name: string }[];
  const showEntityColumn = (holdings?.length ?? 0) > 0 && (entityChoices.length > 0 || entityOptions.length > 0);

  const totalCurrentValue = filterAndSliceHoldings(
    isDirectEquity && !isSubPortfolio ? consolidatedHoldings || [] : holdings || [],
    !isDirectEquity || isSubPortfolio,
  )
    .reduce((s: number, h: any) => s + (h.currentValue || 0), 0);

  // The server classification covers the whole snapshot. When the sidebar
  // master entity filter is active, re-scope each classification row's value
  // to only the filtered holdings (joined by ticker/company name) and drop
  // rows that have no value in scope, recomputing percentages.
  const scopedClassification = (() => {
    if (!classification || (!globalEntityFilter.isActive && !localScopeActive)) return classification;
    const byTicker = new Map<string, any>();
    const byName = new Map<string, any>();
    const values = new Map<any, number>();
    for (const row of classification) {
      if (row.ticker) byTicker.set(String(row.ticker).toUpperCase(), row);
      if (row.companyName) byName.set(String(row.companyName).toUpperCase(), row);
      values.set(row, 0);
    }
    for (const h of holdings || []) {
      if (!matchesSelectedHolding(h)) continue;
      const row =
        (h.ticker && byTicker.get(String(h.ticker).toUpperCase())) ||
        (h.companyName && byName.get(String(h.companyName).toUpperCase()));
      if (row) values.set(row, (values.get(row) || 0) + (h.currentValue || 0));
    }
    const kept = classification.filter((row: any) => (values.get(row) || 0) > 0);
    const total = kept.reduce((s: number, row: any) => s + (values.get(row) || 0), 0);
    return kept.map((row: any) => ({
      ...row,
      value: values.get(row) || 0,
      portfolioPct: total > 0 ? ((values.get(row) || 0) / total) * 100 : 0,
    }));
  })();

  useEffect(() => {
    if (classification && activeSnapshotId) {
      queryClient.invalidateQueries({ queryKey: ["holdings", activeSnapshotId] });
    }
  }, [classification]);

  const activeSnapshot = snapshots?.find((s: any) => s.id === activeSnapshotId);
  const EntryContainer = entryMenuInParent ? AssetEntryAction : AssetEntryMenu;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-portfolio-title">
            {portfolioName || "Portfolio Snapshots"}
          </h2>
          <p className="text-muted-foreground">
            {portfolioMeta?.manager ? `${portfolioMeta.manager} — ` : ""}
            Upload your equity register and browse holdings.
            {portfolioCurrency !== "INR" && <span className="ml-1 text-xs opacity-70">({portfolioCurrency})</span>}
          </p>
        </div>
        {!historicalStocksView && <EntryContainer>
          <input ref={fileInputRef} type="file" accept=".xlsx,.csv,.xls,.pdf,.png,.jpg,.jpeg,.webp" multiple className="hidden" onChange={handleFileUpload} data-testid="input-file-upload" />
          {portfolioId && isDirectEquity && (
            <StockMergerDialog portfolioId={portfolioId} />
          )}
          {portfolioId && isDirectEquity && (
            <Button variant="outline" onClick={() => setShowCategoryManager(true)} data-testid="button-create-stock-subcategory">
              <Plus className="mr-2 h-4 w-4" /> Create subcategory
            </Button>
          )}
          {portfolioId && !isPMS && (
            <ManualTradeDialog
              portfolios={[{ id: portfolioId, name: (portfolioMeta as any)?.name || "Direct Equity", type: (portfolioMeta as any)?.type || "DIRECT_EQUITY" }]}
              nameLabel="Stock name"
              testIdPrefix="de-trade"
            />
          )}
          {portfolioId && !isPMS && (
            <Button variant="outline" onClick={() => {
              setPendingContractNoteFile(null);
              setShowContractNote(true);
            }} data-testid="button-import-contract-note">
              Import Contract Note
            </Button>
          )}
          {isDirectEquity && (
            <Button
              variant="outline"
              onClick={() => startSnapshotUpload("historical")}
              disabled={uploading}
              data-testid="button-upload-historical-snapshot"
            >
              <CalendarPlus className="mr-2 h-4 w-4" />
              {suggestedHistoricalDate
                ? `Upload as of ${formatAssetDate(suggestedHistoricalDate)}`
                : "Upload Historical Snapshot"}
            </Button>
          )}
          <Button onClick={() => startSnapshotUpload("current")} disabled={uploading} data-testid="button-upload-snapshot">
            <Upload className="mr-2 h-4 w-4" /> {uploading ? "Uploading..." : "Import Snapshot"}
          </Button>
        </EntryContainer>}
      </div>

      {isDirectEquity && !isSubPortfolio && <DatedStockHistoryPanel
        periodActive={stockPeriodMode}
        onPeriod={() => {
          setStockPeriodDraft({ from: stockPeriodStart, to: stockEndDate });
          setStockPeriodMode(true);
        }}
        onHistoryMode={() => setStockPeriodMode(false)}
        periodContent={<div className="space-y-3">
          <p className="text-sm text-muted-foreground">Choose dates, then click Calculate period XIRR.
            Annualised returns use the existing dated positions and recorded cash flows and appear in the holdings table below.</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">Start date
              <Input type="date" aria-label="Direct stocks start date" data-testid="input-direct-stocks-start-date"
                min={stockMinimumDate} max={draftPeriodEnd} value={stockPeriodDraft.from}
                onChange={event => setStockPeriodDraft(draft => ({ ...draft, from: event.target.value }))} />
            </label>
            <label className="text-sm">End date / holdings date
              <Input type="date" aria-label="Direct stocks period end date"
                min={stockMinimumDate} max={todayIso} value={stockPeriodDraft.to}
                data-testid="input-direct-stocks-period-end-date"
                onChange={event => setStockPeriodDraft(draft => ({ ...draft, to: event.target.value }))} />
            </label>
            <Button data-testid="button-calculate-direct-stocks-period-xirr"
              disabled={!stockPeriodDraft.to || !validDraftPeriod || loadingDatedStocks}
              onClick={() => {
                if (!periodDatesPending) {
                  void retryDatedStocks();
                } else {
                  setStockPeriodStart(stockPeriodDraft.from);
                  setHoldingsDate(draftPeriodEnd === todayIso ? "" : draftPeriodEnd);
                }
              }}>
              {loadingDatedStocks ? "Calculating…" : "Calculate period XIRR"}
            </Button>
            <Button variant="outline" onClick={() => { setHoldingsDate(""); setStockPeriodMode(false); }}>
              Current holdings
            </Button>
          </div>
          <p className="text-sm text-muted-foreground" role="status" data-testid="direct-stocks-calculated-period">
            {loadingDatedStocks
              ? `Calculating period XIRR: ${stockPeriodStart} to ${stockEndDate} (annualised).`
              : datedStocksError
                ? `Could not calculate period XIRR for ${stockPeriodStart} to ${stockEndDate}. Try again.`
                : `Results below are for ${stockPeriodStart} to ${stockEndDate} (annualised).`}
            {periodDatesPending && " Dates changed—not yet calculated. Click Calculate period XIRR to update the results."}
          </p>
          {(!stockPeriodDraft.to || !validDraftPeriod) && <p className="text-sm text-destructive">
            Choose valid dates with the start before the end and neither date in the future.
          </p>}
        </div>}
        entityIds={directHistoryScope.entityIds} includeUnassigned={directHistoryScope.includeUnassigned}
        scopeLabel={directHistoryScope.label} currentHoldings={consolidatedHoldings || []}
        visibleHoldings={displayedHoldings} currentLoading={loadingConsolidatedHoldings}
        tableScopeLabel={[
          stockCategoryFilter !== "all" ? selectedStockGroupName : "",
          searchQuery ? `Search: ${searchQuery}` : "",
          sectorFilter !== "all" ? sectorFilter : "",
          showNeedsReview ? "Needs review" : "",
        ].filter(Boolean).join(" · ") || "All stocks"}
        onShowAllStocks={() => { setStockCategoryFilter("all"); setSearchQuery(""); setSectorFilter("all"); setShowNeedsReview(false); }} />}

      {!historicalStocksView && portfolioId && (
        <StockCategoryManagerDialog
          portfolioId={portfolioId}
          open={showCategoryManager}
          onOpenChange={setShowCategoryManager}
        />
      )}
      {!historicalStocksView && <Dialog open={!!categoryHolding} onOpenChange={(open) => { if (!open) setCategoryHolding(null); }}>
        <DialogContent className="max-w-md" data-testid="dialog-assign-stock-subcategory">
          <DialogHeader>
            <DialogTitle>Investment history and strategy allocation</DialogTitle>
          </DialogHeader>
          {categoryHolding && portfolioId && (
            <div className="space-y-4">
              <div>
                <div className="font-medium">{categoryHolding.companyName}</div>
                <div className="text-sm text-muted-foreground">
                  {[categoryHolding.entityName, categoryHolding.ticker || categoryHolding.isin].filter(Boolean).join(" · ")}
                </div>
              </div>
              <div className="rounded-md border bg-muted/30 p-3">
                <Button data-testid="button-stock-reconstruct-history" onClick={() => navigate(`/portfolio/stock/${encodeURIComponent(categoryHolding.portfolioId || portfolioId)}/${encodeURIComponent(categoryHolding.snapshotId || activeSnapshotId)}/${encodeURIComponent(categoryHolding.id)}`)}>
                  Reconstruct history
                </Button>
                <p className="mt-2 text-xs text-muted-foreground">Review purchases, sales and other dated transactions. Nothing is saved until you review and confirm.</p>
              </div>
              {categoryHolding.stockCategoryAllocationNeedsReview && (
                <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  This stock had an older strategy tag shared across more than one owner. It has not been applied here. Enter the intended quantities below to make this owner’s allocation explicit.
                </div>
              )}
              <div>
                <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Strategy quantities</div>
                <StockCategorySelector
                  portfolioId={categoryHolding.portfolioId || portfolioId}
                  holding={categoryHolding}
                  allowCreate={false}
                  onSaved={() => setCategoryHolding(null)}
                />
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCategoryHolding(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}

      {isDirectEquity && !isSubPortfolio && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-muted-foreground" />
            <Select value={effectiveLocalScope} onValueChange={(value) => {
              setLocalScope(value);
              setSelectedSnapshotId(null);
              setSectorFilter("all");
            }}>
              <SelectTrigger className="w-[240px]" data-testid="select-direct-stocks-scope">
                <SelectValue placeholder="View as..." />
              </SelectTrigger>
              <SelectContent>
                {familyGroups.map((group: any) => (
                  <SelectItem key={group.id} value={`group:${group.id}`}>{group.name}</SelectItem>
                ))}
                {(entitiesList || []).map((entity: any) => (
                  <SelectItem key={entity.id} value={`entity:${entity.id}`}>{entity.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label hidden={stockPeriodMode} className="text-xs font-medium text-muted-foreground">
            {stockPeriodMode ? "End date / holdings date" : "Holdings date"}
            <Input type="date" className="mt-1 w-40" aria-label="Direct stocks holdings date"
              data-testid="input-direct-stocks-holdings-date" min={stockMinimumDate} max={todayIso}
              value={holdingsDate || todayIso}
              onChange={event => setHoldingsDate(event.target.value === todayIso ? "" : event.target.value)} />
          </label>
          {!stockPeriodMode && <Button variant="outline" size="sm" disabled={!holdingsDate && !stockPeriodMode}
            data-testid="button-direct-stocks-current" onClick={() => { setHoldingsDate(""); setStockPeriodMode(false); }}>
            Current holdings
          </Button>}
          <Select
            value={historicalStocksView ? "all" : stockCategoryFilter}
            disabled={historicalStocksView}
            onValueChange={(value) => {
              setStockCategoryFilter(value);
              setSectorFilter("all");
              trackEvent("stock_subcategory_filter_changed", { filtered: value !== "all" });
            }}
          >
            <SelectTrigger className="w-[220px]" data-testid="select-stock-subcategory-filter">
              <SelectValue placeholder="All stocks" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All stocks</SelectItem>
              {COMBINED_STOCK_GROUPS.map(group => (
                <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>
              ))}
              {(stockCategories || []).map((category: any) => (
                <SelectItem key={category.id} value={category.id}>{category.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="ml-auto flex items-center rounded-md border border-border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("list")}
              data-testid="button-direct-stocks-view-list"
            >
              <List className="size-3.5" /> List
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "portfolios" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("portfolios")}
              data-testid="button-direct-stocks-view-portfolios"
            >
              <LayoutGrid className="size-3.5" /> Portfolios
            </button>
          </div>
        </div>
      )}

      {isDirectEquity && !isSubPortfolio && (
        !historicalStocksView && (
        <Card className="border-primary/20" data-testid="card-direct-stocks-portfolio-xirr">
          <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <TrendingUp className="size-5" />
              </div>
              <div>
                <p className="text-sm font-semibold">{stockCategoryFilter === "all" ? "Direct Stocks Portfolio XIRR" : `${selectedStockGroupName} XIRR`}</p>
                <p className="text-xs text-muted-foreground">
                  {stockCategoryFilter === "all" ? "Since inception" : "Visible current holdings"} · reconciled cash flows · {directHistoryScope.label}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => void refreshDirectHistory()}
                  disabled={refreshingDirectHistory}
                  data-testid="button-refresh-direct-stock-xirr"
                >
                  <RefreshCw className={`mr-1.5 size-3.5${refreshingDirectHistory ? " animate-spin" : ""}`} />
                  {refreshingDirectHistory ? "Refreshing XIRR…" : "Refresh XIRR"}
                </Button>
              </div>
            </div>
            {loadingDirectHistory ? (
              <Skeleton className="h-9 w-28" />
            ) : directHistoryError ? (
              <span className="text-sm font-medium text-muted-foreground">Unavailable</span>
            ) : !(directHistory?.currencies || []).length ? (
              <span className="text-sm font-medium text-muted-foreground">No history available</span>
            ) : (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2" data-private>
                {(directHistory.currencies || []).map((currencyReport: any) => {
                  const consolidated = currencyReport.consolidated;
                  const xirr = consolidated?.xirrPct;
                  const coverage = consolidated?.xirrCoverage;
                  const isCoveredHistory = (coverage?.excludedPositionCount || 0) > 0;
                  return (
                    <div key={currencyReport.currency} className="text-right">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {currencyReport.currency}
                      </p>
                      {isCoveredHistory && (
                        <p className="text-[10px] font-semibold text-muted-foreground">Covered-history XIRR</p>
                      )}
                      <p
                        className={`text-2xl font-bold tabular-nums ${
                          xirr == null ? "text-muted-foreground" : xirr >= 0 ? "text-emerald-600" : "text-rose-600"
                        }`}
                        data-testid={`text-direct-stocks-portfolio-xirr-${currencyReport.currency}`}
                      >
                        {xirr == null ? "Unavailable" : fmtPct(xirr)}
                      </p>
                      {isCoveredHistory && (
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          {coverage.includedPositionCount} included · {coverage.excludedPositionCount} excluded
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
          {directHistoryError && <p role="alert" className="px-5 pb-3 text-sm text-destructive">
            Could not refresh XIRR. Try again.
          </p>}
          <div className="border-t px-5 py-3 text-xs text-muted-foreground" data-testid="direct-stocks-return-guide">
            <p className="mb-2 font-semibold text-foreground">How to read the returns</p>
            <dl className="space-y-2">
              <div><dt className="inline font-semibold text-foreground">Lifetime XIRR (Overall): </dt>
                <dd className="inline">Includes earlier purchases, sales and dividends, even from investments fully sold before buying again. Earlier profitable sales can make this positive while the current holding is down.</dd></div>
              <div><dt className="inline font-semibold text-foreground">Current Holdings XIRR: </dt>
                <dd className="inline">Covers the current investment cycle since the last full exit, including purchases, partial sales, dividends and the dated value of shares still held. It is not the price change alone.</dd></div>
              <div><dt className="inline font-semibold text-foreground">Unrealised gain/loss %: </dt>
                <dd className="inline">Compares the value of shares still held with their remaining purchase cost. It is not annualised and excludes realised sales and dividends.</dd></div>
            </dl>
            <p className="mt-2">Both XIRR measures are annualised. Over a short holding period, an annualised gain or loss can be much larger than the percentage price change. Returns use the displayed dated valuation, not necessarily today's price.</p>
            {(directHistory?.currencies || []).some(
              (currencyReport: any) => (currencyReport.consolidated?.xirrCoverage?.excludedPositionCount || 0) > 0
            ) && (
              <p className="mt-2 font-medium">
                Covered-history XIRR uses only included positions. Excluded history does not contribute cash flows or ending values; this is not a complete lifetime return.
              </p>
            )}
          </div>
        </Card>
        )
      )}
      {!historicalStocksView && <ValuationCoverageNotice
        coverage={displayedHoldings.length > 0
          ? displayedValuationCoverage
          : (activeSnapshot as any)?.valuationCoverage
          || (activeSnapshot as any)?.coverage
          || (holdings as any)?.valuationCoverage
          || (holdings as any)?.coverage
          || (consolidatedHoldings as any)?.valuationCoverage
          || (consolidatedHoldings as any)?.coverage}
      />}

      {/* Snapshot Selector */}
      {!historicalStocksView && (snapshots || []).length > 0 && (!isDirectEquity || isSubPortfolio || localScopeActive || globalEntityFilter.isActive) && (
        <Card>
          <CardContent className="pt-4">
            <div className="flex flex-wrap items-center gap-4">
              <Select value={activeSnapshotId || ""} onValueChange={setSelectedSnapshotId}>
                <SelectTrigger className="w-[280px]" data-testid="select-snapshot">
                  <SelectValue placeholder="Select snapshot" />
                </SelectTrigger>
                <SelectContent>
                  {selectableSnapshots.map((s: any) => (
                    <SelectItem key={s.id} value={s.id}>
                      {formatAssetDate(s.asOfDate)} — {s.sourceName || "Upload"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {activeSnapshot && (
                <>
                  <Badge variant="outline" className="font-mono text-xs" data-private data-testid="direct-stocks-snapshot-total">
                    {formatCurrencyPlain(totalCurrentValue, portfolioCurrency)}
                    {localScopeActive ? ` — ${localEntityFilter.label}` : globalEntityFilter.isActive ? ` — ${globalEntityFilter.label}` : " total"}
                  </Badge>
                  {(() => {
                    const liveRows = displayedHoldings;
                    const live = liveRows.filter((h: any) =>
                      h.valuation
                        ? h.valuation.status === "current" && h.valuation.source !== "statement" && h.valuation.source !== "manual"
                        : h.livePriced,
                    ).length;
                    return live > 0 ? (
                      <Badge variant="secondary" className="text-xs" data-testid="badge-live-prices">
                        Live prices · {live}/{liveRows.length}
                      </Badge>
                    ) : null;
                  })()}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Snapshot actions"
                        title="Snapshot actions"
                        data-testid="button-snapshot-menu"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {(holdings || []).some((h: any) => !h.purchaseDate) && (
                        <DropdownMenuItem onClick={() => backfillDatesMut.mutate()} disabled={backfillDatesMut.isPending} data-testid="button-restore-dates">
                          <CheckCircle className="h-4 w-4 mr-2" /> {backfillDatesMut.isPending ? "Restoring dates..." : "Restore missing dates"}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setConfirmDeleteSnapshot(true)} data-testid="button-delete-snapshot">
                        <Trash2 className="h-4 w-4 mr-2" /> Delete snapshot
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {activeSnapshotId || historicalStocksView ? (
        <Tabs defaultValue="holdings" className="space-y-4">
          <TabsList>
              <TabsTrigger value="holdings">Holdings</TabsTrigger>
              <TabsTrigger value="classification">
                <PieChartIcon className="size-3.5 mr-1" />Market Cap
              </TabsTrigger>
              <TabsTrigger value="industry">
                <PieChartIcon className="size-3.5 mr-1" />Industry
              </TabsTrigger>
            </TabsList>

          <TabsContent value="holdings" className="space-y-4">
            <div className="flex flex-wrap gap-3 items-center">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input placeholder="Search company..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="pl-10 w-[250px]" data-testid="input-search-holdings" />
              </div>
              {(() => {
                const sectors = Array.from(new Set(displayedHoldings.map((h: any) => h.sector || "Other"))).sort();
                return sectors.length > 0 ? (
                  <Select value={sectorFilter} onValueChange={setSectorFilter}>
                    <SelectTrigger className="w-[200px]" data-testid="select-sector-filter">
                      <SelectValue placeholder="All Sectors" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Sectors ({displayedHoldings.length})</SelectItem>
                      {(sectors as string[]).map((s: string) => {
                        const count = displayedHoldings.filter((h: any) => (h.sector || "Other") === s).length;
                        return <SelectItem key={s} value={s}>{s} ({count})</SelectItem>;
                      })}
                    </SelectContent>
                  </Select>
                ) : null;
              })()}
              <Select value={holdingsListing} onValueChange={(value: "alphabetical" | "industry") => setHoldingsListing(value)}>
                <SelectTrigger className="w-[180px]" data-testid="select-holdings-listing">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="alphabetical">Alphabetical</SelectItem>
                  <SelectItem value="industry">Group by industry</SelectItem>
                </SelectContent>
              </Select>
              {!isSubPortfolio && !historicalStocksView && (
                <Button variant={showNeedsReview ? "default" : "outline"} size="sm" onClick={() => setShowNeedsReview(!showNeedsReview)} data-testid="button-needs-review-filter">
                  <AlertTriangle className="mr-1 h-3.5 w-3.5" /> Import review
                </Button>
              )}
            </div>

            <div className="space-y-4" data-testid={historicalStocksView ? "direct-stock-dated-holdings" : undefined}>
            {isDirectEquity && !historicalStocksView && directHistory?.currencies?.some((c: any) =>
              c.securities?.some((s: any) => s.historyEvidenceNote?.startsWith("Allocation-attributed XIRR:"))) && (
              <details className="rounded-md border px-3 py-2 text-sm" data-testid="demerger-xirr-evidence">
                <summary className="cursor-pointer">Demerger XIRR — published cost-allocation attribution</summary>
                <p className="mt-2">Each company's XIRR allocates the remaining original dated acquisition payments using the published cost split.
                  Earlier receipts stay with the original company. The combined XIRR uses actual cash flows and counts each payment only once.</p>
                <ul className="mt-2">{directHistory.currencies.flatMap((c: any) => c.securities || [])
                  .filter((s: any) => s.historyEvidenceNote?.startsWith("Allocation-attributed XIRR:"))
                  .map((s: any) => <li key={`${s.entityId}:${s.currency}:${s.securityKey}`}>{s.name} · {s.entityName}</li>)}</ul>
              </details>
            )}
            {historicalStocksView && validHistoricalStocksDate && !loadingDatedStocks && !datedStocksError
              && historicalStocksReady && (
              <>
                <section className="rounded-md border px-3 py-2 text-sm" data-testid="direct-stock-dated-summary">
                  {stockPeriodMode && <p className="mb-2 font-medium">
                    Period XIRR: {stockPeriodStart} to {stockEndDate} (annualised)
                  </p>}
                  {periodPortfolioReturns.map(result => <p key={result.currency}
                    data-testid={`direct-stock-period-combined-${result.currency}`} className="mb-2 font-medium">
                    {result.excludedCount > 0 ? "Partial combined period XIRR" : "Combined period XIRR"}{result.estimatedCount > 0 ? " (estimated)" : ""} ({result.currency}): {result.value == null
                      ? "Unavailable — no supported combination of opening values, cash flows and closing values."
                      : `${result.value.toFixed(2)}%`}
                    {result.excludedCount > 0 && <span className="block text-xs font-normal text-muted-foreground">
                      {result.includedCount} positions included · {result.excludedCount} excluded.
                      {" "}Not the whole selected portfolio. Incomplete demerger pairs are excluded together.
                    </span>}
                    {result.estimatedCount > 0 && <span className="block text-xs font-normal text-muted-foreground">
                      {result.estimatedCount} positions use estimated coverage or earlier available prices.
                      {" "}Where an approved opening statement is later than the selected start, its actual date is used; see dated evidence below.
                    </span>}
                  </p>)}
                  {periodDemergerReturns.map(pair => <p key={pair.id}
                    data-testid="direct-stock-demerger-period-return" className="mb-2 text-xs">
                    <strong>{pair.entityName} · Demerger pair only — period XIRR ({pair.currency}): {pair.value.toFixed(2)}%</strong>
                    <span className="block text-muted-foreground">{pair.names}. Included once in the headline return.
                      {" "}The individual company cells are blank because the period crosses the non-cash demerger;
                      this is their joint return, not a separate return for each company.</span>
                  </p>)}
                  {periodDemergerReturns.length > 0 && <p className="mb-2 text-xs text-muted-foreground">
                    The demerger-pair figures are not the owners' whole-portfolio returns. The headline pools all supported stocks' opening values,
                    actual cash flows and closing values; losses elsewhere can outweigh gains in these pairs.
                  </p>}
                  <div className="flex flex-wrap gap-x-6 gap-y-1">
                    {historicalSummaries.map(summary => (
                      <p key={summary.currency}>
                        {summary.valuedCount === 0
                          ? `Valuation unavailable (${summary.currency}) · ${summary.count} stocks`
                          : `${summary.missingCoverage > 0 ? "Known subtotal" : "Historical value"} (${summary.currency})`}
                        {summary.valuedCount > 0 && <> · {summary.count} stocks:{" "}
                          <strong data-private>{formatCurrencyPlain(summary.knownValue, summary.currency as CurrencyCode)}</strong>
                        </>}
                      </p>
                    ))}
                    {!historicalSummaries.length && <p>No recorded positions in this owner scope on the selected date.</p>}
                  </div>
                  {historicalCoverageCount > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {historicalCoverageCount} position{historicalCoverageCount === 1 ? "" : "s"} have incomplete quantity or value coverage; see the dated rows.
                    </p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    Cost is the remaining-share average cost from reconciled dated trades; gains are unrealized.
                    {stockPeriodMode
                      ? "Period XIRR uses the opening value at the start date, recorded cash flows after that date through the end date, and the closing value at the end date. Exited positions are included. Earlier available prices retain their actual observation dates."
                      : "Overall XIRR includes prior exits and re-entries; Current Holdings XIRR covers the open investment cycle. Returns end at the displayed price date."}
                    {" "}Missing evidence leaves metrics unavailable; blank fields do not mean zero.
                  </p>
                  <details className="mt-2 text-xs" data-testid="direct-stock-dated-performance-evidence">
                    <summary className="cursor-pointer">Dated cost, gains and XIRR evidence</summary>
                    <ul className="mt-2 space-y-2">
                      {historicalFilteredHoldings.map((h: any) => {
                        const p = h.historicalPerformance;
                        return <li key={h.id}>
                          <strong>{h.companyName} · {h.entityName || "Unassigned"}</strong>
                          {h.historyEvidenceNote?.startsWith("Allocation-attributed XIRR:") && <p>{h.historyEvidenceNote}</p>}
                          <p data-private>Remaining cost: {p?.purchaseValue == null ? "Unavailable" : formatCurrencyPlain(p.purchaseValue, h.currency as CurrencyCode)} ·
                            Realized gain: {p?.realizedGain == null ? "Unavailable" : formatCurrencyPlain(p.realizedGain, h.currency as CurrencyCode)} ·
                            Total gain including income less fees: {p?.totalGain == null ? "Unavailable" : formatCurrencyPlain(p.totalGain, h.currency as CurrencyCode)}</p>
                          {p?.costReasons?.length > 0 && <p>Cost / gains: {p.costReasons.join(" ")}</p>}
                          {stockPeriodMode && <p data-private>
                            Opening value: {p?.periodStartValue == null ? "Unavailable" : formatCurrencyPlain(p.periodStartValue, h.currency as CurrencyCode)} ·
                            Closing value: {p?.periodEndValue == null ? "Unavailable" : formatCurrencyPlain(p.periodEndValue, h.currency as CurrencyCode)} ·
                            Recorded period cash flows: {p?.periodFlows?.length || 0}
                          </p>}
                          {stockPeriodMode && p?.periodReturnReason && <p>{p.periodReturnReason}</p>}
                          {stockPeriodMode && p?.periodStartDate && <p>Actual period opening: {p.periodStartDate}</p>}
                          {p?.returnReasons?.length > 0 && <p>{stockPeriodMode ? "Period XIRR" : "Overall XIRR"}: {p.returnReasons.join(" ")}</p>}
                          {!stockPeriodMode && p?.currentHoldingsXirrReason && <p>Current Holdings XIRR: {p.currentHoldingsXirrReason}</p>}
                          {!p && <p>Dated performance evidence is unavailable.</p>}
                        </li>;
                      })}
                    </ul>
                  </details>
                  {historicalCoverageCount > 0 && (
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer">Unresolved dated positions ({historicalCoverageCount})</summary>
                      <ul className="mt-2 space-y-1">
                        {historicalFilteredHoldings.filter((h: any) =>
                          h.incompleteHistoricalCoverage || h.quantity == null || h.currentValue == null
                        ).map((h: any) => (
                          <li key={h.id}>
                            {h.companyName} · {h.entityName || "Unassigned"}:{" "}
                            {h.currentValueNote || h.nameCaption || "Dated quantity or valuation unavailable."}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </section>
              </>
            )}
            {historicalStocksView && !validHistoricalStocksDate ? (
              <Card><CardContent className="p-5">
                <p role="alert" className="text-sm text-destructive">
                  {stockPeriodMode
                    ? `Choose valid dates with the start before the end and neither date after ${todayIso}.`
                    : `Choose a valid holdings date from 1 April 2026 through ${todayIso}.`}
                </p>
              </CardContent></Card>
            ) : historicalStocksView && loadingDatedStocks ? (
              <Skeleton data-testid="direct-stocks-loading" className="h-[400px] w-full rounded-lg" />
            ) : historicalStocksView && datedStocksError ? (
              <Card><CardContent className="flex items-center justify-between gap-3 p-5">
                <p role="alert" className="text-sm text-destructive">
                  {(datedStocksQueryError as Error)?.message || "Dated stock holdings could not be loaded."}
                </p>
                <Button variant="outline" onClick={() => void retryDatedStocks()}>Retry dated stocks</Button>
              </CardContent></Card>
            ) : !historicalStocksView && (isDirectEquity && !isSubPortfolio ? loadingConsolidatedHoldings : loadingHoldings) ? (
              <Skeleton className="h-[400px] w-full rounded-lg" />
            ) : !historicalStocksView && isDirectEquity && !isSubPortfolio && consolidatedHoldingsError ? (
              <Card><CardContent className="flex items-center justify-between gap-3 p-5">
                <p role="alert" className="text-sm">Stock holdings could not be loaded. Your saved data has not been changed.</p>
                <Button variant="outline" onClick={() => void retryConsolidatedHoldings()}>Retry loading stocks</Button>
              </CardContent></Card>
            ) : isDirectEquity && !isSubPortfolio
              && (historicalStocksView ? !historicalStocksReady : !portfolioId || !consolidatedHoldings) ? (
              <Skeleton data-testid="direct-stocks-loading" className="h-[400px] w-full rounded-lg" />
            ) : displayedHoldings.length > 0 && viewMode === "list" ? (
              <Card>
                <CardContent className="p-0">
                  <ChevronHoldingsTable
                    testIdPrefix="de"
                    xirrLabel={stockPeriodMode ? "Period XIRR" : isDirectEquity ? "Lifetime XIRR (Overall)" : undefined}
                    purchaseDateLabel={isDirectEquity ? "Purchase / allotment date" : undefined}
                    showCurrentHoldingsXirr={isDirectEquity && !stockPeriodMode}
                    requireCompleteFinancialTotals={historicalStocksView}
                    groupXirr={historicalStocksView ? directStockDatedGroupXirr(historicalFilteredHoldings, stockPeriodMode)
                      : isDirectEquity ? xirrColumns.groups : undefined}
                    deleteEndpoint={isDirectEquity && !historicalStocksView ? (id) => `/api/holdings/${id}` : undefined}
                    editEndpoint={!historicalStocksView ? (id) => `/api/holdings/${id}` : undefined}
                    correctionFamily={historicalStocksView ? undefined : "equity_holding"}
                    editFields={!historicalStocksView && (isMutualFundPortfolio
                      ? [{ key: "name", apiKey: "companyName" }, { key: "folio", apiKey: "accountId" }, { key: "isin", apiKey: "isin" }, { key: "purchaseDate", apiKey: "purchaseDate" }, { key: "quantity", apiKey: "quantity" }, { key: "avgCost", apiKey: "avgCost" }, { key: "marketPrice", apiKey: "marketPrice" }, { key: "purchaseValue", apiKey: "purchaseValue" }, { key: "currentValue", apiKey: "currentValue" }]
                      : [{ key: "name", apiKey: "companyName" }, { key: "isin", apiKey: "isin" }, { key: "folio", apiKey: "accountId", label: "Demat / Account Reference (optional)" }, { key: "purchaseDate", apiKey: "purchaseDate" }, { key: "quantity", apiKey: "quantity" }, { key: "avgCost", apiKey: "avgCost" }, { key: "marketPrice", apiKey: "marketPrice" }, { key: "purchaseValue", apiKey: "purchaseValue" }, { key: "currentValue", apiKey: "currentValue" }]) || undefined}
                    editNotice={!historicalStocksView ? "This row came from an imported portfolio snapshot. Saving records a correction against that source row; it does not silently rewrite the imported statement. Returns, allocation, and any consolidated view will refresh." : undefined}
                    editSaveLabel="Record correction"
                    rowSort={holdingsListing === "alphabetical" ? "name" : "value"}
                    showSerialNumbers={isDirectEquity}
                    rows={displayedHoldings.map((h: any): ChevronRow => ({
                      id: h.id,
                      menuActions: isDirectEquity && !historicalStocksView && canMoveStockToPrivateInvestment(h.companyName || "") &&
                        !h.isAggregate && !h.aggregateOnly && !(h.sourceHoldingIds?.length > 1) &&
                        !(h.totalQuantity != null && Math.abs(h.totalQuantity - Number(h.quantity)) > 1e-6)
                        ? [{ label: "Move to Private Investments", onClick: () => setPrivateMoveHoldingId(h.id) }] : undefined,
                      deleteDisabledReason: h.isAggregate || h.aggregateOnly || h.sourceHoldingIds?.length > 1 ||
                        (h.totalQuantity != null && Math.abs(h.totalQuantity - Number(h.quantity)) > 1e-6)
                        ? "Select All Stocks and open an individual holding to delete the complete entry." : null,
                      deleteRequestBody: {
                        expectedVersion: h.correction?.version || 0,
                        expectedQuantity: Number(h.quantity || 0),
                        expectedEntityId: h.entityId || allPortfolios?.find((p: any) => p.id === (h.portfolioId || portfolioId))?.entityId || null,
                        expectedName: h.companyName,
                      },
                      deleteConfirmText: `Remove ${Number(h.quantity || 0).toLocaleString("en-IN")} shares of ${h.companyName} (${h.entityName || "Unassigned"}) from this snapshot and current totals? Its linked working transaction history will also be excluded, so you can enter fresh data using Add / update. Original evidence is retained for audit. Other owners' holdings are not removed. This is not a sale and creates no proceeds or realized gains.`,
                      name: h.companyName,
                      subLabel: [h.scopeLabel || h.entityName, h.portfolioName].filter(Boolean).join(" · ") || null,
                      groupId: holdingsListing === "alphabetical" ? "all-holdings" : (h.sector || "Other"),
                      groupLabel: holdingsListing === "alphabetical" ? "All Holdings" : (h.sector || "Other"),
                      irr: historicalStocksView ? h.irr : isDirectEquity ? positionXirr(h)?.xirrPct ?? null : selectHoldingXirr(
                        !!h.livePriced,
                        h.irr,
                        computeAnnualizedIRR(h.purchaseValue, h.currentValue, h.purchaseDate),
                      ),
                      currentHoldingsXirr: historicalStocksView ? h.currentHoldingsXirr : positionXirr(h)?.currentHoldingsXirrPct ?? null,
                      currentHoldingsXirrReason: historicalStocksView ? h.currentHoldingsXirrReason : positionXirr(h)?.currentHoldingsXirrReason
                        || positionXirr(h)?.historyEvidenceNote
                        || positionXirr(h)?.reconciliation.warnings[0]
                        || (positionXirr(h)?.currentCycleStartDate ? `Current investment cycle began ${positionXirr(h)!.currentCycleStartDate}. Includes partial sales and dividends.` : "Current-cycle history is loading or unavailable."),
                      quantity: h.companyName?.toLowerCase() === "cash" ? null : h.quantity ?? null,
                      avgCost: h.avgCost ?? null,
                      marketPrice: h.marketPrice ?? null,
                       valuation: h.valuation ?? null,
                       valuationSource: h.livePriced ? "market-close" : "statement",
                       priceDate: historicalStocksView ? h.priceDate ?? null : h.valuation?.asOfDate ?? (activeSnapshot?.asOfDate || null),
                       priceStatus: historicalStocksView ? h.priceStatus : h.valuation?.status,
                       priceNote: historicalStocksView ? h.priceNote : undefined,
                       currentValueNote: historicalStocksView ? h.currentValueNote : undefined,
                       nameCaption: historicalStocksView ? h.nameCaption : undefined,
                      purchaseDate: h.purchaseDate ?? null,
                      demergerAllotmentDate: h.demergerAllotmentDate ?? null,
                      purchaseValue: h.purchaseValue ?? null,
                      currentValue: h.currentValue ?? null,
                      folio: h.accountId ?? null,
                      isin: h.isin ?? null,
                      gainValue: h.gainValue ?? null,
                      gainPct: h.gainPct ?? null,
                      performanceEndpoint: historicalStocksView || h.isAggregate || h.aggregateOnly || h.sourceHoldingIds?.length > 1
                        ? undefined
                        : `/api/holdings/${h.id}/performance`,
                      performance: historicalStocksView ? undefined : h.isAggregate || h.aggregateOnly || h.sourceHoldingIds?.length > 1
                        ? {
                            rateUnit: "percentage-points",
                            reportedXirr: h.irr ?? null,
                            calculatedXirr: null,
                            calculationStatus: "incomplete",
                            unavailableReason: "This aggregate row combines multiple source holdings. Open an underlying holding to calculate XIRR from its reconciled transaction ledger.",
                          }
                        : undefined,
                       currency: historicalStocksView ? h.currency || "INR" : portfolioCurrency,
                       historyTools: !historicalStocksView && (isMutualFundPortfolio || isDirectEquity) ? <ManualTradeDialog initialHolding={{ id: h.id, entityId: h.entityId }} portfolios={[{ id: h.portfolioId || portfolioId, name: h.companyName, type: isMutualFundPortfolio ? "MUTUAL_FUND" : "DIRECT_EQUITY" }]} unitLabel={isMutualFundPortfolio ? "Units" : "Shares"} priceLabel={isMutualFundPortfolio ? "NAV" : "Price"} nameLabel={isMutualFundPortfolio ? "Fund" : "Stock name"} /> : undefined,
                       provenance: historicalStocksView ? `Dated stock position · ${holdingsDate}` : `${h.sourceName || activeSnapshot?.sourceName || "Imported statement"}${h.snapshotDate || activeSnapshot?.asOfDate ? ` · as of ${formatAssetDate(h.snapshotDate || activeSnapshot?.asOfDate)}` : ""}`,
                      editDisabledReason: h.isAggregate || h.aggregateOnly || h.sourceHoldingIds?.length > 1
                        ? "This is an aggregate view. Edit an underlying source holding to preserve the statement trail."
                        : null,
                      onClick: historicalStocksView ? () => undefined
                        : (h.companyName?.toLowerCase() === "cash" || /\baif\b/i.test(h.companyName || "") || /\bwealth[- ]?bank\b/i.test(h.companyName || ""))
                        ? undefined
                        : isDirectEquity
                          ? () => setCategoryHolding(h)
                          : isMutualFundPortfolio ? undefined
                          : () => navigate(`/portfolio/stock/${encodeURIComponent(h.portfolioId || portfolioId)}/${encodeURIComponent(h.snapshotId || activeSnapshotId)}/${encodeURIComponent(h.id)}`),
                    }))}
                  />
                </CardContent>
              </Card>
            ) : viewMode === "portfolios" && directPortfolioCards.length > 0 && isDirectEquity && !isSubPortfolio ? (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {directPortfolioCards.map((card: any) => (
                  <Card key={card.label} data-testid={`direct-stock-portfolio-${card.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base">{card.label}</CardTitle>
                      <CardDescription>{Array.from(card.portfolios).join(", ")}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-md bg-muted/50 p-3">
                          <p className="text-xs text-muted-foreground">{historicalStocksView ? "Historical value" : "Value"}</p>
                          {historicalStocksView
                            ? Object.entries(card.valuesByCurrency || {}).length > 0
                              ? Object.entries(card.valuesByCurrency || {}).map(([currency, value]) => (
                                <p key={currency} className="font-semibold" data-private>{formatCurrencyPlain(value as number, currency as CurrencyCode)}</p>
                              ))
                              : <p className="text-xs text-muted-foreground">Unavailable</p>
                            : <p className="font-semibold" data-private>{formatCurrencyPlain(card.currentValue, portfolioCurrency)}</p>}
                        </div>
                        <div className="rounded-md bg-muted/50 p-3">
                          <p className="text-xs text-muted-foreground">Stocks</p>
                          <p className="font-semibold">{card.holdings}</p>
                        </div>
                      </div>
                      <p className="mt-3 text-xs text-muted-foreground">As of {formatAssetDate(historicalStocksView ? holdingsDate : card.snapshotDate)}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : filteredHoldings.length > 0 && !(isDirectEquity && !isSubPortfolio) ? (
              <Card>
                <CardContent className="p-0">
                  <div className="overflow-auto max-h-[calc(100vh-280px)] [&_th]:px-3 [&_th]:py-2 [&_td]:px-3 [&_td]:py-1.5">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="min-w-[160px]">Company</TableHead>
                          {showEntityColumn && <TableHead className="whitespace-nowrap">Entity</TableHead>}
                          <TableHead className="whitespace-nowrap">{isCasSnapshot ? "Theme" : "Sector"}</TableHead>
                          <TableHead className="text-right w-[60px]">Qty</TableHead>
                          {isCasSnapshot ? (
                            <TableHead className="text-right">NAV/Price ({currencySymbol(portfolioCurrency)})</TableHead>
                          ) : (
                            <>
                              <TableHead className="text-right w-[72px]">Avg Cost ({currencySymbol(portfolioCurrency)})</TableHead>
                              <TableHead className="text-right w-[72px]">CMP ({currencySymbol(portfolioCurrency)})</TableHead>
                              <TableHead className="text-right w-[90px]">Cost Basis ({currencySymbol(portfolioCurrency)})</TableHead>
                            </>
                          )}
                          <TableHead className="text-right w-[90px]">Value ({currencySymbol(portfolioCurrency)})</TableHead>
                          {isCasSnapshot ? (
                            <>
                              <TableHead className="text-right">Alloc</TableHead>
                              <TableHead className="text-right">1Y Ret</TableHead>
                              <TableHead className="text-right">3Y Ret</TableHead>
                            </>
                          ) : (
                            <>
                              <TableHead className="text-right w-[80px]">Gain ({currencySymbol(portfolioCurrency)})</TableHead>
                              <TableHead className="text-right w-[60px]">Gain%</TableHead>
                              <TableHead className="text-right w-[75px]">{stockPeriodMode ? "Period XIRR" : isDirectEquity ? "Lifetime XIRR (Overall)" : "XIRR"}</TableHead>
                              {isDirectEquity && <TableHead className="text-right w-[90px]">Current Holdings XIRR</TableHead>}
                              <TableHead className="text-right w-[50px]">Alloc</TableHead>
                            </>
                          )}
                        </TableRow>
                      </TableHeader>
                      <TableBody data-private>
                        {filteredHoldings.map((h: any, serialIndex: number) => {
                          const isCash = h.companyName?.toLowerCase() === "cash";
                          const isNonResearchable = /\baif\b/i.test(h.companyName || "") || /\bwealth[- ]?bank\b/i.test(h.companyName || "");
                          return (
                            <TableRow key={h.id} data-testid={`row-holding-${h.id}`}>
                              <TableCell className="font-medium">
                                <div className="flex items-center gap-2">
                                  <AssetSerialNumber number={serialIndex + 1} />
                                  {isCash || isNonResearchable ? (
                                    <span className={isCash ? "text-muted-foreground" : ""}>{h.companyName}</span>
                                  ) : (
                                    <button
                                      className="text-left hover:text-primary hover:underline transition-colors"
                                      onClick={() => isDirectEquity
                                        ? setCategoryHolding(h)
                                        : navigate(`/research?company=${encodeURIComponent(h.companyName)}${h.ticker ? `&ticker=${encodeURIComponent(h.ticker)}` : ""}${h.companyId ? `&id=${encodeURIComponent(h.companyId)}` : ""}&from=${encodeURIComponent(currentPath)}`)}
                                      data-testid={`link-research-${h.id}`}
                                    >
                                      {h.companyName}
                                    </button>
                                  )}
                                  {!isSubPortfolio && h.needsReview && <AlertTriangle className="size-3.5 text-amber-500" />}
                                </div>
                              </TableCell>
                              {showEntityColumn && (
                                <TableCell className="whitespace-nowrap">
                                  <span className="text-xs text-muted-foreground">{h.entityName || "—"}</span>
                                </TableCell>
                              )}
                              <TableCell className="whitespace-nowrap">
                                <span className="text-xs text-muted-foreground">
                                  {isCasSnapshot ? (performance?.[h.id]?.theme || h.sector || "—") : (h.sector || "—")}
                                </span>
                              </TableCell>
                              <TableCell className="text-right font-mono text-sm">{isCash ? "—" : h.quantity?.toLocaleString()}</TableCell>
                              {isCasSnapshot ? (
                                <TableCell className="text-right font-mono text-sm">{isCash ? "—" : formatNumberOnly(h.marketPrice, portfolioCurrency)}</TableCell>
                              ) : (
                                <>
                                  <TableCell className="text-right font-mono text-xs">{isCash ? "—" : formatNumberOnly(h.avgCost, portfolioCurrency)}</TableCell>
                                  <TableCell className="text-right font-mono text-xs">{isCash ? "—" : formatNumberOnly(h.marketPrice, portfolioCurrency)}</TableCell>
                                  <TableCell className="text-right font-mono text-xs">{formatNumberOnly(h.purchaseValue, portfolioCurrency)}</TableCell>
                                </>
                              )}
                              <TableCell className="text-right font-mono text-xs">{formatNumberOnly(h.currentValue, portfolioCurrency)}</TableCell>
                              {isCasSnapshot ? (() => {
                                const perf = performance?.[h.id];
                                const alloc = (h.allocationPct != null) ? h.allocationPct : (totalCurrentValue > 0 && h.currentValue ? (h.currentValue / totalCurrentValue) * 100 : null);
                                const isLoading = loadingPerformance;
                                const ret1y = perf?.return1y;
                                const ret3y = perf?.return3y;
                                return (
                                  <>
                                    <TableCell className="text-right font-mono text-sm">{alloc != null ? `${alloc.toFixed(2)}%` : "—"}</TableCell>
                                    <TableCell className={`text-right font-mono text-sm font-semibold ${ret1y == null ? "text-muted-foreground" : ret1y >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                                      {isLoading ? <span className="text-muted-foreground">...</span> : fmtPct(ret1y)}
                                    </TableCell>
                                    <TableCell className={`text-right font-mono text-sm font-semibold ${ret3y == null ? "text-muted-foreground" : ret3y >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                                      {isLoading ? <span className="text-muted-foreground">...</span> : fmtPct(ret3y)}
                                    </TableCell>
                                  </>
                                );
                              })() : (
                                <>
                                  <TableCell className={`text-right font-mono text-xs ${(h.gainValue || 0) >= 0 ? "text-emerald-700 dark:text-emerald-700 font-semibold" : "text-red-600 dark:text-red-400"}`}>
                                    {isCash ? "—" : formatNumberOnly(h.gainValue, portfolioCurrency)}
                                  </TableCell>
                                  <TableCell className={`text-right font-mono text-xs ${(h.gainPct || 0) >= 0 ? "text-emerald-700 dark:text-emerald-700 font-semibold" : "text-red-600 dark:text-red-400"}`}>
                                    {isCash ? "—" : (h.gainPct !== null ? `${h.gainPct?.toFixed(2)}%` : "---")}
                                  </TableCell>
                                  <TableCell className="text-right font-mono text-xs">
                                    {(() => {
                                      if (isCash) return "—";
                                      const irr = isDirectEquity ? positionXirr(h)?.xirrPct ?? null : selectHoldingXirr(
                                        !!h.livePriced,
                                        h.irr,
                                        computeAnnualizedIRR(h.purchaseValue, h.currentValue, h.purchaseDate),
                                      );
                                      if (irr === null || irr === undefined) return <span className="text-muted-foreground text-xs">—</span>;
                                      return (
                                        <span className={`font-semibold ${irr >= 0 ? "text-emerald-700 dark:text-emerald-600" : "text-red-600 dark:text-red-400"}`}>
                                          {irr.toFixed(2)}%
                                        </span>
                                      );
                                    })()}
                                  </TableCell>
                                  {isDirectEquity && <TableCell className="text-right font-mono text-xs"
                                    title={positionXirr(h)?.currentHoldingsXirrReason || positionXirr(h)?.historyEvidenceNote || "Purchases, partial sales and dividends since the last full exit."}>
                                    {positionXirr(h)?.currentHoldingsXirrPct == null ? "—" : `${positionXirr(h)!.currentHoldingsXirrPct!.toFixed(2)}%`}
                                  </TableCell>}
                                  <TableCell className="text-right font-mono text-xs">
                                    {(() => {
                                      const alloc = (h.allocationPct !== null && h.allocationPct !== undefined)
                                        ? h.allocationPct
                                        : (totalCurrentValue > 0 && h.currentValue ? (h.currentValue / totalCurrentValue) * 100 : null);
                                      return alloc !== null ? `${alloc.toFixed(2)}%` : "---";
                                    })()}
                                  </TableCell>
                                </>
                              )}
                            </TableRow>
                          );
                        })}
                      </TableBody>
                      <TableFooter>
                        <TableRow className="bg-muted/50 font-semibold" data-private>
                          <TableCell>Total ({filteredHoldings.length} holdings)</TableCell>
                          {showEntityColumn && <TableCell />}
                          <TableCell />
                          <TableCell />
                          {isCasSnapshot ? (
                            <>
                              <TableCell />
                              <TableCell className="text-right font-mono text-sm">
                                {formatCurrencyPlain(filteredHoldings.reduce((s: number, h: any) => s + (h.currentValue || 0), 0), portfolioCurrency)}
                              </TableCell>
                              <TableCell className="text-right font-mono text-sm">
                                {filteredHoldings.reduce((s: number, h: any) => {
                                  const alloc = (h.allocationPct != null) ? h.allocationPct : (totalCurrentValue > 0 && h.currentValue ? (h.currentValue / totalCurrentValue) * 100 : 0);
                                  return s + alloc;
                                }, 0).toFixed(2)}%
                              </TableCell>
                              {isCasSnapshot && <><TableCell /><TableCell /></>}
                            </>
                          ) : (
                            <>
                              <TableCell /><TableCell />
                              <TableCell className="text-right font-mono text-xs">
                                {formatNumberOnly(filteredHoldings.reduce((s: number, h: any) => s + (h.purchaseValue || 0), 0), portfolioCurrency)}
                              </TableCell>
                              <TableCell className="text-right font-mono text-xs">
                                {formatNumberOnly(filteredHoldings.reduce((s: number, h: any) => s + (h.currentValue || 0), 0), portfolioCurrency)}
                              </TableCell>
                              {(() => {
                                const totalPurchase = filteredHoldings.reduce((s: number, h: any) => s + (h.purchaseValue || 0), 0);
                                const totalCurrent = filteredHoldings.reduce((s: number, h: any) => s + (h.currentValue || 0), 0);
                                const totalGain = totalCurrent - totalPurchase;
                                const totalGainPct = totalPurchase > 0 ? (totalGain / totalPurchase) * 100 : 0;
                                return (
                                  <>
                                    <TableCell className={`text-right font-mono text-sm ${totalGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-600"}`}>
                                      {formatNumberOnly(totalGain, portfolioCurrency)}
                                    </TableCell>
                                    <TableCell className={`text-right font-mono text-sm ${totalGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-600"}`}>
                                      {totalGainPct.toFixed(2)}%
                                    </TableCell>
                                    <TableCell />
                                  </>
                                );
                              })()}
                              <TableCell className="text-right font-mono text-sm">
                                {filteredHoldings.reduce((s: number, h: any) => {
                                  const alloc = (h.allocationPct !== null && h.allocationPct !== undefined)
                                    ? h.allocationPct
                                    : (totalCurrentValue > 0 && h.currentValue ? (h.currentValue / totalCurrentValue) * 100 : 0);
                                  return s + alloc;
                                }, 0).toFixed(2)}%
                              </TableCell>
                            </>
                          )}
                        </TableRow>
                      </TableFooter>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="py-12 text-center text-muted-foreground">
                  {historicalStocksView
                    ? searchQuery ? "No historical holdings match your search." : "No historical holdings match these filters."
                    : showNeedsReview ? "No holdings are flagged for import review." : searchQuery ? "No holdings match your search." : "No holdings in this snapshot."}
                </CardContent>
              </Card>
            )}
            </div>
          </TabsContent>

          <TabsContent value="classification">
            {historicalStocksView ? (
              <Card><CardContent className="py-8 text-sm text-muted-foreground">
                Market-cap classification is unavailable for historical holdings because dated market-cap evidence is not available. Current classifications and values are not substituted.
              </CardContent></Card>
            ) : loadingClassification ? (
              <div className="space-y-4">
                <Skeleton className="h-[300px] w-full rounded-lg" />
                <Skeleton className="h-[400px] w-full rounded-lg" />
              </div>
            ) : scopedClassification && scopedClassification.length > 0 ? (
              <ClassificationView data={scopedClassification} currency={portfolioCurrency} />
            ) : (
              <Card>
                <CardContent className="py-12 text-center text-muted-foreground">
                  {globalEntityFilter.isActive && classification && classification.length > 0
                    ? `No classified holdings for ${globalEntityFilter.label}.`
                    : "No classification data available."}
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="industry">
            {historicalStocksView ? (
              !validHistoricalStocksDate ? (
                <Card><CardContent className="py-8 text-sm text-destructive" role="alert">
                  Choose a valid holdings date from 1 April 2026 through {todayIso}.
                </CardContent></Card>
              ) : datedStocksError ? (
                <Card><CardContent className="flex items-center justify-between gap-3 p-5">
                  <p role="alert" className="text-sm text-destructive">
                    {(datedStocksQueryError as Error)?.message || "Dated stock holdings could not be loaded."}
                  </p>
                  <Button variant="outline" onClick={() => void retryDatedStocks()}>Retry dated stocks</Button>
                </CardContent></Card>
              ) : !historicalStocksReady ? (
                <Skeleton className="h-[300px] w-full rounded-lg" />
              ) : historicalIndustryCurrencies.length > 0 ? (
                <div className="space-y-5" data-testid="direct-stock-dated-industry">
                  <p className="text-sm text-muted-foreground">
                    Industry values use the selected date’s valued positions, grouped by native currency.
                    {historicalCoverageCount > 0 && ` ${historicalCoverageCount} filtered positions have incomplete quantity or value coverage and are disclosed on Holdings.`}
                  </p>
                  {historicalIndustryCurrencies.map(currency => (
                    <section key={currency} data-testid={`direct-stock-dated-industry-${currency}`}>
                      {historicalIndustryCurrencies.length > 1 && <h3 className="mb-2 text-sm font-semibold">{currency}</h3>}
                      <IndustryView
                        data={historicalFilteredHoldings.filter((holding: any) =>
                          (holding.currency || "INR").toUpperCase() === currency && holding.currentValue != null)
                          .map((holding: any) => ({
                            companyName: holding.companyName,
                            industry: holding.sector || "Other",
                            sector: holding.sector || "Other",
                            yahooSector: holding.sector || "Other",
                            value: holding.currentValue,
                          }))}
                        currency={currency}
                      />
                    </section>
                  ))}
                </div>
              ) : (
                <Card><CardContent className="py-8 text-sm text-muted-foreground">
                  No dated values are available for the filtered historical positions.
                </CardContent></Card>
              )
            ) : loadingClassification ? (
              <div className="space-y-4">
                <Skeleton className="h-[300px] w-full rounded-lg" />
                <Skeleton className="h-[400px] w-full rounded-lg" />
              </div>
            ) : scopedClassification && scopedClassification.length > 0 ? (
              <IndustryView data={scopedClassification} currency={portfolioCurrency} />
            ) : (
              <Card>
                <CardContent className="py-12 text-center text-muted-foreground">
                  {globalEntityFilter.isActive && classification && classification.length > 0
                    ? `No industry data for ${globalEntityFilter.label}.`
                    : "No industry classification data available."}
                </CardContent>
              </Card>
            )}
          </TabsContent>
        </Tabs>
      ) : !loadingSnapshots ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <FileSpreadsheet className="mx-auto size-12 text-muted-foreground/50 mb-4" />
            <p>No snapshots yet. Upload an Excel file, PDF, or screenshot to get started.</p>
          </CardContent>
        </Card>
      ) : null}

      {/* Upload Preview Dialog */}
      <Dialog open={showPasswordDialog} onOpenChange={(open) => { if (!open) { setShowPasswordDialog(false); setPendingPdfFile(null); setPdfPassword(""); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>PDF Password Required</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            <p className="text-sm text-muted-foreground">This PDF is password-protected. Please enter the password to continue.</p>
            <Input
              data-testid="input-pdf-password"
              type="password"
              placeholder="Enter PDF password"
              value={pdfPassword}
              onChange={(e) => setPdfPassword(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handlePasswordSubmit(); }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowPasswordDialog(false); setPendingPdfFile(null); setPdfPassword(""); }} data-testid="button-cancel-password">Cancel</Button>
            <Button onClick={handlePasswordSubmit} disabled={!pdfPassword.trim() || uploading} data-testid="button-submit-password">
              {uploading ? "Processing..." : "Unlock & Import"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showUpload} onOpenChange={setShowUpload}>
        <DialogContent className="max-w-4xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {uploadMode === "historical" ? "Historical Holdings Preview" : "Import Preview"}
            </DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <Badge variant="outline">{preview.totalHoldings} holdings detected</Badge>
                {preview.asOfDate && <Badge variant="secondary">Detected: {formatAssetDate(preview.asOfDate)}</Badge>}
                {preview.errors?.length > 0 && (
                  <Badge variant="destructive">{preview.errors.length} warnings</Badge>
                )}
              </div>
              <div className="rounded-lg border bg-muted/30 p-4 space-y-2">
                <label htmlFor="snapshot-as-of-date" className="text-sm font-medium">
                  Holdings as of
                </label>
                <Input
                  id="snapshot-as-of-date"
                  type="text"
                  placeholder="DD-MM-YY"
                  value={assetDateInputValue(snapshotDate)}
                  onChange={(event) => setSnapshotDate(event.target.value)}
                  className="w-[220px]"
                  data-testid="input-snapshot-as-of-date"
                />
                {uploadMode === "historical" && snapshotDateToIso(snapshotDate) !== latestFinancialYearEnd && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto px-0"
                    onClick={() => setSnapshotDate(latestFinancialYearEnd)}
                    data-testid="button-use-financial-year-end"
                  >
                    Use latest financial year-end: {formatAssetDate(latestFinancialYearEnd)}
                  </Button>
                )}
                <p className="text-xs text-muted-foreground">
                  {uploadMode === "historical"
                    ? "This creates a dated historical snapshot. A newer current snapshot will remain your default view."
                    : "Confirm the statement date detected from the uploaded file."}
                </p>
                {(!snapshotDateToIso(snapshotDate) || snapshotDateToIso(snapshotDate)! > todayIso) && (
                  <p className="text-xs text-destructive flex items-center gap-1">
                    <AlertTriangle className="size-3.5" />
                    Enter a real statement date that is not in the future.
                  </p>
                )}
              </div>
              <div className="overflow-x-auto md:overflow-x-visible border rounded-lg max-h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Company</TableHead>
                      {!isSubPortfolio && <TableHead>Entity</TableHead>}
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Avg Cost ({currencySymbol(portfolioCurrency)})</TableHead>
                      <TableHead className="text-right">Mkt Price ({currencySymbol(portfolioCurrency)})</TableHead>
                      <TableHead className="text-right">Purchase Value ({currencySymbol(portfolioCurrency)})</TableHead>
                      <TableHead className="text-right">Current Value ({currencySymbol(portfolioCurrency)})</TableHead>
                      <TableHead className="text-right">Alloc %</TableHead>
                      {!isSubPortfolio && <TableHead>Status</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(preview.preview || []).slice(0, 50).map((h: any, i: number) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium text-sm">{h.companyName}</TableCell>
                        {!isSubPortfolio && <TableCell className="text-xs text-muted-foreground">{h.entityName || "—"}</TableCell>}
                        <TableCell className="text-right font-mono text-sm">{h.quantity?.toLocaleString()}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatNumberOnly(h.avgCost, portfolioCurrency)}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatNumberOnly(h.marketPrice, portfolioCurrency)}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatNumberOnly(h.purchaseValue, portfolioCurrency)}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatNumberOnly(h.currentValue, portfolioCurrency)}</TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {h.allocationPct !== null && h.allocationPct !== undefined ? `${Number(h.allocationPct).toFixed(2)}%` : "—"}
                        </TableCell>
                        {!isSubPortfolio && (
                          <TableCell>
                            {h.needsReview ? (
                              <Badge variant="outline" className="text-amber-600 border-amber-600/30 text-xs">
                                <AlertTriangle className="mr-1 h-3 w-3" /> Review
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-emerald-700 border-emerald-600/30 text-xs">
                                <CheckCircle className="mr-1 h-3 w-3" /> OK
                              </Badge>
                            )}
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowUpload(false)}>Cancel</Button>
            <Button
              onClick={handleConfirmImport}
              disabled={
                uploading ||
                !snapshotDateToIso(snapshotDate) ||
                 snapshotDateToIso(snapshotDate)! > todayIso
              }
              data-testid="button-confirm-import"
            >
              {uploading ? "Saving..." : "Confirm Import"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {!historicalStocksView && portfolioId && !isPMS && (
        <Dialog open={showContractNote} onOpenChange={(open) => {
          setShowContractNote(open);
          if (!open) setPendingContractNoteFile(null);
        }}>
          <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Import Contract Note</DialogTitle>
            </DialogHeader>
            <ContractNotePanel
              target={{ portfolioId }}
              initialFile={pendingContractNoteFile}
              invalidateKeys={[
                "portfolio-snapshots",
                "/api/portfolios",
                "dashboard",
              ]}
              onDone={() => {
                setShowContractNote(false);
                setPendingContractNoteFile(null);
                queryClient.invalidateQueries({ queryKey: ["portfolio-snapshots", portfolioId] });
                queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
                queryClient.invalidateQueries({ queryKey: ["dashboard"] });
              }}
            />
          </DialogContent>
        </Dialog>
      )}

      {privateMoveHoldingId && <StockPrivateInvestmentMoveDialog holdingId={privateMoveHoldingId} onClose={() => setPrivateMoveHoldingId(null)} />}
      <ConfirmDialog
        open={confirmDeleteSnapshot}
        onOpenChange={setConfirmDeleteSnapshot}
        title="Delete this snapshot?"
        description="This will permanently remove this snapshot and all its holdings data. This action cannot be undone."
        confirmLabel="Delete Snapshot"
        onConfirm={() => activeSnapshotId && deleteSnapshotMut.mutate(activeSnapshotId)}
      />
    </div>
  );
}

function ClassificationView({ data, currency = "INR" as CurrencyCode }: { data: any[]; currency?: CurrencyCode }) {
  const capGroups: Record<string, { count: number; value: number }> = {};
  for (const item of data) {
    const cls = item.classification;
    if (!capGroups[cls]) capGroups[cls] = { count: 0, value: 0 };
    capGroups[cls].count++;
    capGroups[cls].value += item.value || 0;
  }

  const totalValue = data.reduce((s, d) => s + (d.value || 0), 0);
  const pieData = Object.entries(capGroups).map(([name, g]) => ({
    name,
    value: g.count,
    pct: totalValue > 0 ? ((g.value / totalValue) * 100).toFixed(2) : "0.0",
    fill: CAP_COLORS[name] || "#94a3b8",
  }));

  const isUSD = currency === "USD";
  const capDescriptions: Record<string, string> = {
    "Large Cap": isUSD ? "Market cap $10B+" : "Market cap ₹20,000+ Cr",
    "Mid Cap": isUSD ? "Market cap $2B–$10B" : "Market cap ₹5,000–20,000 Cr",
    "Small Cap": isUSD ? "Market cap under $2B" : "Market cap under ₹5,000 Cr",
    "Unclassified": "Classification not available",
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cap-Size Breakdown</CardTitle>
            <CardDescription>Portfolio breakdown by company size</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col items-center">
              <div className="h-[200px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={pieData} cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={2} dataKey="value">
                      {pieData.map((entry, index) => (
                        <Cell key={index} fill={entry.fill} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value: number, name: string) => [`${value} stocks`, name]} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2 w-full mt-4">
                {pieData.map((item) => (
                  <div key={item.name} className="flex items-center justify-between p-2 rounded border border-border">
                    <div className="flex items-center gap-2">
                      <div className="size-3 rounded-full" style={{ backgroundColor: item.fill }} />
                      <div>
                        <p className="text-sm font-medium">{item.name}</p>
                        <p className="text-[10px] text-muted-foreground">{capDescriptions[item.name]}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-mono font-semibold">{item.value} stocks</p>
                      <p className="text-[10px] text-muted-foreground font-mono">{item.pct}%</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sector Breakdown</CardTitle>
            <CardDescription>Distribution across sectors</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {(() => {
                const sectorGroups: Record<string, { count: number; value: number }> = {};
                for (const item of data) {
                  const sec = item.sector || "Other";
                  if (!sectorGroups[sec]) sectorGroups[sec] = { count: 0, value: 0 };
                  sectorGroups[sec].count++;
                  sectorGroups[sec].value += item.value || 0;
                }
                return Object.entries(sectorGroups)
                  .sort((a, b) => b[1].value - a[1].value)
                  .map(([sector, g]) => (
                    <div key={sector} className="flex items-center justify-between p-2 rounded border border-border">
                      <div>
                        <p className="text-sm font-medium">{sector}</p>
                        <p className="text-[10px] text-muted-foreground">{g.count} {g.count === 1 ? "stock" : "stocks"}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-mono">{formatCurrencyPlain(g.value, currency)}</p>
                        <p className="text-[10px] text-muted-foreground font-mono">{totalValue > 0 ? ((g.value / totalValue) * 100).toFixed(2) : "0.0"}%</p>
                      </div>
                    </div>
                  ));
              })()}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Individual Stock Classification</CardTitle>
          <CardDescription>Detailed classification for each holding</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-auto max-h-[calc(100vh-280px)]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[200px]">Stock</TableHead>
                  <TableHead>Classification</TableHead>
                  <TableHead>Sector</TableHead>
                  <TableHead className="text-right">Market Cap</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                  <TableHead className="text-right">% Port.</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((item: any, i: number) => (
                  <TableRow key={i} data-testid={`row-classification-${i}`}>
                    <TableCell>
                      <p className="text-sm font-medium uppercase">{item.companyName}</p>
                      {item.ticker && <span className="text-[10px] font-mono text-muted-foreground">{item.ticker}</span>}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className="text-xs"
                        style={{
                          borderColor: CAP_COLORS[item.classification] || "#94a3b8",
                          color: CAP_COLORS[item.classification] || "#94a3b8",
                        }}
                      >
                        {item.classification}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{item.sector}</TableCell>
                    <TableCell className="text-right font-mono text-sm">{formatMarketCap(item.marketCap, currency)}</TableCell>
                    <TableCell className="text-right font-mono text-sm">{formatCurrencyPlain(item.value, currency)}</TableCell>
                    <TableCell className="text-right font-mono text-sm">{item.portfolioPct?.toFixed(2)}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

const INDUSTRY_COLORS = [
  "#6366f1", "#f59e0b", "#06b6d4", "#ef4444", "#10b981",
  "#8b5cf6", "#f97316", "#14b8a6", "#ec4899", "#84cc16",
  "#a855f7", "#22d3ee", "#f43f5e", "#3b82f6", "#eab308",
  "#0ea5e9", "#d946ef", "#64748b", "#059669", "#dc2626",
];

function IndustryView({ data, currency = "INR" as CurrencyCode }: { data: any[]; currency?: CurrencyCode }) {
  const { privacyMode } = usePrivacy();
  const totalValue = data.reduce((s, d) => s + (d.value || 0), 0);

  const industryGroups: Record<string, { count: number; value: number; stocks: any[] }> = {};
  for (const item of data) {
    const ind = item.industry || item.sector || "Other";
    if (!industryGroups[ind]) industryGroups[ind] = { count: 0, value: 0, stocks: [] };
    industryGroups[ind].count++;
    industryGroups[ind].value += item.value || 0;
    industryGroups[ind].stocks.push(item);
  }

  const sortedIndustries = Object.entries(industryGroups)
    .sort((a, b) => b[1].value - a[1].value);

  const barData = sortedIndustries.map(([name, g], i) => ({
    name: name.length > 20 ? name.slice(0, 18) + "…" : name,
    fullName: name,
    value: g.value,
    count: g.count,
    pct: totalValue > 0 ? ((g.value / totalValue) * 100) : 0,
    fill: INDUSTRY_COLORS[i % INDUSTRY_COLORS.length],
  }));

  const yahooSectorGroups: Record<string, { count: number; value: number }> = {};
  for (const item of data) {
    const sec = item.yahooSector || item.sector || "Other";
    if (!yahooSectorGroups[sec]) yahooSectorGroups[sec] = { count: 0, value: 0 };
    yahooSectorGroups[sec].count++;
    yahooSectorGroups[sec].value += item.value || 0;
  }

  const sectorPieData = Object.entries(yahooSectorGroups)
    .sort((a, b) => b[1].value - a[1].value)
    .map(([name, g], i) => ({
      name,
      value: g.count,
      pct: totalValue > 0 ? ((g.value / totalValue) * 100).toFixed(2) : "0.0",
      fill: INDUSTRY_COLORS[i % INDUSTRY_COLORS.length],
    }));

  const [expandedIndustry, setExpandedIndustry] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sector Allocation</CardTitle>
            <CardDescription>Portfolio breakdown by sector</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={sectorPieData} cx="50%" cy="50%" innerRadius={50} outerRadius={85} paddingAngle={2} dataKey="value">
                    {sectorPieData.map((entry, index) => (
                      <Cell key={index} fill={entry.fill} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value: number, name: string) => [`${value} stocks`, name]} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-1.5 mt-2">
              {sectorPieData.map((item) => (
                <div key={item.name} className="flex items-center justify-between px-2 py-1.5 rounded border border-border">
                  <div className="flex items-center gap-2">
                    <div className="size-2.5 rounded-full" style={{ backgroundColor: item.fill }} />
                    <span className="text-sm">{item.name}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-mono text-muted-foreground">{item.value} stocks</span>
                    <span className="text-xs font-mono font-semibold">{item.pct}%</span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Industry Distribution</CardTitle>
            <CardDescription>Value allocation by industry ({currency})</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} layout="vertical" margin={{ left: 0, right: 10, top: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tickFormatter={(v) => formatCurrency(v, currency)} tick={{ fontSize: 10 }} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 10 }} />
                  {!privacyMode && (
                    <Tooltip
                      formatter={(value: number) => [formatCurrencyExact(value, currency), "Value"]}
                      labelFormatter={(label: string) => {
                        const item = barData.find(b => b.name === label);
                        return item?.fullName || label;
                      }}
                    />
                  )}
                  <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                    {barData.map((entry, index) => (
                      <Cell key={index} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Industry-wise Holdings</CardTitle>
          <CardDescription>Click an industry to expand and see individual stocks</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y">
            {sortedIndustries.map(([industry, group], idx) => (
              <div key={industry}>
                <button
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-muted/50 transition-colors text-left"
                  onClick={() => setExpandedIndustry(expandedIndustry === industry ? null : industry)}
                  data-testid={`button-industry-${idx}`}
                >
                  <div className="flex items-center gap-3">
                    <div className="size-3 rounded-full" style={{ backgroundColor: INDUSTRY_COLORS[idx % INDUSTRY_COLORS.length] }} />
                    <div>
                      <p className="text-sm font-medium">{industry}</p>
                      <p className="text-[10px] text-muted-foreground">{group.count} {group.count === 1 ? "stock" : "stocks"}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-mono font-semibold">{formatCurrencyPlain(group.value, currency)}</p>
                    <p className="text-[10px] text-muted-foreground font-mono">{totalValue > 0 ? ((group.value / totalValue) * 100).toFixed(2) : "0.0"}%</p>
                  </div>
                </button>
                {expandedIndustry === industry && (
                  <div className="bg-muted/30 border-t">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-10">Stock</TableHead>
                          <TableHead>Cap Size</TableHead>
                          <TableHead className="text-right">Market Cap</TableHead>
                          <TableHead className="text-right">Value</TableHead>
                          <TableHead className="text-right">% Port.</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {group.stocks.sort((a: any, b: any) => (b.value || 0) - (a.value || 0)).map((stock: any, i: number) => (
                          <TableRow key={i}>
                            <TableCell className="pl-10">
                              <p className="text-sm font-medium">{stock.companyName}</p>
                              {stock.ticker && <span className="text-[10px] font-mono text-muted-foreground">{stock.ticker}</span>}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant="outline"
                                className="text-[10px]"
                                style={{
                                  borderColor: CAP_COLORS[stock.classification] || "#94a3b8",
                                  color: CAP_COLORS[stock.classification] || "#94a3b8",
                                }}
                              >
                                {stock.classification}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono text-sm">{formatMarketCap(stock.marketCap, currency)}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{formatCurrencyPlain(stock.value, currency)}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{stock.portfolioPct?.toFixed(2)}%</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
