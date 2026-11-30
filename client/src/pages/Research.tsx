import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearch, useLocation } from "wouter";
import { api } from "@/lib/api";
import { entityShortName } from "@/lib/entity-utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Search, Plus, Building2, TrendingUp, Newspaper, FileText, Target, BookOpen, ArrowLeft, X, ExternalLink, Users, BarChart3, RefreshCw, ArrowUpDown, ChevronRight, Globe, Landmark, Briefcase, FolderOpen, PieChart as PieChartIcon, LayoutGrid, History, Pencil, Trash2, Undo2 } from "lucide-react";
import { ActionsMenu } from "@/components/ActionsMenu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EditTradeTransactionDialog } from "@/components/EditTradeTransactionDialog";
import { ManualTradeDialog } from "@/components/ManualTradeDialog";
import { transactionMatchesCompany } from "@shared/transaction-company-match";
import { ContractNotePanel, type ContractNoteTarget } from "@/components/ContractNotePanel";
import { DialogDescription } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { useToast } from "@/hooks/use-toast";
import { formatCurrencyPlain, formatNumberOnly, formatMarketCap, detectCurrencyFromTicker, type CurrencyCode } from "@/lib/utils";
import MutualFundDossier from "@/components/MutualFundDossier";
import ResearchReportsTab from "@/components/ResearchReportsTab";
import AnnualReportsTab from "@/components/AnnualReportsTab";
import { ValuationStatus } from "@/components/ValuationStatus";
import ScreenerPriceChart from "@/components/ScreenerPriceChart";

function parseResearchNavDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = String(value).trim();
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  const timestamp = dmy
    ? Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))
    : Date.parse(text);
  return Number.isFinite(timestamp) ? value : null;
}

function fmt(val: number | null | undefined, opts?: { pct?: boolean; crore?: boolean; decimals?: number; compact?: boolean; currency?: CurrencyCode }) {
  if (val === null || val === undefined || isNaN(val)) return "—";
  if (opts?.pct) return `${(val * 100).toFixed(opts.decimals ?? 2)}%`;
  if (opts?.crore) {
    return formatMarketCap(val, opts.currency || "INR");
  }
  if (opts?.compact) {
    if (Math.abs(val) >= 1e9) return `${(val / 1e9).toFixed(0)}B`;
    if (Math.abs(val) >= 1e6) return `${(val / 1e6).toFixed(0)}M`;
    if (Math.abs(val) >= 1e3) return `${(val / 1e3).toFixed(0)}K`;
  }
  return val.toFixed(opts?.decimals ?? 2);
}

function fmtPrice(val: number | null | undefined, currency: CurrencyCode = "INR") {
  if (val === null || val === undefined) return "—";
  const sym = currency === "INR" ? "₹" : currency === "USD" ? "$" : currency === "EUR" ? "€" : "£";
  const locale = currency === "INR" ? "en-IN" : "en-US";
  return `${sym}${val.toLocaleString(locale, { maximumFractionDigits: 2 })}`;
}

type SortKey = "name" | "price" | "marketCap" | "trailingPE" | "sectorPE" | "forwardPE" | "evToEbitda" | "priceToBook" | "roe" | "roce" | "netMargin" | "revenueGrowth" | "sector";

const TYPE_PRIORITY: Record<string, number> = {
  "DIRECT_EQUITY": 1,
  "PMS": 2,
  "FOREIGN_STOCKS": 3,
  "MUTUAL_FUND": 4,
  "PRIVATE_INVESTMENT": 5,
  "PRIVATE_EQUITY": 6,
};

const TYPE_LABELS: Record<string, string> = {
  "DIRECT_EQUITY": "Direct Equity",
  "PMS": "PMS",
  "FOREIGN_STOCKS": "LRS",
  "MUTUAL_FUND": "Mutual Funds",
  "PRIVATE_INVESTMENT": "Private Inv.",
  "PRIVATE_EQUITY": "Private Equity",
};

const TYPE_ICONS: Record<string, any> = {
  "DIRECT_EQUITY": TrendingUp,
  "PMS": Briefcase,
  "FOREIGN_STOCKS": Globe,
  "MUTUAL_FUND": FolderOpen,
  "PRIVATE_INVESTMENT": Building2,
  "PRIVATE_EQUITY": Landmark,
};

interface PortfolioGroup {
  portfolioId: string;
  portfolioName: string;
  portfolioType: string;
  market?: string;
  currency?: string;
  entityName?: string | null;
  companyIds: string[];
}

function belongsToResearchMarket(value: unknown, market: "India" | "LRS") {
  const normalized = String(value || "").trim().toLowerCase();
  const isIndia = !normalized || normalized === "india" || normalized === "in";
  return market === "India" ? isIndia : !!normalized && !isIndia;
}

function researchPathWithSearch(path: string, search: string) {
  if (!search) return path;
  return `${path}${search.startsWith("?") ? search : `?${search}`}`;
}

export default function Research({ market = "India" }: { market?: "India" | "LRS" }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const searchString = useSearch();
  const [, setLocation] = useLocation();
  const [selectedCompany, setSelectedCompany] = useState<any>(null);
  const [activeTab, setActiveTab] = useState("");
  const [deepLinkFilter, setDeepLinkFilter] = useState("");
  const [viewMode, setViewMode] = useState<"valuation" | "marketcap" | "industry">("valuation");

  const forceNextRef = useRef(false);
  const { data: bulkData, isLoading, isFetching, isError, refetch } = useQuery({
    queryKey: ["bulk-metrics"],
    queryFn: () => {
      const force = forceNextRef.current;
      forceNextRef.current = false;
      return api.getBulkMetrics(force);
    },
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    // Poll while the server returns an empty array (cold-start background fetch in progress).
    // Stop polling as soon as data arrives.
    refetchInterval: (q) => {
      const d: any = q.state.data;
      return Array.isArray(d) && d.length === 0 ? 8000 : false;
    },
  });

  function handleForceRefresh() {
    forceNextRef.current = true;
    refetch();
    toast({
      title: "Refreshing in the background",
      description: "Live metrics will update shortly. Click Refresh again in a minute to see the fresh data.",
    });
  }

  const { data: portfolioGroups } = useQuery<PortfolioGroup[]>({
    queryKey: ["companies-by-portfolio"],
    queryFn: api.getCompaniesByPortfolio,
    staleTime: 5 * 60 * 1000,
  });

  const allCompanies = bulkData || [];

  const marketGroups = (portfolioGroups || []).filter((group) => {
    if (market === "LRS") return group.portfolioType === "FOREIGN_STOCKS";
    return group.portfolioType !== "FOREIGN_STOCKS" &&
      (!group.market || !/^(lrs|foreign|us|usa|united states|global)$/i.test(group.market));
  });

  const allGroups = marketGroups.sort((a, b) => {
    const pa = TYPE_PRIORITY[a.portfolioType] || 99;
    const pb = TYPE_PRIORITY[b.portfolioType] || 99;
    if (pa !== pb) return pa - pb;
    return a.portfolioName.localeCompare(b.portfolioName);
  });

  const directEquityGroups = allGroups.filter(g => g.portfolioType === "DIRECT_EQUITY");
  const pmsGroups = allGroups.filter(g => g.portfolioType === "PMS");
  const foreignGroups = allGroups.filter(g => g.portfolioType === "FOREIGN_STOCKS");
  const mfGroups = allGroups.filter(g => g.portfolioType === "MUTUAL_FUND");
  const piGroups = allGroups.filter(g => g.portfolioType === "PRIVATE_INVESTMENT");
  const peGroups = allGroups.filter(g => g.portfolioType === "PRIVATE_EQUITY");

  const pmsAllCompanyIds = pmsGroups.flatMap(g => g.companyIds);
  const foreignAllCompanyIds = foreignGroups.flatMap(g => g.companyIds);
  const allMfCompanyDetails = mfGroups.flatMap(g => (g as any).companyDetails || []);

  useEffect(() => {
    if (!searchString || selectedCompany) return;
    const params = new URLSearchParams(searchString);
    const idParam = params.get("id");
    const companyNameParam = params.get("company");
    const tickerParam = params.get("ticker");

    if (idParam) {
      // Fast path: direct DB lookup by ID
      api.getCompany(idParam).then((company: any) => {
        if (company && !company.message) setSelectedCompany(company);
      }).catch(() => {});
    } else if (companyNameParam) {
      // Fallback: search by name immediately (no bulk-metrics needed)
      api.searchCompanies(companyNameParam).then((results: any[]) => {
        if (!results?.length) return;
        const norm = (s: string) => s.toLowerCase().replace(/\s+(ltd\.?|limited|pvt\.?|private)$/gi, "").trim();
        const target = norm(companyNameParam);
        let match = results.find((c: any) => norm(c.name) === target);
        if (!match && tickerParam) match = results.find((c: any) => c.ticker === tickerParam);
        if (!match) match = results[0];
        if (match) setSelectedCompany(match);
      }).catch(() => {});
    }
  }, [searchString, market]);

  useEffect(() => {
    if (!searchString || selectedCompany) return;
    const params = new URLSearchParams(searchString);
    const companyName = params.get("company");
    const tickerParam = params.get("ticker");
    if (companyName && (allCompanies.length > 0 || allMfCompanyDetails.length > 0)) {
      const normalizedSearch = companyName.toLowerCase().replace(/\s+(ltd\.?|limited|pvt\.?|private)$/gi, "").trim();
      const searchPool = [...allCompanies, ...allMfCompanyDetails];
      let match = searchPool.find((c: any) => {
        const normalizedName = c.name.toLowerCase().replace(/\s+(ltd\.?|limited|pvt\.?|private)$/gi, "").trim();
        return normalizedName === normalizedSearch || c.name.toLowerCase() === companyName.toLowerCase();
      });
      if (!match) {
        match = searchPool.find((c: any) => {
          const n = c.name.toLowerCase();
          return n.includes(normalizedSearch) || normalizedSearch.includes(n.replace(/\s+(ltd\.?|limited|pvt\.?|private)$/gi, "").trim());
        });
      }
      if (!match && tickerParam) {
        match = searchPool.find((c: any) => c.ticker === tickerParam);
      }
      if (match) {
        setSelectedCompany(match);
      } else if (!isLoading) {
        setDeepLinkFilter(companyName);
        if (topTabs.length > 0 && !activeTab) setActiveTab(topTabs[0].id);
      }
    }
  }, [searchString, market, allCompanies, allMfCompanyDetails.length, selectedCompany, isLoading]);

  const [activePmsSubTab, setActivePmsSubTab] = useState<string | null>(null);
  const [activeForeignSubTab, setActiveForeignSubTab] = useState<string | null>(null);

  const topTabs: { id: string; label: string; Icon: any; count: number; type: string }[] = [];
  directEquityGroups.forEach(g => {
    topTabs.push({ id: g.portfolioId, label: g.portfolioName, Icon: TrendingUp, count: g.companyIds.length, type: "DIRECT_EQUITY" });
  });
  if (pmsGroups.length > 0) {
    topTabs.push({ id: "pms", label: "PMS", Icon: Briefcase, count: pmsAllCompanyIds.length, type: "PMS" });
  }
  if (foreignGroups.length > 0) {
    topTabs.push({ id: "foreign", label: "LRS", Icon: Globe, count: foreignAllCompanyIds.length, type: "FOREIGN_STOCKS" });
  }
  mfGroups.forEach(g => {
    topTabs.push({ id: g.portfolioId, label: g.portfolioName, Icon: FolderOpen, count: g.companyIds.length, type: "MUTUAL_FUND" });
  });
  piGroups.forEach(g => {
    topTabs.push({ id: g.portfolioId, label: g.portfolioName, Icon: Building2, count: g.companyIds.length, type: "PRIVATE_INVESTMENT" });
  });
  peGroups.forEach(g => {
    topTabs.push({ id: g.portfolioId, label: g.portfolioName, Icon: Landmark, count: g.companyIds.length, type: "PRIVATE_EQUITY" });
  });

  const classificationPortfolioIds = activeTab === "pms"
    ? (activePmsSubTab ? [activePmsSubTab] : pmsGroups.map(g => g.portfolioId))
    : activeTab === "foreign"
    ? (activeForeignSubTab ? [activeForeignSubTab] : foreignGroups.map(g => g.portfolioId))
    : activeTab ? [activeTab] : [];

  const { data: classificationSnapshots } = useQuery({
    queryKey: ["classification-snapshots", ...classificationPortfolioIds],
    queryFn: async () => {
      const results: string[] = [];
      for (const pid of classificationPortfolioIds) {
        const snaps = await api.getPortfolioSnapshots(pid);
        if (snaps?.length > 0) results.push(snaps[0].id);
      }
      return results;
    },
    enabled: classificationPortfolioIds.length > 0 && viewMode !== "valuation",
    staleTime: 5 * 60 * 1000,
  });

  const { data: classificationData, isLoading: loadingClassification } = useQuery({
    queryKey: ["research-classification", ...(classificationSnapshots || [])],
    queryFn: async () => {
      const allData: any[] = [];
      for (const snapId of (classificationSnapshots || [])) {
        const data = await api.getSnapshotClassification(snapId);
        allData.push(...(data || []));
      }
      return allData;
    },
    enabled: (classificationSnapshots || []).length > 0 && viewMode !== "valuation",
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (topTabs.length === 0) return;
    const params = new URLSearchParams(searchString || "");
    const tabParam = params.get("tab");
    if (tabParam === "pms" && pmsGroups.length > 0) {
      setActiveTab("pms");
    } else if (tabParam === "direct_equity") {
      const deTab = topTabs.find(t => t.type === "DIRECT_EQUITY");
      if (deTab) setActiveTab(deTab.id);
    } else if (!activeTab || !topTabs.find(t => t.id === activeTab)) {
      setActiveTab(topTabs[0].id);
    }
  }, [topTabs.length, searchString]);

  const getTabCompanies = (tabId: string, subTabId?: string | null) => {
    if (tabId === "pms") {
      if (subTabId) {
        const group = pmsGroups.find(g => g.portfolioId === subTabId);
        if (!group) return [];
        const idSet = new Set(group.companyIds);
        return allCompanies.filter((c: any) => idSet.has(c.id));
      }
      const idSet = new Set(pmsAllCompanyIds);
      return allCompanies.filter((c: any) => idSet.has(c.id));
    }
    if (tabId === "foreign") {
      if (subTabId) {
        const group = foreignGroups.find(g => g.portfolioId === subTabId);
        if (!group) return [];
        const idSet = new Set(group.companyIds);
        return allCompanies.filter((c: any) => idSet.has(c.id));
      }
      const idSet = new Set(foreignAllCompanyIds);
      return allCompanies.filter((c: any) => idSet.has(c.id));
    }
    const group = allGroups.find(g => g.portfolioId === tabId);
    if (!group) return [];
    if (group.portfolioType === "MUTUAL_FUND" && (group as any).companyDetails) {
      return (group as any).companyDetails;
    }
    const idSet = new Set(group.companyIds);
    return allCompanies.filter((c: any) => idSet.has(c.id));
  };

  useEffect(() => {
    if (activeTab === "pms" && pmsGroups.length > 0 && !activePmsSubTab) {
      setActivePmsSubTab(pmsGroups[0].portfolioId);
    }
    if (activeTab !== "pms") {
      setActivePmsSubTab(null);
    }
  }, [activeTab, pmsGroups.length]);

  useEffect(() => {
    if (activeTab === "foreign" && foreignGroups.length > 0 && !activeForeignSubTab) {
      setActiveForeignSubTab(foreignGroups[0].portfolioId);
    }
    if (activeTab !== "foreign") {
      setActiveForeignSubTab(null);
    }
  }, [activeTab, foreignGroups.length]);

  const isMutualFundCompany = (companyId: string) => {
    return (mfGroups || []).some(g => g.companyIds.includes(companyId));
  };

  useEffect(() => {
    if (!selectedCompany) return;
    const selectedMarket = String(selectedCompany.market || "").toLowerCase();
    const isKnownForeign = (portfolioGroups || []).some((group) =>
      group.portfolioType === "FOREIGN_STOCKS" && group.companyIds.includes(selectedCompany.id)
    );
    const isKnownIndian = (portfolioGroups || []).some((group) =>
      group.portfolioType !== "FOREIGN_STOCKS" && group.companyIds.includes(selectedCompany.id)
    );
    const isClearlyForeign = (!!selectedMarket && !["india", "in"].includes(selectedMarket)) || isKnownForeign;
    const isClearlyIndian = ["india", "in"].includes(selectedMarket) || isKnownIndian;
    if (market === "India" && isClearlyForeign) {
      setLocation(researchPathWithSearch("/research-lrs", searchString));
    } else if (market === "LRS" && isClearlyIndian) {
      setLocation(researchPathWithSearch("/research", searchString));
    }
  }, [selectedCompany, market, searchString, portfolioGroups, setLocation]);

  if (selectedCompany) {
    const fromParam = new URLSearchParams(searchString || "").get("from");
    const selectedMarket = String(selectedCompany.market || "").toLowerCase();
    const isKnownForeign = (portfolioGroups || []).some((group) =>
      group.portfolioType === "FOREIGN_STOCKS" && group.companyIds.includes(selectedCompany.id)
    );
    const isKnownIndian = (portfolioGroups || []).some((group) =>
      group.portfolioType !== "FOREIGN_STOCKS" && group.companyIds.includes(selectedCompany.id)
    );
    const isWrongMarket = (market === "India" && ((!!selectedMarket && !["india", "in"].includes(selectedMarket)) || isKnownForeign)) ||
      (market === "LRS" && (["india", "in"].includes(selectedMarket) || isKnownIndian));
    if (isWrongMarket) {
      return null;
    }
    const onBack = () => {
      setSelectedCompany(null);
      const fromResearch = !!fromParam && fromParam.startsWith("/research");
      const fromMatchesMarket = market === "LRS"
        ? !!fromParam && fromParam.startsWith("/research-lrs")
        : !!fromParam && fromParam.startsWith("/research") && !fromParam.startsWith("/research-lrs");
      setLocation(fromParam && (!fromResearch || fromMatchesMarket) ? fromParam : (market === "LRS" ? "/research-lrs" : "/research"));
    };
    if (isMutualFundCompany(selectedCompany.id)) {
      return <MutualFundDossier company={selectedCompany} onBack={onBack} />;
    }
    return <CompanyDossier key={`${selectedCompany.id}-${market}`} company={selectedCompany} onBack={onBack} market={market} />;
  }

  const displayCompanies = !activeTab ? []
    : activeTab === "pms" ? getTabCompanies("pms", activePmsSubTab)
    : activeTab === "foreign" ? getTabCompanies("foreign", activeForeignSubTab)
    : getTabCompanies(activeTab);

  const activeTabType = topTabs.find(t => t.id === activeTab)?.type;
  const isMfTab = activeTabType === "MUTUAL_FUND";

  return (
    <div className="space-y-4 animate-in fade-in duration-300">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight" data-testid="text-research-title">Equity Research {market}</h2>
          <p className="text-sm text-muted-foreground">Live financial metrics by portfolio</p>
        </div>
        <Button variant="outline" size="sm" onClick={handleForceRefresh} disabled={isFetching} data-testid="button-refresh-metrics">
          <RefreshCw className={`size-3.5 mr-1.5 ${isFetching ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      {deepLinkFilter && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 px-4 py-3 text-sm">
          <span className="mt-0.5 text-amber-600 dark:text-amber-400">⚠</span>
          <div className="flex-1">
            <span className="font-medium text-amber-800 dark:text-amber-300">&ldquo;{deepLinkFilter}&rdquo;</span>
            <span className="text-amber-700 dark:text-amber-400"> is not tracked as a researchable security — it may be a fund, a bond, or a non-equity instrument. Showing all portfolios below.</span>
          </div>
          <button onClick={() => { setDeepLinkFilter(""); setLocation(market === "LRS" ? "/research-lrs" : "/research"); }} className="text-amber-500 hover:text-amber-700 dark:hover:text-amber-300 font-bold leading-none" aria-label="Dismiss">✕</button>
        </div>
      )}

      {topTabs.length > 1 && (
        <div className="border-b">
          <div className="flex gap-0 overflow-x-auto md:overflow-x-visible">
            {topTabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                  activeTab === tab.id
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground hover:border-muted-foreground/30"
                }`}
                data-testid={`tab-${tab.id}`}
              >
                <tab.Icon className="size-3.5 mr-1.5 inline-block" />
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>
        </div>
      )}

      {activeTab === "pms" && pmsGroups.length >= 1 && (
        <div className="flex gap-2">
          {pmsGroups.map((g) => (
            <Button
              key={g.portfolioId}
              variant={activePmsSubTab === g.portfolioId ? "default" : "outline"}
              size="sm"
              className="text-xs h-auto py-1"
              onClick={() => setActivePmsSubTab(g.portfolioId)}
              data-testid={`subtab-pms-${g.portfolioId}`}
            >
              <span className="flex flex-col items-center leading-tight">
                <span>{g.portfolioName} ({g.companyIds.length})</span>
                {g.entityName && <span className="text-[9px] opacity-60 font-normal">{entityShortName(g.entityName)}</span>}
              </span>
            </Button>
          ))}
        </div>
      )}

      {activeTab === "foreign" && foreignGroups.length >= 1 && (
        <div className="flex gap-2">
          {foreignGroups.map((g) => (
            <Button
              key={g.portfolioId}
              variant={activeForeignSubTab === g.portfolioId ? "default" : "outline"}
              size="sm"
              className="text-xs h-auto py-1"
              onClick={() => setActiveForeignSubTab(g.portfolioId)}
              data-testid={`subtab-foreign-${g.portfolioId}`}
            >
              <span className="flex flex-col items-center leading-tight">
                <span>{g.portfolioName} ({g.companyIds.length})</span>
                {g.entityName && <span className="text-[9px] opacity-60 font-normal">{entityShortName(g.entityName)}</span>}
              </span>
            </Button>
          ))}
        </div>
      )}

      <div className="border-b">
        <div className="flex gap-0">
          {([
            { id: "valuation" as const, label: "Valuation", icon: BarChart3 },
            { id: "marketcap" as const, label: "Market Cap", icon: PieChartIcon },
            { id: "industry" as const, label: "Industry", icon: Building2 },
          ]).map((v) => (
            <button
              key={v.id}
              onClick={() => setViewMode(v.id)}
              className={`px-3 py-2 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
                viewMode === v.id
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:border-muted-foreground/30"
              }`}
              data-testid={`view-${v.id}`}
            >
              <v.icon className="size-3 mr-1 inline-block" />
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {viewMode === "valuation" ? (
        isMfTab ? (
          <MutualFundResearchTable
            key={activeTab}
            companies={displayCompanies}
            isLoading={isLoading}
            isError={isError}
            onSelectCompany={setSelectedCompany}
            portfolioGroups={allGroups}
          />
        ) : (
          <ValuationTable
            key={activeTab + (activePmsSubTab || "") + (activeForeignSubTab || "")}
            companies={displayCompanies}
            isLoading={isLoading}
            isError={isError}
            onSelectCompany={setSelectedCompany}
            initialFilter={deepLinkFilter}
            isResearchedTab={activeTab === "__researched_equity__"}
            portfolioGroups={allGroups}
            allCompanies={allCompanies}
            market={market}
          />
        )
      ) : viewMode === "marketcap" ? (
        loadingClassification ? (
          <div className="space-y-4">
            <Skeleton className="h-[300px] w-full rounded-lg" />
            <Skeleton className="h-[400px] w-full rounded-lg" />
          </div>
        ) : classificationData && classificationData.length > 0 ? (
          <ResearchClassificationView data={classificationData} />
        ) : (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground">
              No market cap classification data available. Import holdings first.
            </CardContent>
          </Card>
        )
      ) : (
        loadingClassification ? (
          <div className="space-y-4">
            <Skeleton className="h-[300px] w-full rounded-lg" />
            <Skeleton className="h-[400px] w-full rounded-lg" />
          </div>
        ) : classificationData && classificationData.length > 0 ? (
          <ResearchIndustryView data={classificationData} />
        ) : (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground">
              No industry classification data available. Import holdings first.
            </CardContent>
          </Card>
        )
      )}
    </div>
  );
}

function MutualFundResearchTable({ companies, isLoading, isError, onSelectCompany, portfolioGroups }: {
  companies: any[];
  isLoading: boolean;
  isError: boolean;
  onSelectCompany: (c: any) => void;
  portfolioGroups?: any[];
}) {
  const [searchFilter, setSearchFilter] = useState("");
  const [sortKey, setSortKey] = useState<string>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [autoRefreshDone, setAutoRefreshDone] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupResults, setLookupResults] = useState<any[]>([]);
  const [lookupSearching, setLookupSearching] = useState(false);
  const [addingScheme, setAddingScheme] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const handleLookupSearch = async () => {
    if (!lookupQuery.trim()) return;
    setLookupSearching(true);
    try {
      const results = await api.searchMutualFunds(lookupQuery.trim());
      setLookupResults(results || []);
    } catch {
      toast({ title: "Search failed", variant: "destructive" });
    } finally {
      setLookupSearching(false);
    }
  };

  const handleAddToResearch = async (scheme: { schemeCode: number; schemeName: string }) => {
    setAddingScheme(scheme.schemeCode);
    try {
      await api.addMfForResearch({ schemeName: scheme.schemeName, schemeCode: scheme.schemeCode });
      queryClient.invalidateQueries({ queryKey: ["/api/companies"] });
      queryClient.invalidateQueries({ queryKey: ["bulk-mf-data"] });
      queryClient.invalidateQueries({ queryKey: ["companies-by-portfolio"] });
      queryClient.invalidateQueries({ queryKey: ["bulk-metrics"] });
      toast({ title: "Fund added for research", description: scheme.schemeName });
      setLookupOpen(false);
      setLookupQuery("");
      setLookupResults([]);
    } catch (err: any) {
      toast({ title: "Failed to add fund", description: err.message, variant: "destructive" });
    } finally {
      setAddingScheme(null);
    }
  };

  const { data: bulkMfData } = useQuery({
    queryKey: ["bulk-mf-data"],
    queryFn: api.getBulkMfData,
    staleTime: 5 * 60 * 1000,
  });

  const { data: benchmarkData } = useQuery({
    queryKey: ["mf-benchmark"],
    queryFn: api.getMfBenchmark,
    staleTime: 30 * 60 * 1000,
  });

  const mfMap = new Map<string, any>();
  if (bulkMfData) {
    for (const d of bulkMfData) {
      mfMap.set(d.companyId, d);
    }
  }

  const missingCount = companies.filter((c: any) => {
    const mf = mfMap.get(c.id);
    return !mf || !mf.navLatest;
  }).length;

  const handleBulkRefresh = async () => {
    setIsRefreshing(true);
    try {
      const result = await api.bulkRefreshMfData();
      queryClient.invalidateQueries({ queryKey: ["bulk-mf-data"] });
      setAutoRefreshDone(true);
      if (result.refreshed > 0) {
        toast({ title: `Refreshed ${result.refreshed} of ${result.total} funds` });
      }
    } catch (err: any) {
      toast({ title: "Refresh failed", description: err.message, variant: "destructive" });
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    if (!autoRefreshDone && !isRefreshing && bulkMfData && companies.length > 0 && missingCount > 0) {
      handleBulkRefresh();
    }
  }, [bulkMfData, companies.length, missingCount, autoRefreshDone, isRefreshing]);

  const enriched = companies.map((c: any) => {
    const mf = mfMap.get(c.id);
    return { ...c, mf };
  });

  const filtered = enriched
    .filter((c: any) => {
      if (searchFilter) {
        const q = searchFilter.toLowerCase();
        return c.name.toLowerCase().includes(q);
      }
      return true;
    })
    .sort((a: any, b: any) => {
      let va: any, vb: any;
      if (sortKey === "name") { va = a.name; vb = b.name; }
      else if (sortKey === "nav") { va = a.mf?.navLatest; vb = b.mf?.navLatest; }
      else if (sortKey === "category") { va = a.mf?.category || ""; vb = b.mf?.category || ""; }
      else if (sortKey === "return1y") { va = a.mf?.return1y; vb = b.mf?.return1y; }
      else if (sortKey === "return3y") { va = a.mf?.return3y; vb = b.mf?.return3y; }
      else if (sortKey === "return5y") { va = a.mf?.return5y; vb = b.mf?.return5y; }
      else if (sortKey === "returnSI") { va = a.mf?.returnSinceInception; vb = b.mf?.returnSinceInception; }
      else if (sortKey === "sharpe") { va = a.mf?.sharpeRatio; vb = b.mf?.sharpeRatio; }
      else if (sortKey === "fundHouse") { va = a.mf?.fundHouse || ""; vb = b.mf?.fundHouse || ""; }
      else { va = a.name; vb = b.name; }
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === "string") return sortDir === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
      return sortDir === "asc" ? va - vb : vb - va;
    });

  const toggleSort = (key: string) => {
    if (sortKey === key) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir(key === "name" || key === "category" || key === "fundHouse" ? "asc" : "desc"); }
  };

  const SortHeader = ({ k, children, className }: { k: string; children: React.ReactNode; className?: string }) => (
    <TableHead className={`cursor-pointer select-none hover:bg-muted/30 transition-colors ${className || ""}`} onClick={() => toggleSort(k)}>
      <div className="flex items-center gap-1">
        {children}
        {sortKey === k && <ArrowUpDown className="size-3 opacity-60" />}
      </div>
    </TableHead>
  );

  const fmtPct = (val: number | null | undefined) => {
    if (val === null || val === undefined || isNaN(val)) return "—";
    return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
  };

  return (
    <>
      <div className="flex gap-3 items-center">
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Filter by fund name..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            className="pl-8 h-9 text-sm"
            data-testid="input-filter-mf"
          />
        </div>
        <Badge variant="secondary" className="text-xs">{filtered.length} funds</Badge>
        {benchmarkData && (
          <Badge variant="outline" className="text-[10px] text-muted-foreground">α vs {benchmarkData.label}</Badge>
        )}
        {missingCount > 0 && !isRefreshing && (
          <Badge variant="outline" className="text-xs text-amber-600">{missingCount} missing data</Badge>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => setLookupOpen(true)}
          className="h-8 text-xs"
          data-testid="button-lookup-mf"
        >
          <Plus className="size-3 mr-1" />
          Lookup Fund
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={handleBulkRefresh}
          disabled={isRefreshing}
          className="h-8 text-xs"
          data-testid="button-refresh-mf-data"
        >
          <RefreshCw className={`size-3 mr-1 ${isRefreshing ? "animate-spin" : ""}`} />
          {isRefreshing ? "Fetching fund data..." : "Refresh All"}
        </Button>
      </div>

      <Dialog open={lookupOpen} onOpenChange={(open) => { setLookupOpen(open); if (!open) { setLookupQuery(""); setLookupResults([]); } }}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Lookup Mutual Fund</DialogTitle>
          </DialogHeader>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search by fund name (e.g. HDFC Flexi Cap, Parag Parikh)..."
                value={lookupQuery}
                onChange={(e) => setLookupQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleLookupSearch()}
                className="pl-8 h-9 text-sm"
                data-testid="input-lookup-mf-search"
                autoFocus
              />
            </div>
            <Button size="sm" onClick={handleLookupSearch} disabled={lookupSearching || !lookupQuery.trim()} className="h-9" data-testid="button-lookup-mf-search">
              {lookupSearching ? <RefreshCw className="size-3 animate-spin" /> : "Search"}
            </Button>
          </div>
          <div className="overflow-auto flex-1 min-h-0">
            {lookupResults.length > 0 ? (
              <div className="space-y-1 mt-2">
                {lookupResults.map((r: any) => {
                  const alreadyAdded = companies.some((c: any) =>
                    c.name.toLowerCase().replace(/\s+/g, " ") === r.schemeName.toLowerCase().replace(/\s+/g, " ")
                  );
                  const normMfName = (n: string) => n.toLowerCase().replace(/\s+/g, " ")
                    .replace(/-(direct|regular)\s*(plan)?-?(growth|idcw|dividend)?.*/i, "")
                    .replace(/\s*-\s*(growth|idcw|dividend).*/i, "").trim();
                  const searchBase = normMfName(r.schemeName);
                  const existingPortfolios = (portfolioGroups || [])
                    .filter(g => g.portfolioId !== "__researched_mf__" && g.portfolioId !== "__researched_equity__")
                    .filter(g => {
                      const details = (g.companyDetails || []) as { id: string; name: string }[];
                      return details.some((c: any) => {
                        const cBase = normMfName(c.name);
                        return cBase.includes(searchBase) || searchBase.includes(cBase);
                      });
                    })
                    .map(g => g.portfolioName);
                  return (
                    <div key={r.schemeCode} className="flex items-center justify-between p-2.5 rounded-md border hover:bg-muted/40 transition-colors" data-testid={`lookup-result-${r.schemeCode}`}>
                      <div className="flex-1 min-w-0 pr-3">
                        <p className="text-sm font-medium truncate">{r.schemeName}</p>
                        <p className="text-[10px] text-muted-foreground">Scheme Code: {r.schemeCode}</p>
                        {existingPortfolios.length > 0 && (
                          <p className="text-[10px] text-amber-600 mt-0.5">Already in: {existingPortfolios.join(", ")}</p>
                        )}
                      </div>
                      {alreadyAdded ? (
                        <Badge variant="secondary" className="text-[10px] shrink-0">Already added</Badge>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs shrink-0"
                          disabled={addingScheme === r.schemeCode}
                          onClick={() => handleAddToResearch(r)}
                          data-testid={`button-add-research-${r.schemeCode}`}
                        >
                          {addingScheme === r.schemeCode ? <RefreshCw className="size-3 animate-spin mr-1" /> : <Plus className="size-3 mr-1" />}
                          {addingScheme === r.schemeCode ? "Adding..." : "Save to Research"}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : lookupSearching ? (
              <div className="py-8 text-center text-sm text-muted-foreground">Searching funds...</div>
            ) : lookupQuery && !lookupSearching ? (
              <div className="py-8 text-center text-sm text-muted-foreground">Press Enter or click Search to find funds</div>
            ) : (
              <div className="py-8 text-center text-sm text-muted-foreground">
                Search for any mutual fund by name to add it for research tracking.
                <br />
                <span className="text-[10px]">Fund metrics (NAV, returns, Sharpe, category) will be auto-populated.</span>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {isLoading ? (
        <Card>
          <CardContent className="p-6">
            <div className="space-y-3">
              {[1,2,3,4,5,6].map(i => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          </CardContent>
        </Card>
      ) : isError ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            Failed to load fund data.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-auto max-h-[calc(100vh-280px)]">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <SortHeader k="name" className="min-w-[200px] sticky left-0 bg-muted/30 z-10">Fund Name</SortHeader>
                    <SortHeader k="category" className="min-w-[120px]">Category</SortHeader>
                    <SortHeader k="fundHouse" className="min-w-[120px]">Fund House</SortHeader>
                     <SortHeader k="nav" className="text-right min-w-[90px]">Reported NAV</SortHeader>
                    <SortHeader k="return1y" className="text-right min-w-[70px]">1Y</SortHeader>
                    <SortHeader k="return3y" className="text-right min-w-[70px]">3Y</SortHeader>
                    <SortHeader k="return5y" className="text-right min-w-[70px]">5Y</SortHeader>
                    <SortHeader k="returnSI" className="text-right min-w-[80px]">Since Inv.</SortHeader>
                    <SortHeader k="sharpe" className="text-right min-w-[65px]">Sharpe</SortHeader>
                    <TableHead className="w-8"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((c: any) => {
                    const mf = c.mf;
                    const retColor = (v: number | null | undefined) => {
                      if (v === null || v === undefined) return "";
                      return v >= 0 ? "text-emerald-700 font-semibold" : "text-red-500";
                    };
                    return (
                      <TableRow
                        key={c.id}
                        className="cursor-pointer hover:bg-muted/20 transition-colors"
                        onClick={() => onSelectCompany(c)}
                        data-testid={`row-mf-${c.id}`}
                      >
                        <TableCell className="font-medium text-sm sticky left-0 bg-background z-10">
                          <div className="max-w-[250px] truncate">{c.name}</div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{mf?.category || "—"}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{mf?.fundHouse || "—"}</TableCell>
                        <TableCell className="text-right font-mono text-sm">
                           <div className="flex flex-col items-end">
                             <span>{mf?.navLatest != null ? `₹${mf.navLatest.toFixed(2)}` : "—"}</span>
                             <ValuationStatus
                               valuation={{
                                 value: mf?.navLatest ?? null,
                                 currency: "INR",
                                 asOfDate: parseResearchNavDate(mf?.navObservationDate || mf?.navDate),
                                 source: "nav",
                                 status: mf?.navLatest == null
                                   ? "unavailable"
                                   : !parseResearchNavDate(mf?.navObservationDate || mf?.navDate)
                                     ? "undated"
                                     : "reported",
                                 reason: mf?.navLatest == null
                                   ? "No NAV value was returned"
                                   : !parseResearchNavDate(mf?.navObservationDate || mf?.navDate)
                                     ? "Provider observation date unavailable"
                                     : "Reported NAV evidence; not a current portfolio valuation",
                               }}
                               compact
                             />
                           </div>
                        </TableCell>
                        <TableCell className={`text-right font-mono text-sm ${retColor(mf?.return1y)}`}>
                          <div className="flex flex-col items-end">
                            <span>{fmtPct(mf?.return1y)}</span>
                            {mf?.return1y != null && benchmarkData?.return1y != null && (
                              <span className={`text-[9px] ${(mf.return1y - benchmarkData.return1y) >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"}`}>
                                {(mf.return1y - benchmarkData.return1y) >= 0 ? "+" : ""}{(mf.return1y - benchmarkData.return1y).toFixed(2)}α
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className={`text-right font-mono text-sm ${retColor(mf?.return3y)}`}>
                          <div className="flex flex-col items-end">
                            <span>{fmtPct(mf?.return3y)}</span>
                            {mf?.return3y != null && benchmarkData?.return3y != null && (
                              <span className={`text-[9px] ${(mf.return3y - benchmarkData.return3y) >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"}`}>
                                {(mf.return3y - benchmarkData.return3y) >= 0 ? "+" : ""}{(mf.return3y - benchmarkData.return3y).toFixed(2)}α
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className={`text-right font-mono text-sm ${retColor(mf?.return5y)}`}>
                          <div className="flex flex-col items-end">
                            <span>{fmtPct(mf?.return5y)}</span>
                            {mf?.return5y != null && benchmarkData?.return5y != null && (
                              <span className={`text-[9px] ${(mf.return5y - benchmarkData.return5y) >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"}`}>
                                {(mf.return5y - benchmarkData.return5y) >= 0 ? "+" : ""}{(mf.return5y - benchmarkData.return5y).toFixed(2)}α
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className={`text-right font-mono text-sm ${retColor(mf?.returnSinceInception)}`}>
                          <div className="flex flex-col items-end">
                            <span>{fmtPct(mf?.returnSinceInception)}</span>
                            {mf?.manualPurchaseDate && (
                              <span className="text-[10px] text-muted-foreground">
                                {new Date(mf.manualPurchaseDate).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {mf?.sharpeRatio != null ? mf.sharpeRatio.toFixed(2) : "—"}
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="size-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {filtered.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                        No funds found. Click on a fund to open its dossier and fetch data.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function ValuationTable({ companies, isLoading, isError, onSelectCompany, initialFilter, isResearchedTab, portfolioGroups, allCompanies: allCompaniesFromProps, market = "India" }: {
  companies: any[];
  isLoading: boolean;
  isError: boolean;
  onSelectCompany: (c: any) => void;
  initialFilter?: string;
  isResearchedTab?: boolean;
  portfolioGroups?: any[];
  allCompanies?: any[];
  market?: "India" | "LRS";
}) {
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [filterSector, setFilterSector] = useState<string>("all");
  const [searchFilter, setSearchFilter] = useState(initialFilter || "");
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupResults, setLookupResults] = useState<any[]>([]);
  const [lookupSearching, setLookupSearching] = useState(false);
  const [addingTicker, setAddingTicker] = useState<string | null>(null);
  // Inline ad-hoc lookup: when filter has no portfolio matches, auto-search market & fetch metrics
  const [adhocRows, setAdhocRows] = useState<any[]>([]);
  const [adhocLoading, setAdhocLoading] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const sectors = Array.from(new Set(companies.map((c: any) => c.sector).filter(Boolean))).sort() as string[];

  const filtered = companies
    .filter((c: any) => {
      if (filterSector !== "all" && c.sector !== filterSector) return false;
      if (searchFilter) {
        const q = searchFilter.toLowerCase();
        return c.name.toLowerCase().includes(q) || (c.ticker || "").toLowerCase().includes(q);
      }
      return true;
    })
    .sort((a: any, b: any) => {
      let va: any, vb: any;
      if (sortKey === "name") { va = a.name; vb = b.name; }
      else if (sortKey === "price") { va = a.metrics?.currentPrice; vb = b.metrics?.currentPrice; }
      else if (sortKey === "sector") { va = a.sector || ""; vb = b.sector || ""; }
      else if (sortKey === "sectorPE") { va = a.sectorPE; vb = b.sectorPE; }
      else { va = a.metrics?.[sortKey]; vb = b.metrics?.[sortKey]; }
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === "string") return sortDir === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
      return sortDir === "asc" ? va - vb : vb - va;
    });

  // Auto-search the whole market when the filter has no portfolio matches.
  // Fetches metrics for top results and renders them inline as ad-hoc rows
  // so the user can see numbers without saving anything.
  useEffect(() => {
    const q = searchFilter.trim();
    if (!q || q.length < 3) { setAdhocRows([]); setAdhocLoading(false); return; }
    // If portfolio already has matches, suppress ad-hoc lookup
    const portfolioMatch = companies.some((c: any) => {
      const s = q.toLowerCase();
      return c.name.toLowerCase().includes(s) || (c.ticker || "").toLowerCase().includes(s);
    });
    if (portfolioMatch) { setAdhocRows([]); setAdhocLoading(false); return; }

    let cancelled = false;
    setAdhocLoading(true);
    const t = setTimeout(async () => {
      try {
        const results = await api.searchSecurities(q) as any[];
        if (cancelled) return;
        const scopedResults = (results || []).filter((result: any) => belongsToResearchMarket(result.market, market));
        const top = scopedResults.slice(0, 3);
        if (top.length === 0) { setAdhocRows([]); setAdhocLoading(false); return; }
        const rows = await Promise.all(top.map(async (r: any) => {
          try {
            return await api.getMetricsByTicker(r.ticker, r.name, r.market);
          } catch {
            return { id: `adhoc-${r.ticker}`, name: r.name, ticker: r.ticker, sector: null, market: r.market, exchange: r.exchange, metrics: null, isAdhoc: true };
          }
        }));
        if (!cancelled) { setAdhocRows(rows); setAdhocLoading(false); }
      } catch {
        if (!cancelled) { setAdhocRows([]); setAdhocLoading(false); }
      }
    }, 450);
    return () => { cancelled = true; clearTimeout(t); };
  }, [searchFilter, companies, market]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir(key === "name" ? "asc" : "desc"); }
  };

  const SortHeader = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <TableHead className={`cursor-pointer select-none hover:bg-muted/30 transition-colors ${className || ""}`} onClick={() => toggleSort(k)}>
      <div className="flex items-center gap-1">
        {children}
        {sortKey === k && <ArrowUpDown className="size-3 opacity-60" />}
      </div>
    </TableHead>
  );

  return (
    <>
      <div className="flex gap-3 items-center">
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Filter by name or ticker..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            className="pl-8 h-9 text-sm"
            data-testid="input-filter-company"
          />
        </div>
        <Select value={filterSector} onValueChange={setFilterSector}>
          <SelectTrigger className="w-[180px] h-9 text-sm" data-testid="select-sector-filter">
            <SelectValue placeholder="All Sectors" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Sectors</SelectItem>
            {sectors.map((s: string) => (
              <SelectItem key={s} value={s}>{s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Badge variant="secondary" className="text-xs">{filtered.length} companies</Badge>
        {searchFilter.trim() && filtered.length === 0 && adhocLoading && (
          <span className="text-[11px] text-muted-foreground flex items-center gap-1">
            <RefreshCw className="size-3 animate-spin" />
            Searching market…
          </span>
        )}
      </div>

      {false && (
        <Dialog open={lookupOpen} onOpenChange={(open) => { setLookupOpen(open); if (!open) { setLookupQuery(""); setLookupResults([]); } }}>
          <DialogContent className="max-w-2xl max-h-[80vh] overflow-hidden flex flex-col">
            <DialogHeader>
              <DialogTitle>Lookup Equity</DialogTitle>
            </DialogHeader>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search by company name or ticker (e.g. RELIANCE, TCS, Infosys)..."
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (lookupQuery.trim()) {
                        setLookupSearching(true);
                        api.searchSecurities(lookupQuery.trim()).then((results: any) => {
                          setLookupResults((results || []).filter((result: any) => belongsToResearchMarket(result.market, market)));
                        }).catch(() => {
                          toast({ title: "Search failed", variant: "destructive" });
                        }).finally(() => setLookupSearching(false));
                      }
                    }
                  }}
                  className="pl-8 h-9 text-sm"
                  data-testid="input-lookup-equity-search"
                  autoFocus
                />
              </div>
              <Button
                size="sm"
                onClick={() => {
                  if (!lookupQuery.trim()) return;
                  setLookupSearching(true);
                  api.searchSecurities(lookupQuery.trim()).then((results: any) => {
                    setLookupResults((results || []).filter((result: any) => belongsToResearchMarket(result.market, market)));
                  }).catch(() => {
                    toast({ title: "Search failed", variant: "destructive" });
                  }).finally(() => setLookupSearching(false));
                }}
                disabled={lookupSearching || !lookupQuery.trim()}
                className="h-9"
                data-testid="button-lookup-equity-search"
              >
                {lookupSearching ? <RefreshCw className="size-3 animate-spin" /> : "Search"}
              </Button>
            </div>
            <div className="overflow-auto flex-1 min-h-0">
              {lookupResults.length > 0 ? (
                <div className="space-y-1 mt-2">
                  {lookupResults.map((r: any) => {
                    const alreadyAdded = companies.some((c: any) =>
                      c.ticker === r.ticker || c.name.toLowerCase() === r.name.toLowerCase()
                    );
                    const matchingCompany = (allCompaniesFromProps || []).find((c: any) =>
                      c.ticker === r.ticker || c.name.toLowerCase() === r.name.toLowerCase()
                    );
                    const existingPortfolios = matchingCompany ? (portfolioGroups || [])
                      .filter(g => g.portfolioId !== "__researched_equity__" && g.portfolioId !== "__researched_mf__")
                      .filter(g => g.companyIds.includes(matchingCompany.id))
                      .map((g: any) => g.portfolioName) : [];
                    return (
                      <div key={r.ticker} className="flex items-center justify-between p-2.5 rounded-md border hover:bg-muted/40 transition-colors" data-testid={`lookup-result-${r.ticker}`}>
                        <div className="flex-1 min-w-0 pr-3">
                          <p className="text-sm font-medium truncate">{r.name}</p>
                          <p className="text-[10px] text-muted-foreground">{r.ticker} · {r.exchange}{r.market ? ` · ${r.market}` : ""}</p>
                          {existingPortfolios.length > 0 && (
                            <p className="text-[10px] text-amber-600 mt-0.5">Already in: {existingPortfolios.join(", ")}</p>
                          )}
                        </div>
                        {alreadyAdded ? (
                          <Badge variant="secondary" className="text-[10px] shrink-0">Already added</Badge>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs shrink-0"
                            disabled={addingTicker === r.ticker}
                            onClick={async () => {
                              setAddingTicker(r.ticker);
                              try {
                                await api.addEquityForResearch({
                                  name: r.name,
                                  ticker: r.ticker,
                                  exchange: r.exchange,
                                  market: r.market || "India",
                                  currency: r.currency || "INR",
                                });
                                queryClient.invalidateQueries({ queryKey: ["/api/companies"] });
                                queryClient.invalidateQueries({ queryKey: ["companies-by-portfolio"] });
                                queryClient.invalidateQueries({ queryKey: ["bulk-metrics"] });
                                toast({ title: "Equity added for research", description: r.name });
                                setLookupOpen(false);
                                setLookupQuery("");
                                setLookupResults([]);
                              } catch (err: any) {
                                toast({ title: "Failed to add equity", description: err.message, variant: "destructive" });
                              } finally {
                                setAddingTicker(null);
                              }
                            }}
                            data-testid={`button-add-research-${r.ticker}`}
                          >
                            {addingTicker === r.ticker ? <RefreshCw className="size-3 animate-spin mr-1" /> : <Plus className="size-3 mr-1" />}
                            {addingTicker === r.ticker ? "Adding..." : "Save to Research"}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : lookupSearching ? (
                <div className="py-8 text-center text-sm text-muted-foreground">Searching equities...</div>
              ) : lookupQuery && !lookupSearching ? (
                <div className="py-8 text-center text-sm text-muted-foreground">Press Enter or click Search to find equities</div>
              ) : (
                <div className="py-8 text-center text-sm text-muted-foreground">
                  Search for any stock by name or ticker to add it for research tracking.
                  <br />
                  <span className="text-[10px]">Live financial metrics will be added when available.</span>
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}

      {isLoading ? (
        <Card>
          <CardContent className="p-6">
            <div className="space-y-3">
              {[1,2,3,4,5,6,7,8].map(i => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          </CardContent>
        </Card>
      ) : isError ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            Failed to load metrics. Click Refresh to try again.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-auto max-h-[calc(100vh-280px)]">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <SortHeader k="name" className="min-w-[180px] sticky left-0 bg-muted/30 z-10">Company</SortHeader>
                    <SortHeader k="sector" className="min-w-[100px]">Sector</SortHeader>
                    <SortHeader k="price" className="text-right min-w-[80px]">Price</SortHeader>
                    <SortHeader k="marketCap" className="text-right min-w-[90px]">Mkt Cap</SortHeader>
                    <SortHeader k="trailingPE" className="text-right min-w-[60px]">Tr. P/E</SortHeader>
                    <SortHeader k="sectorPE" className="text-right min-w-[60px]">Sect. P/E</SortHeader>
                    <SortHeader k="forwardPE" className="text-right min-w-[60px]">Fwd P/E</SortHeader>
                    <SortHeader k="evToEbitda" className="text-right min-w-[75px]">EV/EBITDA</SortHeader>
                    <SortHeader k="priceToBook" className="text-right min-w-[50px]">P/B</SortHeader>
                    <SortHeader k="roe" className="text-right min-w-[55px]">ROE</SortHeader>
                    <SortHeader k="roce" className="text-right min-w-[55px]">ROCE</SortHeader>
                    <SortHeader k="netMargin" className="text-right min-w-[70px]">Net Margin</SortHeader>
                    <SortHeader k="revenueGrowth" className="text-right min-w-[70px]">Rev Growth</SortHeader>
                    <TableHead className="w-8"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((c: any) => {
                    const m = c.metrics || {};
                    return (
                      <TableRow
                        key={c.id}
                        className="cursor-pointer hover:bg-muted/40 transition-colors"
                        onClick={() => onSelectCompany(c)}
                        data-testid={`row-company-${c.id}`}
                      >
                        <TableCell className="sticky left-0 bg-background z-10">
                          <div>
                            <span className="text-sm font-medium">{c.name}</span>
                            <span className="text-[10px] font-mono text-muted-foreground ml-1.5">{c.ticker}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px] font-normal">{c.sector || "—"}</Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">{fmtPrice(m.currentPrice, detectCurrencyFromTicker(c.ticker, c.exchange))}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{fmt(m.marketCap, { crore: true, currency: detectCurrencyFromTicker(c.ticker, c.exchange) })}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{fmt(m.trailingPE, { decimals: 1 })}</TableCell>
                        <TableCell className={`text-right font-mono text-xs ${c.sectorPE && m.trailingPE ? (m.trailingPE < c.sectorPE ? "text-emerald-700 font-semibold" : m.trailingPE > c.sectorPE * 1.5 ? "text-red-500" : "text-amber-600") : ""}`}>
                          {c.sectorPE ? fmt(c.sectorPE, { decimals: 1 }) : "—"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">{fmt(m.forwardPE, { decimals: 1 })}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{fmt(m.evToEbitda, { decimals: 1 })}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{fmt(m.priceToBook, { decimals: 2 })}</TableCell>
                        <TableCell className={`text-right font-mono text-xs ${m.roe > 0.15 ? "text-emerald-700 font-semibold" : m.roe < 0.05 ? "text-red-500" : ""}`}>
                          {fmt(m.roe, { pct: true })}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-xs ${m.roce > 0.15 ? "text-emerald-700 font-semibold" : m.roce < 0.05 ? "text-red-500" : ""}`}>
                          {fmt(m.roce, { pct: true })}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-xs ${m.netMargin > 0.15 ? "text-emerald-700 font-semibold" : m.netMargin < 0 ? "text-red-500" : ""}`}>
                          {fmt(m.netMargin, { pct: true })}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-xs ${m.revenueGrowth > 0.1 ? "text-emerald-700 font-semibold" : m.revenueGrowth < 0 ? "text-red-500" : ""}`}>
                          {fmt(m.revenueGrowth, { pct: true })}
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="size-3.5 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {/* Inline ad-hoc lookup rows: shown when filter has no portfolio match */}
                  {filtered.length === 0 && adhocRows.length > 0 && (
                    <>
                      <TableRow className="bg-muted/20">
                        <TableCell colSpan={14} className="py-2 text-[11px] text-muted-foreground font-medium">
                          Global market lookup for "{searchFilter.trim()}" — not in your portfolio
                        </TableCell>
                      </TableRow>
                      {adhocRows.map((c: any) => {
                        const m = c.metrics || {};
                        return (
                          <TableRow
                            key={c.id}
                            className="cursor-pointer hover:bg-muted/40 transition-colors"
                            onClick={() => onSelectCompany(c)}
                            data-testid={`row-adhoc-${c.ticker}`}
                          >
                            <TableCell className="sticky left-0 bg-background z-10">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-medium">{c.name}</span>
                                <span className="text-[10px] font-mono text-muted-foreground">{c.ticker}</span>
                                <Badge variant="outline" className="text-[9px] font-normal h-4 px-1">global</Badge>
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-[10px] font-normal">{c.sector || "—"}</Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmtPrice(m.currentPrice, detectCurrencyFromTicker(c.ticker, c.exchange))}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(m.marketCap, { crore: true, currency: detectCurrencyFromTicker(c.ticker, c.exchange) })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(m.trailingPE, { decimals: 1 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{c.sectorPE ? fmt(c.sectorPE, { decimals: 1 }) : "—"}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(m.forwardPE, { decimals: 1 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(m.evToEbitda, { decimals: 1 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(m.priceToBook, { decimals: 2 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(m.roe, { pct: true })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(m.roce, { pct: true })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(m.netMargin, { pct: true })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(m.revenueGrowth, { pct: true })}</TableCell>
                            <TableCell><ChevronRight className="size-3.5 text-muted-foreground" /></TableCell>
                          </TableRow>
                        );
                      })}
                    </>
                  )}
                  {filtered.length === 0 && adhocRows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={14} className="text-center text-muted-foreground py-12 text-sm">
                        <div className="space-y-2">
                          <p>
                            {companies.length === 0 ? "No companies in this portfolio." : "No companies match your filters."}
                          </p>
                          {searchFilter.trim() && searchFilter.trim().length >= 3 && (
                            <p className="text-xs">
                              {adhocLoading ? `Searching the whole market for "${searchFilter.trim()}"…` : `No market results for "${searchFilter.trim()}".`}
                            </p>
                          )}
                          {searchFilter.trim() && searchFilter.trim().length < 3 && (
                            <p className="text-xs">Type at least 3 characters to search the global market.</p>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function MetricRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between py-1.5 border-b border-border/50 last:border-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm font-mono font-medium">{value}</span>
    </div>
  );
}

function fmtTxnMoney(v: number | null | undefined, cur: string) {
  if (v == null) return "—";
  const sym = cur === "USD" ? "$" : cur === "EUR" ? "€" : cur === "GBP" ? "£" : "₹";
  const abs = Math.abs(v);
  let s: string;
  if (!cur || cur === "INR") {
    if (abs >= 1e7) s = `${(abs / 1e7).toFixed(2)} Cr`;
    else if (abs >= 1e5) s = `${(abs / 1e5).toFixed(2)} L`;
    else s = abs.toLocaleString("en-IN", { maximumFractionDigits: 0 });
  } else {
    s = abs.toLocaleString(undefined, { maximumFractionDigits: 0 });
  }
  return `${v < 0 ? "−" : ""}${sym}${s}`;
}

function fmtTxnDate(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function CompanyDossier({ company: initialCompany, onBack, market }: { company: any; onBack: () => void; market: "India" | "LRS" }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [company, setCompany] = useState(initialCompany);
  const [, navigate] = useLocation();
  const { data: resolvedIdentity, isLoading: identityLoading, isError: identityError, refetch: retryIdentity } = useQuery({
    queryKey: ["research-identity", company.id, market],
    queryFn: async () => {
      const response = await fetch(`/api/companies/${encodeURIComponent(company.id)}/research-identity?market=${encodeURIComponent(market)}`, {
        credentials: "include",
      });
      if (!response.ok) throw new Error(`Identity lookup failed (${response.status})`);
      return response.json();
    },
    enabled: !company.ticker,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (!company.ticker && resolvedIdentity?.ticker) {
      setCompany((current: any) => ({
        ...current,
        ticker: resolvedIdentity.ticker,
        exchange: resolvedIdentity.exchange || current.exchange,
        market: resolvedIdentity.market || current.market,
      }));
    }
  }, [company.ticker, resolvedIdentity]);

  const companyCurrency = detectCurrencyFromTicker(company.ticker, company.exchange);

  const { data: metrics, isLoading: metricsLoading } = useQuery({
    queryKey: ["metrics", company.id, market],
    queryFn: async () => {
      const response = await fetch(`/api/companies/${encodeURIComponent(company.id)}/metrics?market=${encodeURIComponent(market)}`, {
        credentials: "include",
      });
      if (!response.ok) throw new Error(`Metrics request failed (${response.status})`);
      return response.json();
    },
    enabled: !!company.ticker || !!resolvedIdentity?.ticker,
    staleTime: 5 * 60 * 1000,
  });

  const { data: newsData, isLoading: newsLoading } = useQuery<{ company: any[]; research: any[] }>({
    queryKey: ["news", company.id],
    queryFn: () => api.getCompanyNews(company.id),
    staleTime: 5 * 60 * 1000,
  });

  const { data: notesData } = useQuery({
    queryKey: ["notes", company.id],
    queryFn: () => api.getCompanyNotes(company.id),
  });

  const { data: catalysts } = useQuery({
    queryKey: ["catalysts", company.id],
    queryFn: () => api.getCompanyCatalysts(company.id),
  });

  const { data: triggersList } = useQuery({
    queryKey: ["triggers", company.id],
    queryFn: () => api.getCompanyTriggers(company.id),
  });

  const { data: decisions } = useQuery({
    queryKey: ["company-decisions", company.id],
    queryFn: () => api.getCompanyDecisions(company.id),
  });

  const { data: peersList } = useQuery({
    queryKey: ["peers", company.id],
    queryFn: () => api.getCompanyPeers(company.id),
  });

  const { data: peerComps, isLoading: compsLoading } = useQuery({
    queryKey: ["peer-comps", company.id],
    queryFn: () => api.getPeerComps(company.id),
    enabled: !!company.ticker,
    staleTime: 5 * 60 * 1000,
  });

  const { data: screenerData } = useQuery({
    queryKey: ["screener", company.id],
    queryFn: () => api.getScreenerData(company.id),
    enabled: !!company.ticker,
    staleTime: 30 * 60 * 1000,
  });

  const isFundLike = !company.ticker && /\b(fund|etf|fof|scheme|folio|trust)\b/i.test(company.name);

  const { data: allTxns, isLoading: txnsLoading } = useQuery<any[]>({
    queryKey: ["trade-transactions"],
    queryFn: api.getTradeTransactions,
  });
  const companyTxns = (allTxns || []).filter((t: any) => transactionMatchesCompany(t, company));
  const reversedTransactionIds = new Set(
    (allTxns || [])
      .map((t: any) => t.reversalOfTransactionId)
      .filter((id: unknown): id is string => typeof id === "string" && id.length > 0),
  );

  const [editTxn, setEditTxn] = useState<any | null>(null);
  const [confirmDeleteTxnId, setConfirmDeleteTxnId] = useState<string | null>(null);
  const [confirmUndoImportId, setConfirmUndoImportId] = useState<string | null>(null);
  const [showContractNote, setShowContractNote] = useState(false);
  // "PROMOTER" | "IIFL" | "pf:<portfolioId>"
  const [contractNoteBook, setContractNoteBook] = useState<string>("PROMOTER");
  const deleteTxnMut = useMutation({
    mutationFn: (id: string) => api.deleteTradeTransaction(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
      toast({ title: "Transaction record deleted", description: "The holding itself was not changed." });
    },
    onError: (e: any) => toast({ title: "Could not delete", description: e?.message, variant: "destructive" }),
  });
  const undoImportMut = useMutation({
    mutationFn: (id: string) => api.undoContractNoteImport(id),
    onSuccess: (data: any) => {
      const affectedQueryPrefixes = [
        ["trade-transactions"],
        ["gains-summary"],
        ["dashboard"],
        ["dashboard-classification"],
        ["companies-by-portfolio"],
        ["/api/portfolios"],
        ["/portfolios"],
        ["/api/snapshots"],
        ["portfolio-snapshots"],
        ["holdings"],
        ["manual-trade-snapshots"],
        ["manual-trade-holdings"],
        ["classification-snapshots"],
        ["xray-holdings"],
        ["/api/promoter-investments"],
        ["/api/iifl-investments"],
      ];
      for (const queryKey of affectedQueryPrefixes) {
        queryClient.invalidateQueries({ queryKey });
      }
      toast({
        title: "Contract-note import reversed",
        description: `Added ${data.reversed} compensating trade${data.reversed === 1 ? "" : "s"} and restored current holdings.`,
      });
    },
    onError: (e: any) => toast({ title: "Could not undo import", description: e?.message, variant: "destructive" }),
  });

  // Portfolios that support manual buy/sell recording, for the Record Buy / Sell dialog.
  const { data: allPortfolios } = useQuery<any[]>({
    queryKey: ["/portfolios"],
    queryFn: api.getPortfolios,
  });
  const tradablePortfolios = (allPortfolios || [])
    .filter((p: any) => ["DIRECT_EQUITY", "FOREIGN_STOCKS"].includes(p.type))
    .map((p: any) => ({ id: p.id, name: p.name }));

  const { data: mfHoldings, isLoading: holdingsLoading } = useQuery({
    queryKey: ["mf-holdings-dossier", company.id],
    queryFn: () => api.getMfHoldings(company.id),
    enabled: isFundLike,
    staleTime: 6 * 60 * 60 * 1000,
    retry: false,
  });

  const [thesis, setThesis] = useState("");
  const [bullCase, setBullCase] = useState("");
  const [baseCase, setBaseCase] = useState("");
  const [bearCase, setBearCase] = useState("");

  useEffect(() => {
    if (notesData) {
      setThesis(notesData.thesis || "");
      setBullCase(notesData.bullCase || "");
      setBaseCase(notesData.baseCase || "");
      setBearCase(notesData.bearCase || "");
    }
  }, [notesData]);

  const saveNotesMut = useMutation({
    mutationFn: (data: any) => api.upsertCompanyNotes(company.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notes", company.id] });
      toast({ title: "Notes saved" });
    },
  });

  const [newCatalyst, setNewCatalyst] = useState("");
  const addCatalystMut = useMutation({
    mutationFn: (data: any) => api.createCatalyst(company.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["catalysts", company.id] });
      setNewCatalyst("");
    },
  });

  const [newTrigger, setNewTrigger] = useState("");
  const [newTriggerType, setNewTriggerType] = useState("Review");
  const addTriggerMut = useMutation({
    mutationFn: (data: any) => api.createTrigger(company.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["triggers", company.id] });
      setNewTrigger("");
    },
  });

  const [newPeerName, setNewPeerName] = useState("");
  const [newPeerTicker, setNewPeerTicker] = useState("");
  const addPeerMut = useMutation({
    mutationFn: (data: any) => api.addPeer(company.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["peers", company.id] });
      queryClient.invalidateQueries({ queryKey: ["peer-comps", company.id] });
      setNewPeerName("");
      setNewPeerTicker("");
    },
  });

  const deletePeerMut = useMutation({
    mutationFn: (id: string) => api.deletePeer(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["peers", company.id] });
      queryClient.invalidateQueries({ queryKey: ["peer-comps", company.id] });
    },
  });

  const [loadingPeers, setLoadingPeers] = useState(false);
  const [autoLoaded, setAutoLoaded] = useState(false);
  const loadSimilarPeers = async (replace = false) => {
    setLoadingPeers(true);
    try {
      if (replace && peersList && peersList.length > 0) {
        for (const p of peersList) {
          await api.deletePeer(p.id);
        }
      }
      const peers = await api.getScreenerPeers(company.id);
      const existingTickers = replace
        ? new Set<string>()
        : new Set((peersList || []).map((p: any) => p.peerTicker?.toUpperCase()));
      let added = 0;
      for (const p of peers) {
        const peerTicker = p.screenerTicker || p.ticker;
        if (existingTickers.has(peerTicker?.toUpperCase())) continue;
        existingTickers.add(peerTicker?.toUpperCase());
        await api.addPeer(company.id, { peerName: p.name, peerTicker });
        added++;
      }
      queryClient.invalidateQueries({ queryKey: ["peers", company.id] });
      queryClient.invalidateQueries({ queryKey: ["peer-comps", company.id] });
      if (added > 0) toast({ title: `${replace ? "Replaced with" : "Added"} ${added} similar companies as peers` });
    } catch (err: any) {
      toast({ title: "Error loading peers", description: err.message, variant: "destructive" });
    } finally {
      setLoadingPeers(false);
    }
  };

  useEffect(() => {
    setAutoLoaded(false);
  }, [company.id]);

  useEffect(() => {
    if (company.ticker && peersList && peersList.length === 0 && !autoLoaded && !loadingPeers) {
      setAutoLoaded(true);
      loadSimilarPeers();
    }
  }, [company.ticker, peersList, autoLoaded]);

  const [showDecisionForm, setShowDecisionForm] = useState(false);
  const [decisionType, setDecisionType] = useState("Watch");
  const [decisionRationale, setDecisionRationale] = useState("");
  const [decisionConfidence, setDecisionConfidence] = useState("3");
  const [decisionSizing, setDecisionSizing] = useState("Medium");
  const [decisionWrong, setDecisionWrong] = useState("");

  const addDecisionMut = useMutation({
    mutationFn: (data: any) => api.createDecision(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company-decisions", company.id] });
      queryClient.invalidateQueries({ queryKey: ["decisions"] });
      setShowDecisionForm(false);
      setDecisionRationale("");
    },
  });

  const m = company.metrics || metrics || {};
  const hasMetrics = m && m.currentPrice;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={onBack} data-testid="button-back">
          <ArrowLeft className="mr-1 h-4 w-4" /> Back
        </Button>
        <div className="flex-1">
          <h2 className="text-2xl font-bold tracking-tight">{company.name}</h2>
          <div className="flex items-center gap-2 mt-1">
            {company.ticker && <Badge variant="outline" className="font-mono text-xs">{company.ticker}</Badge>}
            {company.exchange && <span className="text-xs text-muted-foreground">{company.exchange}</span>}
            {company.sector && <Badge variant="secondary" className="text-xs">{company.sector}</Badge>}
            {hasMetrics && (
              <span className="font-mono text-sm font-semibold ml-2">
                {fmtPrice(m.currentPrice, companyCurrency)}
              </span>
            )}
          </div>
        </div>
        <Button size="sm" onClick={() => setShowDecisionForm(true)} data-testid="button-new-decision">
          <Plus className="mr-1 h-4 w-4" /> Decision Entry
        </Button>
      </div>

      <Tabs defaultValue={isFundLike ? "holdings" : "metrics"} className="w-full">
        <TabsList className="w-full overflow-x-auto justify-start md:grid md:grid-cols-9">
          {isFundLike && <TabsTrigger value="holdings"><LayoutGrid className="size-3.5 mr-1.5" />Holdings</TabsTrigger>}
          <TabsTrigger value="metrics"><BarChart3 className="size-3.5 mr-1.5" />Metrics</TabsTrigger>
          <TabsTrigger value="peers"><Users className="size-3.5 mr-1.5" />Peers</TabsTrigger>
          <TabsTrigger value="news"><Newspaper className="size-3.5 mr-1.5" />News</TabsTrigger>
          <TabsTrigger value="research-reports"><FolderOpen className="size-3.5 mr-1.5" />Research Reports</TabsTrigger>
          {!isFundLike && <TabsTrigger value="annual-reports"><BookOpen className="size-3.5 mr-1.5" />Annual Reports</TabsTrigger>}
          <TabsTrigger value="transactions" data-testid="tab-transactions"><History className="size-3.5 mr-1.5" />Transactions</TabsTrigger>
          <TabsTrigger value="thesis"><FileText className="size-3.5 mr-1.5" />Notes</TabsTrigger>
          <TabsTrigger value="catalysts"><Target className="size-3.5 mr-1.5" />Catalysts</TabsTrigger>
          <TabsTrigger value="journal"><BookOpen className="size-3.5 mr-1.5" />Journal</TabsTrigger>
        </TabsList>

        {isFundLike && (
          <TabsContent value="holdings" className="mt-4">
            {holdingsLoading ? (
              <Card><CardContent className="py-6 space-y-2">{[1,2,3,4,5].map(i => <Skeleton key={i} className="h-8 w-full" />)}</CardContent></Card>
            ) : mfHoldings && !mfHoldings.error && mfHoldings.holdings?.length > 0 ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-sm text-muted-foreground">
                    <span className="font-medium text-foreground">{mfHoldings.totalHoldings}</span> holdings
                    {mfHoldings.portfolioDate && <span> · as of {mfHoldings.portfolioDate}</span>}
                    {mfHoldings.holdingsSource === "approximate" && <span className="ml-1 text-amber-600">(approximate)</span>}
                  </div>
                  <div className="flex gap-3 text-xs text-muted-foreground">
                    {mfHoldings.equityPct > 0 && <span>Equity {mfHoldings.equityPct.toFixed(2)}%</span>}
                    {mfHoldings.debtPct > 0 && <span>Debt {mfHoldings.debtPct.toFixed(2)}%</span>}
                    {mfHoldings.otherPct > 0 && <span>Other {mfHoldings.otherPct.toFixed(2)}%</span>}
                  </div>
                </div>
                {mfHoldings.sourceNote && (
                  <p className="text-xs text-amber-600 bg-amber-50 dark:bg-amber-950/30 rounded px-3 py-2">{mfHoldings.sourceNote}</p>
                )}
                <Card>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Company</TableHead>
                        <TableHead>Sector</TableHead>
                        <TableHead>Instrument</TableHead>
                        <TableHead className="text-right">Allocation %</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {mfHoldings.holdings.map((h: any, i: number) => (
                        <TableRow key={i}>
                          <TableCell className="font-medium text-sm">{h.companyName}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{h.sector || "—"}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{h.instrument || "—"}</TableCell>
                          <TableCell className="text-right font-mono text-sm">{h.corpusPct?.toFixed(2)}%</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Card>
                {mfHoldings.topSectors?.length > 0 && (
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-sm">Top Sectors</CardTitle></CardHeader>
                    <CardContent className="grid grid-cols-2 gap-2">
                      {mfHoldings.topSectors.map((s: any) => (
                        <div key={s.sector} className="flex justify-between text-sm">
                          <span className="text-muted-foreground">{s.sector}</span>
                          <span className="font-mono font-medium">{s.pct?.toFixed(2)}%</span>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}
              </div>
            ) : (
              <Card>
                <CardContent className="py-8 text-center space-y-3">
                  <p className="text-muted-foreground text-sm">
                    {mfHoldings?.message || "This instrument is not listed as a public mutual fund — holdings data is not publicly available."}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    If this is an Indian mutual fund, try searching for it in MF Research to see full details and holdings.
                  </p>
                  <Button variant="outline" size="sm" onClick={() => window.open(`/mf-research`, "_self")}>
                    <Search className="size-3.5 mr-1.5" /> Search in MF Research
                  </Button>
                </CardContent>
              </Card>
            )}
          </TabsContent>
        )}

        <TabsContent value="metrics" className="mt-4">
          {company.ticker && (
            <div className="mb-4">
              <ScreenerPriceChart companyId={String(company.id)} companyName={company.name} market={market} />
            </div>
          )}
          {!company.ticker ? (
            <Card><CardContent className="py-8 flex flex-col items-center gap-4 text-center max-w-sm mx-auto">
              {identityLoading ? (
                <>
                  <RefreshCw className="size-5 animate-spin text-muted-foreground" />
                  <div>
                    <p className="text-sm font-medium">Checking verified symbol references</p>
                    <p className="mt-1 text-xs text-muted-foreground">Checking references for {company.name} in {market} research.</p>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <p className="text-sm font-medium">No verified symbol reference is available yet</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {identityError
                        ? "The lookup could not be completed. Try again in a moment."
                        : resolvedIdentity?.message || `No matching ${market} listing was found for ${company.name}.`}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => retryIdentity()} disabled={identityLoading}>
                    <RefreshCw className="mr-1.5 size-3.5" /> Check references again
                  </Button>
                </>
              )}
            </CardContent></Card>
          ) : metricsLoading && !company.metrics ? (
            <div className="grid gap-4 md:grid-cols-3">
              {[1,2,3].map(i => <Card key={i}><CardContent className="p-6"><Skeleton className="h-40" /></CardContent></Card>)}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Valuation</CardTitle>
                </CardHeader>
                <CardContent>
                  <MetricRow label="Market Cap" value={fmt(m.marketCap, { crore: true, currency: companyCurrency })} />
                  <MetricRow label="Trailing P/E" value={fmt(m.trailingPE, { decimals: 1 })} />
                  <MetricRow label="Forward P/E" value={fmt(m.forwardPE, { decimals: 1 })} />
                  <MetricRow label="EV/EBITDA" value={fmt(m.evToEbitda, { decimals: 1 })} />
                  <MetricRow label="P/B" value={fmt(m.priceToBook, { decimals: 2 })} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Profitability & Growth</CardTitle>
                </CardHeader>
                <CardContent>
                  <MetricRow label="ROE" value={fmt(m.roe, { pct: true })} />
                  <MetricRow label="ROCE" value={fmt(m.roce, { pct: true })} />
                  <MetricRow label="Operating Margin" value={fmt(m.operatingMargin, { pct: true })} />
                  <MetricRow label="Net Margin" value={fmt(m.netMargin, { pct: true })} />
                  <MetricRow label="EPS Growth (QoQ)" value={fmt(m.epsGrowth, { pct: true })} />
                  <MetricRow label="Revenue Growth" value={fmt(m.revenueGrowth, { pct: true })} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Price & Risk</CardTitle>
                </CardHeader>
                <CardContent>
                  <MetricRow label="Current Price" value={fmtPrice(m.currentPrice, companyCurrency)} />
                  <MetricRow label="52W High" value={fmtPrice(m.fiftyTwoWeekHigh, companyCurrency)} />
                  <MetricRow label="52W Low" value={fmtPrice(m.fiftyTwoWeekLow, companyCurrency)} />
                  <MetricRow label="Beta" value={fmt(m.beta, { decimals: 2 })} />
                  <MetricRow label="Dividend Yield" value={fmt(m.dividendYield, { pct: true })} />
                  <MetricRow label="D/E Ratio" value={fmt(m.debtToEquity, { decimals: 1 })} />
                </CardContent>
              </Card>
            </div>
          )}
          {screenerData && (screenerData.pros?.length > 0 || screenerData.cons?.length > 0) && (
            <div className="grid gap-4 md:grid-cols-2 mt-4">
              {screenerData.pros?.length > 0 && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium text-emerald-700 font-semibold">Strengths</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-1.5">
                      {screenerData.pros.map((p: string, i: number) => (
                        <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                          <span className="text-emerald-700 mt-0.5">+</span>
                          <span>{p}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              )}
              {screenerData.cons?.length > 0 && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium text-red-500">Risks</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-1.5">
                      {screenerData.cons.map((c: string, i: number) => (
                        <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                          <span className="text-red-400 mt-0.5">−</span>
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent value="peers" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base">Peer Set</CardTitle>
                  <CardDescription>Add peers to compare fundamentals side-by-side</CardDescription>
                </div>
                {company.ticker && (
                  <Button size="sm" variant="outline" onClick={() => loadSimilarPeers(peersList && peersList.length > 0)} disabled={loadingPeers} data-testid="button-load-peers">
                    <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loadingPeers ? "animate-spin" : ""}`} />
                    {loadingPeers ? "Loading..." : (peersList && peersList.length > 0 ? "Re-Detect Peers" : "Auto-Detect Peers")}
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input value={newPeerName} onChange={(e) => setNewPeerName(e.target.value)} placeholder="Peer company name" className="flex-1" data-testid="input-peer-name" />
                <Input value={newPeerTicker} onChange={(e) => setNewPeerTicker(e.target.value)} placeholder="Ticker" className="w-40" data-testid="input-peer-ticker" />
                <Button size="sm" onClick={() => addPeerMut.mutate({ peerName: newPeerName, peerTicker: newPeerTicker })} disabled={!newPeerName.trim()} data-testid="button-add-peer">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {(peersList || []).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {(peersList || []).map((p: any) => (
                    <Badge key={p.id} variant="secondary" className="gap-1 pr-1">
                      {p.peerName} {p.peerTicker && <span className="font-mono text-[10px] opacity-70">({p.peerTicker})</span>}
                      <button onClick={() => deletePeerMut.mutate(p.id)} className="ml-1 hover:text-destructive"><X className="size-3" /></button>
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {company.ticker && (peersList || []).length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Comps Table</CardTitle>
              </CardHeader>
              <CardContent>
                {compsLoading ? (
                  <Skeleton className="h-40" />
                ) : (peerComps || []).length > 0 ? (
                  <div className="overflow-auto max-h-[calc(100vh-280px)] -mx-6 px-6">
                    <Table className="min-w-[700px]">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Company</TableHead>
                          <TableHead className="text-right">Mkt Cap</TableHead>
                          <TableHead className="text-right">Tr. P/E</TableHead>
                          <TableHead className="text-right">Fwd P/E</TableHead>
                          <TableHead className="text-right">EV/EBITDA</TableHead>
                          <TableHead className="text-right">P/B</TableHead>
                          <TableHead className="text-right">ROE</TableHead>
                          <TableHead className="text-right">ROCE</TableHead>
                          <TableHead className="text-right">Net Margin</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(peerComps || []).map((p: any) => (
                          <TableRow key={p.ticker} className={p.isSubject ? "bg-primary/5 font-semibold" : ""}>
                            <TableCell>
                              <div>
                                <a
                                  href={`https://www.google.com/search?q=${encodeURIComponent(p.name + " stock news")}&tbm=nws`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-sm hover:text-primary hover:underline cursor-pointer transition-colors"
                                  data-testid={`link-peer-news-${p.ticker}`}
                                  title={`View latest news for ${p.name}`}
                                >
                                  {p.name}
                                </a>
                                <span className="text-[10px] font-mono text-muted-foreground ml-1.5">{p.ticker}</span>
                              </div>
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(p.marketCap, { crore: true, currency: companyCurrency })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(p.trailingPE, { decimals: 1 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(p.forwardPE, { decimals: 1 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(p.evToEbitda, { decimals: 1 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(p.priceToBook, { decimals: 2 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(p.roe, { pct: true })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(p.roce, { pct: true })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(p.netMargin, { pct: true })}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-4">Add peers with tickers to see comps.</p>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="news" className="mt-4">
          {newsLoading ? (
            <div className="space-y-3">{[1,2,3,4,5].map(i => <Skeleton key={i} className="h-16" />)}</div>
          ) : !newsData ? (
            <p className="text-sm text-muted-foreground text-center py-8">Loading news...</p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Building2 className="size-4 text-blue-500" />
                    Company News
                  </CardTitle>
                  <p className="text-[11px] text-muted-foreground">
                    News and updates about {company.name.replace(/\b(Ltd\.?|Limited)\b/gi, "").trim()}
                  </p>
                </CardHeader>
                <CardContent>
                  {(newsData?.company || []).length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-4">No company-specific news found.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {(newsData?.company || []).map((n: any, i: number) => (
                        <a
                          key={i}
                          href={n.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-start gap-2.5 p-2.5 rounded-lg border border-border hover:bg-muted/50 transition-colors"
                          data-testid={`link-company-news-${i}`}
                        >
                          <Newspaper className="size-3.5 text-blue-500 mt-0.5 shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium leading-snug line-clamp-2">{n.title}</p>
                            <div className="flex items-center gap-2 mt-1">
                              <span className="text-[10px] text-muted-foreground font-medium">{n.source}</span>
                              {n.publishedAt && (
                                <span className="text-[10px] text-muted-foreground">
                                  {new Date(n.publishedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                                </span>
                              )}
                            </div>
                          </div>
                          <ExternalLink className="size-3 text-muted-foreground shrink-0 mt-1" />
                        </a>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <FileText className="size-4 text-violet-500" />
                    Brokerage & Research Reports
                  </CardTitle>
                  <p className="text-[11px] text-muted-foreground">
                    Analyst recommendations, target prices and rating changes
                  </p>
                </CardHeader>
                <CardContent>
                  {(newsData?.research || []).length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-4">No research reports found.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {(newsData?.research || []).map((n: any, i: number) => (
                        <a
                          key={i}
                          href={n.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-start gap-2.5 p-2.5 rounded-lg border border-border hover:bg-muted/50 transition-colors"
                          data-testid={`link-research-news-${i}`}
                        >
                          <FileText className="size-3.5 text-violet-500 mt-0.5 shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium leading-snug line-clamp-2">{n.title}</p>
                            <div className="flex items-center gap-2 mt-1">
                              <span className="text-[10px] text-muted-foreground font-medium">{n.source}</span>
                              {n.publishedAt && (
                                <span className="text-[10px] text-muted-foreground">
                                  {new Date(n.publishedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                                </span>
                              )}
                            </div>
                          </div>
                          <ExternalLink className="size-3 text-muted-foreground shrink-0 mt-1" />
                        </a>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>

        <TabsContent value="research-reports" className="mt-4">
          <ResearchReportsTab companyId={company.id} />
        </TabsContent>
        {!isFundLike && <TabsContent value="annual-reports" className="mt-4">
          <AnnualReportsTab companyId={company.id} companyName={company.name} />
        </TabsContent>}

        <TabsContent value="thesis" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Investment Thesis & Risks</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label className="text-sm font-medium mb-1.5 block">Main Thesis</label>
                <Textarea value={thesis} onChange={(e) => setThesis(e.target.value)} placeholder="Why this company? What's the core insight?" rows={3} data-testid="textarea-thesis" />
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <label className="text-sm font-medium mb-1.5 block text-emerald-700 font-semibold">Bull Case</label>
                  <Textarea value={bullCase} onChange={(e) => setBullCase(e.target.value)} placeholder="Best case scenario..." rows={3} data-testid="textarea-bull-case" />
                </div>
                <div>
                  <label className="text-sm font-medium mb-1.5 block text-amber-600">Base Case</label>
                  <Textarea value={baseCase} onChange={(e) => setBaseCase(e.target.value)} placeholder="Most likely outcome..." rows={3} data-testid="textarea-base-case" />
                </div>
                <div>
                  <label className="text-sm font-medium mb-1.5 block text-red-600">Bear Case</label>
                  <Textarea value={bearCase} onChange={(e) => setBearCase(e.target.value)} placeholder="What could go wrong..." rows={3} data-testid="textarea-bear-case" />
                </div>
              </div>
              <Button onClick={() => saveNotesMut.mutate({ thesis, bullCase, baseCase, bearCase })} disabled={saveNotesMut.isPending} data-testid="button-save-thesis">
                Save Notes
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="catalysts" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Catalysts</CardTitle>
              <CardDescription>Events or milestones that could impact the stock</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input value={newCatalyst} onChange={(e) => setNewCatalyst(e.target.value)} placeholder="Describe catalyst..." className="flex-1" data-testid="input-new-catalyst" />
                <Button size="sm" onClick={() => addCatalystMut.mutate({ description: newCatalyst, status: "Pending" })} disabled={!newCatalyst.trim()} data-testid="button-add-catalyst">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              <div className="space-y-2">
                {(catalysts || []).map((c: any) => (
                  <div key={c.id} className="flex items-center justify-between p-3 rounded-lg border border-border">
                    <div>
                      <p className="text-sm font-medium">{c.description}</p>
                      {c.date && <p className="text-xs text-muted-foreground mt-0.5">{c.date}</p>}
                    </div>
                    <Badge variant={c.status === "Occurred" ? "default" : "outline"} className="text-xs">{c.status}</Badge>
                  </div>
                ))}
                {(catalysts || []).length === 0 && <p className="text-sm text-muted-foreground text-center py-4">No catalysts added yet.</p>}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Triggers</CardTitle>
              <CardDescription>Conditions that would make you act</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input value={newTrigger} onChange={(e) => setNewTrigger(e.target.value)} placeholder="If this happens, I would..." className="flex-1" data-testid="input-new-trigger" />
                <Select value={newTriggerType} onValueChange={setNewTriggerType}>
                  <SelectTrigger className="w-[120px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Add">Add</SelectItem>
                    <SelectItem value="Trim">Trim</SelectItem>
                    <SelectItem value="Exit">Exit</SelectItem>
                    <SelectItem value="Review">Review</SelectItem>
                  </SelectContent>
                </Select>
                <Button size="sm" onClick={() => addTriggerMut.mutate({ conditionText: newTrigger, triggerType: newTriggerType })} disabled={!newTrigger.trim()} data-testid="button-add-trigger">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              <div className="space-y-2">
                {(triggersList || []).map((t: any) => (
                  <div key={t.id} className="flex items-center justify-between p-3 rounded-lg border border-border">
                    <p className="text-sm">{t.conditionText}</p>
                    <Badge variant="outline" className="text-xs">{t.triggerType}</Badge>
                  </div>
                ))}
                {(triggersList || []).length === 0 && <p className="text-sm text-muted-foreground text-center py-4">No triggers added yet.</p>}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="transactions" className="mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="text-base flex items-center gap-2"><History className="size-4 text-primary" /> Transactions</CardTitle>
                <CardDescription className="text-xs mt-1">
                  Buys and sells for {company.name}. Manual records can be edited or deleted; imported notes can be safely reversed as a complete import.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                {tradablePortfolios.length > 0 && (
                  <ManualTradeDialog portfolios={tradablePortfolios} nameLabel="Stock name" testIdPrefix="research-trade" />
                )}
                <Button variant="outline" size="sm" onClick={() => setShowContractNote(true)} data-testid="button-import-contract-note">
                  <FileText className="size-3.5 mr-1.5" /> Import Contract Note
                </Button>
                <Button variant="outline" size="sm" onClick={() => navigate("/transactions")} data-testid="button-all-transactions">
                  View all transactions
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {txnsLoading ? (
                <div className="p-4"><Skeleton className="h-[160px] w-full rounded-lg" /></div>
              ) : companyTxns.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-10">
                  No transactions recorded for this holding yet. Use “Record Buy / Sell” on My Portfolio — trades will appear here.
                </p>
              ) : (
                <div className="overflow-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Action</TableHead>
                        <TableHead>Entity</TableHead>
                        <TableHead className="text-right">Qty</TableHead>
                        <TableHead className="text-right">Price</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead className="text-right">Realised G/L</TableHead>
                        <TableHead className="w-[80px] text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody data-private>
                      {companyTxns.map((t: any) => (
                        <TableRow key={t.id} data-testid={`row-company-txn-${t.id}`}>
                          <TableCell className="whitespace-nowrap text-sm">{fmtTxnDate(t.tradeDate)}</TableCell>
                          <TableCell>
                            <Badge variant={t.action === "BUY" ? "secondary" : "outline"} className={t.action === "SELL" ? "border-amber-500/50 text-amber-600 dark:text-amber-400" : ""}>
                              {t.action === "BUY" ? "Buy" : "Sell"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">{t.entityName || "—"}</TableCell>
                          <TableCell className="text-right">{t.quantity?.toLocaleString("en-IN")}</TableCell>
                          <TableCell className="text-right">{t.price != null ? fmtPrice(t.price, (t.currency || "INR") as CurrencyCode) : "—"}</TableCell>
                          <TableCell className="text-right">{fmtTxnMoney(t.amount, t.currency)}</TableCell>
                          <TableCell className={`text-right font-medium ${t.realizedGain != null ? (t.realizedGain >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400") : ""}`}>
                            {t.realizedGain != null ? fmtTxnMoney(t.realizedGain, t.currency) : "—"}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center justify-end">
                              {t.contractNoteImportId ? (
                                <ActionsMenu
                                  triggerLabel="Imported transaction actions"
                                  triggerTestId={`button-imported-txn-actions-${t.id}`}
                                  className="h-8 w-8"
                                  items={[
                                    t.reversalOfTransactionId
                                      ? {
                                          label: "Reversal entry — audit only",
                                          onSelect: () => {},
                                          disabled: true,
                                          icon: <Undo2 className="size-3.5" />,
                                          testId: `menu-reversal-entry-${t.id}`,
                                        }
                                      : reversedTransactionIds.has(t.id)
                                        ? {
                                            label: "Import already reversed",
                                            onSelect: () => {},
                                            disabled: true,
                                            icon: <Undo2 className="size-3.5" />,
                                            testId: `menu-import-reversed-${t.id}`,
                                          }
                                        : {
                                            label: "Undo imported contract note",
                                            onSelect: () => setConfirmUndoImportId(t.contractNoteImportId),
                                            destructive: true,
                                            disabled: undoImportMut.isPending,
                                            icon: <Undo2 className="size-3.5" />,
                                            testId: `menu-undo-import-${t.id}`,
                                          },
                                  ]}
                                />
                              ) : (
                                <ActionsMenu
                                  triggerLabel="Transaction actions"
                                  triggerTestId={`button-txn-actions-${t.id}`}
                                  className="h-8 w-8"
                                  items={[
                                    {
                                      label: "Edit transaction",
                                      onSelect: () => setEditTxn(t),
                                      icon: <Pencil className="size-3.5" />,
                                      testId: `button-edit-txn-${t.id}`,
                                    },
                                    {
                                      label: "Delete transaction",
                                      onSelect: () => setConfirmDeleteTxnId(t.id),
                                      destructive: true,
                                      separatorBefore: true,
                                      icon: <Trash2 className="size-3.5" />,
                                      testId: `button-delete-txn-${t.id}`,
                                    },
                                  ]}
                                />
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="journal" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Decision Timeline</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {(decisions || []).map((d: any) => (
                  <div key={d.id} className="p-4 rounded-lg border border-border space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge>{d.decisionType}</Badge>
                        <span className="text-xs text-muted-foreground">{new Date(d.createdAt).toLocaleDateString()}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        {[1,2,3,4,5].map(n => (
                          <div key={n} className={`size-2 rounded-full ${n <= d.confidence ? "bg-primary" : "bg-muted"}`} />
                        ))}
                      </div>
                    </div>
                    <p className="text-sm">{d.rationale}</p>
                    {d.whatWouldMakeMeWrong && (
                      <p className="text-xs text-muted-foreground italic">What could go wrong: {d.whatWouldMakeMeWrong}</p>
                    )}
                  </div>
                ))}
                {(decisions || []).length === 0 && <p className="text-sm text-muted-foreground text-center py-4">No decisions recorded yet.</p>}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={showContractNote} onOpenChange={setShowContractNote}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Import Contract Note</DialogTitle>
            <DialogDescription>
              Upload a broker contract note PDF. Review the extracted trades — on confirm, they are added to the trade ledger and the matching holdings are updated automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label>Holdings book</Label>
            <Select value={contractNoteBook} onValueChange={setContractNoteBook}>
              <SelectTrigger className="w-[280px]" data-testid="select-contract-note-bucket"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="PROMOTER">Promoter Investments</SelectItem>
                <SelectItem value="IIFL">IIFL</SelectItem>
                {(allPortfolios || [])
                  .filter((p: any) => p.type === "DIRECT_EQUITY")
                  .map((p: any) => <SelectItem key={p.id} value={`pf:${p.id}`}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <ContractNotePanel
            target={(contractNoteBook.startsWith("pf:")
              ? { portfolioId: contractNoteBook.slice(3) }
              : { bucket: contractNoteBook as "PROMOTER" | "IIFL" }) as ContractNoteTarget}
            onDone={() => {
              setShowContractNote(false);
              queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
              queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
            }}
          />
        </DialogContent>
      </Dialog>

      <EditTradeTransactionDialog txn={editTxn} open={!!editTxn} onOpenChange={(o) => { if (!o) setEditTxn(null); }} />
      <ConfirmDialog
        open={!!confirmDeleteTxnId}
        onOpenChange={(o) => { if (!o) setConfirmDeleteTxnId(null); }}
        title="Delete this transaction record?"
        description="This removes only the ledger record (and its realised gain, if any). It does NOT reverse the buy/sell itself — your holdings stay as they are."
        onConfirm={() => { if (confirmDeleteTxnId) deleteTxnMut.mutate(confirmDeleteTxnId); setConfirmDeleteTxnId(null); }}
      />
      <ConfirmDialog
        open={!!confirmUndoImportId}
        onOpenChange={(o) => { if (!o) setConfirmUndoImportId(null); }}
        title="Undo this contract-note import?"
        description="This reverses every trade from the source contract note, restores current holdings, and appends compensating ledger entries. The original imported records remain preserved for audit."
        confirmLabel={undoImportMut.isPending ? "Undoing import…" : "Undo complete import"}
        onConfirm={() => {
          if (confirmUndoImportId) undoImportMut.mutate(confirmUndoImportId);
          setConfirmUndoImportId(null);
        }}
      />

      <Dialog open={showDecisionForm} onOpenChange={setShowDecisionForm}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Decision Entry — {company.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium mb-1.5 block">Decision Type</label>
                <Select value={decisionType} onValueChange={setDecisionType}>
                  <SelectTrigger data-testid="select-decision-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["Watch", "Initiate", "Add", "Trim", "Exit", "Hold-Review"].map(t => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium mb-1.5 block">Confidence (1-5)</label>
                <Select value={decisionConfidence} onValueChange={setDecisionConfidence}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["1","2","3","4","5"].map(n => (
                      <SelectItem key={n} value={n}>{n}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Rationale</label>
              <Textarea value={decisionRationale} onChange={(e) => setDecisionRationale(e.target.value)} placeholder="Why this decision now?" rows={3} data-testid="textarea-decision-rationale" />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">What would make me wrong?</label>
              <Textarea value={decisionWrong} onChange={(e) => setDecisionWrong(e.target.value)} placeholder="Pre-mortem: if this fails, it's because..." rows={2} data-testid="textarea-decision-wrong" />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Sizing</label>
              <Select value={decisionSizing} onValueChange={setDecisionSizing}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Small">Small</SelectItem>
                  <SelectItem value="Medium">Medium</SelectItem>
                  <SelectItem value="Large">Large</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDecisionForm(false)}>Cancel</Button>
            <Button
              onClick={() => addDecisionMut.mutate({
                companyId: company.id,
                companyName: company.name,
                decisionType,
                rationale: decisionRationale,
                confidence: parseInt(decisionConfidence),
                sizing: decisionSizing,
                whatWouldMakeMeWrong: decisionWrong || null,
              })}
              disabled={!decisionRationale.trim() || addDecisionMut.isPending}
              data-testid="button-save-decision"
            >
              Save Decision
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const CAP_COLORS: Record<string, string> = {
  "Large Cap": "#6366f1",
  "Mid Cap": "#f59e0b",
  "Small Cap": "#06b6d4",
  "Unclassified": "#94a3b8",
};

const INDUSTRY_COLORS = [
  "#6366f1", "#f59e0b", "#06b6d4", "#ef4444", "#10b981",
  "#8b5cf6", "#f97316", "#14b8a6", "#ec4899", "#84cc16",
  "#a855f7", "#22d3ee", "#f43f5e", "#3b82f6", "#eab308",
  "#0ea5e9", "#d946ef", "#64748b", "#059669", "#dc2626",
];


function ResearchClassificationView({ data }: { data: any[] }) {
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
    pct: totalValue > 0 ? ((g.value / totalValue) * 100).toFixed(2) : "0.00",
    fill: CAP_COLORS[name] || "#94a3b8",
  }));

  const capDescriptions: Record<string, string> = {
    "Large Cap": "Market cap ₹20,000+ Cr",
    "Mid Cap": "Market cap ₹5,000–20,000 Cr",
    "Small Cap": "Market cap under ₹5,000 Cr",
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
                        <p className="text-sm font-mono">{formatCurrencyPlain(g.value)}</p>
                        <p className="text-[10px] text-muted-foreground font-mono">{totalValue > 0 ? ((g.value / totalValue) * 100).toFixed(2) : "0.00"}%</p>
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
                  <TableHead className="text-right">Value (₹)</TableHead>
                  <TableHead className="text-right">% Port.</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((item: any, i: number) => (
                  <TableRow key={i}>
                    <TableCell>
                      <p className="text-sm font-medium uppercase">{item.companyName}</p>
                      {item.ticker && <span className="text-[10px] font-mono text-muted-foreground">{item.ticker}</span>}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs" style={{ borderColor: CAP_COLORS[item.classification] || "#94a3b8", color: CAP_COLORS[item.classification] || "#94a3b8" }}>
                        {item.classification}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{item.sector}</TableCell>
                    <TableCell className="text-right font-mono text-sm">{formatMarketCap(item.marketCap)}</TableCell>
                    <TableCell className="text-right font-mono text-sm">{formatNumberOnly(item.value)}</TableCell>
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

function ResearchIndustryView({ data }: { data: any[] }) {
  const totalValue = data.reduce((s, d) => s + (d.value || 0), 0);

  const industryGroups: Record<string, { count: number; value: number; stocks: any[] }> = {};
  for (const item of data) {
    const ind = item.industry || item.sector || "Other";
    if (!industryGroups[ind]) industryGroups[ind] = { count: 0, value: 0, stocks: [] };
    industryGroups[ind].count++;
    industryGroups[ind].value += item.value || 0;
    industryGroups[ind].stocks.push(item);
  }

  const sortedIndustries = Object.entries(industryGroups).sort((a, b) => b[1].value - a[1].value);

  const barData = sortedIndustries.map(([name, g], i) => ({
    name: name.length > 20 ? name.slice(0, 18) + "\u2026" : name,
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
      pct: totalValue > 0 ? ((g.value / totalValue) * 100).toFixed(2) : "0.00",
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
            <CardDescription>Value allocation by industry</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} layout="vertical" margin={{ left: 0, right: 10, top: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tickFormatter={(v) => `₹${(v / 1e7).toFixed(2)} Cr`} tick={{ fontSize: 10 }} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 10 }} />
                  <Tooltip
                    formatter={(value: number) => [formatCurrencyPlain(value), "Value"]}
                    labelFormatter={(label: string) => {
                      const item = barData.find(b => b.name === label);
                      return item?.fullName || label;
                    }}
                  />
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
                    <p className="text-sm font-mono font-semibold">{formatCurrencyPlain(group.value)}</p>
                    <p className="text-[10px] text-muted-foreground font-mono">{totalValue > 0 ? ((group.value / totalValue) * 100).toFixed(2) : "0.00"}%</p>
                  </div>
                </button>
                {expandedIndustry === industry && (
                  <div className="bg-muted/30 border-t overflow-auto max-h-[calc(100vh-280px)]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-10">Stock</TableHead>
                          <TableHead>Cap Size</TableHead>
                          <TableHead className="text-right">Market Cap</TableHead>
                          <TableHead className="text-right">Value (₹)</TableHead>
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
                              <Badge variant="outline" className="text-[10px]" style={{ borderColor: CAP_COLORS[stock.classification] || "#94a3b8", color: CAP_COLORS[stock.classification] || "#94a3b8" }}>
                                {stock.classification}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono text-sm">{formatMarketCap(stock.marketCap)}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{formatNumberOnly(stock.value)}</TableCell>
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
