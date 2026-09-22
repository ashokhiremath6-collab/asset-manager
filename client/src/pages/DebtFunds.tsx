import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { DatedMfHistoryPanel } from "@/components/DatedMfHistoryPanel";
import { useState, useRef, useEffect, useCallback, Fragment } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { FundRedemptionImport } from "@/components/FundRedemptionImport";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { ValuationCoverageNotice, ValuationStatus, summarizeValuations } from "@/components/ValuationStatus";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { useToast } from "@/hooks/use-toast";
import { isFuturePurchaseDate, purchaseDateToIso } from "@/lib/purchaseDate";
import { assetDateInputValue, assetDateToIso, formatAssetDate, formatAssetTimestamp } from "@shared/asset-date";
import {
  Plus, Pencil, RefreshCw, Loader2,
  IndianRupee, TrendingUp, Clock, Shield, PieChart,
  ChevronDown, ChevronUp, Search, ArrowUpRight, ArrowDownRight,
  Banknote, BarChart3, Info, FileSpreadsheet, Camera, Upload, X, Building2,
  List, LayoutGrid
} from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { ManualCashFlowEntryPanel } from "@/components/ManualCashFlowEntryPanel";
import { performanceRateToPercentagePoints } from "@shared/asset-performance";
import { calculateXIRR } from "@shared/xirr";

const fundXirr = (fund: any) => performanceRateToPercentagePoints(
  fund.performance?.calculatedXirr, fund.performance?.rateUnit,
);

const DEBT_CATEGORIES = [
  "Liquid", "Ultra Short Duration", "Low Duration", "Money Market",
  "Short Duration", "Medium Duration", "Medium to Long Duration",
  "Long Duration", "Dynamic Bond", "Corporate Bond", "Credit Risk",
  "Banking and PSU", "Gilt", "Gilt with 10 year constant duration",
  "Floater", "Overnight", "Other"
];

const RISK_LEVELS = ["Low", "Low to Moderate", "Moderate", "Moderately High", "High"];

const EMPTY_FORM = {
  fundName: "", schemeCode: "", category: "", subCategory: "",
  fundHouse: "", fundManager: "", benchmark: "",
  investedAmount: "", currentValue: "", units: "", nav: "",
  purchaseDate: "", ytm: "", modifiedDuration: "", averageMaturity: "",
  macaulayDuration: "", aum: "", expenseRatio: "", exitLoad: "",
  creditQualityAAA: "", creditQualityAA: "", creditQualityA: "",
  creditQualityBBB: "", creditQualityBelowBBB: "", creditQualitySovereign: "",
  creditQualityCash: "", riskLevel: "", notes: "", entityId: "",
};

function suggestedDebtFundOwnerName(fund: any): string | null {
  const name = String(fund.fundName || "").toLowerCase();
  if (name.includes("bandhan corp bond")) return "Cosmos Family Trust";
  if (name.includes("aditya birla sl medium term")) {
    return Number(fund.investedAmount || 0) < 1_000_000 ? "Chitra Hiremath" : "Ashok Hiremath";
  }
  if (name.includes("kotak nifty 1d rate liquid")) return "Cellular Family Trust";
  if (
    name.includes("aditya birla sl short term") ||
    name.includes("icici pru medium term") ||
    name.includes("nippon india dynamic bond") ||
    name.includes("nippon india etf nifty 1d rate") ||
    name.includes("sbi credit risk") ||
    name.includes("sbi magnum gilt")
  ) return "Ashok Hiremath";
  return null;
}

function fmtCurrency(val: number | null | undefined) {
  if (val == null) return "—";
  return formatCurrency(val, "INR" as CurrencyCode);
}

function fmtAmt(val: number | null | undefined) {
  if (val == null) return "—";
  return formatCurrency(val, "INR" as CurrencyCode).replace(/^₹/, "");
}

function fmtPct(val: number | null | undefined, decimals = 2) {
  if (val == null) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(decimals)}%`;
}

function fmtNum(val: number | null | undefined, decimals = 2) {
  if (val == null) return "—";
  return val.toFixed(decimals);
}

function returnColor(val: number | null | undefined) {
  if (val == null) return "";
  return val >= 0 ? "text-emerald-700 font-semibold" : "text-red-500";
}

function ratingBadgeStyle(ratingGroup: string) {
  switch (ratingGroup) {
    case "Sovereign": return "bg-emerald-600/10 text-emerald-700 border-emerald-600/30";
    case "AAA": return "bg-emerald-500/10 text-emerald-600 border-emerald-500/30";
    case "AA": return "bg-blue-500/10 text-blue-600 border-blue-500/30";
    case "A": return "bg-amber-500/10 text-amber-600 border-amber-500/30";
    case "BBB": return "bg-orange-500/10 text-orange-600 border-orange-500/30";
    case "Cash": return "bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-400";
    default: return "bg-muted text-muted-foreground border-border";
  }
}

function riskBadge(level: string | null | undefined) {
  if (!level) return null;
  const colors: Record<string, string> = {
    "Low": "bg-emerald-500/10 text-emerald-700 border-emerald-500/20",
    "Low to Moderate": "bg-green-500/10 text-emerald-700 font-semibold border-green-500/20",
    "Moderate": "bg-amber-500/10 text-amber-600 border-amber-500/20",
    "Moderately High": "bg-orange-500/10 text-orange-600 border-orange-500/20",
    "High": "bg-red-500/10 text-red-600 border-red-500/20",
  };
  return <Badge variant="outline" className={colors[level] || ""}>{level}</Badge>;
}

function categoryBadge(cat: string | null | undefined) {
  if (!cat) return <span className="text-muted-foreground text-xs">—</span>;
  const durationCats = ["Liquid", "Ultra Short Duration", "Low Duration", "Money Market", "Short Duration", "Overnight", "Floater"];
  const color = durationCats.includes(cat) ? "bg-blue-500/10 text-blue-600 border-blue-500/20" : "bg-purple-500/10 text-purple-600 border-purple-500/20";
  return <Badge variant="outline" className={`${color} text-xs`}>{cat}</Badge>;
}

export default function DebtFunds() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [showDialog, setShowDialog] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [populatingId, setPopulatingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [rateChangeInput, setRateChangeInput] = useState("1.0");
  const [borrowerFundId, setBorrowerFundId] = useState<string | "all">("all");
  const [allBorrowersResult, setAllBorrowersResult] = useState<any[] | null>(null);
  const [allBorrowersLoading, setAllBorrowersLoading] = useState(false);
  const [allBorrowersDate, setAllBorrowersDate] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [importPreview, setImportPreview] = useState<any>(null);
  const [showImportPreview, setShowImportPreview] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const screenshotInputRef = useRef<HTMLInputElement | null>(null);

  const { data: allDebtFunds = [], isLoading } = useQuery({
    queryKey: ["debt-funds"],
    queryFn: async () => { const r = await fetch("/api/debt-funds"); if (!r.ok) throw new Error("Failed to fetch"); return r.json(); },
    staleTime: 0,
  });
  const globalEntityFilter = useEntityFilter();
  const scopedFunds = allDebtFunds.filter((f: any) => globalEntityFilter.matchesId(f.entityId));
  // Hide only fully exhausted positions, not unknown quantities, residual units,
  // or positions with cost/value still awaiting reconciliation. Keep source rows
  // and the permanent transaction ledger unchanged.
  const funds = scopedFunds.filter((f: any) =>
    !(f.units === 0 && f.investedAmount === 0 && f.currentValue === 0));
  const closedPositionCount = scopedFunds.length - funds.length;

  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => { const r = await fetch("/api/entities", { credentials: "include" }); return r.json(); },
  });
  const entityMap = new Map(entities.map((e) => [e.id, e.name]));
  const entityIdByName = new Map(entities.map((e) => [e.name.trim().toLowerCase(), e.id]));
  const unassignedFunds = allDebtFunds.filter((f: any) => !f.entityId);

  const autoPopulatedRef = useRef(false);
  useEffect(() => {
    if (autoPopulatedRef.current || funds.length === 0) return;
    const fundsNeedingData = funds.filter((f: any) => f.return1y == null && f.ytm == null);
    if (fundsNeedingData.length === 0) return;
    autoPopulatedRef.current = true;
    // Run populates in parallel — sequential was slow (5-8s per fund × 6 = 30-48s)
    Promise.all(
      fundsNeedingData.map((f: any) =>
        fetch(`/api/debt-funds/${f.id}/populate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {})
      )
    ).then(() => queryClient.invalidateQueries({ queryKey: ["debt-funds"] }));
  }, [funds]);

  const { data: casHoldings } = useQuery({
    queryKey: ["debt-fund-consolidated"],
    queryFn: async () => { const r = await fetch("/api/portfolios/debt-fund-consolidated"); if (!r.ok) throw new Error("Failed to fetch"); return r.json(); },
  });
  const casHoldingsList: any[] = (casHoldings?.holdings || []).filter((h: any) => globalEntityFilter.matchesName(h.entityName));
  const casTotalValue: number = globalEntityFilter.isActive
    ? casHoldingsList.reduce((s: number, h: any) => s + (h.currentValue || h.value || 0), 0)
    : (casHoldings?.totalValue || 0);

  const { data: singleFundBorrowers, isLoading: singleFundLoading } = useQuery({
    queryKey: ["debt-fund-borrowers", borrowerFundId],
    queryFn: async () => {
      if (borrowerFundId === "all") return null;
      const r = await fetch(`/api/debt-funds/${borrowerFundId}/borrowers`);
      if (!r.ok) throw new Error("Failed to fetch borrowers");
      return r.json();
    },
    enabled: borrowerFundId !== "all",
    staleTime: 4 * 60 * 60 * 1000,
  });

  const createMutation = useMutation({
    mutationFn: async (data: any) => { const r = await fetch("/api/debt-funds", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }); if (!r.ok) { const e = await r.json().catch(() => ({ message: "Error" })); throw new Error(e.message); } return r.json(); },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["debt-funds"] });
      setShowDialog(false);
      setForm(EMPTY_FORM);
      setEditId(null);
      toast({ title: "Debt fund added" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => { const r = await fetch(`/api/debt-funds/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }); if (!r.ok) { const e = await r.json().catch(() => ({ message: "Error" })); throw new Error(e.message); } return r.json(); },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["debt-funds"] });
      setShowDialog(false);
      setForm(EMPTY_FORM);
      setEditId(null);
      toast({ title: "Fund updated" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const assignEntityMutation = useMutation({
    mutationFn: async ({ id, entityId }: { id: string; entityId: string | null }) => {
      const r = await fetch(`/api/debt-funds/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityId }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "Assignment failed");
      return r.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["debt-funds"] }),
    onError: (e: any) => toast({ title: "Assignment failed", description: e.message, variant: "destructive" }),
  });

  const applyRegisterAssignments = async () => {
    const assignments = unassignedFunds.map((fund: any) => {
      const owner = suggestedDebtFundOwnerName(fund);
      return { fund, entityId: owner ? entityIdByName.get(owner.toLowerCase()) : null };
    });
    if (assignments.some(({ entityId }: any) => !entityId)) {
      toast({ title: "Could not map every fund", description: "Assign the remaining funds individually.", variant: "destructive" });
      return;
    }
    try {
      await Promise.all(assignments.map(({ fund, entityId }: any) =>
        assignEntityMutation.mutateAsync({ id: fund.id, entityId }),
      ));
      toast({ title: "Owners assigned", description: `Assigned ${assignments.length} funds from the uploaded Wealth Register.` });
    } catch {
      // Per-request error is surfaced by the mutation.
    }
  };

  const redeemMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const r = await fetch(`/api/debt-funds/${id}/redeem`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      if (!r.ok) { const e = await r.json().catch(() => ({ message: "Error" })); throw new Error(e.message); }
      return r.json();
    },
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ["debt-funds"] });
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      setRedeemFund(null);
      setRedeemForm({ mode: "amount", units: "", amount: "", nav: "", tradeDate: "", full: false });
      toast({
        title: res.fullyRedeemed ? "Fund fully redeemed" : "Redemption recorded",
        description: `Proceeds ₹${Number(res.proceeds).toLocaleString("en-IN")} — recorded in Transactions & Gains`,
      });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });
  const [redeemFund, setRedeemFund] = useState<any | null>(null);
  const [redemptionFile, setRedemptionFile] = useState<File | null>(null);
  const redemptionInputRef = useRef<HTMLInputElement>(null);
  const [redeemForm, setRedeemForm] = useState<{ mode: "amount" | "units"; units: string; amount: string; nav: string; tradeDate: string; full: boolean }>({ mode: "amount", units: "", amount: "", nav: "", tradeDate: "", full: false });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => { const r = await fetch(`/api/debt-funds/${id}`, { method: "DELETE" }); if (!r.ok) throw new Error("Delete failed"); return r.json(); },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["debt-funds"] });
      setDeleteId(null);
      toast({ title: "Fund removed" });
    },
  });

  const handleSearch = async (q: string) => {
    setSearchQuery(q);
    if (q.length < 2) { setSearchResults([]); return; }
    setIsSearching(true);
    try {
      const searchRes = await fetch(`/api/debt-funds-search?q=${encodeURIComponent(q)}`);
      const results = searchRes.ok ? await searchRes.json() : [];
      setSearchResults(results || []);
    } catch { setSearchResults([]); }
    setIsSearching(false);
  };

  const selectFromSearch = (r: any) => {
    setForm((f) => ({
      ...f,
      fundName: r.schemeName || r.name || "",
      schemeCode: String(r.schemeCode || ""),
    }));
    setSearchResults([]);
    setSearchQuery("");
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", files[0]);
      const res = await fetch("/api/debt-funds/import-excel", { method: "POST", body: formData });
      if (!res.ok) { const err = await res.json().catch(() => ({ message: "Upload failed" })); throw new Error(err.message); }
      const result = await res.json();
      if (result.kind === "redemption_statement") { setRedemptionFile(files[0]); return; }
      setImportPreview(result);
      setShowImportPreview(true);
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message || "Could not parse file", variant: "destructive" });
    } finally {
      setUploading(false);
      if (excelInputRef.current) excelInputRef.current.value = "";
    }
  };

  const handleScreenshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const formData = new FormData();
      for (const f of Array.from(files)) formData.append("file", f);
      const res = await fetch("/api/debt-funds/import-screenshot", { method: "POST", body: formData });
      if (!res.ok) { const err = await res.json().catch(() => ({ message: "Upload failed" })); throw new Error(err.message); }
      const result = await res.json();
      setImportPreview(result);
      setShowImportPreview(true);
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message || "Could not parse screenshots", variant: "destructive" });
    } finally {
      setUploading(false);
      if (screenshotInputRef.current) screenshotInputRef.current.value = "";
    }
  };

  const handleImportConfirm = async () => {
    if (!importPreview?.funds?.length) return;
    const fundsToImport = importPreview.funds.map((fund: any) => ({
      ...fund,
      purchaseDate: fund.purchaseDate ? assetDateToIso(fund.purchaseDate) : null,
    }));
    if (fundsToImport.some((fund: any, index: number) => importPreview.funds[index].purchaseDate && !fund.purchaseDate)) {
      toast({ title: "Invalid purchase date", description: "Review the imported dates before saving.", variant: "destructive" });
      return;
    }
    setConfirming(true);
    try {
      const confirmRes = await fetch("/api/debt-funds/import-confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ funds: fundsToImport }) });
      if (!confirmRes.ok) { const e = await confirmRes.json().catch(() => ({ message: "Import failed" })); throw new Error(e.message); }
      const res = await confirmRes.json();
      queryClient.invalidateQueries({ queryKey: ["debt-funds"] });
      toast({ title: "Import successful", description: `Imported ${res.created} of ${res.total} debt funds. Auto-populating details...` });
      setShowImportPreview(false);
      setImportPreview(null);
      if (res.fundIds?.length > 0) {
        for (const fid of res.fundIds) {
          try {
            await fetch(`/api/debt-funds/${fid}/populate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          } catch { /* best effort */ }
        }
        queryClient.invalidateQueries({ queryKey: ["debt-funds"] });
        toast({ title: "Auto-populate complete", description: "Fund details have been fetched from external sources" });
      }
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setConfirming(false);
    }
  };

  const removeFromImportPreview = (index: number) => {
    if (!importPreview) return;
    const newFunds = [...importPreview.funds];
    newFunds.splice(index, 1);
    setImportPreview({ ...importPreview, funds: newFunds, totalFunds: newFunds.length });
  };

  const handlePopulate = async (id: string) => {
    setPopulatingId(id);
    try {
      await fetch(`/api/debt-funds/${id}/populate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      queryClient.invalidateQueries({ queryKey: ["debt-funds"] });
      toast({ title: "Fund data refreshed" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setPopulatingId(null);
  };

  const [populatingAll, setPopulatingAll] = useState(false);
  const handlePopulateAll = async () => {
    if (funds.length === 0) return;
    setPopulatingAll(true);
    let success = 0;
    for (const f of funds) {
      try {
        await fetch(`/api/debt-funds/${f.id}/populate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        success++;
      } catch { /* skip */ }
    }
    queryClient.invalidateQueries({ queryKey: ["debt-funds"] });
    toast({ title: "Populate complete", description: `Refreshed data for ${success} of ${funds.length} funds` });
    setPopulatingAll(false);
  };

  const openEdit = (f: any) => {
    setEditId(f.id);
    setForm({
      fundName: f.fundName || "", schemeCode: f.schemeCode || "",
      category: f.category || "", subCategory: f.subCategory || "",
      fundHouse: f.fundHouse || "", fundManager: f.fundManager || "",
      benchmark: f.benchmark || "",
      investedAmount: f.investedAmount?.toString() || "",
      currentValue: f.currentValue?.toString() || "",
      units: f.units?.toString() || "", nav: f.nav?.toString() || "",
      purchaseDate: f.purchaseDate || "",
      ytm: f.ytm?.toString() || "", modifiedDuration: f.modifiedDuration?.toString() || "",
      averageMaturity: f.averageMaturity?.toString() || "",
      macaulayDuration: f.macaulayDuration?.toString() || "",
      aum: f.aum?.toString() || "", expenseRatio: f.expenseRatio?.toString() || "",
      exitLoad: f.exitLoad || "",
      creditQualityAAA: f.creditQualityAAA?.toString() || "",
      creditQualityAA: f.creditQualityAA?.toString() || "",
      creditQualityA: f.creditQualityA?.toString() || "",
      creditQualityBBB: f.creditQualityBBB?.toString() || "",
      creditQualityBelowBBB: f.creditQualityBelowBBB?.toString() || "",
      creditQualitySovereign: f.creditQualitySovereign?.toString() || "",
      creditQualityCash: f.creditQualityCash?.toString() || "",
      riskLevel: f.riskLevel || "", notes: f.notes || "", entityId: f.entityId || "",
    });
    setShowDialog(true);
  };

  const handleSubmit = () => {
    const purchaseDateIso = purchaseDateToIso(form.purchaseDate);
    if (form.purchaseDate.trim() && !purchaseDateIso) {
      toast({ title: "Invalid purchase date", description: "Use DD-MM-YY.", variant: "destructive" });
      return;
    }
    if (isFuturePurchaseDate(form.purchaseDate)) {
      toast({ title: "Future date not allowed", description: "Purchase date cannot be in the future.", variant: "destructive" });
      return;
    }
    const data: any = {
      fundName: form.fundName,
      schemeCode: form.schemeCode || null,
      category: form.category || null,
      subCategory: form.subCategory || null,
      fundHouse: form.fundHouse || null,
      fundManager: form.fundManager || null,
      benchmark: form.benchmark || null,
      investedAmount: parseFloat(form.investedAmount) || 0,
      currentValue: parseFloat(form.currentValue) || 0,
      units: form.units ? parseFloat(form.units) : null,
      nav: form.nav ? parseFloat(form.nav) : null,
      purchaseDate: purchaseDateIso,
      ytm: form.ytm ? parseFloat(form.ytm) : null,
      modifiedDuration: form.modifiedDuration ? parseFloat(form.modifiedDuration) : null,
      averageMaturity: form.averageMaturity ? parseFloat(form.averageMaturity) : null,
      macaulayDuration: form.macaulayDuration ? parseFloat(form.macaulayDuration) : null,
      aum: form.aum ? parseFloat(form.aum) : null,
      expenseRatio: form.expenseRatio ? parseFloat(form.expenseRatio) : null,
      exitLoad: form.exitLoad || null,
      creditQualityAAA: form.creditQualityAAA ? parseFloat(form.creditQualityAAA) : null,
      creditQualityAA: form.creditQualityAA ? parseFloat(form.creditQualityAA) : null,
      creditQualityA: form.creditQualityA ? parseFloat(form.creditQualityA) : null,
      creditQualityBBB: form.creditQualityBBB ? parseFloat(form.creditQualityBBB) : null,
      creditQualityBelowBBB: form.creditQualityBelowBBB ? parseFloat(form.creditQualityBelowBBB) : null,
      creditQualitySovereign: form.creditQualitySovereign ? parseFloat(form.creditQualitySovereign) : null,
      creditQualityCash: form.creditQualityCash ? parseFloat(form.creditQualityCash) : null,
      riskLevel: form.riskLevel || null,
      notes: form.notes || null,
      entityId: form.entityId || null,
    };
    if (editId) {
      updateMutation.mutate({ id: editId, data });
    } else {
      createMutation.mutate(data);
    }
  };

  const totalInvested = funds.reduce((s: number, f: any) => s + (f.investedAmount || 0), 0);
  const totalCurrent = funds.reduce((s: number, f: any) => s + (f.currentValue || 0), 0);
  const totalGain = totalCurrent - totalInvested;
  const totalGainPct = totalInvested > 0 ? (totalGain / totalInvested) * 100 : 0;
  // Funds with no purchase date + zero gain have no cost basis (CAS import sets invested=current)
  const noCostBasisTotal = funds.length > 0 && Math.abs(totalGain) < 1 && funds.every((f: any) => f.purchaseDate == null);

  const fundsWithYtm = funds.filter((f: any) => f.ytm != null);
  const weightedYtm = fundsWithYtm.length > 0
    ? fundsWithYtm.reduce((s: number, f: any) => s + f.ytm * (f.currentValue || 0), 0) / fundsWithYtm.reduce((s: number, f: any) => s + (f.currentValue || 0), 0)
    : null;

  const fundsWithDuration = funds.filter((f: any) => f.modifiedDuration != null);
  const weightedDuration = fundsWithDuration.length > 0
    ? fundsWithDuration.reduce((s: number, f: any) => s + f.modifiedDuration * (f.currentValue || 0), 0) / fundsWithDuration.reduce((s: number, f: any) => s + (f.currentValue || 0), 0)
    : null;

  const fundsWithMaturity = funds.filter((f: any) => f.averageMaturity != null);
  const weightedMaturity = fundsWithMaturity.length > 0
    ? fundsWithMaturity.reduce((s: number, f: any) => s + f.averageMaturity * (f.currentValue || 0), 0) / fundsWithMaturity.reduce((s: number, f: any) => s + (f.currentValue || 0), 0)
    : null;

  const creditAgg = { aaa: 0, aa: 0, a: 0, bbb: 0, belowBBB: 0, sovereign: 0, cash: 0 };
  let creditTotal = 0;
  funds.forEach((f: any) => {
    const w = f.currentValue || 0;
    if (f.creditQualityAAA != null) { creditAgg.aaa += f.creditQualityAAA * w; creditTotal += w; }
    if (f.creditQualityAA != null) creditAgg.aa += f.creditQualityAA * w;
    if (f.creditQualityA != null) creditAgg.a += f.creditQualityA * w;
    if (f.creditQualityBBB != null) creditAgg.bbb += f.creditQualityBBB * w;
    if (f.creditQualityBelowBBB != null) creditAgg.belowBBB += f.creditQualityBelowBBB * w;
    if (f.creditQualitySovereign != null) creditAgg.sovereign += f.creditQualitySovereign * w;
    if (f.creditQualityCash != null) creditAgg.cash += f.creditQualityCash * w;
  });
  if (creditTotal > 0) {
    Object.keys(creditAgg).forEach(k => (creditAgg as any)[k] = (creditAgg as any)[k] / creditTotal);
  }

  const categoryGroups: Record<string, any[]> = {};
  funds.forEach((f: any) => {
    const cat = f.category || "Other";
    if (!categoryGroups[cat]) categoryGroups[cat] = [];
    categoryGroups[cat].push(f);
  });

  const chevronRows: ChevronRow[] = funds.map((f: any): ChevronRow => {
    const cat = f.category || "Other";
    const invested = f.investedAmount ?? null;
    const gainValue = invested != null && f.currentValue != null ? f.currentValue - invested : null;
    const gainPctVal = invested != null && invested !== 0 && f.currentValue != null ? ((f.currentValue - invested) / invested) * 100 : null;
    return {
      id: f.id,
      name: f.fundName,
      subLabel: f.entityId ? (entityMap.get(f.entityId) ?? null) : null,
      groupId: cat,
      groupLabel: cat,
      irr: fundXirr(f),
      quantity: f.units ?? null,
      avgCost: null,
      marketPrice: f.nav ?? null,
      valuation: f.valuation ?? null,
      valuationSource: f.valuation?.source || f.valuationSource || "statement",
      priceDate: f.valuation?.asOfDate || f.performance?.asOfDate || (f.updatedAt ? formatAssetTimestamp(f.updatedAt) : null),
      priceStatus: f.valuation?.status,
      purchaseDate: f.purchaseDate ?? null,
      purchaseValue: invested,
      currentValue: f.currentValue ?? null,
      gainValue,
      gainPct: gainPctVal,
      currency: "INR",
      manualCashFlowTarget: { assetClass: "DEBT_FUND", id: f.id, name: f.fundName, currency: "INR" },
      entityName: f.entityId ? (entityMap.get(f.entityId) ?? null) : null,
      isin: f.sourceIsin ?? null,
      folio: f.sourceFolio ?? null,
      performance: f.performance || {
        reportedXirr: null,
        calculatedXirr: null,
        calculationStatus: "incomplete",
        unavailableReason: "XIRR is unavailable until the purchase and dated valuation details have been checked.",
      },
      extraFields: {
        "XIRR basis": f.performance?.basis,
        "XIRR valuation date": f.performance?.asOfDate,
        "XIRR unavailable reason": f.performance?.unavailableReason,
        "Fund House": f.fundHouse, Category: f.category, "Sub-category": f.subCategory,
        YTM: f.ytm, "Expense Ratio": f.expenseRatio, "Exit Load": f.exitLoad, Notes: f.notes,
      },
      detailActions: [
        { label: "Redeem", onClick: () => setRedeemFund(f) },
      ],
    };
  });

  const groupXirr = Object.fromEntries(Object.entries(categoryGroups).map(([category, rows]) => {
    const eligible = rows.every((f: any) => f.performance?.basis === "One-time purchase" && fundXirr(f) != null);
    const dates = new Set(rows.map((f: any) => f.performance?.asOfDate));
    const value = eligible && dates.size === 1 ? calculateXIRR(rows.flatMap((f: any) => [
      { date: new Date(`${assetDateToIso(f.purchaseDate)}T00:00:00Z`), amount: -f.investedAmount },
      { date: new Date(`${f.performance.asOfDate}T00:00:00Z`), amount: f.performance.terminalValue },
    ])) : null;
    return [category, {
      status: value == null ? "unavailable" as const : "calculated" as const,
      value: value == null ? null : value * 100,
      reason: value == null ? "A combined XIRR requires complete cash flows and a common valuation date for every holding." : null,
      description: "Combined dated one-time purchases and current valuations; not an average of holding returns.",
    }];
  }));

  const rateChange = parseFloat(rateChangeInput) || 0;

  const handleFetchAllBorrowers = useCallback(async () => {
    if (funds.length === 0) return;
    setAllBorrowersLoading(true);
    try {
      const results = await Promise.all(
        funds.map((f: any) =>
          fetch(`/api/debt-funds/${f.id}/borrowers`).then(r => r.ok ? r.json() : null).catch(() => null)
        )
      );
      const issuerMap = new Map<string, any>();
      let latestDate: string | null = null;
      for (let i = 0; i < results.length; i++) {
        const result = results[i];
        if (!result?.holdings?.length) continue;
        const fund = funds[i] as any;
        if (result.portfolioDate && (!latestDate || result.portfolioDate > latestDate)) {
          latestDate = result.portfolioDate;
        }
        const weight = totalCurrent > 0 ? (fund.currentValue || 0) / totalCurrent : 1 / funds.length;
        for (const h of result.holdings) {
          const key = h.companyName.trim().toLowerCase();
          if (!issuerMap.has(key)) {
            issuerMap.set(key, {
              companyName: h.companyName,
              rating: h.rating,
              ratingGroup: h.ratingGroup,
              instrument: h.instrument,
              weightedPct: 0,
              funds: [] as string[],
            });
          }
          const entry = issuerMap.get(key)!;
          entry.weightedPct += h.corpusPct * weight;
          if (!entry.funds.includes(fund.fundName)) entry.funds.push(fund.fundName);
          if (h.ratingGroup !== "Unrated" && h.ratingGroup !== "Cash" &&
              (entry.ratingGroup === "Unrated")) {
            entry.rating = h.rating;
            entry.ratingGroup = h.ratingGroup;
          }
        }
      }
      const aggregated = Array.from(issuerMap.values()).sort((a, b) => b.weightedPct - a.weightedPct);
      setAllBorrowersResult(aggregated);
      setAllBorrowersDate(latestDate);
    } finally {
      setAllBorrowersLoading(false);
    }
  }, [funds, totalCurrent]);

  if (isLoading) {
    return (
      <div className="p-6 space-y-4" data-testid="debt-funds-loading">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-4 gap-4">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-28" />)}
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  return (
    <div className="min-w-0 max-w-full p-4 space-y-4" data-testid="debt-funds-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold flex items-center gap-2" data-testid="page-title-debt-funds">
            <Banknote className="h-5 w-5 text-blue-600" />
            Debt Funds
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2"><FundRedemptionImport file={redemptionFile} onClose={() => setRedemptionFile(null)} /><AssetEntryMenu>
          <input ref={redemptionInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => { setRedemptionFile(e.target.files?.[0] || null); e.target.value = ""; }} />
          <Button variant="outline" onClick={() => redemptionInputRef.current?.click()}>Import redemption statement</Button>
          <input ref={excelInputRef} type="file" accept=".xlsx,.xls,.csv,.pdf" className="hidden" onChange={handleExcelUpload} data-testid="input-debt-excel-upload" />
          <input ref={screenshotInputRef} type="file" accept=".png,.jpg,.jpeg,.webp" multiple className="hidden" onChange={handleScreenshotUpload} data-testid="input-debt-screenshot-upload" />
          {funds.length > 0 && (
            <Button variant="outline" onClick={handlePopulateAll} disabled={populatingAll} data-testid="button-populate-all">
              {populatingAll ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Populating...</> : <><RefreshCw className="h-4 w-4 mr-2" /> Populate All</>}
            </Button>
          )}
          <Button variant="outline" onClick={() => excelInputRef.current?.click()} disabled={uploading} data-testid="button-import-debt-excel">
            {uploading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Parsing...</> : <><FileSpreadsheet className="h-4 w-4 mr-2" /> Import Excel/PDF</>}
          </Button>
          <Button variant="outline" onClick={() => screenshotInputRef.current?.click()} disabled={uploading} data-testid="button-import-debt-screenshot">
            {uploading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Parsing...</> : <><Camera className="h-4 w-4 mr-2" /> Screenshot</>}
          </Button>
          <Button onClick={() => { setEditId(null); setForm(EMPTY_FORM); setShowDialog(true); }} data-testid="button-add-debt-fund">
            <Plus className="h-4 w-4 mr-1" /> Add Fund
          </Button>
        </AssetEntryMenu>
          <DeleteAllButton endpoint="/api/debt-funds" queryKey="debt-funds" count={allDebtFunds.length} itemLabel="fund" />
        </div>
      </div>

      <ManualCashFlowEntryPanel title="Debt fund cash-flow entry" targets={funds.map((fund: any) => ({ assetClass: "DEBT_FUND" as const, id: fund.id, name: fund.fundName, currency: "INR" }))} />
      <DatedMfHistoryPanel debtFunds matches={row => globalEntityFilter.matchesId(row.entityId)}
        scopeLabel={globalEntityFilter.label} />

      {closedPositionCount > 0 && <p className="text-sm text-muted-foreground" data-testid="debt-closed-positions-notice">
        {closedPositionCount} fully exited {closedPositionCount === 1 ? "position is" : "positions are"} excluded from current holdings.{" "}
        <a className="text-primary underline" href="/transactions">View redemption records in Transactions &amp; Gains</a>.
      </p>}

      {unassignedFunds.length > 0 && (
        <Card className="border-amber-300 bg-amber-50/40" data-testid="card-debt-owner-assignments">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="font-semibold text-sm">Assign debt fund owners</div>
                <div className="text-xs text-muted-foreground">
                  {unassignedFunds.length} fund{unassignedFunds.length === 1 ? "" : "s"} currently appear under the primary family as unassigned.
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={applyRegisterAssignments}
                disabled={assignEntityMutation.isPending}
                data-testid="button-apply-register-owners"
              >
                Apply Wealth Register assignments
              </Button>
            </div>
            <div className="grid gap-2">
              {unassignedFunds.map((fund: any) => {
                const suggestedName = suggestedDebtFundOwnerName(fund);
                const suggestedId = suggestedName ? entityIdByName.get(suggestedName.toLowerCase()) : undefined;
                return (
                  <div key={fund.id} className="grid grid-cols-[1fr_240px] gap-3 items-center">
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{fund.fundName}</div>
                      {suggestedName && <div className="text-xs text-muted-foreground">Register owner: {suggestedName}</div>}
                    </div>
                    <Select
                      value=""
                      onValueChange={(entityId) => assignEntityMutation.mutate({ id: fund.id, entityId })}
                    >
                      <SelectTrigger data-testid={`select-debt-owner-${fund.id}`}>
                        <SelectValue placeholder={suggestedId ? `Assign ${suggestedName}` : "Select owner"} />
                      </SelectTrigger>
                      <SelectContent>
                        {entities.map((entity) => <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-3 md:grid-cols-6 gap-3" data-private>
        {!noCostBasisTotal && (
          <Card data-testid="card-total-invested" className="border-border/60">
            <CardContent className="px-4 py-3">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Invested</p>
              <p className="text-lg font-bold font-mono tracking-tight mt-1"><AmountWithTooltip value={totalInvested} display={fmtCurrency(totalInvested)} /></p>
            </CardContent>
          </Card>
        )}
        <Card data-testid="card-current-value" className="border-border/60">
          <CardContent className="px-4 py-3">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current Value</p>
            <p className="text-lg font-bold font-mono tracking-tight mt-1"><AmountWithTooltip value={totalCurrent} display={fmtCurrency(totalCurrent)} /></p>
          </CardContent>
        </Card>
        {!noCostBasisTotal && (
          <Card data-testid="card-total-returns" className="border-border/60">
            <CardContent className="px-4 py-3">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Returns</p>
              <p className={`text-lg font-bold font-mono tracking-tight mt-1 ${totalGain >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                <AmountWithTooltip value={totalGain} display={fmtCurrency(totalGain)} />
              </p>
              <p className={`text-[11px] font-medium mt-0.5 ${totalGain >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                {totalGainPct >= 0 ? "+" : ""}{totalGainPct.toFixed(2)}%
              </p>
            </CardContent>
          </Card>
        )}
        <Card data-testid="card-avg-ytm" className="border-border/60">
          <CardContent className="px-4 py-3">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Wtd. Avg YTM</p>
            <p className="text-lg font-bold font-mono tracking-tight mt-1 text-blue-600">
              {weightedYtm != null ? `${weightedYtm.toFixed(2)}%` : "—"}
            </p>
          </CardContent>
        </Card>
        <Card data-testid="card-avg-duration" className="border-border/60">
          <CardContent className="px-4 py-3">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Wtd. Avg Duration</p>
            <p className="text-lg font-bold font-mono tracking-tight mt-1">
              {weightedDuration != null ? `${weightedDuration.toFixed(2)} yrs` : "—"}
            </p>
          </CardContent>
        </Card>
        <Card data-testid="card-avg-maturity" className="border-border/60">
          <CardContent className="px-4 py-3">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Wtd. Avg Maturity</p>
            <p className="text-lg font-bold font-mono tracking-tight mt-1">
              {weightedMaturity != null ? `${weightedMaturity.toFixed(2)} yrs` : "—"}
            </p>
          </CardContent>
        </Card>
      </div>
      <ValuationCoverageNotice coverage={
        (funds.length > 0 || casHoldingsList.length > 0)
          ? summarizeValuations(funds.length > 0 ? funds : casHoldingsList)
          : (allDebtFunds as any)?.valuationCoverage
            || (allDebtFunds as any)?.coverage
            || (casHoldings as any)?.valuationCoverage
            || (casHoldings as any)?.coverage
      } />

      <Tabs defaultValue={funds.length === 0 && casHoldingsList.length > 0 ? "cas" : "holdings"} className="space-y-4">
        <TabsList data-testid="debt-funds-tabs">
          <TabsTrigger value="holdings" data-testid="tab-holdings">Holdings</TabsTrigger>
          {casHoldingsList.length > 0 && (
            <TabsTrigger value="cas" data-testid="tab-cas-holdings">
              CAS Holdings <span className="ml-1.5 text-xs bg-blue-500/20 text-blue-600 px-1.5 py-0.5 rounded-full">{casHoldingsList.length}</span>
            </TabsTrigger>
          )}
          <TabsTrigger value="credit" data-testid="tab-credit">Credit Quality</TabsTrigger>
          <TabsTrigger value="sensitivity" data-testid="tab-sensitivity">Rate Sensitivity</TabsTrigger>
          <TabsTrigger value="category" data-testid="tab-category">By Category</TabsTrigger>
          <TabsTrigger value="borrowers" data-testid="tab-borrowers">Borrowers</TabsTrigger>
        </TabsList>

        <TabsContent value="cas">
          <Card>
            <CardContent className="p-0">
              <div className="p-4 border-b flex items-center justify-between">
                <div>
                  <div className="font-semibold">CAS-Imported Debt Fund Holdings</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {casHoldingsList.length} funds · Total: <AmountWithTooltip value={casTotalValue} display={fmtCurrency(casTotalValue)} />
                    {casHoldings?.asOfDate && <span className="ml-2">as of {formatAssetDate(casHoldings.asOfDate)}</span>}
                  </div>
                </div>
              </div>
              {casHoldingsList.length === 0 ? (
                <div className="p-12 text-center text-muted-foreground text-sm">No CAS-imported debt fund holdings</div>
              ) : (
                <div className="overflow-auto">
                  <Table data-testid="table-cas-holdings">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fund Name</TableHead>
                        <TableHead>Holder</TableHead>
                        <TableHead className="text-right">Units</TableHead>
                        <TableHead className="text-right">Avg NAV (₹)</TableHead>
                        <TableHead className="text-right">Invested (₹)</TableHead>
                        <TableHead className="text-right">Current Value (₹)</TableHead>
                        <TableHead className="text-right">Gain/Loss (₹)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {casHoldingsList.map((h: any, i: number) => {
                        const invested = (h.avgCost || 0) * (h.quantity || 0);
                        const current = h.currentValue || 0;
                        const gain = current - invested;
                        const gainPct = invested > 0 ? (gain / invested) * 100 : 0;
                        return (
                          <TableRow key={h.id || i} data-testid={`row-cas-holding-${i}`}>
                            <TableCell>
                              <div className="font-medium text-sm">{h.companyName}</div>
                              {h.portfolioName && <div className="text-xs text-muted-foreground">{h.portfolioName}</div>}
                            </TableCell>
                            <TableCell className="text-sm">{h.entityName || "—"}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{h.quantity ? h.quantity.toLocaleString("en-IN", { maximumFractionDigits: 3 }) : "—"}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{h.avgCost ? <AmountWithTooltip value={h.avgCost} display={fmtAmt(h.avgCost)} /> : "—"}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{invested > 0 ? <AmountWithTooltip value={invested} display={fmtAmt(invested)} /> : "—"}</TableCell>
                            <TableCell className="text-right font-mono text-sm font-semibold">
                              <AmountWithTooltip value={current} display={fmtAmt(current)} />
                              <ValuationStatus
                                valuation={h.valuation}
                                source={h.valuationSource || (h.livePriced ? "nav" : "statement")}
                                asOfDate={h.valuation?.asOfDate || h.asOfDate || casHoldings?.asOfDate}
                                compact
                              />
                            </TableCell>
                            <TableCell className={`text-right font-mono text-sm ${gain >= 0 ? "text-emerald-700" : "text-red-500"}`}>
                              <AmountWithTooltip value={gain} display={fmtAmt(gain)} />
                              <div className="text-xs">{gainPct >= 0 ? "+" : ""}{gainPct.toFixed(2)}%</div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="holdings">
          {funds.length === 0 ? (
            <Card>
              <CardContent className="p-12 text-center">
                <Banknote className="h-12 w-12 mx-auto text-muted-foreground/40 mb-4" />
                <h3 className="text-lg font-semibold mb-2">No Current Debt Fund Positions</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  {casHoldingsList.length > 0
                    ? `You have ${casHoldingsList.length} CAS-imported funds in the "CAS Holdings" tab.`
                    : "Add your fixed-income mutual fund investments to start tracking"}
                </p>
                <Button onClick={() => { setEditId(null); setForm(EMPTY_FORM); setShowDialog(true); }} data-testid="button-add-first-fund">
                  <Plus className="h-4 w-4 mr-1" /> Add Your First Debt Fund
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              <div className="flex">
                <div className="ml-auto flex rounded-md border border-border overflow-hidden">
                  <button
                    className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                    onClick={() => setViewMode("chevron")}
                    data-testid="button-df-view-chevron"
                  >
                    <List className="size-3.5" /> Sections
                  </button>
                  <button
                    className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                    onClick={() => setViewMode("flat")}
                    data-testid="button-df-view-flat"
                  >
                    <LayoutGrid className="size-3.5" /> Detailed
                  </button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground" data-testid="debt-xirr-basis">
                XIRR assumes one purchase on the saved purchase date unless cash-flow history is recorded.
                It uses the dated valuation, not today's date. Recorded trades or redemptions require reconciled history.
              </p>
              {viewMode === "chevron" ? (
                <Card>
                  <CardContent className="p-0">
                    <ChevronHoldingsTable testIdPrefix="df" rows={chevronRows} groupXirr={groupXirr} editEndpoint={(id) => `/api/debt-funds/${id}`} editMethod="POST" correctionFamily="debt_fund" editNotice="Changes are recorded in the correction history. The source statement is retained. Confirm the exact fund plan's ISIN and folio against your statement; saved identity details are also used by MF Central reconciliation." editFields={[{ key: "name", apiKey: "fundName" }, { key: "isin", apiKey: "sourceIsin" }, { key: "folio", apiKey: "sourceFolio" }, { key: "purchaseDate", apiKey: "purchaseDate" }, { key: "quantity", apiKey: "units", label: "Units" }, { key: "marketPrice", apiKey: "nav", label: "NAV" }, { key: "purchaseValue", apiKey: "investedAmount", label: "Invested Amount" }, { key: "currentValue", apiKey: "currentValue" }]} />
                  </CardContent>
                </Card>
              ) : (
            <Card>
              <CardContent className="p-0 overflow-auto max-h-[calc(100vh-280px)]">
                <Table data-testid="table-debt-funds">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8"></TableHead>
                      <TableHead>Fund Name</TableHead>
                      <TableHead>Category</TableHead>
                      {!noCostBasisTotal && <TableHead className="text-right">Invested (₹)</TableHead>}
                      <TableHead className="text-right">Current (₹)</TableHead>
                      {!noCostBasisTotal && <TableHead className="text-right">Returns (₹)</TableHead>}
                      {!noCostBasisTotal && <TableHead className="text-right">Annualized estimate</TableHead>}
                      <TableHead className="text-right">YTM</TableHead>
                      <TableHead className="text-right">Mod. Dur.</TableHead>
                      <TableHead className="text-right">1Y Ret</TableHead>
                      <TableHead className="text-right">3Y Ret</TableHead>
                      <TableHead className="w-14">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {funds.map((f: any, serialIndex: number) => {
                      const gain = (f.currentValue || 0) - (f.investedAmount || 0);
                      const gainP = f.investedAmount > 0 ? (gain / f.investedAmount) * 100 : 0;
                      const noCostBasis = f.purchaseDate == null && Math.abs(gain) < 0.01;
                      const isExpanded = expandedId === f.id;
                      return (
                        <Fragment key={f.id}>
                          <TableRow className="cursor-pointer hover:bg-muted/40" data-testid={`row-fund-${f.id}`}
                            onClick={() => setExpandedId(isExpanded ? null : f.id)}>
                            <TableCell>
                              {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                            </TableCell>
                            <TableCell>
                              <div className="font-medium text-sm"><AssetSerialNumber number={serialIndex + 1} />{f.fundName}</div>
                              {f.fundHouse && <div className="text-xs text-muted-foreground">{f.fundHouse}</div>}
                              {f.entityId && <Badge variant="outline" className="text-[10px] mt-0.5">{entityMap.get(f.entityId) ?? f.entityId}</Badge>}
                            </TableCell>
                            <TableCell>{categoryBadge(f.category)}</TableCell>
                            {!noCostBasisTotal && (
                              <TableCell className="text-right font-mono text-sm">
                                {f.investedAmount != null ? <AmountWithTooltip value={f.investedAmount} display={fmtAmt(f.investedAmount)} /> : "—"}
                              </TableCell>
                            )}
                            <TableCell className="text-right font-mono text-sm">
                              {f.currentValue != null ? <AmountWithTooltip value={f.currentValue} display={fmtAmt(f.currentValue)} /> : "—"}
                            </TableCell>
                            {!noCostBasisTotal && (
                              <TableCell className={`text-right font-mono text-sm ${noCostBasis ? "text-muted-foreground" : gain >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                                {noCostBasis ? <span className="text-muted-foreground">—</span> : <>
                                  {f.investedAmount != null && f.currentValue != null
                                    ? <AmountWithTooltip value={gain} display={fmtAmt(gain)} />
                                    : fmtAmt(gain)}
                                  <div className="text-xs">{gainP >= 0 ? "+" : ""}{gainP.toFixed(2)}%</div>
                                </>}
                              </TableCell>
                            )}
                            {!noCostBasisTotal && (() => {
                              const irr = fundXirr(f);
                              return (
                                <TableCell className="text-right font-mono text-sm">
                                  {irr === null
                                    ? <span className="text-muted-foreground">—</span>
                                    : <span className={`font-semibold ${irr >= 0 ? "text-emerald-700" : "text-red-500"}`}>{irr.toFixed(2)}%</span>
                                  }
                                </TableCell>
                              );
                            })()}
                            <TableCell className="text-right font-mono text-sm text-blue-600">{f.ytm != null ? `${f.ytm.toFixed(2)}%` : "—"}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{f.modifiedDuration != null ? `${f.modifiedDuration.toFixed(2)} yrs` : "—"}</TableCell>
                            <TableCell className={`text-right font-mono text-sm ${returnColor(f.return1y)}`}>{fmtPct(f.return1y)}</TableCell>
                            <TableCell className={`text-right font-mono text-sm ${returnColor(f.return3y)}`}>{f.return3y != null ? `${f.return3y.toFixed(2)}%` : "—"}</TableCell>
                            <TableCell onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center gap-1">
                                <Button size="icon" variant="ghost" className="h-7 w-7"
                                  onClick={() => handlePopulate(f.id)}
                                  disabled={populatingId === f.id}
                                  data-testid={`button-refresh-${f.id}`}>
                                  {populatingId === f.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                                </Button>
                                <Button size="sm" variant="outline" className="h-7 px-2 text-xs"
                                  onClick={() => setRedeemFund(f)}
                                  data-testid={`button-redeem-${f.id}`}>
                                  Redeem
                                </Button>
                                <span className="text-[11px] text-muted-foreground">Use source correction</span>
                              </div>
                            </TableCell>
                          </TableRow>
                          {isExpanded && (
                            <TableRow key={`${f.id}-detail`} className="bg-muted/20">
                              <TableCell colSpan={!noCostBasisTotal ? 12 : 9}>
                                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4 p-3">
                                  <div>
                                    <div className="text-xs text-muted-foreground">Fund Manager</div>
                                    <div className="text-sm font-medium">{f.fundManager || "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">AUM</div>
                                    <div className="text-sm font-medium">{f.aum ? `₹${(f.aum / 100).toFixed(2)} Cr` : "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">Expense Ratio</div>
                                    <div className="text-sm font-medium">{f.expenseRatio ? `${f.expenseRatio.toFixed(2)}%` : "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">Avg Maturity</div>
                                    <div className="text-sm font-medium">{f.averageMaturity ? `${f.averageMaturity.toFixed(2)} yrs` : "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">Macaulay Duration</div>
                                    <div className="text-sm font-medium">{f.macaulayDuration ? `${f.macaulayDuration.toFixed(2)} yrs` : "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">Risk Level</div>
                                    <div className="text-sm">{riskBadge(f.riskLevel) || "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">NAV</div>
                                    <div className="text-sm font-mono">{f.nav ? `₹${f.nav.toFixed(4)}` : "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">Units</div>
                                    <div className="text-sm font-mono">{f.units ? f.units.toFixed(3) : "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">Purchase Date</div>
                                    <div className="text-sm">{formatAssetDate(f.purchaseDate)}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">Exit Load</div>
                                    <div className="text-sm">{f.exitLoad || "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">Benchmark</div>
                                    <div className="text-sm">{f.benchmark || "—"}</div>
                                  </div>
                                  <div>
                                    <div className="text-xs text-muted-foreground">Groww Rating</div>
                                    <div className="text-sm">{f.growwRating ? `${f.growwRating}/5` : "—"}</div>
                                  </div>
                                  {f.creditQualityAAA != null && (
                                    <div className="col-span-2 md:col-span-4 lg:col-span-6">
                                      <div className="text-xs text-muted-foreground mb-1">Credit Quality Distribution</div>
                                      <div className="flex gap-1 h-6 rounded overflow-hidden">
                                        {[
                                          { label: "SOV", val: f.creditQualitySovereign, color: "bg-emerald-600" },
                                          { label: "AAA", val: f.creditQualityAAA, color: "bg-emerald-500" },
                                          { label: "AA", val: f.creditQualityAA, color: "bg-blue-500" },
                                          { label: "A", val: f.creditQualityA, color: "bg-amber-500" },
                                          { label: "BBB", val: f.creditQualityBBB, color: "bg-orange-500" },
                                          { label: "<BBB", val: f.creditQualityBelowBBB, color: "bg-red-500" },
                                          { label: "Cash", val: f.creditQualityCash, color: "bg-gray-400" },
                                        ].filter(s => s.val && s.val > 0).map(s => (
                                          <div key={s.label} className={`${s.color} flex items-center justify-center text-white text-[10px] font-medium`}
                                            style={{ width: `${s.val}%` }} title={`${s.label}: ${s.val?.toFixed(2)}%`}>
                                            {s.val! > 8 ? `${s.label} ${s.val?.toFixed(0)}%` : ""}
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                  {(f.return1m != null || f.return3m != null || f.return6m != null) && (
                                    <div className="col-span-2 md:col-span-4 lg:col-span-6">
                                      <div className="text-xs text-muted-foreground mb-1">Short-term Returns</div>
                                      <div className="flex gap-4">
                                        <span className="text-sm">1M: <span className={`font-mono ${returnColor(f.return1m)}`}>{fmtPct(f.return1m)}</span></span>
                                        <span className="text-sm">3M: <span className={`font-mono ${returnColor(f.return3m)}`}>{fmtPct(f.return3m)}</span></span>
                                        <span className="text-sm">6M: <span className={`font-mono ${returnColor(f.return6m)}`}>{fmtPct(f.return6m)}</span></span>
                                        <span className="text-sm">1Y: <span className={`font-mono ${returnColor(f.return1y)}`}>{fmtPct(f.return1y)}</span></span>
                                        <span className="text-sm">3Y: <span className={`font-mono ${returnColor(f.return3y)}`}>{f.return3y != null ? `${f.return3y.toFixed(2)}%` : "—"}</span></span>
                                        <span className="text-sm">5Y: <span className={`font-mono ${returnColor(f.return5y)}`}>{f.return5y != null ? `${f.return5y.toFixed(2)}%` : "—"}</span></span>
                                      </div>
                                    </div>
                                  )}
                                  {f.notes && (
                                    <div className="col-span-2 md:col-span-4 lg:col-span-6">
                                      <div className="text-xs text-muted-foreground mb-1">Notes</div>
                                      <div className="text-sm">{f.notes}</div>
                                    </div>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent value="credit">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Shield className="h-4 w-4" /> Portfolio Credit Quality Distribution
                </CardTitle>
              </CardHeader>
              <CardContent>
                {creditTotal === 0 ? (
                  <div className="text-center text-muted-foreground py-8">
                    <Info className="h-8 w-8 mx-auto mb-2 opacity-40" />
                    <p className="text-sm">No credit quality data available. Add credit quality percentages to your funds or use the refresh button to auto-populate.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {[
                      { label: "Sovereign", val: creditAgg.sovereign, color: "bg-emerald-600", desc: "Government securities, zero credit risk" },
                      { label: "AAA", val: creditAgg.aaa, color: "bg-emerald-500", desc: "Highest credit quality" },
                      { label: "AA", val: creditAgg.aa, color: "bg-blue-500", desc: "Very high credit quality" },
                      { label: "A", val: creditAgg.a, color: "bg-amber-500", desc: "High credit quality" },
                      { label: "BBB", val: creditAgg.bbb, color: "bg-orange-500", desc: "Moderate credit quality" },
                      { label: "Below BBB", val: creditAgg.belowBBB, color: "bg-red-500", desc: "Speculative grade" },
                      { label: "Cash & Equiv.", val: creditAgg.cash, color: "bg-gray-400", desc: "Cash and equivalents" },
                    ].map(item => (
                      <div key={item.label}>
                        <div className="flex items-center justify-between text-sm mb-1">
                          <div>
                            <span className="font-medium">{item.label}</span>
                            <span className="text-xs text-muted-foreground ml-2">{item.desc}</span>
                          </div>
                          <span className="font-mono">{item.val.toFixed(2)}%</span>
                        </div>
                        <div className="h-3 bg-muted rounded-full overflow-hidden">
                          <div className={`h-full ${item.color} rounded-full transition-all`} style={{ width: `${Math.min(item.val, 100)}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <PieChart className="h-4 w-4" /> Credit Quality by Fund
                </CardTitle>
              </CardHeader>
              <CardContent className="overflow-auto max-h-[calc(100vh-280px)]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fund</TableHead>
                      <TableHead className="text-right">SOV</TableHead>
                      <TableHead className="text-right">AAA</TableHead>
                      <TableHead className="text-right">AA</TableHead>
                      <TableHead className="text-right">A</TableHead>
                      <TableHead className="text-right">BBB</TableHead>
                      <TableHead className="text-right">&lt;BBB</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {funds.filter((f: any) => f.creditQualityAAA != null || f.creditQualitySovereign != null).map((f: any) => (
                      <TableRow key={f.id}>
                        <TableCell className="text-sm font-medium max-w-[200px] truncate">{f.fundName}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{f.creditQualitySovereign != null ? `${f.creditQualitySovereign.toFixed(2)}%` : "—"}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{f.creditQualityAAA != null ? `${f.creditQualityAAA.toFixed(2)}%` : "—"}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{f.creditQualityAA != null ? `${f.creditQualityAA.toFixed(2)}%` : "—"}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{f.creditQualityA != null ? `${f.creditQualityA.toFixed(2)}%` : "—"}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{f.creditQualityBBB != null ? `${f.creditQualityBBB.toFixed(2)}%` : "—"}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{f.creditQualityBelowBBB != null ? `${f.creditQualityBelowBBB.toFixed(2)}%` : "—"}</TableCell>
                      </TableRow>
                    ))}
                    {funds.filter((f: any) => f.creditQualityAAA != null || f.creditQualitySovereign != null).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center text-muted-foreground py-6 text-sm">
                          No credit quality data. Edit funds to add credit quality breakdown or use refresh to auto-populate.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="sensitivity">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <TrendingUp className="h-4 w-4" /> Interest Rate Impact Simulator
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div>
                    <Label>Interest Rate Change (basis points = % × 100)</Label>
                    <div className="flex items-center gap-3 mt-2">
                      {["-1.0", "-0.5", "-0.25", "+0.25", "+0.5", "+1.0"].map(val => (
                        <Button key={val} size="sm" variant={rateChangeInput === val.replace("+", "") ? "default" : "outline"}
                          onClick={() => setRateChangeInput(val.replace("+", ""))}
                          data-testid={`button-rate-${val}`}>
                          {val}%
                        </Button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                      <Input type="number" step="0.1" value={rateChangeInput} onChange={e => setRateChangeInput(e.target.value)}
                        className="w-28" data-testid="input-rate-change" />
                      <span className="text-sm text-muted-foreground">% change in interest rates</span>
                    </div>
                  </div>
                  <div className="p-4 bg-muted/40 rounded-lg">
                    <div className="text-sm text-muted-foreground mb-1">Estimated Portfolio Impact</div>
                    <div className={`text-2xl font-bold font-mono ${rateChange > 0 ? "text-red-500" : rateChange < 0 ? "text-emerald-700 font-semibold" : ""}`}>
                      {weightedDuration != null
                        ? `${rateChange > 0 ? "" : "+"}${(-rateChange * weightedDuration).toFixed(2)}%`
                        : "No duration data"}
                    </div>
                    {weightedDuration != null && (
                      <div className="text-sm mt-1">
                        Value change: <span className={`font-mono font-bold ${rateChange > 0 ? "text-red-500" : "text-emerald-700 font-semibold"}`}>
                          <AmountWithTooltip
                            value={totalCurrent * (-rateChange * weightedDuration) / 100}
                            display={fmtCurrency(totalCurrent * (-rateChange * weightedDuration) / 100)}
                          />
                        </span>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground mt-2">
                      Based on modified duration of {weightedDuration?.toFixed(2) || "—"} years.
                      When rates rise, bond prices fall (and vice versa). Impact ≈ -(Rate Change × Modified Duration).
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <BarChart3 className="h-4 w-4" /> Per-Fund Rate Sensitivity
                </CardTitle>
              </CardHeader>
              <CardContent>
                {fundsWithDuration.length === 0 ? (
                  <div className="text-center text-muted-foreground py-8">
                    <Info className="h-8 w-8 mx-auto mb-2 opacity-40" />
                    <p className="text-sm">No duration data available. Add modified duration to your funds to see rate sensitivity.</p>
                  </div>
                ) : (
                  <div className="overflow-auto max-h-[calc(100vh-280px)]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fund</TableHead>
                        <TableHead className="text-right">Duration</TableHead>
                        <TableHead className="text-right">Price Impact</TableHead>
                        <TableHead className="text-right">Value Impact</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {fundsWithDuration.sort((a: any, b: any) => (b.modifiedDuration || 0) - (a.modifiedDuration || 0)).map((f: any) => {
                        const impact = -rateChange * f.modifiedDuration;
                        const valueImpact = (f.currentValue || 0) * impact / 100;
                        return (
                          <TableRow key={f.id}>
                            <TableCell className="text-sm font-medium max-w-[200px] truncate">{f.fundName}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{f.modifiedDuration.toFixed(2)} yrs</TableCell>
                            <TableCell className={`text-right font-mono text-sm ${impact >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                              {impact >= 0 ? "+" : ""}{impact.toFixed(2)}%
                            </TableCell>
                            <TableCell className={`text-right font-mono text-sm ${valueImpact >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                              <AmountWithTooltip value={valueImpact} display={fmtCurrency(valueImpact)} />
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Clock className="h-4 w-4" /> Maturity Ladder
                </CardTitle>
              </CardHeader>
              <CardContent>
                {fundsWithMaturity.length === 0 ? (
                  <div className="text-center text-muted-foreground py-6">
                    <p className="text-sm">No maturity data available.</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {[
                      { label: "< 3 months", min: 0, max: 0.25 },
                      { label: "3-6 months", min: 0.25, max: 0.5 },
                      { label: "6-12 months", min: 0.5, max: 1 },
                      { label: "1-3 years", min: 1, max: 3 },
                      { label: "3-5 years", min: 3, max: 5 },
                      { label: "5-10 years", min: 5, max: 10 },
                      { label: "10+ years", min: 10, max: 100 },
                    ].map(bucket => {
                      const bucketFunds = fundsWithMaturity.filter((f: any) => f.averageMaturity >= bucket.min && f.averageMaturity < bucket.max);
                      const bucketValue = bucketFunds.reduce((s: number, f: any) => s + (f.currentValue || 0), 0);
                      const pctOfTotal = totalCurrent > 0 ? (bucketValue / totalCurrent) * 100 : 0;
                      return (
                        <div key={bucket.label} className="flex items-center gap-3">
                          <div className="w-28 text-sm text-muted-foreground shrink-0">{bucket.label}</div>
                          <div className="flex-1 h-6 bg-muted rounded-full overflow-hidden">
                            <div className="h-full bg-blue-500 rounded-full flex items-center justify-end px-2 transition-all"
                              style={{ width: `${Math.max(pctOfTotal, 0)}%`, minWidth: pctOfTotal > 0 ? "60px" : "0" }}>
                              {pctOfTotal > 3 && <span className="text-white text-xs font-medium">{pctOfTotal.toFixed(0)}%</span>}
                            </div>
                          </div>
                          <div className="w-24 text-right font-mono text-sm"><AmountWithTooltip value={bucketValue} display={fmtCurrency(bucketValue)} /></div>
                          <div className="w-12 text-right text-xs text-muted-foreground">{bucketFunds.length} fund{bucketFunds.length !== 1 ? "s" : ""}</div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="category">
          {Object.keys(categoryGroups).length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-muted-foreground">
                <p>No funds to categorize</p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {Object.entries(categoryGroups).sort(([, a], [, b]) =>
                b.reduce((s: number, f: any) => s + (f.currentValue || 0), 0) - a.reduce((s: number, f: any) => s + (f.currentValue || 0), 0)
              ).map(([cat, catFunds]) => {
                const catInvested = catFunds.reduce((s: number, f: any) => s + (f.investedAmount || 0), 0);
                const catCurrent = catFunds.reduce((s: number, f: any) => s + (f.currentValue || 0), 0);
                const catGain = catCurrent - catInvested;
                const catNoCostBasis = Math.abs(catGain) < 1 && catFunds.every((f: any) => f.purchaseDate == null);
                const catPct = totalCurrent > 0 ? (catCurrent / totalCurrent) * 100 : 0;
                return (
                  <Card key={cat}>
                    <CardHeader className="py-3">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-sm flex items-center gap-2">
                          {categoryBadge(cat)}
                          <span className="text-muted-foreground font-normal">({catFunds.length} fund{catFunds.length !== 1 ? "s" : ""})</span>
                        </CardTitle>
                        <div className="flex items-center gap-4 text-sm">
                          <span className="font-mono"><AmountWithTooltip value={catCurrent} display={fmtCurrency(catCurrent)} /></span>
                          {!catNoCostBasis && (
                            <span className={`font-mono ${catGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                              {catGain >= 0 ? "+" : ""}<AmountWithTooltip value={catGain} display={fmtCurrency(catGain)} />
                            </span>
                          )}
                          <Badge variant="outline">{catPct.toFixed(2)}% of portfolio</Badge>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="pt-0 overflow-auto max-h-[calc(100vh-280px)]">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Fund Name</TableHead>
                            {!catNoCostBasis && <TableHead className="text-right">Invested (₹)</TableHead>}
                            <TableHead className="text-right">Current (₹)</TableHead>
                            <TableHead className="text-right">YTM</TableHead>
                            <TableHead className="text-right">Duration</TableHead>
                            <TableHead className="text-right">Expense</TableHead>
                            <TableHead className="text-right">1Y Ret</TableHead>
                            <TableHead className="text-right">3Y Ret</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {catFunds.map((f: any) => (
                            <TableRow key={f.id}>
                              <TableCell className="text-sm">{f.fundName}</TableCell>
                              {!catNoCostBasis && (
                                <TableCell className="text-right font-mono text-sm">
                                  {f.investedAmount != null ? <AmountWithTooltip value={f.investedAmount} display={fmtAmt(f.investedAmount)} /> : "—"}
                                </TableCell>
                              )}
                              <TableCell className="text-right font-mono text-sm">
                                {f.currentValue != null ? <AmountWithTooltip value={f.currentValue} display={fmtAmt(f.currentValue)} /> : "—"}
                              </TableCell>
                              <TableCell className="text-right font-mono text-sm text-blue-600">{f.ytm ? `${f.ytm.toFixed(2)}%` : "—"}</TableCell>
                              <TableCell className="text-right font-mono text-sm">{f.modifiedDuration ? `${f.modifiedDuration.toFixed(2)}` : "—"}</TableCell>
                              <TableCell className="text-right font-mono text-sm">{f.expenseRatio ? `${f.expenseRatio.toFixed(2)}%` : "—"}</TableCell>
                              <TableCell className={`text-right font-mono text-sm ${returnColor(f.return1y)}`}>{fmtPct(f.return1y)}</TableCell>
                              <TableCell className={`text-right font-mono text-sm ${returnColor(f.return3y)}`}>{f.return3y != null ? `${f.return3y.toFixed(2)}%` : "—"}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="borrowers">
          <Card>
            <CardContent className="p-0">
              {/* Header + Fund Selector */}
              <div className="px-5 py-3 border-b border-border/60 flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Credit Exposure — Underlying Borrowers</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Companies &amp; instruments each fund lends to, with credit ratings</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => setBorrowerFundId("all")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border ${borrowerFundId === "all" ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground hover:border-foreground/30"}`}
                    data-testid="button-borrowers-all"
                  >
                    All Funds
                  </button>
                  {funds.map((f: any) => (
                    <button
                      key={f.id}
                      onClick={() => setBorrowerFundId(f.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border ${borrowerFundId === f.id ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground hover:border-foreground/30"}`}
                      data-testid={`button-borrowers-fund-${f.id}`}
                    >
                      {f.fundName.split(" ").slice(0, 4).join(" ")}
                    </button>
                  ))}
                </div>
              </div>

              {/* Single Fund View */}
              {borrowerFundId !== "all" && (
                <>
                  {singleFundLoading ? (
                    <div className="flex items-center justify-center py-14 gap-2.5 text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span className="text-sm">Fetching portfolio holdings from Groww…</span>
                    </div>
                  ) : !singleFundBorrowers?.holdings?.length ? (
                    <div className="py-14 text-center text-muted-foreground">
                      <Info className="h-8 w-8 mx-auto mb-2 opacity-30" />
                      <p className="text-sm">No portfolio holding data available for this fund.</p>
                      <p className="text-xs mt-1 opacity-60">Try the Refresh button on the Holdings tab to populate fund data first.</p>
                    </div>
                  ) : (
                    <>
                      <div className="px-4 py-2 border-b border-border/40 flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">{singleFundBorrowers.fundName}</span>
                        <span>·</span>
                        <span>{singleFundBorrowers.holdings.length} instruments</span>
                        {singleFundBorrowers.portfolioDate && (
                          <Badge variant="outline" className="text-[10px] ml-auto">Portfolio as of {formatAssetDate(singleFundBorrowers.portfolioDate)}</Badge>
                        )}
                      </div>
                      <div className="overflow-auto max-h-[calc(100vh-300px)]">
                        <Table data-testid="table-borrowers">
                          <TableHeader>
                            <TableRow>
                              <TableHead className="w-8">#</TableHead>
                              <TableHead>Borrower / Issuer</TableHead>
                              <TableHead>Instrument</TableHead>
                              <TableHead>Credit Rating</TableHead>
                              <TableHead className="text-right">% of Corpus</TableHead>
                              <TableHead className="text-right">Mkt Value</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {singleFundBorrowers.holdings.map((h: any, idx: number) => (
                              <TableRow key={idx} data-testid={`row-borrower-${idx}`}>
                                <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                                <TableCell>
                                  <span className="font-medium text-sm">{h.companyName}</span>
                                  {h.sector && <span className="block text-xs text-muted-foreground mt-0.5">{h.sector}</span>}
                                </TableCell>
                                <TableCell className="text-xs text-muted-foreground max-w-[160px] truncate">{h.instrument}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={`text-[10px] font-semibold ${ratingBadgeStyle(h.ratingGroup)}`}>
                                    {h.rating}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-right font-mono text-sm">{h.corpusPct.toFixed(2)}%</TableCell>
                                <TableCell className="text-right font-mono text-xs text-muted-foreground">
                                  {h.marketValueCr != null ? `₹${h.marketValueCr.toFixed(2)} Cr` : "—"}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </>
                  )}
                </>
              )}

              {/* All Funds Consolidated View */}
              {borrowerFundId === "all" && (
                <>
                  {allBorrowersLoading ? (
                    <div className="flex items-center justify-center py-14 gap-2.5 text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span className="text-sm">Loading portfolio data for all {funds.length} funds…</span>
                    </div>
                  ) : !allBorrowersResult ? (
                    <div className="py-14 text-center">
                      <Building2 className="h-10 w-10 mx-auto mb-3 text-muted-foreground/30" />
                      <p className="text-sm text-muted-foreground mb-1">See all underlying borrowers across your {funds.length} debt fund{funds.length !== 1 ? "s" : ""},</p>
                      <p className="text-xs text-muted-foreground mb-5 opacity-70">weighted by each fund's current value.</p>
                      <Button size="sm" onClick={handleFetchAllBorrowers} disabled={funds.length === 0} data-testid="button-load-all-borrowers">
                        <Search className="h-3.5 w-3.5 mr-1.5" /> Load All Fund Portfolios
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="px-4 py-2 border-b border-border/40 flex items-center gap-3 text-xs text-muted-foreground">
                        <span>{allBorrowersResult.length} unique issuers across {funds.length} fund{funds.length !== 1 ? "s" : ""}</span>
                        {allBorrowersDate && (
                          <Badge variant="outline" className="text-[10px]">Latest: {formatAssetDate(allBorrowersDate)}</Badge>
                        )}
                        <Button size="sm" variant="ghost" className="ml-auto h-6 text-[10px] px-2" onClick={handleFetchAllBorrowers} data-testid="button-refresh-all-borrowers">
                          <RefreshCw className="h-3 w-3 mr-1" /> Refresh
                        </Button>
                      </div>
                      <div className="overflow-auto max-h-[calc(100vh-300px)]">
                        <Table data-testid="table-all-borrowers">
                          <TableHeader>
                            <TableRow>
                              <TableHead className="w-8">#</TableHead>
                              <TableHead>Borrower / Issuer</TableHead>
                              <TableHead>Credit Rating</TableHead>
                              <TableHead>Appears In</TableHead>
                              <TableHead className="text-right">Weighted Exposure</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {allBorrowersResult.map((h: any, idx: number) => (
                              <TableRow key={idx} data-testid={`row-all-borrower-${idx}`}>
                                <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                                <TableCell className="font-medium text-sm">{h.companyName}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={`text-[10px] font-semibold ${ratingBadgeStyle(h.ratingGroup)}`}>
                                    {h.rating}
                                  </Badge>
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-wrap gap-1">
                                    {(h.funds as string[]).map((fname) => (
                                      <span key={fname} className="text-[10px] bg-muted px-1.5 py-0.5 rounded text-muted-foreground leading-tight">
                                        {fname.split(" ").slice(0, 3).join(" ")}
                                      </span>
                                    ))}
                                  </div>
                                </TableCell>
                                <TableCell className="text-right font-mono text-sm">{h.weightedPct.toFixed(2)}%</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle data-testid="dialog-title">{editId ? "Edit Debt Fund" : "Add Debt Fund"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Search Fund (optional)</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input placeholder="Search by fund name..." value={searchQuery} onChange={e => handleSearch(e.target.value)}
                  className="pl-9" data-testid="input-search-fund" />
              </div>
              {searchResults.length > 0 && (
                <div className="border rounded-md mt-1 max-h-48 overflow-y-auto bg-background shadow-md">
                  {searchResults.map((r: any, i: number) => (
                    <div key={i} className="px-3 py-2 hover:bg-muted cursor-pointer text-sm border-b last:border-0"
                      onClick={() => selectFromSearch(r)} data-testid={`search-result-${i}`}>
                      <div className="font-medium">{r.schemeName || r.name}</div>
                      {r.schemeCode && <div className="text-xs text-muted-foreground">Code: {r.schemeCode}</div>}
                    </div>
                  ))}
                </div>
              )}
              {isSearching && <div className="text-xs text-muted-foreground mt-1"><Loader2 className="h-3 w-3 inline animate-spin mr-1" />Searching...</div>}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <Label>Fund Name *</Label>
                <Input value={form.fundName} onChange={e => setForm(f => ({ ...f, fundName: e.target.value }))} data-testid="input-fund-name" />
              </div>
              <div className="col-span-2">
                <Label>Entity / Owner</Label>
                <Select value={form.entityId || "__none__"} onValueChange={v => setForm(f => ({ ...f, entityId: v === "__none__" ? "" : v }))}>
                  <SelectTrigger data-testid="select-debt-entity"><SelectValue placeholder="Select entity..." /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— Unassigned —</SelectItem>
                    {entities.map((e: any) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Scheme Code</Label>
                <Input value={form.schemeCode} onChange={e => setForm(f => ({ ...f, schemeCode: e.target.value }))} data-testid="input-scheme-code" />
              </div>
              <div>
                <Label>Category</Label>
                <Select value={form.category} onValueChange={v => setForm(f => ({ ...f, category: v }))}>
                  <SelectTrigger data-testid="select-category"><SelectValue placeholder="Select category" /></SelectTrigger>
                  <SelectContent>
                    {DEBT_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Invested Amount (₹) *</Label>
                <Input type="number" value={form.investedAmount} onChange={e => setForm(f => ({ ...f, investedAmount: e.target.value }))} data-testid="input-invested" />
              </div>
              <div>
                <Label>Current Value (₹) *</Label>
                <Input type="number" value={form.currentValue} onChange={e => setForm(f => ({ ...f, currentValue: e.target.value }))} data-testid="input-current-value" />
              </div>
              <div>
                <Label>Units</Label>
                <Input type="number" step="0.001" value={form.units} onChange={e => setForm(f => ({ ...f, units: e.target.value }))} data-testid="input-units" />
              </div>
              <div>
                <Label>Purchase Date</Label>
                 <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.purchaseDate)} onChange={e => setForm(f => ({ ...f, purchaseDate: e.target.value }))} data-testid="input-purchase-date" />
                 {form.purchaseDate.trim() && !purchaseDateToIso(form.purchaseDate) && <p className="mt-1 text-xs text-destructive">Enter a valid date as DD-MM-YY.</p>}
                {isFuturePurchaseDate(form.purchaseDate) && <p className="mt-1 text-xs text-destructive">Future date not allowed.</p>}
              </div>
            </div>

            <div className="border-t pt-3">
              <h4 className="text-sm font-semibold mb-3">Debt-Specific Metrics</h4>
              <div className="grid grid-cols-4 gap-3">
                <div>
                  <Label>YTM (%)</Label>
                  <Input type="number" step="0.01" value={form.ytm} onChange={e => setForm(f => ({ ...f, ytm: e.target.value }))} data-testid="input-ytm" />
                </div>
                <div>
                  <Label>Modified Duration (yrs)</Label>
                  <Input type="number" step="0.01" value={form.modifiedDuration} onChange={e => setForm(f => ({ ...f, modifiedDuration: e.target.value }))} data-testid="input-mod-duration" />
                </div>
                <div>
                  <Label>Avg Maturity (yrs)</Label>
                  <Input type="number" step="0.01" value={form.averageMaturity} onChange={e => setForm(f => ({ ...f, averageMaturity: e.target.value }))} data-testid="input-avg-maturity" />
                </div>
                <div>
                  <Label>Risk Level</Label>
                  <Select value={form.riskLevel} onValueChange={v => setForm(f => ({ ...f, riskLevel: v }))}>
                    <SelectTrigger data-testid="select-risk-level"><SelectValue placeholder="Risk level" /></SelectTrigger>
                    <SelectContent>
                      {RISK_LEVELS.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            <div className="border-t pt-3">
              <h4 className="text-sm font-semibold mb-3">Credit Quality (% allocation)</h4>
              <div className="grid grid-cols-4 gap-3">
                <div>
                  <Label>Sovereign %</Label>
                  <Input type="number" step="0.1" value={form.creditQualitySovereign} onChange={e => setForm(f => ({ ...f, creditQualitySovereign: e.target.value }))} data-testid="input-cq-sovereign" />
                </div>
                <div>
                  <Label>AAA %</Label>
                  <Input type="number" step="0.1" value={form.creditQualityAAA} onChange={e => setForm(f => ({ ...f, creditQualityAAA: e.target.value }))} data-testid="input-cq-aaa" />
                </div>
                <div>
                  <Label>AA %</Label>
                  <Input type="number" step="0.1" value={form.creditQualityAA} onChange={e => setForm(f => ({ ...f, creditQualityAA: e.target.value }))} data-testid="input-cq-aa" />
                </div>
                <div>
                  <Label>A %</Label>
                  <Input type="number" step="0.1" value={form.creditQualityA} onChange={e => setForm(f => ({ ...f, creditQualityA: e.target.value }))} data-testid="input-cq-a" />
                </div>
                <div>
                  <Label>BBB %</Label>
                  <Input type="number" step="0.1" value={form.creditQualityBBB} onChange={e => setForm(f => ({ ...f, creditQualityBBB: e.target.value }))} data-testid="input-cq-bbb" />
                </div>
                <div>
                  <Label>Below BBB %</Label>
                  <Input type="number" step="0.1" value={form.creditQualityBelowBBB} onChange={e => setForm(f => ({ ...f, creditQualityBelowBBB: e.target.value }))} data-testid="input-cq-below-bbb" />
                </div>
                <div>
                  <Label>Cash & Equiv. %</Label>
                  <Input type="number" step="0.1" value={form.creditQualityCash} onChange={e => setForm(f => ({ ...f, creditQualityCash: e.target.value }))} data-testid="input-cq-cash" />
                </div>
              </div>
            </div>

            <div>
              <Label>Notes</Label>
              <Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} data-testid="input-notes" />
            </div>
          </div>
          <DialogFooter>
            {editId && (
              <Button variant="secondary" className="mr-auto"
                onClick={() => {
                  const f = funds.find((x: any) => x.id === editId);
                  setShowDialog(false); setEditId(null); setForm(EMPTY_FORM);
                  if (f) setRedeemFund(f);
                }}
                data-testid="button-open-redeem">
                Redeem…
              </Button>
            )}
            <Button variant="outline" onClick={() => { setShowDialog(false); setEditId(null); setForm(EMPTY_FORM); }} data-testid="button-cancel">Cancel</Button>
             <Button onClick={handleSubmit} disabled={!form.fundName || !form.investedAmount || !form.currentValue || (!!form.purchaseDate.trim() && !purchaseDateToIso(form.purchaseDate)) || isFuturePurchaseDate(form.purchaseDate) || createMutation.isPending || updateMutation.isPending}
              data-testid="button-submit-fund">
              {(createMutation.isPending || updateMutation.isPending) && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              {editId ? "Update" : "Add Fund"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!redeemFund} onOpenChange={(open) => { if (!open) { setRedeemFund(null); setRedeemForm({ mode: "amount", units: "", amount: "", nav: "", tradeDate: "", full: false }); } }}>
        <DialogContent className="max-w-md" data-testid="dialog-redeem">
          <DialogHeader>
            <DialogTitle>Redeem {redeemFund?.fundName}</DialogTitle>
          </DialogHeader>
          {redeemFund && (
            <div className="space-y-4">
              <div className="text-sm text-muted-foreground">
                Held: {redeemFund.units != null ? `${redeemFund.units.toLocaleString("en-IN")} units` : "units unknown"} · Current value ₹{Number(redeemFund.currentValue || 0).toLocaleString("en-IN")}
              </div>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="redeem-full" checked={redeemForm.full}
                  onChange={e => setRedeemForm(s => ({ ...s, full: e.target.checked }))}
                  data-testid="checkbox-redeem-full" />
                <Label htmlFor="redeem-full">Redeem entire holding</Label>
              </div>
              {!redeemForm.full && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Amount (₹)</Label>
                    <Input type="number" min="0" placeholder="e.g. 500000" value={redeemForm.amount}
                      onChange={e => setRedeemForm(s => ({ ...s, amount: e.target.value, units: "" }))}
                      data-testid="input-redeem-amount" />
                  </div>
                  <div>
                    <Label>or Units</Label>
                    <Input type="number" min="0" placeholder="e.g. 1200.5" value={redeemForm.units}
                      onChange={e => setRedeemForm(s => ({ ...s, units: e.target.value, amount: "" }))}
                      data-testid="input-redeem-units" />
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>NAV (optional)</Label>
                  <Input type="number" min="0" placeholder={redeemFund.nav != null ? String(redeemFund.nav) : "latest NAV"} value={redeemForm.nav}
                    onChange={e => setRedeemForm(s => ({ ...s, nav: e.target.value }))}
                    data-testid="input-redeem-nav" />
                </div>
                <div>
                  <Label>Date (optional)</Label>
                  <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(redeemForm.tradeDate)}
                    onChange={e => setRedeemForm(s => ({ ...s, tradeDate: e.target.value }))}
                    data-testid="input-redeem-date" />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                The redemption is recorded in Transactions &amp; Gains with the realised gain, and the fund's remaining value is reduced. A full redemption removes the fund from this list.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRedeemFund(null); setRedeemForm({ mode: "amount", units: "", amount: "", nav: "", tradeDate: "", full: false }); }} data-testid="button-redeem-cancel">Cancel</Button>
            <Button
              disabled={redeemMutation.isPending || (!!redeemForm.tradeDate && !assetDateToIso(redeemForm.tradeDate)) || (!redeemForm.full && !redeemForm.amount && !redeemForm.units)}
              onClick={() => redeemFund && redeemMutation.mutate({
                id: redeemFund.id,
                data: {
                  full: redeemForm.full || undefined,
                  units: redeemForm.full ? undefined : (redeemForm.units || undefined),
                  amount: redeemForm.full ? undefined : (redeemForm.amount || undefined),
                  nav: redeemForm.nav || undefined,
                  tradeDate: assetDateToIso(redeemForm.tradeDate) || undefined,
                },
              })}
              data-testid="button-redeem-confirm">
              {redeemMutation.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              Record Redemption
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        onConfirm={() => deleteId && deleteMutation.mutate(deleteId)}
        title="Remove Debt Fund"
        description="Are you sure you want to remove this debt fund from your portfolio?"
      />

      <Dialog open={showImportPreview} onOpenChange={(open) => { if (!open) { setShowImportPreview(false); setImportPreview(null); } }}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto" data-testid="dialog-import-preview">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="h-5 w-5" />
              Debt Fund Import Preview
            </DialogTitle>
          </DialogHeader>
          {importPreview && (
            <div className="space-y-4">
              <div className="flex items-center gap-4 text-sm">
                <Badge variant="outline">{importPreview.totalFunds} fund(s) found</Badge>
                {importPreview.asOfDate && <span className="text-muted-foreground">As of: {formatAssetDate(importPreview.asOfDate)}</span>}
              </div>
              {importPreview.errors?.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/20 rounded-md p-3 text-sm text-amber-700">
                  {importPreview.errors.map((e: string, i: number) => <div key={i}>{e}</div>)}
                </div>
              )}
              <div className="overflow-auto max-h-[calc(100vh-280px)]">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Fund Name</TableHead>
                    <TableHead>Entity / Owner</TableHead>
                    <TableHead className="text-right">Invested</TableHead>
                    <TableHead className="text-right">Current Value</TableHead>
                    <TableHead className="text-right">Units</TableHead>
                    <TableHead className="text-right">NAV</TableHead>
                    <TableHead className="w-10"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {importPreview.funds?.map((f: any, i: number) => (
                    <TableRow key={i} data-testid={`import-row-${i}`}>
                      <TableCell>
                        <div className="font-medium text-sm">{f.fundName}</div>
                        {f.entityName && <div className="text-xs text-muted-foreground">{f.entityName}{f.accountId ? ` • ${f.accountId}` : ""}</div>}
                      </TableCell>
                      <TableCell>
                        <Select
                          value={f.entityId || entityIdByName.get(String(f.entityName || "").trim().toLowerCase()) || "__none__"}
                          onValueChange={(value) => {
                            const newFunds = [...importPreview.funds];
                            newFunds[i] = { ...newFunds[i], entityId: value === "__none__" ? null : value };
                            setImportPreview({ ...importPreview, funds: newFunds });
                          }}
                        >
                          <SelectTrigger className="w-[190px]" data-testid={`select-import-owner-${i}`}>
                            <SelectValue placeholder="Select owner" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">— Unassigned —</SelectItem>
                            {entities.map((entity) => <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">{f.investedAmount ? <AmountWithTooltip value={f.investedAmount} display={fmtCurrency(f.investedAmount)} /> : "—"}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{f.currentValue ? <AmountWithTooltip value={f.currentValue} display={fmtCurrency(f.currentValue)} /> : "—"}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{f.units ? fmtNum(f.units, 3) : "—"}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{f.nav ? fmtNum(f.nav, 4) : "—"}</TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => removeFromImportPreview(i)} data-testid={`button-remove-import-${i}`}>
                          <X className="h-3 w-3" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => { setShowImportPreview(false); setImportPreview(null); }}>Cancel</Button>
                <Button onClick={handleImportConfirm} disabled={confirming || !importPreview.funds?.length} data-testid="button-confirm-import">
                  {confirming ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Importing...</> : <><Upload className="h-4 w-4 mr-2" /> Import {importPreview.totalFunds} Fund(s)</>}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}