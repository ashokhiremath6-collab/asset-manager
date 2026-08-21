import React, { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  ArrowLeft, BarChart3, TrendingUp, Shield, Users, FileText, BookOpen, Search, Link2, RefreshCw,
  ArrowUpRight, ArrowDownRight, Minus, Plus, Target, ExternalLink, ChevronRight, GitCompare, X, Loader2, Trophy, AlertTriangle,
  Calendar, Pencil, Check, Zap, ShieldCheck, Activity, Star, ThumbsUp, ThumbsDown, Gauge, Info, Briefcase, Building2, PieChart, Newspaper,
  Clock, PlusCircle, UserCheck
} from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";
import { useToast } from "@/hooks/use-toast";
import { isOldEnoughFor, isYoungFund } from "@/lib/fundAge";

function fmtPct(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || isNaN(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(decimals)}%`;
}

function fmtNum(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || isNaN(val)) return "—";
  return val.toFixed(decimals);
}

function ReturnBadge({ value, label, benchmarkValue, tooYoung }: { value: number | null | undefined; label: string; benchmarkValue?: number | null; tooYoung?: boolean }) {
  if (tooYoung) return (
    <div className="text-center p-3 rounded-lg bg-muted/20 border border-amber-500/20" title="Fund younger than this period — return not meaningful">
      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className="text-lg font-mono font-semibold text-amber-600/80">—</p>
      <p className="text-[9px] text-amber-600/70 mt-0.5">N/A (age)</p>
    </div>
  );
  if (value === null || value === undefined) return (
    <div className="text-center p-3 rounded-lg bg-muted/30">
      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className="text-lg font-mono font-semibold text-muted-foreground">—</p>
    </div>
  );
  const isPositive = value >= 0;
  const alpha = benchmarkValue != null ? value - benchmarkValue : null;
  const alphaPositive = alpha != null && alpha >= 0;
  return (
    <div className={`text-center p-3 rounded-lg ${isPositive ? "bg-emerald-500/5 border border-emerald-500/20" : "bg-red-500/5 border border-red-500/20"}`}>
      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
      <div className="flex items-center justify-center gap-1">
        {isPositive ? <ArrowUpRight className="size-3.5 text-emerald-700 font-semibold" /> : <ArrowDownRight className="size-3.5 text-red-500" />}
        <p className={`text-lg font-mono font-semibold ${isPositive ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
          {fmtPct(value)}
        </p>
      </div>
      {benchmarkValue != null && (
        <div className="mt-1.5 pt-1.5 border-t border-border/30">
          <p className="text-[9px] text-muted-foreground">N500: {fmtPct(benchmarkValue)}</p>
          {alpha != null && (
            <p className={`text-[10px] font-mono font-medium ${alphaPositive ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
              {alphaPositive ? "+" : ""}{alpha.toFixed(2)}% α
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function CompareCell({ value, allValues, isSharpe, tooYoung }: { value: number | null | undefined; allValues: (number | null | undefined)[]; isSharpe?: boolean; tooYoung?: boolean }) {
  if (tooYoung) return <TableCell className="text-xs text-right font-mono text-amber-600/80" title="Fund younger than this period">—</TableCell>;
  if (value === null || value === undefined) return <TableCell className="text-xs text-right font-mono text-muted-foreground">—</TableCell>;
  const validValues = allValues.filter((v): v is number => v != null && !isNaN(v));
  const isBest = validValues.length > 1 && value >= Math.max(...validValues);
  const isWorst = validValues.length > 1 && value <= Math.min(...validValues);
  const formatted = isSharpe ? fmtNum(value) : fmtPct(value);
  return (
    <TableCell className={`text-xs text-right font-mono ${isBest ? "text-emerald-700 font-semibold" : isWorst ? "text-red-500" : ""}`}>
      {formatted}
      {isBest && validValues.length > 1 && <Trophy className="size-2.5 inline ml-0.5 text-amber-500" />}
    </TableCell>
  );
}

function MetricRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex justify-between py-1.5 border-b border-border/50 last:border-0">
      <div>
        <span className="text-xs text-muted-foreground">{label}</span>
        {hint && <span className="text-[9px] text-muted-foreground/60 ml-1">({hint})</span>}
      </div>
      <span className="text-sm font-mono font-medium">{value}</span>
    </div>
  );
}

function deriveSubCategory(category: string | null): string {
  if (!category) return "";
  const match = category.match(/(?:Equity Scheme|Debt Scheme|Hybrid Scheme|Other Scheme)\s*-\s*(.+)/i);
  return match ? match[1].trim() : "";
}

function deriveInvestmentStyle(category: string | null, schemeName: string | null): string {
  const text = `${category || ""} ${schemeName || ""}`.toLowerCase();
  if (text.includes("value")) return "Value";
  if (text.includes("growth")) return "Growth";
  if (text.includes("focused")) return "Focused";
  if (text.includes("momentum")) return "Momentum";
  if (text.includes("dividend yield")) return "Value";
  if (text.includes("contra")) return "Value";
  if (text.includes("flexi") || text.includes("multi")) return "Blend";
  if (text.includes("large cap") || text.includes("large & mid")) return "Blend";
  if (text.includes("small cap") || text.includes("mid cap")) return "Growth";
  if (text.includes("elss") || text.includes("tax")) return "Blend";
  return "";
}

interface FundAssessment {
  compositeScore: number;
  alphaScore: number;
  riskScore: number;
  consistencyScore: number;
  downsideScore: number;
  grade: string;
  gradeColor: string;
  strengths: string[];
  watchouts: string[];
}

function computeFundAssessment(perf: any): FundAssessment | null {
  if (!perf || !perf.navLatest) return null;

  const bm = perf.benchmark;
  const alpha1y = (perf.return1y != null && bm?.return1y != null) ? perf.return1y - bm.return1y : null;
  const alpha3y = (perf.return3y != null && bm?.return3y != null) ? perf.return3y - bm.return3y : null;
  const alpha5y = (perf.return5y != null && bm?.return5y != null) ? perf.return5y - bm.return5y : null;

  let alphaScore = 50;
  const alphaValues = [alpha1y, alpha3y, alpha5y].filter((v): v is number => v != null);
  if (alphaValues.length > 0) {
    const weightedAlpha = alpha5y != null ? alpha5y * 0.4 + (alpha3y ?? alpha5y) * 0.35 + (alpha1y ?? alpha3y ?? alpha5y) * 0.25
      : alpha3y != null ? alpha3y * 0.6 + (alpha1y ?? alpha3y) * 0.4
      : alpha1y ?? 0;
    alphaScore = Math.max(0, Math.min(100, 50 + weightedAlpha * 5));
  }

  let riskScore = 50;
  if (perf.stdDeviation != null) {
    riskScore = perf.stdDeviation < 8 ? 95
      : perf.stdDeviation < 12 ? 80
      : perf.stdDeviation < 16 ? 60
      : perf.stdDeviation < 20 ? 40
      : 20;
  }

  let consistencyScore = 50;
  const returns = [perf.return1y, perf.return3y, perf.return5y].filter((v): v is number => v != null);
  if (returns.length >= 2) {
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const spread = Math.max(...returns) - Math.min(...returns);
    const cv = mean > 0 ? spread / mean : 1;
    consistencyScore = cv < 0.2 ? 90 : cv < 0.4 ? 75 : cv < 0.6 ? 55 : cv < 1 ? 35 : 15;
  }

  let downsideScore = 50;
  if (perf.maxDrawdown != null) {
    const dd = Math.abs(perf.maxDrawdown);
    downsideScore = dd < 5 ? 95
      : dd < 10 ? 80
      : dd < 15 ? 60
      : dd < 25 ? 40
      : 20;
  }

  const compositeScore = Math.round(
    alphaScore * 0.35 +
    riskScore * 0.20 +
    consistencyScore * 0.20 +
    downsideScore * 0.25
  );

  const grade = compositeScore >= 80 ? "A" : compositeScore >= 65 ? "B" : compositeScore >= 50 ? "C" : compositeScore >= 35 ? "D" : "F";
  const gradeColor = compositeScore >= 80 ? "text-emerald-700 font-semibold" : compositeScore >= 65 ? "text-blue-600" : compositeScore >= 50 ? "text-amber-600" : "text-red-500";

  const strengths: string[] = [];
  const watchouts: string[] = [];

  if (alpha3y != null && alpha3y > 2) strengths.push(`Consistent alpha generator (${alpha3y > 0 ? "+" : ""}${alpha3y.toFixed(2)}% over benchmark on 3Y)`);
  else if (alpha1y != null && alpha1y > 3) strengths.push(`Strong recent alpha (${alpha1y > 0 ? "+" : ""}${alpha1y.toFixed(2)}% vs benchmark)`);

  if (perf.sharpeRatio != null && perf.sharpeRatio > 1) strengths.push(`Excellent risk-adjusted returns (Sharpe: ${perf.sharpeRatio.toFixed(2)})`);
  else if (perf.sharpeRatio != null && perf.sharpeRatio > 0.7) strengths.push(`Good risk-adjusted returns (Sharpe: ${perf.sharpeRatio.toFixed(2)})`);

  if (perf.stdDeviation != null && perf.stdDeviation < 12) strengths.push("Low volatility fund");
  if (perf.maxDrawdown != null && Math.abs(perf.maxDrawdown) < 8) strengths.push(`Strong downside protection (Max DD: ${perf.maxDrawdown.toFixed(2)}%)`);

  if (consistencyScore >= 75 && returns.length >= 2) strengths.push("Consistent performance across time periods");

  if (perf.return3y != null && perf.return3y > 18) strengths.push(`Strong 3Y return of ${perf.return3y.toFixed(2)}% CAGR`);
  if (perf.sortinoRatio != null && perf.sortinoRatio > 1.5) strengths.push(`Excellent downside-adjusted returns (Sortino: ${perf.sortinoRatio.toFixed(2)})`);

  if (alpha3y != null && alpha3y < -2) watchouts.push(`Underperforming benchmark by ${Math.abs(alpha3y).toFixed(2)}% on 3Y basis`);
  else if (alpha1y != null && alpha1y < -3) watchouts.push(`Recent underperformance vs benchmark (${alpha1y.toFixed(2)}% alpha)`);

  if (perf.sharpeRatio != null && perf.sharpeRatio < 0.3) watchouts.push(`Poor risk-adjusted returns (Sharpe: ${perf.sharpeRatio.toFixed(2)})`);
  if (perf.stdDeviation != null && perf.stdDeviation > 18) watchouts.push(`High volatility (${perf.stdDeviation.toFixed(1)}% annualized)`);
  if (perf.maxDrawdown != null && Math.abs(perf.maxDrawdown) > 15) watchouts.push(`Significant drawdown risk (${perf.maxDrawdown.toFixed(2)}%)`);
  if (consistencyScore < 40) watchouts.push("Inconsistent performance across time periods");
  if (perf.return1y != null && perf.return3y != null && perf.return1y < perf.return3y - 8) watchouts.push("Recent returns deteriorating vs long-term average");

  return { compositeScore, alphaScore: Math.round(alphaScore), riskScore: Math.round(riskScore), consistencyScore: Math.round(consistencyScore), downsideScore: Math.round(downsideScore), grade, gradeColor, strengths, watchouts };
}

function ScoreBar({ label, score, icon }: { label: string; score: number; icon: React.ReactNode }) {
  const color = score >= 70 ? "bg-emerald-500" : score >= 50 ? "bg-amber-500" : "bg-red-500";
  const textColor = score >= 70 ? "text-emerald-700 font-semibold" : score >= 50 ? "text-amber-600" : "text-red-500";
  return (
    <div className="space-y-1" data-testid={`score-bar-${label.toLowerCase().replace(/\s/g, '-')}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          {icon}
          <span className="text-[11px] text-muted-foreground">{label}</span>
        </div>
        <span className={`text-xs font-mono font-semibold ${textColor}`}>{score}</span>
      </div>
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-500 ${color}`} style={{ width: `${score}%` }} />
      </div>
    </div>
  );
}

export default function MutualFundDossier({ company, onBack }: { company: any; onBack: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: mfData, isLoading: mfDataLoading } = useQuery({
    queryKey: ["mf-data", company.id],
    queryFn: () => api.getMfData(company.id),
    staleTime: 5 * 60 * 1000,
  });

  const { data: performance, isLoading: perfLoading, refetch: refetchPerf } = useQuery({
    queryKey: ["mf-performance", company.id],
    queryFn: () => api.getMfPerformance(company.id),
    staleTime: 10 * 60 * 1000,
  });

  const { data: newsData, isLoading: newsLoading } = useQuery<{ company: any[]; research: any[] }>({
    queryKey: ["mf-news", company.id],
    queryFn: () => api.getCompanyNews(company.id),
    staleTime: 5 * 60 * 1000,
  });

  const { data: notesData } = useQuery({
    queryKey: ["notes", company.id],
    queryFn: () => api.getCompanyNotes(company.id),
  });

  const { data: decisions } = useQuery({
    queryKey: ["company-decisions", company.id],
    queryFn: () => api.getCompanyDecisions(company.id),
  });

  const { data: topRankedFunds } = useQuery({
    queryKey: ["mf-top-ranked"],
    queryFn: () => fetch("/api/mf-data/top-ranked").then(r => r.json()),
    staleTime: 10 * 60 * 1000,
  });

  const { data: managerHistory = [] } = useQuery<any[]>({
    queryKey: ["mf-manager-history", company.id],
    queryFn: () => api.getMfManagerHistory(company.id),
    staleTime: 60 * 1000,
  });

  const [showAddManagerForm, setShowAddManagerForm] = useState(false);
  const [newManagerForm, setNewManagerForm] = useState({ managerName: "", startDate: "", endDate: "", isCurrent: false, notes: "" });

  const addManagerMut = useMutation({
    mutationFn: (data: any) => api.addMfManagerHistoryEntry({ ...data, companyId: company.id }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["mf-manager-history", company.id] }); setShowAddManagerForm(false); setNewManagerForm({ managerName: "", startDate: "", endDate: "", isCurrent: false, notes: "" }); toast({ title: "Manager entry added" }); },
    onError: () => toast({ title: "Failed to add entry", variant: "destructive" }),
  });

  const deleteManagerMut = useMutation({
    mutationFn: (id: string) => api.deleteMfManagerHistoryEntry(id),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["mf-manager-history", company.id] }); toast({ title: "Entry deleted" }); },
    onError: () => toast({ title: "Failed to delete", variant: "destructive" }),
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

  const [showSchemeSearch, setShowSchemeSearch] = useState(false);
  const [schemeQuery, setSchemeQuery] = useState("");
  const [schemeResults, setSchemeResults] = useState<any[]>([]);
  const [searchingSchemes, setSearchingSchemes] = useState(false);

  const searchSchemes = async () => {
    if (!schemeQuery.trim()) return;
    setSearchingSchemes(true);
    try {
      const results = await api.searchMutualFunds(schemeQuery);
      setSchemeResults(results);
    } catch (err: any) {
      toast({ title: "Search error", description: err.message, variant: "destructive" });
    } finally {
      setSearchingSchemes(false);
    }
  };

  const linkSchemeMut = useMutation({
    mutationFn: (data: { schemeCode: number; schemeName: string }) => api.linkMfScheme(company.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mf-data", company.id] });
      queryClient.invalidateQueries({ queryKey: ["mf-performance", company.id] });
      setShowSchemeSearch(false);
      toast({ title: "Scheme linked successfully" });
    },
  });

  const autoPopulateRef = useRef<string | null>(null);
  const autoPopulateMut = useMutation({
    mutationFn: () => api.autoPopulateMfData(company.id),
    onSuccess: (result: any) => {
      if (result && !result.error) {
        queryClient.invalidateQueries({ queryKey: ["mf-data", company.id] });
      }
    },
  });

  useEffect(() => {
    if (autoPopulateRef.current === company.id) return;
    if (mfData === undefined) return;

    const needsPopulation = !mfData?.fundManager || !mfData?.aum || !mfData?.expenseRatio || !mfData?.exitLoad || !mfData?.categoryRank;
    if (needsPopulation) {
      autoPopulateRef.current = company.id;
      autoPopulateMut.mutate();
    }
  }, [mfData, company.id]);

  const [editProfile, setEditProfile] = useState(false);
  const [profileForm, setProfileForm] = useState({
    category: "",
    subCategory: "",
    fundHouse: "",
    fundManager: "",
    benchmark: "",
    investmentStyle: "",
    aum: "",
    expenseRatio: "",
    exitLoad: "",
    categoryRank: "",
    categoryTotal: "",
    prospectNotes: "",
    categoryOutlook: "",
  });

  useEffect(() => {
    const cat = mfData?.category || performance?.category || "";
    const sName = performance?.schemeName || null;
    if (mfData) {
      setProfileForm({
        category: cat,
        subCategory: mfData.subCategory || deriveSubCategory(cat),
        fundHouse: mfData.fundHouse || performance?.fundHouse || "",
        fundManager: mfData.fundManager || "",
        benchmark: mfData.benchmark || (performance?.benchmark?.label ? performance.benchmark.label : "Nifty 500 TRI"),
        investmentStyle: mfData.investmentStyle || deriveInvestmentStyle(cat, sName),
        aum: mfData.aum?.toString() || "",
        expenseRatio: mfData.expenseRatio?.toString() || "",
        exitLoad: mfData.exitLoad || "",
        categoryRank: mfData.categoryRank?.toString() || "",
        categoryTotal: mfData.categoryTotal?.toString() || "",
        prospectNotes: mfData.prospectNotes || "",
        categoryOutlook: mfData.categoryOutlook || "",
      });
    } else if (performance) {
      setProfileForm(prev => ({
        ...prev,
        category: cat || prev.category,
        subCategory: prev.subCategory || deriveSubCategory(cat),
        fundHouse: performance.fundHouse || prev.fundHouse,
        benchmark: prev.benchmark || (performance.benchmark?.label ? performance.benchmark.label : "Nifty 500 TRI"),
        investmentStyle: prev.investmentStyle || deriveInvestmentStyle(cat, sName),
      }));
    }
  }, [mfData, performance]);

  const saveProfileMut = useMutation({
    mutationFn: (data: any) => api.saveMfData(company.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mf-data", company.id] });
      setEditProfile(false);
      toast({ title: "Fund profile saved" });
    },
  });

  const handleSaveProfile = () => {
    saveProfileMut.mutate({
      ...profileForm,
      aum: profileForm.aum ? parseFloat(profileForm.aum) : null,
      expenseRatio: profileForm.expenseRatio ? parseFloat(profileForm.expenseRatio) : null,
      categoryRank: profileForm.categoryRank ? parseInt(profileForm.categoryRank) : null,
      categoryTotal: profileForm.categoryTotal ? parseInt(profileForm.categoryTotal) : null,
    });
  };

  const [compareSearch, setCompareSearch] = useState("");
  const [compareSearchResults, setCompareSearchResults] = useState<any[]>([]);
  const [compareSearching, setCompareSearching] = useState(false);
  const [compareSchemeCodes, setCompareSchemeCodes] = useState<string[]>([]);
  const [compareData, setCompareData] = useState<any[]>([]);
  const [expandedPeer, setExpandedPeer] = useState<string | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [peerSuggestions, setPeerSuggestions] = useState<any[]>([]);
  const [peerSuggestionsLoading, setPeerSuggestionsLoading] = useState(false);
  const [peerSuggestionsFetched, setPeerSuggestionsFetched] = useState(false);

  const searchCompare = async () => {
    if (!compareSearch.trim()) return;
    setCompareSearching(true);
    try {
      const results = await api.searchMutualFunds(compareSearch);
      setCompareSearchResults(results);
    } catch (err: any) {
      toast({ title: "Search error", description: err.message, variant: "destructive" });
    } finally {
      setCompareSearching(false);
    }
  };

  const addToCompare = async (code: string, name: string) => {
    if (compareSchemeCodes.includes(code)) return;
    const newCodes = [...compareSchemeCodes, code];
    setCompareSchemeCodes(newCodes);
    setCompareSearchResults([]);
    setCompareSearch("");
    setCompareLoading(true);
    try {
      const results = await api.compareMfSchemes(newCodes);
      setCompareData(results);
    } catch (err: any) {
      toast({ title: "Compare error", description: err.message, variant: "destructive" });
    } finally {
      setCompareLoading(false);
    }
  };

  const removeFromCompare = async (code: string) => {
    const newCodes = compareSchemeCodes.filter(c => c !== code);
    setCompareSchemeCodes(newCodes);
    if (newCodes.length === 0) {
      setCompareData([]);
      return;
    }
    setCompareLoading(true);
    try {
      const results = await api.compareMfSchemes(newCodes);
      setCompareData(results);
    } catch (err: any) {
      toast({ title: "Compare error", description: err.message, variant: "destructive" });
    } finally {
      setCompareLoading(false);
    }
  };

  const peerCategoryRef = React.useRef<string | null>(null);
  const [autoCompareLoaded, setAutoCompareLoaded] = useState(false);

  const fetchPeerSuggestions = async () => {
    const cat = mfData?.category || perf?.category;
    const sc = mfData?.schemeCode;
    if (!cat) return;
    if (peerSuggestionsFetched && peerCategoryRef.current === cat) return;
    setPeerSuggestionsLoading(true);
    setPeerSuggestionsFetched(true);
    peerCategoryRef.current = cat;
    try {
      const results = await api.suggestPeerFunds(cat, sc || "");
      setPeerSuggestions(results);
      if (results.length > 0 && compareSchemeCodes.length === 0 && !autoCompareLoaded) {
        setAutoCompareLoaded(true);
        const topCodes = results.slice(0, 5).map((s: any) => String(s.schemeCode));
        setCompareSchemeCodes(topCodes);
        setCompareLoading(true);
        try {
          const compareResults = await api.compareMfSchemes(topCodes);
          setCompareData(compareResults);
        } catch (err: any) {
          console.error("Auto-compare error:", err);
        } finally {
          setCompareLoading(false);
        }
      }
    } catch (err: any) {
      console.error("Peer suggestion error:", err);
    } finally {
      setPeerSuggestionsLoading(false);
    }
  };

  const [editingPurchaseDate, setEditingPurchaseDate] = useState(false);
  const [purchaseDateInput, setPurchaseDateInput] = useState("");

  const savePurchaseDateMut = useMutation({
    mutationFn: (date: string | null) => api.saveMfPurchaseDate(company.id, date),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mf-performance", company.id] });
      setEditingPurchaseDate(false);
      toast({ title: "Purchase date saved" });
    },
    onError: (err: any) => {
      toast({ title: "Error saving purchase date", description: err.message, variant: "destructive" });
    },
  });

  const handleSavePurchaseDate = () => {
    if (!purchaseDateInput.trim()) {
      savePurchaseDateMut.mutate(null);
    } else {
      savePurchaseDateMut.mutate(purchaseDateInput);
    }
  };

  const handleEditPurchaseDate = () => {
    const manualDate = perf.manualPurchaseDate;
    if (manualDate) {
      setPurchaseDateInput(manualDate);
    } else {
      setPurchaseDateInput("");
    }
    setEditingPurchaseDate(true);
  };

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

  const perf = performance || {};
  const hasPerf = perf.navLatest && !perf.error;
  const isLoading = perfLoading && !performance;
  const schemeCode = mfData?.schemeCode || null;
  const fundCategory = mfData?.category || perf.category || null;
  const fundHouse = mfData?.fundHouse || perf.fundHouse || null;

  useEffect(() => {
    const cat = mfData?.category || perf?.category;
    if (cat && !peerSuggestionsFetched) {
      fetchPeerSuggestions();
    }
  }, [mfData?.category, perf?.category, peerSuggestionsFetched]);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={onBack} data-testid="button-back-mf">
          <ArrowLeft className="mr-1 h-4 w-4" /> Back
        </Button>
        <div className="flex-1">
          <h2 className="text-2xl font-bold tracking-tight">{company.name}</h2>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <Badge variant="outline" className="text-xs bg-amber-500/10 border-amber-500/30 text-amber-700">Mutual Fund</Badge>
            {fundCategory && <Badge variant="secondary" className="text-xs">{fundCategory}</Badge>}
            {fundHouse && <span className="text-xs text-muted-foreground">{fundHouse}</span>}
            {hasPerf && (
              <div className="ml-2 flex flex-col">
                <span className="font-mono text-sm font-semibold">
                  NAV ₹{perf.navLatest?.toFixed(2)}
                  {perf.navDate && <span className="text-[10px] text-muted-foreground ml-1">({perf.navDate})</span>}
                </span>
                <div className="flex items-center gap-1.5">
                  {perf.purchaseNav != null ? (
                    <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                      Purchase NAV ₹{perf.purchaseNav.toFixed(2)}
                      {perf.purchaseDate && (
                        <span className="text-[10px] text-muted-foreground ml-1">
                          ({perf.manualPurchaseDate ? "" : "~"}{perf.purchaseDate})
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">No purchase date</span>
                  )}
                  {!editingPurchaseDate ? (
                    <button
                      onClick={handleEditPurchaseDate}
                      className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                      data-testid="button-edit-purchase-date"
                      title="Set purchase date"
                    >
                      <Calendar className="size-3" />
                      <Pencil className="size-2.5" />
                    </button>
                  ) : (
                    <div className="flex items-center gap-1" data-testid="purchase-date-editor">
                      <input
                        type="date"
                        value={purchaseDateInput}
                        onChange={(e) => setPurchaseDateInput(e.target.value)}
                        className="h-5 text-[11px] font-mono bg-background border border-input rounded px-1.5 w-[120px]"
                        data-testid="input-purchase-date"
                      />
                      <button
                        onClick={handleSavePurchaseDate}
                        disabled={savePurchaseDateMut.isPending}
                        className="inline-flex items-center justify-center size-5 rounded bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 transition-colors"
                        data-testid="button-save-purchase-date"
                        title="Save"
                      >
                        {savePurchaseDateMut.isPending ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
                      </button>
                      <button
                        onClick={() => setEditingPurchaseDate(false)}
                        className="inline-flex items-center justify-center size-5 rounded bg-muted hover:bg-muted/80 text-muted-foreground transition-colors"
                        data-testid="button-cancel-purchase-date"
                        title="Cancel"
                      >
                        <X className="size-3" />
                      </button>
                      {perf.purchaseNav != null && (
                        <button
                          onClick={() => { setPurchaseDateInput(""); savePurchaseDateMut.mutate(null); }}
                          className="text-[10px] text-red-500 hover:text-red-600 transition-colors ml-0.5"
                          data-testid="button-clear-purchase-date"
                          title="Clear manual date"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
            {schemeCode && <Badge variant="outline" className="text-[10px] font-mono ml-auto">AMFI: {schemeCode}</Badge>}
          </div>
          {hasPerf && perf.investmentCurrentValue > 0 && (
            <div className="flex items-center gap-4 mt-2 pt-2 border-t border-border/50">
              <div data-testid="text-investment-value">
                <span className="text-[10px] text-muted-foreground block">Current Value</span>
                <span className="font-mono text-sm font-semibold">
                  {perf.investmentCurrency === "INR" ? "₹" : perf.investmentCurrency + " "}{(perf.investmentCurrentValue / (perf.investmentCurrentValue >= 10000000 ? 10000000 : 100000)).toFixed(2)} {perf.investmentCurrentValue >= 10000000 ? "Cr" : "L"}
                </span>
              </div>
              <div data-testid="text-invested-cost">
                <span className="text-[10px] text-muted-foreground block">Invested</span>
                <span className="font-mono text-sm text-muted-foreground">
                  {perf.investmentCurrency === "INR" ? "₹" : perf.investmentCurrency + " "}{(perf.investmentCost / (perf.investmentCost >= 10000000 ? 10000000 : 100000)).toFixed(2)} {perf.investmentCost >= 10000000 ? "Cr" : "L"}
                </span>
              </div>
              {perf.investmentCurrentValue && perf.investmentCost && perf.investmentCost > 0 && (
                <div data-testid="text-investment-gain">
                  <span className="text-[10px] text-muted-foreground block">Gain</span>
                  <span className={`font-mono text-sm font-medium ${(perf.investmentCurrentValue - perf.investmentCost) >= 0 ? "text-emerald-700 font-semibold" : "text-red-600"}`}>
                    {((perf.investmentCurrentValue - perf.investmentCost) / perf.investmentCost * 100).toFixed(2)}%
                  </span>
                </div>
              )}
              {perf.investmentUnits > 0 && (
                <div data-testid="text-investment-units">
                  <span className="text-[10px] text-muted-foreground block">Units</span>
                  <span className="font-mono text-xs text-muted-foreground">{perf.investmentUnits.toLocaleString("en-IN")}</span>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setShowSchemeSearch(true)} data-testid="button-link-scheme">
            <Link2 className="mr-1 h-3.5 w-3.5" /> Link Scheme
          </Button>
          <Button size="sm" onClick={() => setShowDecisionForm(true)} data-testid="button-new-decision">
            <Plus className="mr-1 h-4 w-4" /> Decision
          </Button>
        </div>
      </div>

      <Tabs defaultValue="performance" className="w-full">
        <TabsList className="grid w-full grid-cols-8">
          <TabsTrigger value="performance"><TrendingUp className="size-3.5 mr-1.5" />Performance</TabsTrigger>
          <TabsTrigger value="profile"><BarChart3 className="size-3.5 mr-1.5" />Profile</TabsTrigger>
          <TabsTrigger value="holdings"><Briefcase className="size-3.5 mr-1.5" />Holdings</TabsTrigger>
          <TabsTrigger value="compare"><GitCompare className="size-3.5 mr-1.5" />Compare</TabsTrigger>
          <TabsTrigger value="risk"><Shield className="size-3.5 mr-1.5" />Risk</TabsTrigger>
          <TabsTrigger value="news"><Newspaper className="size-3.5 mr-1.5" />News</TabsTrigger>
          <TabsTrigger value="notes"><FileText className="size-3.5 mr-1.5" />Notes</TabsTrigger>
          <TabsTrigger value="journal"><BookOpen className="size-3.5 mr-1.5" />Journal</TabsTrigger>
        </TabsList>

        <TabsContent value="performance" className="mt-4 space-y-4">
          {isLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-[300px] w-full" />
            </div>
          ) : perf.error ? (
            <Card>
              <CardContent className="py-8 text-center space-y-3">
                <p className="text-sm text-muted-foreground">{perf.message || "Could not fetch performance data."}</p>
                <Button size="sm" variant="outline" onClick={() => setShowSchemeSearch(true)} data-testid="button-link-scheme-cta">
                  <Search className="mr-1.5 h-3.5 w-3.5" /> Search & Link AMFI Scheme
                </Button>
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <ReturnBadge value={perf.return6m} label="6 Months" benchmarkValue={perf.benchmark?.return6m} tooYoung={!isOldEnoughFor(perf.inceptionDate, 0.5)} />
                <ReturnBadge value={perf.return1y} label="1 Year" benchmarkValue={perf.benchmark?.return1y} tooYoung={!isOldEnoughFor(perf.inceptionDate, 1)} />
                <ReturnBadge value={perf.return3y} label="3Y CAGR" benchmarkValue={perf.benchmark?.return3y} tooYoung={!isOldEnoughFor(perf.inceptionDate, 3)} />
                <ReturnBadge value={perf.return5y} label="5Y CAGR" benchmarkValue={perf.benchmark?.return5y} tooYoung={!isOldEnoughFor(perf.inceptionDate, 5)} />
                <ReturnBadge value={perf.returnSinceInception} label={perf.manualPurchaseDate ? `Since ${new Date(perf.manualPurchaseDate).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}` : "Since Inv."} benchmarkValue={perf.benchmark?.returnSinceDate} />
              </div>
              {isYoungFund(perf.inceptionDate) && (
                <p className="text-[11px] text-amber-600 flex items-center gap-1.5" data-testid="text-young-fund-notice">
                  <span className="inline-flex items-center text-[10px] px-1.5 py-0.5 border border-amber-500 text-amber-600 rounded">&lt;3yr</span>
                  Fund is younger than 3 years — period returns longer than its track record are shown as "N/A (age)". Use Since Inception for comparison.
                </p>
              )}

              {mfData?.benchReturn1y != null && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium text-muted-foreground">vs Benchmark ({mfData.benchmark || "Index"})</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-xs text-muted-foreground">1Y Alpha</p>
                        {isOldEnoughFor(perf.inceptionDate, 1) ? (
                          <>
                            <p className={`text-lg font-mono font-semibold ${(perf.return1y || 0) - (mfData.benchReturn1y || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                              {fmtPct((perf.return1y || 0) - (mfData.benchReturn1y || 0))}
                            </p>
                            <p className="text-[10px] text-muted-foreground">Fund: {fmtPct(perf.return1y)} | Bench: {fmtPct(mfData.benchReturn1y)}</p>
                          </>
                        ) : (
                          <>
                            <p className="text-lg font-mono font-semibold text-amber-600/80" title="Fund younger than 1 year">N/A (age)</p>
                            <p className="text-[10px] text-muted-foreground">Track record &lt; 1Y</p>
                          </>
                        )}
                      </div>
                      {mfData.benchReturn3y != null && perf.return3y != null && isOldEnoughFor(perf.inceptionDate, 3) && (
                        <div>
                          <p className="text-xs text-muted-foreground">3Y Alpha</p>
                          <p className={`text-lg font-mono font-semibold ${(perf.return3y || 0) - (mfData.benchReturn3y || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                            {fmtPct((perf.return3y || 0) - (mfData.benchReturn3y || 0))}
                          </p>
                          <p className="text-[10px] text-muted-foreground">Fund: {fmtPct(perf.return3y)} | Bench: {fmtPct(mfData.benchReturn3y)}</p>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )}

              {perf.navHistory && perf.navHistory.length > 0 && (() => {
                const purchaseDateStr = perf.purchaseDate;
                const purchaseNav = perf.purchaseNav;
                const chartData = perf.navHistory.map((entry: any) => ({
                  ...entry,
                  purchaseDot: purchaseDateStr && entry.date === purchaseDateStr ? purchaseNav : undefined,
                }));
                return (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                        NAV History
                        {purchaseDateStr && (
                          <span className="text-[10px] font-normal text-emerald-700 flex items-center gap-1">
                            <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
                            Purchase Date
                          </span>
                        )}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="h-[280px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={chartData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                            <XAxis
                              dataKey="date"
                              tick={{ fontSize: 10 }}
                              tickFormatter={(d: string) => {
                                const parts = d.split("-");
                                return parts.length >= 2 ? `${parts[1]}-${parts[2]?.slice(-2) || ""}` : d;
                              }}
                              interval="preserveStartEnd"
                            />
                            <YAxis tick={{ fontSize: 10 }} domain={["auto", "auto"]} />
                            <Tooltip
                              contentStyle={{ fontSize: 12, backgroundColor: "hsl(var(--popover))", border: "1px solid hsl(var(--border))" }}
                              formatter={(value: number, name: string) => {
                                if (name === "purchaseDot") return [`₹${value.toFixed(2)}`, "Purchase NAV"];
                                return [`₹${value.toFixed(2)}`, "NAV"];
                              }}
                            />
                            {purchaseDateStr && (
                              <ReferenceLine x={purchaseDateStr} stroke="#22c55e" strokeDasharray="4 4" strokeWidth={1.5} />
                            )}
                            <Line type="monotone" dataKey="nav" stroke="#6366f1" strokeWidth={1.5} dot={false} />
                            {purchaseDateStr && (
                              <Line
                                type="monotone"
                                dataKey="purchaseDot"
                                stroke="#22c55e"
                                strokeWidth={0}
                                dot={{ r: 6, fill: "#22c55e", stroke: "#fff", strokeWidth: 2 }}
                                activeDot={{ r: 8, fill: "#22c55e", stroke: "#fff", strokeWidth: 2 }}
                                connectNulls={false}
                                isAnimationActive={false}
                              />
                            )}
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </CardContent>
                  </Card>
                );
              })()}

              {mfData?.categoryRank && mfData?.categoryTotal && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium text-muted-foreground">Category Ranking</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center gap-4">
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl font-bold font-mono">{mfData.categoryRank}</span>
                        <span className="text-sm text-muted-foreground">/ {mfData.categoryTotal}</span>
                      </div>
                      <div className="flex-1">
                        <div className="h-2 bg-muted rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-amber-500"
                            style={{ width: `${((mfData.categoryTotal - mfData.categoryRank + 1) / mfData.categoryTotal) * 100}%` }}
                          />
                        </div>
                        <p className="text-[10px] text-muted-foreground mt-1">
                          Top {((mfData.categoryRank / mfData.categoryTotal) * 100).toFixed(0)}% in {mfData.category || "category"}
                        </p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              <div className="flex justify-end">
                <Button size="sm" variant="ghost" onClick={() => refetchPerf()} data-testid="button-refresh-mf-perf">
                  <RefreshCw className="size-3.5 mr-1.5" /> Refresh Performance
                </Button>
              </div>
            </>
          )}
        </TabsContent>

        <TabsContent value="profile" className="mt-4 space-y-4">
          {hasPerf && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-muted/30 border text-center">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wider">AMFI Scheme</p>
                <p className="text-xs font-mono font-medium mt-1 line-clamp-2">{perf.schemeName || "—"}</p>
              </div>
              <div className="p-3 rounded-lg bg-muted/30 border text-center">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Scheme Type</p>
                <p className="text-sm font-medium mt-1">{perf.schemeType || "—"}</p>
              </div>
              <div className="p-3 rounded-lg bg-muted/30 border text-center">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Inception Date</p>
                <p className="text-sm font-mono font-medium mt-1">{perf.inceptionDate || "—"}</p>
              </div>
              <div className="p-3 rounded-lg bg-muted/30 border text-center">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Fund Age</p>
                <p className="text-sm font-mono font-medium mt-1">{perf.fundAge || "—"}</p>
              </div>
            </div>
          )}

          {(() => {
            const assessment = hasPerf ? computeFundAssessment(perf) : null;
            const bm = perf.benchmark;
            const alpha1y = (perf.return1y != null && bm?.return1y != null) ? perf.return1y - bm.return1y : null;
            const alpha3y = (perf.return3y != null && bm?.return3y != null) ? perf.return3y - bm.return3y : null;
            const alpha5y = (perf.return5y != null && bm?.return5y != null) ? perf.return5y - bm.return5y : null;

            return (
              <>
                {assessment && (
                  <Card className="border-l-4" style={{ borderLeftColor: assessment.compositeScore >= 70 ? '#10b981' : assessment.compositeScore >= 50 ? '#f59e0b' : '#ef4444' }}>
                    <CardContent className="pt-5">
                      <div className="grid gap-5 md:grid-cols-[200px_1fr]">
                        <div className="flex flex-col items-center justify-center text-center p-4 rounded-xl bg-muted/30" data-testid="composite-score-card">
                          <p className="text-[10px] text-muted-foreground uppercase tracking-widest mb-1">Fund Quality Score</p>
                          <div className="relative">
                            <svg viewBox="0 0 120 120" className="size-24">
                              <circle cx="60" cy="60" r="50" fill="none" stroke="currentColor" strokeWidth="6" className="text-muted/30" />
                              <circle cx="60" cy="60" r="50" fill="none" strokeWidth="6" strokeLinecap="round"
                                className={assessment.compositeScore >= 70 ? "text-emerald-700 font-semibold" : assessment.compositeScore >= 50 ? "text-amber-500" : "text-red-500"}
                                stroke="currentColor"
                                strokeDasharray={`${assessment.compositeScore * 3.14} 314`}
                                transform="rotate(-90 60 60)" />
                            </svg>
                            <div className="absolute inset-0 flex flex-col items-center justify-center">
                              <span className={`text-2xl font-bold font-mono ${assessment.gradeColor}`}>{assessment.compositeScore}</span>
                              <span className="text-[10px] text-muted-foreground">/ 100</span>
                            </div>
                          </div>
                          <Badge variant="outline" className={`mt-2 text-xs font-mono ${assessment.gradeColor} border-current`} data-testid="fund-grade">
                            Grade {assessment.grade}
                          </Badge>
                        </div>

                        <div className="space-y-3">
                          <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                            <ScoreBar label="Alpha Generation" score={assessment.alphaScore} icon={<Zap className="size-3 text-amber-500" />} />
                            <ScoreBar label="Risk Management" score={assessment.riskScore} icon={<ShieldCheck className="size-3 text-blue-500" />} />
                            <ScoreBar label="Consistency" score={assessment.consistencyScore} icon={<Activity className="size-3 text-purple-500" />} />
                            <ScoreBar label="Downside Protection" score={assessment.downsideScore} icon={<Shield className="size-3 text-emerald-700 font-semibold" />} />
                          </div>

                          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border/40">
                            {assessment.strengths.length > 0 && (
                              <div data-testid="fund-strengths">
                                <div className="flex items-center gap-1 mb-1.5">
                                  <ThumbsUp className="size-3 text-emerald-700 font-semibold" />
                                  <span className="text-[10px] font-medium text-emerald-700 uppercase tracking-wider">Strengths</span>
                                </div>
                                <ul className="space-y-1">
                                  {assessment.strengths.map((s, i) => (
                                    <li key={i} className="text-[11px] text-foreground/80 flex items-start gap-1">
                                      <span className="text-emerald-700 mt-0.5 shrink-0">+</span>
                                      <span>{s}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {assessment.watchouts.length > 0 && (
                              <div data-testid="fund-watchouts">
                                <div className="flex items-center gap-1 mb-1.5">
                                  <ThumbsDown className="size-3 text-amber-500" />
                                  <span className="text-[10px] font-medium text-amber-600 uppercase tracking-wider">Watch Points</span>
                                </div>
                                <ul className="space-y-1">
                                  {assessment.watchouts.map((w, i) => (
                                    <li key={i} className="text-[11px] text-foreground/80 flex items-start gap-1">
                                      <span className="text-amber-500 mt-0.5 shrink-0">!</span>
                                      <span>{w}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {assessment.strengths.length === 0 && assessment.watchouts.length === 0 && (
                              <p className="text-xs text-muted-foreground col-span-2">Insufficient data for detailed assessment.</p>
                            )}
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )}

                {hasPerf && (
                  <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                    <div className="p-3 rounded-lg bg-muted/30 border text-center" data-testid="kpi-sharpe">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Sharpe Ratio</p>
                      <p className={`text-lg font-mono font-bold mt-0.5 ${
                        perf.sharpeRatio != null ? perf.sharpeRatio > 1 ? "text-emerald-700 font-semibold" : perf.sharpeRatio > 0.5 ? "text-amber-600" : "text-red-500" : ""
                      }`}>{perf.sharpeRatio != null ? fmtNum(perf.sharpeRatio) : "—"}</p>
                      <p className="text-[9px] text-muted-foreground">{perf.sharpeRatio != null ? perf.sharpeRatio > 1 ? "Excellent" : perf.sharpeRatio > 0.5 ? "Fair" : "Poor" : ""}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/30 border text-center" data-testid="kpi-sortino">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Sortino Ratio</p>
                      <p className={`text-lg font-mono font-bold mt-0.5 ${
                        perf.sortinoRatio != null ? perf.sortinoRatio > 1.5 ? "text-emerald-700 font-semibold" : perf.sortinoRatio > 0.8 ? "text-amber-600" : "text-red-500" : ""
                      }`}>{perf.sortinoRatio != null ? fmtNum(perf.sortinoRatio) : "—"}</p>
                      <p className="text-[9px] text-muted-foreground">{perf.sortinoRatio != null ? perf.sortinoRatio > 1.5 ? "Excellent" : perf.sortinoRatio > 0.8 ? "Fair" : "Poor" : ""}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/30 border text-center" data-testid="kpi-volatility">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Volatility</p>
                      <p className={`text-lg font-mono font-bold mt-0.5 ${
                        perf.stdDeviation != null ? perf.stdDeviation < 12 ? "text-emerald-700 font-semibold" : perf.stdDeviation < 18 ? "text-amber-600" : "text-red-500" : ""
                      }`}>{perf.stdDeviation != null ? `${fmtNum(perf.stdDeviation)}%` : "—"}</p>
                      <p className="text-[9px] text-muted-foreground">{perf.stdDeviation != null ? perf.stdDeviation < 12 ? "Low" : perf.stdDeviation < 18 ? "Medium" : "High" : ""}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/30 border text-center" data-testid="kpi-drawdown">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Max Drawdown</p>
                      <p className={`text-lg font-mono font-bold mt-0.5 ${
                        perf.maxDrawdown != null ? Math.abs(perf.maxDrawdown) < 10 ? "text-emerald-700 font-semibold" : Math.abs(perf.maxDrawdown) < 20 ? "text-amber-600" : "text-red-500" : ""
                      }`}>{perf.maxDrawdown != null ? `${fmtNum(perf.maxDrawdown)}%` : "—"}</p>
                      <p className="text-[9px] text-muted-foreground">1Y peak-to-trough</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/30 border text-center" data-testid="kpi-alpha-3y">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Alpha (3Y)</p>
                      <p className={`text-lg font-mono font-bold mt-0.5 ${
                        alpha3y != null ? alpha3y > 0 ? "text-emerald-700 font-semibold" : "text-red-500" : ""
                      }`}>{alpha3y != null ? fmtPct(alpha3y, 1) : "—"}</p>
                      <p className="text-[9px] text-muted-foreground">vs Nifty 500 TRI</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/30 border text-center" data-testid="kpi-alpha-1y">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Alpha (1Y)</p>
                      <p className={`text-lg font-mono font-bold mt-0.5 ${
                        alpha1y != null ? alpha1y > 0 ? "text-emerald-700 font-semibold" : "text-red-500" : ""
                      }`}>{alpha1y != null ? fmtPct(alpha1y, 1) : "—"}</p>
                      <p className="text-[9px] text-muted-foreground">vs Nifty 500 TRI</p>
                    </div>
                  </div>
                )}

                {hasPerf && bm && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
                        <Target className="size-3.5" /> Benchmark Comparison — {bm.label}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="overflow-x-auto md:overflow-x-visible">
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 z-20 bg-card">
                            <tr className="border-b border-border/50">
                              <th className="text-left py-2 text-muted-foreground font-medium">Period</th>
                              <th className="text-right py-2 text-muted-foreground font-medium">Fund Return</th>
                              <th className="text-right py-2 text-muted-foreground font-medium">{bm.label}</th>
                              <th className="text-right py-2 text-muted-foreground font-medium">Alpha</th>
                              <th className="text-right py-2 text-muted-foreground font-medium">Verdict</th>
                            </tr>
                          </thead>
                          <tbody>
                            {[
                              { label: "6 Months", fund: perf.return6m, bench: bm.return6m },
                              { label: "1 Year", fund: perf.return1y, bench: bm.return1y },
                              { label: "3 Years", fund: perf.return3y, bench: bm.return3y },
                              { label: "5 Years", fund: perf.return5y, bench: bm.return5y },
                            ].map(row => {
                              const alpha = (row.fund != null && row.bench != null) ? row.fund - row.bench : null;
                              return (
                                <tr key={row.label} className="border-b border-border/30" data-testid={`benchmark-row-${row.label.replace(/\s/g, '-').toLowerCase()}`}>
                                  <td className="py-2 font-medium">{row.label}</td>
                                  <td className="text-right font-mono py-2">{row.fund != null ? fmtPct(row.fund) : "—"}</td>
                                  <td className="text-right font-mono py-2 text-muted-foreground">{row.bench != null ? fmtPct(row.bench) : "—"}</td>
                                  <td className={`text-right font-mono font-semibold py-2 ${alpha != null ? alpha >= 0 ? "text-emerald-700 font-semibold" : "text-red-500" : ""}`}>
                                    {alpha != null ? `${alpha >= 0 ? "+" : ""}${alpha.toFixed(2)}%` : "—"}
                                  </td>
                                  <td className="text-right py-2">
                                    {alpha != null && (
                                      <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${alpha >= 2 ? "border-emerald-500/40 text-emerald-700 font-semibold" : alpha >= 0 ? "border-blue-500/40 text-blue-600" : alpha >= -2 ? "border-amber-500/40 text-amber-600" : "border-red-500/40 text-red-500"}`}>
                                        {alpha >= 2 ? "Outperform" : alpha >= 0 ? "Inline" : alpha >= -2 ? "Lag" : "Underperform"}
                                      </Badge>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  <Card>
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-sm font-medium text-muted-foreground">Fund Details</CardTitle>
                        <Button size="sm" variant="ghost" onClick={() => setEditProfile(!editProfile)} data-testid="button-edit-profile">
                          {editProfile ? "Cancel" : "Edit"}
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent>
                      {editProfile ? (
                        <div className="space-y-3">
                          <div>
                            <label className="text-xs text-muted-foreground">Category</label>
                            <Input value={profileForm.category} onChange={(e) => setProfileForm({...profileForm, category: e.target.value})} placeholder="e.g., Equity - Large Cap" className="h-8 text-sm" data-testid="input-mf-category" />
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">Sub-Category</label>
                            <Input value={profileForm.subCategory} onChange={(e) => setProfileForm({...profileForm, subCategory: e.target.value})} placeholder="e.g., Flexi Cap Fund" className="h-8 text-sm" data-testid="input-mf-subcategory" />
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">Fund House / AMC</label>
                            <Input value={profileForm.fundHouse} onChange={(e) => setProfileForm({...profileForm, fundHouse: e.target.value})} className="h-8 text-sm" data-testid="input-mf-fund-house" />
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">Fund Manager</label>
                            <Input value={profileForm.fundManager} onChange={(e) => setProfileForm({...profileForm, fundManager: e.target.value})} placeholder="e.g., Rajeev Thakkar" className="h-8 text-sm" data-testid="input-mf-fund-manager" />
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">Benchmark Index</label>
                            <Input value={profileForm.benchmark} onChange={(e) => setProfileForm({...profileForm, benchmark: e.target.value})} placeholder="e.g., Nifty 500 TRI" className="h-8 text-sm" data-testid="input-mf-benchmark" />
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">Investment Style</label>
                            <Select value={profileForm.investmentStyle} onValueChange={(v) => setProfileForm({...profileForm, investmentStyle: v})}>
                              <SelectTrigger className="h-8 text-sm" data-testid="select-mf-style"><SelectValue placeholder="Select style..." /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Growth">Growth</SelectItem>
                                <SelectItem value="Value">Value</SelectItem>
                                <SelectItem value="Blend">Blend</SelectItem>
                                <SelectItem value="Quality">Quality</SelectItem>
                                <SelectItem value="Momentum">Momentum</SelectItem>
                                <SelectItem value="GARP">GARP</SelectItem>
                                <SelectItem value="Focused">Focused</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">AUM (₹ Crores)</label>
                            <Input value={profileForm.aum} onChange={(e) => setProfileForm({...profileForm, aum: e.target.value})} placeholder="e.g., 35000" className="h-8 text-sm" type="number" data-testid="input-mf-aum" />
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs text-muted-foreground">Expense Ratio (%)</label>
                              <Input value={profileForm.expenseRatio} onChange={(e) => setProfileForm({...profileForm, expenseRatio: e.target.value})} placeholder="0.50" className="h-8 text-sm" type="number" step="0.01" data-testid="input-mf-expense" />
                            </div>
                            <div>
                              <label className="text-xs text-muted-foreground">Exit Load</label>
                              <Input value={profileForm.exitLoad} onChange={(e) => setProfileForm({...profileForm, exitLoad: e.target.value})} placeholder="1% for <1yr" className="h-8 text-sm" data-testid="input-mf-exit-load" />
                            </div>
                          </div>
                          <Button size="sm" className="w-full" onClick={handleSaveProfile} disabled={saveProfileMut.isPending} data-testid="button-save-mf-profile">
                            {saveProfileMut.isPending ? "Saving..." : "Save Profile"}
                          </Button>
                        </div>
                      ) : (
                        <div>
                          <MetricRow label="Category" value={profileForm.category || "—"} />
                          <MetricRow label="Sub-Category" value={profileForm.subCategory || "—"} />
                          <MetricRow label="Fund House" value={profileForm.fundHouse || "—"} />
                          <MetricRow label="Fund Manager" value={profileForm.fundManager || "—"} />
                          <MetricRow label="Benchmark" value={profileForm.benchmark || "—"} />
                          <MetricRow label="Investment Style" value={profileForm.investmentStyle || "—"} />
                          <MetricRow label="AUM" value={profileForm.aum ? `₹${parseFloat(profileForm.aum).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr` : "—"} />
                          <MetricRow label="Expense Ratio" value={profileForm.expenseRatio ? `${profileForm.expenseRatio}%` : "—"} />
                          <MetricRow label="Exit Load" value={profileForm.exitLoad || "—"} />
                          {(!profileForm.fundManager || !profileForm.aum || !profileForm.expenseRatio) && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="w-full mt-2 text-xs"
                              disabled={autoPopulateMut.isPending}
                              onClick={() => {
                                autoPopulateRef.current = null;
                                autoPopulateMut.mutate();
                              }}
                              data-testid="button-refresh-fund-details"
                            >
                              {autoPopulateMut.isPending ? "Fetching..." : "Fetch Fund Details"}
                            </Button>
                          )}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  <div className="space-y-4">
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">Category Ranking & Outlook</CardTitle>
                      </CardHeader>
                      <CardContent>
                        {editProfile ? (
                          <div className="space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="text-xs text-muted-foreground">Category Rank</label>
                                <Input value={profileForm.categoryRank} onChange={(e) => setProfileForm({...profileForm, categoryRank: e.target.value})} placeholder="e.g., 3" className="h-8 text-sm" type="number" data-testid="input-mf-rank" />
                              </div>
                              <div>
                                <label className="text-xs text-muted-foreground">Total in Category</label>
                                <Input value={profileForm.categoryTotal} onChange={(e) => setProfileForm({...profileForm, categoryTotal: e.target.value})} placeholder="e.g., 35" className="h-8 text-sm" type="number" data-testid="input-mf-total" />
                              </div>
                            </div>
                            <div>
                              <label className="text-xs text-muted-foreground">Category Outlook</label>
                              <Textarea value={profileForm.categoryOutlook} onChange={(e) => setProfileForm({...profileForm, categoryOutlook: e.target.value})} placeholder="Your view on this fund category's future prospects..." rows={3} data-testid="textarea-mf-outlook" />
                            </div>
                            <div>
                              <label className="text-xs text-muted-foreground">Future Prospects / Why This Fund</label>
                              <Textarea value={profileForm.prospectNotes} onChange={(e) => setProfileForm({...profileForm, prospectNotes: e.target.value})} placeholder="Why this fund over alternatives? What's its edge?" rows={3} data-testid="textarea-mf-prospects" />
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {profileForm.categoryRank ? (
                              <div className="p-3 rounded-lg bg-muted/30 border">
                                <div className="flex items-baseline gap-1 mb-2">
                                  <span className="text-2xl font-bold font-mono">#{profileForm.categoryRank}</span>
                                  {profileForm.categoryTotal && (
                                    <>
                                      <span className="text-sm text-muted-foreground">/ {profileForm.categoryTotal}</span>
                                      <span className="text-xs text-muted-foreground ml-2">
                                        (Top {((parseInt(profileForm.categoryRank) / parseInt(profileForm.categoryTotal)) * 100).toFixed(0)}%)
                                      </span>
                                    </>
                                  )}
                                  <span className="text-xs text-muted-foreground ml-1">in category (1Y)</span>
                                </div>
                                {profileForm.categoryTotal && (
                                  <div className="h-2 bg-muted rounded-full overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-amber-500"
                                      style={{ width: `${((parseInt(profileForm.categoryTotal) - parseInt(profileForm.categoryRank) + 1) / parseInt(profileForm.categoryTotal)) * 100}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            ) : (
                              <p className="text-xs text-muted-foreground">No category ranking data. Click Edit to add.</p>
                            )}
                            {profileForm.categoryOutlook && (
                              <div>
                                <p className="text-xs font-medium text-muted-foreground mb-1">Category Outlook</p>
                                {profileForm.categoryOutlook.split("\n").map((line, i) => {
                                  if (line.startsWith("1Y Rank:") || line.startsWith("Strengths:") || line.startsWith("Watchouts:")) {
                                    const label = line.split(":")[0] + ":";
                                    const rest = line.substring(label.length).trim();
                                    return (
                                      <div key={i} className="mb-1.5">
                                        <span className={`text-xs font-semibold ${line.startsWith("Strengths") ? "text-emerald-700 font-semibold" : line.startsWith("Watchouts") ? "text-amber-600" : "text-blue-600"}`}>{label}</span>
                                        <span className="text-sm ml-1">{rest}</span>
                                      </div>
                                    );
                                  }
                                  return <p key={i} className="text-sm">{line}</p>;
                                })}
                              </div>
                            )}
                            {profileForm.prospectNotes && (
                              <div>
                                <p className="text-xs font-medium text-muted-foreground mb-1">Future Prospects</p>
                                <p className="text-sm whitespace-pre-wrap">{profileForm.prospectNotes}</p>
                              </div>
                            )}
                          </div>
                        )}
                      </CardContent>
                    </Card>

                    {topRankedFunds && topRankedFunds.length > 0 && (
                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                            <Trophy className="size-4" />
                            Top 25 Equity Funds — Market Wide (by 1Y Return)
                          </CardTitle>
                          <p className="text-[10px] text-muted-foreground mt-1">Across all equity categories, sourced from market data. Cached for 6 hours.</p>
                        </CardHeader>
                        <CardContent>
                          <div className="max-h-[500px] overflow-y-auto">
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead className="w-10 text-xs">#</TableHead>
                                  <TableHead className="text-xs">Fund Name</TableHead>
                                  <TableHead className="text-xs">Category</TableHead>
                                  <TableHead className="text-xs text-right">Cat. Rank</TableHead>
                                  <TableHead className="text-xs text-right">1Y</TableHead>
                                  <TableHead className="text-xs text-right">3Y</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {topRankedFunds.map((fund: any, idx: number) => (
                                  <TableRow
                                    key={fund.searchId || idx}
                                    className="hover:bg-muted/50"
                                    data-testid={`row-top-fund-${idx}`}
                                  >
                                    <TableCell className="text-xs text-muted-foreground font-mono">{idx + 1}</TableCell>
                                    <TableCell className="text-xs">
                                      <div>{fund.name.length > 45 ? fund.name.substring(0, 45) + "..." : fund.name}</div>
                                      <div className="text-[10px] text-muted-foreground">{fund.fundHouse}</div>
                                    </TableCell>
                                    <TableCell className="text-xs text-muted-foreground">{fund.subCategory || fund.category || "—"}</TableCell>
                                    <TableCell className="text-xs text-right font-mono">{fund.categoryRank1y != null ? `#${fund.categoryRank1y}` : "—"}</TableCell>
                                    <TableCell className={`text-xs text-right font-mono font-medium ${(fund.return1y || 0) > 0 ? "text-emerald-700 font-semibold" : (fund.return1y || 0) < 0 ? "text-red-600" : ""}`}>
                                      {fund.return1y != null ? `${fund.return1y >= 0 ? "+" : ""}${Number(fund.return1y).toFixed(2)}%` : "—"}
                                    </TableCell>
                                    <TableCell className={`text-xs text-right font-mono ${(fund.return3y || 0) > 0 ? "text-emerald-700 font-semibold" : (fund.return3y || 0) < 0 ? "text-red-600" : ""}`}>
                                      {fund.return3y != null ? `${fund.return3y >= 0 ? "+" : ""}${Number(fund.return3y).toFixed(2)}%` : "—"}
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        </CardContent>
                      </Card>
                    )}
                  </div>
                </div>

                {/* Fund Manager History */}
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                        <UserCheck className="size-4" />
                        Fund Manager History
                      </CardTitle>
                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => setShowAddManagerForm(true)} data-testid="button-add-manager-entry">
                        <PlusCircle className="size-3" /> Add Entry
                      </Button>
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5">Track manager continuity and tenure. Auto-populated from Groww when available.</p>
                  </CardHeader>
                  <CardContent>
                    {managerHistory.length === 0 ? (
                      <p className="text-xs text-muted-foreground py-2">No manager history recorded yet. Click "Fetch Fund Details" in the Fund Details card or add entries manually.</p>
                    ) : (
                      <div className="space-y-2">
                        {managerHistory.map((entry: any) => {
                          let tenure = "";
                          if (entry.startDate) {
                            const start = new Date(entry.startDate);
                            const end = entry.endDate ? new Date(entry.endDate) : new Date();
                            const months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
                            const yrs = Math.floor(months / 12);
                            const mos = months % 12;
                            tenure = yrs > 0 ? `${yrs}y${mos > 0 ? ` ${mos}m` : ""}` : `${mos}m`;
                          }
                          return (
                            <div key={entry.id} className={`flex items-start gap-3 p-2.5 rounded-md border ${entry.isCurrent ? "border-emerald-200 bg-emerald-50/30 dark:border-emerald-800 dark:bg-emerald-950/20" : "border-border bg-muted/20"}`} data-testid={`manager-entry-${entry.id}`}>
                              <div className="mt-0.5">
                                {entry.isCurrent ? <UserCheck className="size-4 text-emerald-600" /> : <Clock className="size-4 text-muted-foreground" />}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-medium">{entry.managerName}</span>
                                  {entry.isCurrent && <Badge className="text-[10px] h-4 bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900 dark:text-emerald-300">Current</Badge>}
                                  {entry.source === "groww" && <Badge variant="outline" className="text-[10px] h-4">Groww</Badge>}
                                </div>
                                <div className="flex items-center gap-3 mt-0.5 flex-wrap">
                                  {entry.startDate && (
                                    <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                                      <Calendar className="size-3" />
                                      {entry.startDate}{entry.endDate ? ` → ${entry.endDate}` : " → present"}
                                    </span>
                                  )}
                                  {tenure && (
                                    <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                                      <Clock className="size-3" /> {tenure}
                                    </span>
                                  )}
                                </div>
                                {entry.notes && <p className="text-[11px] text-muted-foreground mt-0.5 italic">{entry.notes}</p>}
                              </div>
                              <DeleteActionMenu
                                itemLabel="manager entry"
                                onDelete={() => deleteManagerMut.mutate(entry.id)}
                                triggerTestId={`button-delete-manager-${entry.id}`}
                                className="h-6 w-6 shrink-0"
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Add Manager Entry Dialog */}
                <Dialog open={showAddManagerForm} onOpenChange={setShowAddManagerForm}>
                  <DialogContent className="max-w-sm">
                    <DialogHeader>
                      <DialogTitle className="text-sm">Add Manager History Entry</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3">
                      <div>
                        <label className="text-xs text-muted-foreground">Manager Name *</label>
                        <Input value={newManagerForm.managerName} onChange={e => setNewManagerForm({ ...newManagerForm, managerName: e.target.value })} placeholder="e.g. Neelesh Surana" className="h-8 text-sm mt-1" data-testid="input-manager-name" />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-xs text-muted-foreground">Start Date</label>
                          <Input type="date" value={newManagerForm.startDate} onChange={e => setNewManagerForm({ ...newManagerForm, startDate: e.target.value })} className="h-8 text-sm mt-1" data-testid="input-manager-start" />
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground">End Date</label>
                          <Input type="date" value={newManagerForm.endDate} onChange={e => setNewManagerForm({ ...newManagerForm, endDate: e.target.value })} className="h-8 text-sm mt-1" data-testid="input-manager-end" placeholder="Leave blank if current" />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <input type="checkbox" id="isCurrent" checked={newManagerForm.isCurrent} onChange={e => setNewManagerForm({ ...newManagerForm, isCurrent: e.target.checked, endDate: e.target.checked ? "" : newManagerForm.endDate })} className="size-3.5" data-testid="checkbox-manager-current" />
                        <label htmlFor="isCurrent" className="text-xs cursor-pointer">Currently managing this fund</label>
                      </div>
                      <div>
                        <label className="text-xs text-muted-foreground">Notes (optional)</label>
                        <Input value={newManagerForm.notes} onChange={e => setNewManagerForm({ ...newManagerForm, notes: e.target.value })} placeholder="e.g. Left to join another AMC" className="h-8 text-sm mt-1" data-testid="input-manager-notes" />
                      </div>
                    </div>
                    <DialogFooter className="gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setShowAddManagerForm(false)}>Cancel</Button>
                      <Button size="sm" disabled={!newManagerForm.managerName.trim() || addManagerMut.isPending} onClick={() => addManagerMut.mutate(newManagerForm)} data-testid="button-save-manager-entry">
                        {addManagerMut.isPending ? "Saving..." : "Save"}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </>
            );
          })()}
        </TabsContent>

        <TabsContent value="holdings" className="mt-4 space-y-4">
          <HoldingsTab companyId={company.id} />
        </TabsContent>

        <TabsContent value="compare" className="mt-4 space-y-4" onFocus={fetchPeerSuggestions} onMouseEnter={fetchPeerSuggestions}>
          {peerSuggestionsLoading && (
            <Card>
              <CardContent className="py-8">
                <div className="flex items-center justify-center gap-2 text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  <span className="text-sm">Auto-selecting top peer funds in the same category...</span>
                </div>
              </CardContent>
            </Card>
          )}

          {compareLoading && (
            <div className="flex items-center justify-center py-8 gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span className="text-sm">Loading comparison data...</span>
            </div>
          )}

          {!compareLoading && compareData.length > 0 && (
            <>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Fund Details — {company.name.substring(0, 40)}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div>
                      <p className="text-[10px] text-muted-foreground mb-0.5">Fund Manager</p>
                      <p className="text-xs font-medium">{mfData?.fundManager || <span className="text-muted-foreground italic">Not set</span>}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground mb-0.5">AUM</p>
                      <p className="text-xs font-medium">{mfData?.aum ? `₹${mfData.aum.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr` : <span className="text-muted-foreground italic">Not set</span>}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground mb-0.5">Expense Ratio</p>
                      <p className="text-xs font-medium">{mfData?.expenseRatio ? `${mfData.expenseRatio}%` : <span className="text-muted-foreground italic">Not set</span>}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground mb-0.5">Exit Load</p>
                      <p className="text-xs font-medium">{mfData?.exitLoad || <span className="text-muted-foreground italic">Not set</span>}</p>
                    </div>
                  </div>
                  {(!mfData?.fundManager || !mfData?.aum || !mfData?.expenseRatio || !mfData?.exitLoad) && (
                    <p className="text-[10px] text-muted-foreground mt-2 flex items-center gap-1">
                      <Info className="size-2.5" /> {autoPopulateMut.isPending ? "Fetching fund details..." : "Some details may auto-populate shortly, or edit on the Profile tab."}
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Returns & Risk Comparison</CardTitle>
                  <CardDescription className="text-[11px] flex items-center gap-1">
                    <Info className="size-3 shrink-0" />
                    Well-known funds in the same SEBI category ({mfData?.category || perf?.category || "—"}), ranked by 3Y CAGR (best first).
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto md:overflow-x-visible">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-xs min-w-[180px]">Scheme</TableHead>
                          <TableHead className="text-xs text-right">NAV</TableHead>
                          <TableHead className="text-xs text-right">6M</TableHead>
                          <TableHead className="text-xs text-right">1Y</TableHead>
                          <TableHead className="text-xs text-right">3Y CAGR</TableHead>
                          <TableHead className="text-xs text-right">5Y CAGR</TableHead>
                          <TableHead className="text-xs text-right">Sharpe</TableHead>
                          <TableHead className="text-xs text-right">Sortino</TableHead>
                          <TableHead className="text-xs text-right">Volatility</TableHead>
                          <TableHead className="text-xs text-right">Max DD</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {hasPerf && (
                          <TableRow className="bg-primary/5 font-medium">
                            <TableCell className="text-xs">
                              <div className="flex items-center gap-1.5">
                                <Trophy className="size-3 text-amber-500" />
                                <span className="font-semibold">{company.name.substring(0, 35)}</span>
                                <Badge variant="outline" className="text-[9px] px-1 py-0">Current</Badge>
                              </div>
                            </TableCell>
                            <TableCell className="text-xs text-right font-mono">₹{perf.navLatest?.toFixed(2)}</TableCell>
                            <CompareCell value={perf.return6m} allValues={[perf.return6m, ...compareData.map((d: any) => d.return6m)]} tooYoung={!isOldEnoughFor(perf.inceptionDate, 0.5)} />
                            <CompareCell value={perf.return1y} allValues={[perf.return1y, ...compareData.map((d: any) => d.return1y)]} tooYoung={!isOldEnoughFor(perf.inceptionDate, 1)} />
                            <CompareCell value={perf.return3y} allValues={[perf.return3y, ...compareData.map((d: any) => d.return3y)]} tooYoung={!isOldEnoughFor(perf.inceptionDate, 3)} />
                            <CompareCell value={perf.return5y} allValues={[perf.return5y, ...compareData.map((d: any) => d.return5y)]} tooYoung={!isOldEnoughFor(perf.inceptionDate, 5)} />
                            <CompareCell value={perf.sharpeRatio} allValues={[perf.sharpeRatio, ...compareData.map((d: any) => d.sharpeRatio)]} isSharpe />
                            <CompareCell value={perf.sortinoRatio} allValues={[perf.sortinoRatio, ...compareData.map((d: any) => d.sortinoRatio)]} isSharpe />
                            <TableCell className="text-xs text-right font-mono">{perf.stdDeviation != null ? `${fmtNum(perf.stdDeviation)}%` : "—"}</TableCell>
                            <TableCell className={`text-xs text-right font-mono ${perf.maxDrawdown != null ? Math.abs(perf.maxDrawdown) < 10 ? "text-emerald-700 font-semibold" : "text-red-500" : ""}`}>
                              {perf.maxDrawdown != null ? `${fmtNum(perf.maxDrawdown)}%` : "—"}
                            </TableCell>
                          </TableRow>
                        )}
                        {compareData.map((d: any) => (
                          <React.Fragment key={d.schemeCode}>
                            <TableRow
                              className="cursor-pointer hover:bg-muted/50 transition-colors"
                              onClick={() => setExpandedPeer(expandedPeer === d.schemeCode ? null : d.schemeCode)}
                              data-testid={`row-peer-fund-${d.schemeCode}`}
                            >
                              <TableCell className="text-xs">
                                <div className="flex items-center gap-1">
                                  <ChevronRight className={`size-3 shrink-0 transition-transform ${expandedPeer === d.schemeCode ? "rotate-90" : ""}`} />
                                  <div>
                                    <p className="font-medium">{d.schemeName?.substring(0, 40)}</p>
                                    <p className="text-[10px] text-muted-foreground">{d.fundHouse}</p>
                                  </div>
                                </div>
                              </TableCell>
                              <TableCell className="text-xs text-right font-mono">₹{d.navLatest?.toFixed(2)}</TableCell>
                              <CompareCell value={d.return6m} allValues={[perf?.return6m, ...compareData.map((c: any) => c.return6m)]} tooYoung={!isOldEnoughFor(d.inceptionDate, 0.5)} />
                              <CompareCell value={d.return1y} allValues={[perf?.return1y, ...compareData.map((c: any) => c.return1y)]} tooYoung={!isOldEnoughFor(d.inceptionDate, 1)} />
                              <CompareCell value={d.return3y} allValues={[perf?.return3y, ...compareData.map((c: any) => c.return3y)]} tooYoung={!isOldEnoughFor(d.inceptionDate, 3)} />
                              <CompareCell value={d.return5y} allValues={[perf?.return5y, ...compareData.map((c: any) => c.return5y)]} tooYoung={!isOldEnoughFor(d.inceptionDate, 5)} />
                              <CompareCell value={d.sharpeRatio} allValues={[perf?.sharpeRatio, ...compareData.map((c: any) => c.sharpeRatio)]} isSharpe />
                              <CompareCell value={d.sortinoRatio} allValues={[perf?.sortinoRatio, ...compareData.map((c: any) => c.sortinoRatio)]} isSharpe />
                              <TableCell className="text-xs text-right font-mono">{d.stdDeviation != null ? `${fmtNum(d.stdDeviation)}%` : "—"}</TableCell>
                              <TableCell className={`text-xs text-right font-mono ${d.maxDrawdown != null ? Math.abs(d.maxDrawdown) < 10 ? "text-emerald-700 font-semibold" : "text-red-500" : ""}`}>
                                {d.maxDrawdown != null ? `${fmtNum(d.maxDrawdown)}%` : "—"}
                              </TableCell>
                            </TableRow>
                            {expandedPeer === d.schemeCode && (
                              <TableRow className="bg-muted/20">
                                <TableCell colSpan={10} className="py-3 px-4">
                                  <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                                    <div>
                                      <p className="text-[10px] text-muted-foreground mb-0.5">AUM</p>
                                      <p className="text-xs font-medium font-mono">{d.aum ? `₹${d.aum.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr` : "—"}</p>
                                    </div>
                                    <div>
                                      <p className="text-[10px] text-muted-foreground mb-0.5">Launch Date</p>
                                      <p className="text-xs font-medium">{d.launchDate || "—"}</p>
                                    </div>
                                    <div>
                                      <p className="text-[10px] text-muted-foreground mb-0.5">Expense Ratio</p>
                                      <p className="text-xs font-medium font-mono">{d.expenseRatio != null ? `${d.expenseRatio}%` : "—"}</p>
                                    </div>
                                    <div>
                                      <p className="text-[10px] text-muted-foreground mb-0.5">Fund Manager</p>
                                      <p className="text-xs font-medium">{d.fundManager || "—"}</p>
                                    </div>
                                    <div>
                                      <p className="text-[10px] text-muted-foreground mb-0.5">Exit Load</p>
                                      <p className="text-xs font-medium">{d.exitLoad || "—"}</p>
                                    </div>
                                    <div>
                                      <p className="text-[10px] text-muted-foreground mb-0.5">Benchmark</p>
                                      <p className="text-xs font-medium">{d.benchmark || "—"}</p>
                                    </div>
                                  </div>
                                </TableCell>
                              </TableRow>
                            )}
                          </React.Fragment>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>

              {(() => {
                const allFunds = [
                  ...(hasPerf ? [{ name: company.name.substring(0, 25), return3y: perf.return3y, stdDev: perf.stdDeviation, sharpe: perf.sharpeRatio, isCurrent: true }] : []),
                  ...compareData.map((d: any) => ({ name: d.schemeName?.split(" - ")[0]?.substring(0, 25) || d.schemeCode, return3y: d.return3y, stdDev: d.stdDeviation, sharpe: d.sharpeRatio, isCurrent: false }))
                ].filter(f => f.return3y != null && f.stdDev != null);

                if (allFunds.length < 2) return null;

                const minRisk = Math.min(...allFunds.map(f => f.stdDev!));
                const maxRisk = Math.max(...allFunds.map(f => f.stdDev!));
                const minReturn = Math.min(...allFunds.map(f => f.return3y!));
                const maxReturn = Math.max(...allFunds.map(f => f.return3y!));
                const riskRange = maxRisk - minRisk || 1;
                const returnRange = maxReturn - minReturn || 1;
                const padding = 0.15;

                return (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
                        <Activity className="size-3.5" /> Risk vs Return Map
                      </CardTitle>
                      <CardDescription className="text-[11px]">Ideal position: top-left (high returns, low risk). Your fund is highlighted in blue.</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="relative w-full h-[320px] border rounded-lg bg-gradient-to-br from-emerald-500/5 via-transparent to-red-500/5 overflow-hidden" data-testid="risk-return-scatter">
                        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] text-muted-foreground">Risk (Volatility) →</div>
                        <div className="absolute left-2 top-1/2 -translate-y-1/2 -rotate-90 text-[10px] text-muted-foreground whitespace-nowrap">← Returns (3Y CAGR)</div>

                        {allFunds.map((f, i) => {
                          const x = padding + ((f.stdDev! - minRisk) / riskRange) * (1 - 2 * padding);
                          const y = 1 - (padding + ((f.return3y! - minReturn) / returnRange) * (1 - 2 * padding));
                          const labelAbove = y > 0.3;
                          return (
                            <div
                              key={i}
                              className="absolute"
                              style={{ left: `${x * 100}%`, top: `${y * 100}%`, transform: 'translate(-50%, -50%)' }}
                            >
                              <div className={`rounded-full border-2 ${
                                f.isCurrent
                                  ? "size-5 bg-primary border-primary shadow-lg shadow-primary/30"
                                  : "size-3.5 bg-muted-foreground/60 border-muted-foreground/40"
                              }`} />
                              <div className={`absolute left-1/2 -translate-x-1/2 pointer-events-none z-10 whitespace-nowrap ${labelAbove ? "bottom-7" : "top-5"}`}>
                                <p className={`text-[9px] font-semibold text-center ${f.isCurrent ? "text-primary" : "text-muted-foreground"}`}>
                                  {f.name}
                                </p>
                                <p className="text-[8px] text-muted-foreground/70 text-center">{fmtPct(f.return3y)}</p>
                              </div>
                            </div>
                          );
                        })}

                        <div className="absolute top-2 left-8 text-[9px] text-emerald-700/60 font-medium">High Return / Low Risk</div>
                        <div className="absolute bottom-6 right-4 text-[9px] text-red-500/60 font-medium">Low Return / High Risk</div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })()}

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <Target className="size-3.5" /> Stay or Switch Recommendation
                  </CardTitle>
                  <CardDescription className="text-[11px]">Multi-factor analysis considering returns, risk, consistency, and downside protection.</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {compareData.map((d: any) => {
                      const curr = { r1y: perf?.return1y, r3y: perf?.return3y, r5y: perf?.return5y, sharpe: perf?.sharpeRatio, sortino: perf?.sortinoRatio, vol: perf?.stdDeviation, dd: perf?.maxDrawdown };
                      const peer = { r1y: d.return1y, r3y: d.return3y, r5y: d.return5y, sharpe: d.sharpeRatio, sortino: d.sortinoRatio, vol: d.stdDeviation, dd: d.maxDrawdown };

                      let score = 0;
                      let factors: string[] = [];
                      let factorCount = 0;

                      if (curr.r3y != null && peer.r3y != null) {
                        const diff = curr.r3y - peer.r3y;
                        score += diff > 3 ? 2 : diff > 1 ? 1 : diff > -1 ? 0 : diff > -3 ? -1 : -2;
                        factors.push(`3Y CAGR: ${diff > 0 ? "Current leads" : diff < 0 ? "Alternative leads" : "Even"} (${diff > 0 ? "+" : ""}${diff.toFixed(2)} pp)`);
                        factorCount++;
                      }
                      if (curr.r5y != null && peer.r5y != null) {
                        const diff = curr.r5y - peer.r5y;
                        score += diff > 2 ? 1 : diff < -2 ? -1 : 0;
                        factors.push(`5Y CAGR: ${diff > 0 ? "Current leads" : diff < 0 ? "Alternative leads" : "Even"} (${diff > 0 ? "+" : ""}${diff.toFixed(2)} pp)`);
                        factorCount++;
                      }
                      if (curr.sharpe != null && peer.sharpe != null) {
                        const diff = curr.sharpe - peer.sharpe;
                        score += diff > 0.3 ? 1.5 : diff > 0.1 ? 0.5 : diff > -0.1 ? 0 : diff > -0.3 ? -0.5 : -1.5;
                        factors.push(`Sharpe: ${diff > 0.1 ? "Current better" : diff < -0.1 ? "Alternative better" : "Similar"} (${curr.sharpe.toFixed(2)} vs ${peer.sharpe.toFixed(2)})`);
                        factorCount++;
                      }
                      if (curr.dd != null && peer.dd != null) {
                        const currDD = Math.abs(curr.dd);
                        const peerDD = Math.abs(peer.dd);
                        const diff = peerDD - currDD;
                        score += diff > 3 ? 1 : diff < -3 ? -1 : 0;
                        factors.push(`Drawdown: ${diff > 0 ? "Current safer" : diff < 0 ? "Alternative safer" : "Similar"} (${curr.dd.toFixed(2)}% vs ${peer.dd.toFixed(2)}%)`);
                        factorCount++;
                      }
                      if (curr.vol != null && peer.vol != null) {
                        const diff = peer.vol - curr.vol;
                        score += diff > 2 ? 0.5 : diff < -2 ? -0.5 : 0;
                        factorCount++;
                      }
                      if (curr.r1y != null && peer.r1y != null) {
                        const diff = curr.r1y - peer.r1y;
                        score += diff > 3 ? 0.5 : diff < -3 ? -0.5 : 0;
                        factorCount++;
                      }

                      let verdict: "stay" | "consider_switch" | "neutral" = "neutral";
                      let summary = "";
                      if (factorCount === 0) {
                        summary = "Insufficient data for comparison.";
                      } else if (score >= 2) {
                        verdict = "stay";
                        summary = "Current fund is clearly better across multiple factors.";
                      } else if (score >= 0.5) {
                        verdict = "stay";
                        summary = "Current fund has an edge. No compelling reason to switch.";
                      } else if (score <= -2) {
                        verdict = "consider_switch";
                        summary = "Alternative fund is significantly better across multiple factors.";
                      } else if (score <= -0.5) {
                        verdict = "consider_switch";
                        summary = "Alternative fund shows better characteristics. Worth evaluating.";
                      } else {
                        summary = "Performance is comparable. Consider qualitative factors like fund manager, AMC reputation, and portfolio overlap.";
                      }

                      return (
                        <div key={d.schemeCode} className={`p-4 rounded-lg border ${
                          verdict === "stay" ? "border-emerald-500/30 bg-emerald-500/5" :
                          verdict === "consider_switch" ? "border-amber-500/30 bg-amber-500/5" :
                          "border-border bg-muted/20"
                        }`} data-testid={`compare-verdict-${d.schemeCode}`}>
                          <div className="flex items-start justify-between gap-3 mb-3">
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-1">
                                {verdict === "stay" ? (
                                  <Badge className="bg-emerald-500/10 text-emerald-700 border-emerald-500/30 text-[10px]">
                                    <ShieldCheck className="size-2.5 mr-0.5" /> Stay
                                  </Badge>
                                ) : verdict === "consider_switch" ? (
                                  <Badge className="bg-amber-500/10 text-amber-700 border-amber-500/30 text-[10px]">
                                    <AlertTriangle className="size-2.5 mr-0.5" /> Consider Switch
                                  </Badge>
                                ) : (
                                  <Badge variant="secondary" className="text-[10px]">
                                    <Minus className="size-2.5 mr-0.5" /> Neutral
                                  </Badge>
                                )}
                                <span className="text-xs font-medium">vs {d.schemeName?.split(" - ")[0]?.substring(0, 35)}</span>
                              </div>
                              <p className="text-xs text-muted-foreground">{summary}</p>
                            </div>
                            <div className="text-right shrink-0 space-y-1">
                              {peer.r3y != null && (
                                <div>
                                  <p className="text-[10px] text-muted-foreground">3Y CAGR</p>
                                  <p className="text-sm font-mono font-semibold">{fmtPct(peer.r3y)}</p>
                                </div>
                              )}
                              {peer.sharpe != null && (
                                <div>
                                  <p className="text-[10px] text-muted-foreground">Sharpe</p>
                                  <p className="text-sm font-mono font-semibold">{fmtNum(peer.sharpe)}</p>
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-2 border-t border-border/30">
                            {factors.slice(0, 4).map((f, i) => (
                              <div key={i} className="text-[10px] text-muted-foreground">
                                <span className={f.includes("Current") ? "text-emerald-700 font-semibold" : f.includes("Alternative") ? "text-amber-600" : ""}>{f}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            </>
          )}

          {!compareLoading && !peerSuggestionsLoading && compareData.length === 0 && peerSuggestions.length === 0 && (
            <Card>
              <CardContent className="py-12 text-center space-y-2">
                {!peerSuggestionsFetched || mfDataLoading || perfLoading ? (
                  <>
                    <Loader2 className="size-8 mx-auto text-muted-foreground/40 animate-spin" />
                    <p className="text-sm text-muted-foreground">Loading peer fund data...</p>
                    <p className="text-xs text-muted-foreground">Fetching category information and identifying peer funds.</p>
                  </>
                ) : !schemeCode ? (
                  <>
                    <AlertTriangle className="size-8 mx-auto text-amber-500/60" />
                    <p className="text-sm text-muted-foreground">This fund needs to be linked to an AMFI scheme first.</p>
                    <p className="text-xs text-muted-foreground">Go to the <strong>Performance</strong> tab and click "Search & Link AMFI Scheme" to enable peer comparison.</p>
                  </>
                ) : (
                  <>
                    <GitCompare className="size-8 mx-auto text-muted-foreground/40" />
                    <p className="text-sm text-muted-foreground">No peer funds found in this category. This fund may not have a linked SEBI category yet.</p>
                    <p className="text-xs text-muted-foreground">Update the category in the Profile tab to enable peer comparison.</p>
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="risk" className="mt-4 space-y-4">
          {!hasPerf ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground text-sm">
                Link an AMFI scheme to see risk metrics calculated from NAV history.
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Volatility</CardTitle>
                </CardHeader>
                <CardContent>
                  <MetricRow label="Std. Deviation (annualized)" value={perf.stdDeviation != null ? `${fmtNum(perf.stdDeviation)}%` : "—"} hint="lower is smoother" />
                  <MetricRow label="Max Drawdown (1Y)" value={perf.maxDrawdown != null ? `${fmtNum(perf.maxDrawdown)}%` : "—"} hint="worst peak-to-trough" />
                  <div className="mt-4 p-3 rounded-lg bg-muted/30 border">
                    <p className="text-xs font-medium mb-1">Interpretation</p>
                    {perf.stdDeviation != null && (
                      <p className="text-[11px] text-muted-foreground">
                        {perf.stdDeviation < 10 ? "Low volatility — suitable for conservative investors."
                          : perf.stdDeviation < 18 ? "Moderate volatility — typical for diversified equity funds."
                          : perf.stdDeviation < 25 ? "High volatility — expect larger NAV swings."
                          : "Very high volatility — aggressive risk profile."}
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Risk-Adjusted Returns</CardTitle>
                </CardHeader>
                <CardContent>
                  <MetricRow label="Sharpe Ratio" value={fmtNum(perf.sharpeRatio)} hint="higher is better" />
                  <MetricRow label="Beta" value={mfData?.beta != null ? fmtNum(mfData.beta) : "—"} hint="vs benchmark" />
                  <MetricRow label="Alpha" value={mfData?.alpha != null ? `${fmtNum(mfData.alpha)}%` : "—"} hint="excess returns" />
                  <div className="mt-4 p-3 rounded-lg bg-muted/30 border">
                    <p className="text-xs font-medium mb-1">Sharpe Ratio Guide</p>
                    <p className="text-[11px] text-muted-foreground">
                      {perf.sharpeRatio != null && perf.sharpeRatio > 1.5 ? "Excellent risk-adjusted returns."
                        : perf.sharpeRatio != null && perf.sharpeRatio > 1 ? "Good risk-adjusted returns."
                        : perf.sharpeRatio != null && perf.sharpeRatio > 0.5 ? "Acceptable but room for improvement."
                        : perf.sharpeRatio != null ? "Poor risk-adjusted returns."
                        : "Link a scheme to calculate."}
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Performance Consistency</CardTitle>
                </CardHeader>
                <CardContent>
                  {perf.return1y != null && perf.return3y != null ? (
                    <div className="space-y-3">
                      <div className="p-3 rounded-lg border bg-muted/20">
                        <p className="text-xs text-muted-foreground">1Y vs 3Y CAGR Spread</p>
                        <p className={`text-lg font-mono font-semibold ${Math.abs((perf.return1y || 0) - (perf.return3y || 0)) < 5 ? "text-emerald-700 font-semibold" : "text-amber-600"}`}>
                          {fmtNum(Math.abs((perf.return1y || 0) - (perf.return3y || 0)))} pp
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {Math.abs((perf.return1y || 0) - (perf.return3y || 0)) < 5
                            ? "Consistent performance across timeframes."
                            : "Divergence between short and long-term returns."}
                        </p>
                      </div>
                      {perf.return5y != null && (
                        <div className="p-3 rounded-lg border bg-muted/20">
                          <p className="text-xs text-muted-foreground">5Y CAGR Trajectory</p>
                          <p className={`text-lg font-mono font-semibold ${(perf.return3y || 0) > (perf.return5y || 0) ? "text-emerald-700 font-semibold" : "text-amber-600"}`}>
                            {(perf.return3y || 0) > (perf.return5y || 0) ? "Improving" : "Declining"}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            3Y CAGR ({fmtPct(perf.return3y)}) vs 5Y CAGR ({fmtPct(perf.return5y)})
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground text-center py-4">Need at least 3 years of data for consistency analysis.</p>
                  )}
                </CardContent>
              </Card>
            </div>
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
                    Fund News
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    News and updates about {company.name.replace(/\b(Ltd\.?|Limited)\b/gi, "").replace(/-\s*(Direct|Regular)\s*Plan.*$/i, "").trim()}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {(newsData?.company || []).length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-4">No fund-specific news found.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {(newsData?.company || []).map((n: any, i: number) => (
                        <a
                          key={i}
                          href={n.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-start gap-2.5 p-2.5 rounded-lg border border-border hover:bg-muted/50 transition-colors"
                          data-testid={`link-mf-fund-news-${i}`}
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
                    Research & Analysis
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    Expert analysis, fund reviews and market insights
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {(newsData?.research || []).length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-4">No research articles found.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {(newsData?.research || []).map((n: any, i: number) => (
                        <a
                          key={i}
                          href={n.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-start gap-2.5 p-2.5 rounded-lg border border-border hover:bg-muted/50 transition-colors"
                          data-testid={`link-mf-research-news-${i}`}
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

        <TabsContent value="notes" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Investment Thesis & Notes</CardTitle>
              <CardDescription>Why hold this fund? What's the conviction?</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label className="text-sm font-medium mb-1.5 block">Main Thesis</label>
                <Textarea value={thesis} onChange={(e) => setThesis(e.target.value)} placeholder="Why this fund? What's the investment rationale?" rows={3} data-testid="textarea-mf-thesis" />
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <label className="text-sm font-medium mb-1.5 block text-emerald-700 font-semibold">Bull Case</label>
                  <Textarea value={bullCase} onChange={(e) => setBullCase(e.target.value)} placeholder="Best case scenario for this fund..." rows={3} data-testid="textarea-mf-bull" />
                </div>
                <div>
                  <label className="text-sm font-medium mb-1.5 block text-amber-600">Base Case</label>
                  <Textarea value={baseCase} onChange={(e) => setBaseCase(e.target.value)} placeholder="Most likely outcome..." rows={3} data-testid="textarea-mf-base" />
                </div>
                <div>
                  <label className="text-sm font-medium mb-1.5 block text-red-600">Bear Case</label>
                  <Textarea value={bearCase} onChange={(e) => setBearCase(e.target.value)} placeholder="What could go wrong..." rows={3} data-testid="textarea-mf-bear" />
                </div>
              </div>
              <Button onClick={() => saveNotesMut.mutate({ thesis, bullCase, baseCase, bearCase })} disabled={saveNotesMut.isPending} data-testid="button-save-mf-notes">
                Save Notes
              </Button>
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

      <Dialog open={showSchemeSearch} onOpenChange={setShowSchemeSearch}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Link AMFI Scheme — {company.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-2">
              <Input
                value={schemeQuery}
                onChange={(e) => setSchemeQuery(e.target.value)}
                placeholder="Search by fund name..."
                className="flex-1"
                onKeyDown={(e) => e.key === "Enter" && searchSchemes()}
                data-testid="input-scheme-search"
              />
              <Button size="sm" onClick={searchSchemes} disabled={searchingSchemes} data-testid="button-search-schemes">
                <Search className="size-3.5 mr-1" /> {searchingSchemes ? "..." : "Search"}
              </Button>
            </div>
            {schemeResults.length > 0 && (
              <div className="max-h-[300px] overflow-y-auto space-y-1">
                {schemeResults.map((r: any) => (
                  <button
                    key={r.schemeCode}
                    className="w-full text-left p-2.5 rounded-lg border border-border hover:bg-muted/50 transition-colors"
                    onClick={() => linkSchemeMut.mutate({ schemeCode: r.schemeCode, schemeName: r.schemeName })}
                    disabled={linkSchemeMut.isPending}
                    data-testid={`button-link-scheme-${r.schemeCode}`}
                  >
                    <p className="text-sm font-medium">{r.schemeName}</p>
                    <p className="text-[10px] text-muted-foreground font-mono">Code: {r.schemeCode}</p>
                  </button>
                ))}
              </div>
            )}
            {schemeResults.length === 0 && schemeQuery && !searchingSchemes && (
              <p className="text-sm text-muted-foreground text-center py-4">No schemes found. Try a different search term.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showDecisionForm} onOpenChange={setShowDecisionForm}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Decision — {company.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium mb-1.5 block">Decision Type</label>
                <Select value={decisionType} onValueChange={setDecisionType}>
                  <SelectTrigger data-testid="select-mf-decision-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["Watch", "Initiate SIP", "Top-up", "Pause SIP", "Redeem Partial", "Redeem Full", "Switch", "Hold-Review"].map(t => (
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
              <Textarea value={decisionRationale} onChange={(e) => setDecisionRationale(e.target.value)} placeholder="Why this decision now?" rows={3} data-testid="textarea-mf-decision-rationale" />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">What would make me wrong?</label>
              <Textarea value={decisionWrong} onChange={(e) => setDecisionWrong(e.target.value)} placeholder="Pre-mortem: if this fails, it's because..." rows={2} data-testid="textarea-mf-decision-wrong" />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Sizing</label>
              <Select value={decisionSizing} onValueChange={setDecisionSizing}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Small SIP">Small SIP</SelectItem>
                  <SelectItem value="Medium SIP">Medium SIP</SelectItem>
                  <SelectItem value="Large SIP">Large SIP</SelectItem>
                  <SelectItem value="Lumpsum - Small">Lumpsum - Small</SelectItem>
                  <SelectItem value="Lumpsum - Large">Lumpsum - Large</SelectItem>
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
              data-testid="button-save-mf-decision"
            >
              Save Decision
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HoldingsTab({ companyId }: { companyId: string }) {
  const [showAll, setShowAll] = useState(false);
  const [filter, setFilter] = useState<"all" | "equity" | "debt" | "other">("all");
  const [searchText, setSearchText] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["mf-holdings", companyId],
    queryFn: () => api.getMfHoldings(companyId),
    staleTime: 5 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="space-y-3" data-testid="holdings-loading">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-[400px] w-full" />
      </div>
    );
  }

  if (error || !data || data.error) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground text-sm" data-testid="holdings-error">
          {data?.message || "Could not fetch fund holdings. Make sure the fund is linked to an AMFI scheme."}
        </CardContent>
      </Card>
    );
  }

  const filteredHoldings = (data.holdings || []).filter((h: any) => {
    if (filter === "equity" && h.instrument !== "Equity" && h.instrument !== "EQ") return false;
    if (filter === "debt" && h.instrument !== "Debt" && !["DB", "NCD", "Bond", "Government Securities", "Treasury Bills", "Securitised Debt"].includes(h.instrument)) return false;
    if (filter === "other" && (h.instrument === "Equity" || h.instrument === "Debt" || h.instrument === "EQ")) return false;
    if (searchText) {
      const q = searchText.toLowerCase();
      return h.companyName.toLowerCase().includes(q) || (h.sector || "").toLowerCase().includes(q);
    }
    return true;
  });

  const displayHoldings = showAll ? filteredHoldings : filteredHoldings.slice(0, 25);

  return (
    <div className="space-y-4" data-testid="holdings-tab">
      {data.sourceNote && (
        <div className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 text-xs text-amber-700">
          <span className="shrink-0 mt-0.5">⚠</span>
          <span>{data.sourceNote}</span>
        </div>
      )}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-muted/30 rounded-lg p-3 text-center">
          <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Total Holdings</p>
          <p className="text-lg font-bold">{data.totalHoldings}</p>
        </div>
        <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-lg p-3 text-center">
          <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Equity</p>
          <p className="text-lg font-mono font-semibold text-emerald-700 font-semibold">{data.equityPct.toFixed(2)}%</p>
        </div>
        <div className="bg-blue-500/5 border border-blue-500/20 rounded-lg p-3 text-center">
          <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Debt</p>
          <p className="text-lg font-mono font-semibold text-blue-500">{data.debtPct.toFixed(2)}%</p>
        </div>
        <div className="bg-muted/30 rounded-lg p-3 text-center">
          <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Other / Cash</p>
          <p className="text-lg font-mono font-semibold">{data.otherPct.toFixed(2)}%</p>
        </div>
        {data.portfolioDate && (
          <div className="bg-muted/30 rounded-lg p-3 text-center">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">As Of</p>
            <p className="text-sm font-medium">{new Date(data.portfolioDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</p>
          </div>
        )}
      </div>

      {data.topSectors && data.topSectors.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
              <PieChart className="size-3.5" /> Sector Allocation
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              {data.topSectors.map((s: any) => (
                <div key={s.sector} className="flex items-center justify-between bg-muted/20 rounded px-2.5 py-1.5">
                  <span className="text-xs truncate mr-2">{s.sector}</span>
                  <span className="text-xs font-mono font-medium text-muted-foreground whitespace-nowrap">{s.pct.toFixed(2)}%</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row items-start md:items-center gap-3 justify-between">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
              <Building2 className="size-3.5" /> Stock Holdings
            </CardTitle>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search stocks..."
                  value={searchText}
                  onChange={e => setSearchText(e.target.value)}
                  className="pl-8 h-8 w-48 text-xs"
                  data-testid="input-search-holdings"
                />
              </div>
              <div className="flex gap-1">
                {(["all", "equity", "debt", "other"] as const).map(f => (
                  <Button
                    key={f}
                    variant={filter === f ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7 text-[11px] px-2"
                    onClick={() => setFilter(f)}
                    data-testid={`button-filter-${f}`}
                  >
                    {f.charAt(0).toUpperCase() + f.slice(1)}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto md:overflow-x-visible">
            <Table>
              <TableHeader>
                <TableRow className="text-xs">
                  <TableHead className="w-8">#</TableHead>
                  <TableHead className="min-w-[200px]">Stock / Instrument</TableHead>
                  <TableHead>Sector</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Allocation %</TableHead>
                  <TableHead className="text-right">Value (Cr)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {displayHoldings.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-6 text-muted-foreground text-sm">
                      No holdings match your filter
                    </TableCell>
                  </TableRow>
                ) : (
                  displayHoldings.map((h: any, idx: number) => (
                    <TableRow key={`${h.companyName}-${idx}`} className="text-xs" data-testid={`row-holding-${idx}`}>
                      <TableCell className="font-mono text-muted-foreground">{idx + 1}</TableCell>
                      <TableCell>
                        <span className="font-medium">{h.companyName}</span>
                      </TableCell>
                      <TableCell>
                        {h.sector ? (
                          <Badge variant="secondary" className="text-[10px] whitespace-nowrap">{h.sector}</Badge>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${h.instrument === "Equity" || h.instrument === "EQ" ? "bg-emerald-500/10 text-emerald-700 font-semibold" : "bg-blue-500/10 text-blue-500"}`}>
                          {h.instrument}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        <div className="flex items-center justify-end gap-1.5">
                          <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden">
                            <div className="h-full bg-primary/60 rounded-full" style={{ width: `${Math.min(h.corpusPct * 5, 100)}%` }} />
                          </div>
                          <span className="font-medium">{h.corpusPct.toFixed(2)}%</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-muted-foreground">
                        {h.marketValueCr != null ? `₹${h.marketValueCr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          {filteredHoldings.length > 25 && !showAll && (
            <div className="p-3 text-center border-t">
              <Button variant="ghost" size="sm" onClick={() => setShowAll(true)} data-testid="button-show-all-holdings">
                Show all {filteredHoldings.length} holdings
              </Button>
            </div>
          )}
          {showAll && filteredHoldings.length > 25 && (
            <div className="p-3 text-center border-t">
              <Button variant="ghost" size="sm" onClick={() => setShowAll(false)} data-testid="button-collapse-holdings">
                Show top 25 only
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
