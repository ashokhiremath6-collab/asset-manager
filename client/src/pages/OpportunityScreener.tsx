import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Loader2, RefreshCw, TrendingUp, ArrowUpDown, Newspaper, ExternalLink, FileText, Clock, X, Pin, PinOff, GitCompare } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";

interface OpportunityRow {
  ticker: string;
  name: string | null;
  exchange: string | null;
  country: string | null;
  sector: string | null;
  industry: string | null;
  currency: string | null;
  marketCap: number | null;
  marketCapBucket: string | null;
  price: number | null;
  forwardPE: number | null;
  trailingPE: number | null;
  peg: number | null;
  epsGrowthNextYear: number | null;
  revenueGrowthTtm: number | null;
  numAnalysts: number | null;
  targetMean: number | null;
  targetUpsidePct: number | null;
  return1m: number | null;
  return3m: number | null;
  growthScore: number | null;
  valueScore: number | null;
  momentumScore: number | null;
  compositeScore: number | null;
  lastScannedAt: string | null;
}

interface RecentChip {
  ticker: string;
  name: string | null;
  exchange: string | null;
  country: string | null;
  sector: string | null;
  currency: string | null;
  viewedAt: number;
}

const RECENT_MAX = 8;
const PINNED_MAX = 20;
function recentStorageKey(userId: string | number | undefined): string {
  return `screener.recentlyViewed.v1.${userId ?? "anon"}`;
}
function pinnedStorageKey(userId: string | number | undefined): string {
  return `screener.pinned.v1.${userId ?? "anon"}`;
}

type SortKey =
  | "compositeScore" | "growthScore" | "valueScore" | "momentumScore"
  | "forwardPE" | "peg" | "epsGrowthNextYear" | "revenueGrowthTtm"
  | "numAnalysts" | "targetUpsidePct" | "marketCap" | "price" | "ticker";

function fmtPct(v: number | null | undefined, decimals = 2): string {
  if (v == null || !isFinite(v)) return "—";
  return `${(v * 100).toFixed(decimals)}%`;
}
function fmtNum(v: number | null | undefined, decimals = 1): string {
  if (v == null || !isFinite(v)) return "—";
  return v.toFixed(decimals);
}
function fmtScore(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return "—";
  return v.toFixed(0);
}
function fmtMcap(v: number | null | undefined, country: string | null): string {
  if (v == null || !isFinite(v)) return "—";
  if (country === "India") {
    // raw is currency units; convert paise→rupees may not apply. Yahoo returns INR directly for .NS
    const cr = v / 1e7;
    if (cr >= 1e5) return `₹${(cr / 1e5).toFixed(2)} L Cr`;
    if (cr >= 1e3) return `₹${(cr / 1e3).toFixed(2)} K Cr`;
    return `₹${cr.toFixed(2)} Cr`;
  }
  if (v >= 1e12) return `$${(v / 1e12).toFixed(0)}T`;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(0)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(0)}M`;
  return `$${v.toFixed(0)}`;
}
function scoreBadge(v: number | null | undefined) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  const color =
    v >= 75 ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
    : v >= 50 ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
    : v >= 25 ? "bg-orange-500/15 text-orange-400 border-orange-500/30"
    : "bg-red-500/15 text-red-400 border-red-500/30";
  return <span className={`inline-block px-1.5 py-0.5 rounded text-xs font-mono border ${color}`}>{v.toFixed(0)}</span>;
}

export default function OpportunityScreener() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [country, setCountry] = useState("All");
  const [bucket, setBucket] = useState("All");
  const [sector, setSector] = useState("All");
  const [minAnalysts, setMinAnalysts] = useState("");
  const [minEpsGrowth, setMinEpsGrowth] = useState("");
  const [maxPeg, setMaxPeg] = useState("");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("compositeScore");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [newsRow, setNewsRow] = useState<OpportunityRow | null>(null);
  const [, setLocation] = useLocation();
  const [openingDossier, setOpeningDossier] = useState(false);
  const [recentlyViewed, setRecentlyViewed] = useState<RecentChip[]>([]);
  const [pinned, setPinned] = useState<RecentChip[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareSortKey, setCompareSortKey] = useState<SortKey>("compositeScore");
  const [compareSortDir, setCompareSortDir] = useState<"asc" | "desc">("desc");

  const { data: user } = useQuery<any>({ queryKey: ["/api/user"] });
  const isAdmin = user?.isSystemAdmin === true;
  const userId = user?.id;

  useEffect(() => {
    if (userId === undefined) return;
    try {
      const raw = localStorage.getItem(recentStorageKey(userId));
      if (!raw) { setRecentlyViewed([]); }
      else {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRecentlyViewed(parsed.filter((x) => x && typeof x.ticker === "string").slice(0, RECENT_MAX));
        }
      }
    } catch {
      setRecentlyViewed([]);
    }
    // Load pins from server with localStorage fallback + one-time migration
    (async () => {
      let localPins: RecentChip[] = [];
      try {
        const raw = localStorage.getItem(pinnedStorageKey(userId));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            localPins = parsed.filter((x) => x && typeof x.ticker === "string").slice(0, PINNED_MAX);
          }
        }
      } catch { /* ignore */ }

      try {
        const r = await fetch("/api/screener/pins", { credentials: "include" });
        if (!r.ok) throw new Error("pins fetch failed");
        const serverPins: any[] = await r.json();
        let merged: RecentChip[] = serverPins.map((p) => ({
          ticker: p.ticker,
          name: p.name ?? null,
          exchange: p.exchange ?? null,
          country: p.country ?? null,
          sector: p.sector ?? null,
          currency: p.currency ?? null,
          viewedAt: p.pinnedAt ? new Date(p.pinnedAt).getTime() : Date.now(),
        }));
        // Migrate any localStorage pins not yet on the server (one-time)
        const serverTickers = new Set(merged.map((p) => p.ticker));
        const toMigrate = localPins.filter((p) => !serverTickers.has(p.ticker));
        if (toMigrate.length > 0) {
          await Promise.all(toMigrate.map((chip) =>
            fetch("/api/screener/pins", {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ticker: chip.ticker,
                name: chip.name,
                exchange: chip.exchange,
                country: chip.country,
                sector: chip.sector,
                currency: chip.currency,
              }),
            }).catch(() => null),
          ));
          merged = [...toMigrate, ...merged].slice(0, PINNED_MAX);
        }
        setPinned(merged);
        try { localStorage.setItem(pinnedStorageKey(userId), JSON.stringify(merged)); } catch { /* ignore */ }
      } catch {
        // Offline: fall back to localStorage
        setPinned(localPins);
      }
    })();
  }, [userId]);

  const pinnedSet = useMemo(() => new Set(pinned.map((p) => p.ticker)), [pinned]);

  function togglePin(row: OpportunityRow | RecentChip) {
    setPinned((prev) => {
      const exists = prev.some((p) => p.ticker === row.ticker);
      let next: RecentChip[];
      if (exists) {
        next = prev.filter((p) => p.ticker !== row.ticker);
        fetch(`/api/screener/pins/${encodeURIComponent(row.ticker)}`, {
          method: "DELETE",
          credentials: "include",
        }).catch(() => null);
      } else {
        const chip: RecentChip = {
          ticker: row.ticker,
          name: row.name ?? null,
          exchange: row.exchange ?? null,
          country: row.country ?? null,
          sector: row.sector ?? null,
          currency: row.currency ?? null,
          viewedAt: Date.now(),
        };
        next = [chip, ...prev].slice(0, PINNED_MAX);
        fetch("/api/screener/pins", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ticker: chip.ticker,
            name: chip.name,
            exchange: chip.exchange,
            country: chip.country,
            sector: chip.sector,
            currency: chip.currency,
          }),
        }).catch(() => null);
      }
      try {
        localStorage.setItem(pinnedStorageKey(userId), JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function pushRecent(row: OpportunityRow) {
    setRecentlyViewed((prev) => {
      const chip: RecentChip = {
        ticker: row.ticker,
        name: row.name,
        exchange: row.exchange,
        country: row.country,
        sector: row.sector,
        currency: row.currency,
        viewedAt: Date.now(),
      };
      const deduped = [chip, ...prev.filter((c) => c.ticker !== row.ticker)].slice(0, RECENT_MAX);
      try {
        localStorage.setItem(recentStorageKey(userId), JSON.stringify(deduped));
      } catch {
        // ignore quota errors
      }
      return deduped;
    });
  }

  function clearRecent() {
    setRecentlyViewed([]);
    try {
      localStorage.removeItem(recentStorageKey(userId));
    } catch {
      // ignore
    }
  }

  function openChip(chip: RecentChip) {
    setNewsRow({
      ticker: chip.ticker,
      name: chip.name,
      exchange: chip.exchange,
      country: chip.country,
      sector: chip.sector,
      industry: null,
      currency: chip.currency,
      marketCap: null,
      marketCapBucket: null,
      price: null,
      forwardPE: null,
      trailingPE: null,
      peg: null,
      epsGrowthNextYear: null,
      revenueGrowthTtm: null,
      numAnalysts: null,
      targetMean: null,
      targetUpsidePct: null,
      return1m: null,
      return3m: null,
      growthScore: null,
      valueScore: null,
      momentumScore: null,
      compositeScore: null,
      lastScannedAt: null,
    });
  }

  async function openFullDossier(row: OpportunityRow) {
    pushRecent(row);
    setOpeningDossier(true);
    try {
      const isIN = row.ticker.endsWith(".NS") || row.ticker.endsWith(".BO");
      const exchange = row.exchange || (isIN ? (row.ticker.endsWith(".BO") ? "BSE" : "NSE") : "US");
      const market = isIN ? "India" : (row.country || "US");
      const currency = row.currency || (isIN ? "INR" : "USD");
      const result: any = await api.addEquityForResearch({
        name: row.name || row.ticker,
        ticker: row.ticker,
        exchange,
        market,
        currency,
      });
      const companyId = result?.company?.id;
      if (!companyId) throw new Error("No company id returned");
      setNewsRow(null);
      setLocation(`/research?id=${encodeURIComponent(companyId)}`);
    } catch (err: any) {
      toast({
        title: "Could not open dossier",
        description: err?.message || "Failed to create or find company record.",
        variant: "destructive",
      });
    } finally {
      setOpeningDossier(false);
    }
  }

  const { data: newsData, isLoading: newsLoading } = useQuery<{ company: any[]; research: any[] }>({
    queryKey: ["/api/screener/news", newsRow?.ticker],
    queryFn: async () => {
      const params = new URLSearchParams({
        ticker: newsRow!.ticker,
        name: newsRow!.name || newsRow!.ticker,
        ...(newsRow!.sector ? { sector: newsRow!.sector } : {}),
        ...(newsRow!.country ? { market: newsRow!.country } : {}),
      });
      const r = await fetch(`/api/screener/news?${params.toString()}`, { credentials: "include" });
      if (!r.ok) throw new Error("news fetch failed");
      return r.json();
    },
    enabled: !!newsRow,
    staleTime: 5 * 60 * 1000,
  });

  const { data: status, refetch: refetchStatus } = useQuery<any>({
    queryKey: ["/api/screener/status"],
    queryFn: async () => {
      const r = await fetch("/api/screener/status", { credentials: "include" });
      if (!r.ok) throw new Error("status fetch failed");
      return r.json();
    },
    refetchInterval: (data: any) => (data?.state?.data?.running ? 4000 : 30000),
  });

  const { data: rows, isLoading } = useQuery<OpportunityRow[]>({
    queryKey: ["/api/screener/opportunities"],
    queryFn: async () => {
      const r = await fetch("/api/screener/opportunities", { credentials: "include" });
      if (!r.ok) throw new Error("opportunities fetch failed");
      return r.json();
    },
    staleTime: 60000,
  });

  const refreshMut = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/screener/refresh", { method: "POST", credentials: "include" });
      if (!r.ok) throw new Error((await r.json()).error || "refresh failed");
      return r.json();
    },
    onSuccess: () => {
      toast({ title: "Refresh started", description: "Universe scan running in background." });
      refetchStatus();
    },
    onError: (e: any) => toast({ title: "Refresh failed", description: e.message, variant: "destructive" }),
  });

  const recomputeMut = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/screener/recompute-scores", { method: "POST", credentials: "include" });
      if (!r.ok) throw new Error((await r.json()).error || "failed");
      return r.json();
    },
    onSuccess: () => {
      toast({ title: "Scores recomputed" });
      qc.invalidateQueries({ queryKey: ["/api/screener/opportunities"] });
    },
  });

  const sectors = useMemo(() => {
    const set = new Set<string>();
    (rows || []).forEach((r) => { if (r.sector) set.add(r.sector); });
    return ["All", ...Array.from(set).sort()];
  }, [rows]);

  const filtered = useMemo(() => {
    let out = rows || [];
    if (country !== "All") out = out.filter((r) => r.country === country);
    if (bucket !== "All") out = out.filter((r) => r.marketCapBucket === bucket);
    if (sector !== "All") out = out.filter((r) => r.sector === sector);
    const mA = parseFloat(minAnalysts);
    if (!isNaN(mA)) out = out.filter((r) => (r.numAnalysts ?? 0) >= mA);
    const mE = parseFloat(minEpsGrowth);
    if (!isNaN(mE)) out = out.filter((r) => (r.epsGrowthNextYear ?? -Infinity) >= mE / 100);
    const mP = parseFloat(maxPeg);
    if (!isNaN(mP)) out = out.filter((r) => r.peg != null && r.peg > 0 && r.peg <= mP);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      out = out.filter((r) =>
        r.ticker.toLowerCase().includes(q) || (r.name || "").toLowerCase().includes(q),
      );
    }
    const sorted = [...out].sort((a, b) => {
      const av = (a as any)[sortKey];
      const bv = (b as any)[sortKey];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "string" || typeof bv === "string") {
        const cmp = String(av).localeCompare(String(bv));
        return sortDir === "desc" ? -cmp : cmp;
      }
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return sorted;
  }, [rows, country, bucket, sector, minAnalysts, minEpsGrowth, maxPeg, search, sortKey, sortDir]);

  const compareRows = useMemo(() => {
    const byTicker = new Map<string, OpportunityRow>();
    (rows || []).forEach((r) => byTicker.set(r.ticker, r));
    const merged: OpportunityRow[] = pinned.map((chip) => {
      const full = byTicker.get(chip.ticker);
      if (full) return full;
      return {
        ticker: chip.ticker,
        name: chip.name,
        exchange: chip.exchange,
        country: chip.country,
        sector: chip.sector,
        industry: null,
        currency: chip.currency,
        marketCap: null,
        marketCapBucket: null,
        price: null,
        forwardPE: null,
        trailingPE: null,
        peg: null,
        epsGrowthNextYear: null,
        revenueGrowthTtm: null,
        numAnalysts: null,
        targetMean: null,
        targetUpsidePct: null,
        return1m: null,
        return3m: null,
        growthScore: null,
        valueScore: null,
        momentumScore: null,
        compositeScore: null,
        lastScannedAt: null,
      };
    });
    const sorted = [...merged].sort((a, b) => {
      const av = (a as any)[compareSortKey];
      const bv = (b as any)[compareSortKey];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "string" || typeof bv === "string") {
        const cmp = String(av).localeCompare(String(bv));
        return compareSortDir === "desc" ? -cmp : cmp;
      }
      return compareSortDir === "desc" ? bv - av : av - bv;
    });
    return sorted;
  }, [pinned, rows, compareSortKey, compareSortDir]);

  function setCompareSort(k: SortKey) {
    if (compareSortKey === k) setCompareSortDir((d) => (d === "desc" ? "asc" : "desc"));
    else { setCompareSortKey(k); setCompareSortDir("desc"); }
  }

  const CH = ({ k, label, className = "" }: { k: SortKey; label: string; className?: string }) => (
    <TableHead className={`cursor-pointer select-none ${className}`} onClick={() => setCompareSort(k)} data-testid={`compare-sort-${k}`}>
      <span className="inline-flex items-center gap-1">
        {label}
        <ArrowUpDown className={`size-3 ${compareSortKey === k ? "text-primary" : "text-muted-foreground/40"}`} />
      </span>
    </TableHead>
  );

  function setSort(k: SortKey) {
    if (sortKey === k) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    else { setSortKey(k); setSortDir("desc"); }
  }

  const H = ({ k, label, className = "" }: { k: SortKey; label: string; className?: string }) => (
    <TableHead className={`cursor-pointer select-none ${className}`} onClick={() => setSort(k)} data-testid={`sort-${k}`}>
      <span className="inline-flex items-center gap-1">
        {label}
        <ArrowUpDown className={`size-3 ${sortKey === k ? "text-primary" : "text-muted-foreground/40"}`} />
      </span>
    </TableHead>
  );

  const progressPct = status?.total
    ? Math.round(((status.completed + status.failed) / status.total) * 100)
    : 0;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <TrendingUp className="size-6 text-primary" /> Opportunity Screener
          </h1>
          <p className="text-sm text-muted-foreground">Growth × Value composite across Nifty 500 and S&amp;P 500.</p>
          <p className="text-xs text-muted-foreground mt-1">
            <span className="font-medium text-foreground/70">Source:</span> Valuation and growth metrics (P/E, EPS growth, ROCE, debt ratios) from <span className="font-medium">Screener.in</span> and <span className="font-medium">Yahoo Finance</span>. Composite scores are computed by this application — not investment advice.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => recomputeMut.mutate()}
                disabled={recomputeMut.isPending}
                data-testid="button-recompute-scores"
              >
                {recomputeMut.isPending ? <Loader2 className="size-3 animate-spin mr-1" /> : null}
                Recompute scores
              </Button>
              <Button
                size="sm"
                onClick={() => refreshMut.mutate()}
                disabled={refreshMut.isPending || status?.running}
                data-testid="button-refresh-universe"
              >
                <RefreshCw className={`size-3 mr-1 ${status?.running ? "animate-spin" : ""}`} />
                {status?.running ? "Scanning…" : "Refresh universe"}
              </Button>
            </>
          )}
        </div>
      </div>

      {pinned.length > 0 && (
        <Card data-testid="card-pinned">
          <CardContent className="py-3">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
                <Pin className="size-3.5 text-primary" />
                <span>Pinned</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap flex-1">
                {pinned.map((chip) => (
                  <div
                    key={chip.ticker}
                    className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/5 text-xs overflow-hidden"
                    data-testid={`chip-pinned-${chip.ticker}`}
                  >
                    <button
                      type="button"
                      onClick={() => openChip(chip)}
                      className="inline-flex items-center gap-1.5 pl-2 py-1 hover:bg-primary/10 transition-colors"
                      title={chip.name || chip.ticker}
                      data-testid={`button-open-pinned-${chip.ticker}`}
                    >
                      <span className="font-mono font-medium">{chip.ticker}</span>
                      {chip.name && (
                        <span className="text-muted-foreground max-w-[140px] truncate hidden sm:inline">
                          {chip.name}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePin(chip)}
                      className="pr-1.5 py-1 text-muted-foreground hover:text-foreground"
                      title="Unpin"
                      data-testid={`button-unpin-${chip.ticker}`}
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCompareOpen(true)}
                className="h-7 px-2 text-xs"
                data-testid="button-compare-pinned"
              >
                <GitCompare className="size-3 mr-1" /> Compare pinned
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {recentlyViewed.length > 0 && (
        <Card data-testid="card-recently-viewed">
          <CardContent className="py-3">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
                <Clock className="size-3.5" />
                <span>Recently viewed</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap flex-1">
                {recentlyViewed.map((chip) => (
                  <button
                    key={chip.ticker}
                    type="button"
                    onClick={() => openChip(chip)}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-border bg-muted/30 hover:bg-muted hover:border-primary/40 transition-colors text-xs"
                    title={chip.name || chip.ticker}
                    data-testid={`chip-recent-${chip.ticker}`}
                  >
                    <span className="font-mono font-medium">{chip.ticker}</span>
                    {chip.name && (
                      <span className="text-muted-foreground max-w-[140px] truncate hidden sm:inline">
                        {chip.name}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={clearRecent}
                className="h-7 px-2 text-xs text-muted-foreground"
                data-testid="button-clear-recent"
              >
                <X className="size-3 mr-1" /> Clear
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="text-xs text-muted-foreground" data-testid="text-status">
              {status?.lastFullRefreshAt ? (
                <>Last refresh: <span className="text-foreground font-medium">{new Date(status.lastFullRefreshAt).toLocaleString()}</span></>
              ) : (
                "No scan yet — admin can click Refresh universe."
              )}
              {status?.running && (
                <span className="ml-3 text-amber-400">
                  Scanning: {status.completed + status.failed} / {status.total} ({progressPct}%) · {status.failed} failed
                </span>
              )}
            </div>
            <Badge variant="outline" data-testid="badge-total-rows">{filtered.length} of {rows?.length ?? 0} rows</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-7 gap-2">
            <Select value={country} onValueChange={setCountry}>
              <SelectTrigger data-testid="select-country"><SelectValue placeholder="Country" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All countries</SelectItem>
                <SelectItem value="India">India</SelectItem>
                <SelectItem value="US">US</SelectItem>
              </SelectContent>
            </Select>
            <Select value={bucket} onValueChange={setBucket}>
              <SelectTrigger data-testid="select-bucket"><SelectValue placeholder="Cap" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All caps</SelectItem>
                <SelectItem value="Large">Large</SelectItem>
                <SelectItem value="Mid">Mid</SelectItem>
                <SelectItem value="Small">Small</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sector} onValueChange={setSector}>
              <SelectTrigger data-testid="select-sector"><SelectValue placeholder="Sector" /></SelectTrigger>
              <SelectContent>
                {sectors.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input placeholder="Min # analysts" value={minAnalysts} onChange={(e) => setMinAnalysts(e.target.value)} data-testid="input-min-analysts" />
            <Input placeholder="Min EPS gr %" value={minEpsGrowth} onChange={(e) => setMinEpsGrowth(e.target.value)} data-testid="input-min-eps-growth" />
            <Input placeholder="Max PEG" value={maxPeg} onChange={(e) => setMaxPeg(e.target.value)} data-testid="input-max-peg" />
            <Input placeholder="Search ticker / name" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search" />
          </div>

          <div className="border rounded overflow-x-auto md:overflow-x-visible">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8"></TableHead>
                  <H k="ticker" label="Ticker" />
                  <TableHead>Name</TableHead>
                  <TableHead>Country / Exch.</TableHead>
                  <TableHead>Sector</TableHead>
                  <H k="marketCap" label="MCap" className="text-right" />
                  <H k="price" label="Price" className="text-right" />
                  <H k="forwardPE" label="Fwd P/E" className="text-right" />
                  <H k="peg" label="PEG" className="text-right" />
                  <H k="epsGrowthNextYear" label="EPS Gr (+1y)" className="text-right" />
                  <H k="revenueGrowthTtm" label="Rev Gr TTM" className="text-right" />
                  <H k="numAnalysts" label="# An." className="text-right" />
                  <H k="targetUpsidePct" label="Tgt Upside" className="text-right" />
                  <H k="growthScore" label="Growth" className="text-center" />
                  <H k="valueScore" label="Value" className="text-center" />
                  <H k="momentumScore" label="Mom." className="text-center" />
                  <H k="compositeScore" label="Composite" className="text-center" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  <TableRow><TableCell colSpan={17} className="text-center py-8 text-muted-foreground"><Loader2 className="size-4 animate-spin inline mr-2" />Loading…</TableCell></TableRow>
                )}
                {!isLoading && filtered.length === 0 && (
                  <TableRow><TableCell colSpan={17} className="text-center py-8 text-muted-foreground">
                    {(rows?.length ?? 0) === 0
                      ? "No data yet. Admin: click \"Refresh universe\" to seed and scan."
                      : "No rows match the current filters."}
                  </TableCell></TableRow>
                )}
                {filtered.map((r) => (
                  <TableRow
                    key={r.ticker}
                    data-testid={`row-${r.ticker}`}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => setNewsRow(r)}
                  >
                    <TableCell className="w-8 p-1 text-center" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => togglePin(r)}
                        className={`p-1 rounded hover:bg-muted ${pinnedSet.has(r.ticker) ? "text-primary" : "text-muted-foreground/40 hover:text-muted-foreground"}`}
                        title={pinnedSet.has(r.ticker) ? "Unpin ticker" : "Pin ticker"}
                        data-testid={`button-pin-row-${r.ticker}`}
                        aria-pressed={pinnedSet.has(r.ticker)}
                      >
                        <Pin className={`size-3.5 ${pinnedSet.has(r.ticker) ? "fill-current" : ""}`} />
                      </button>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{r.ticker}</TableCell>
                    <TableCell className="text-xs max-w-[200px] truncate" title={r.name || ""}>{r.name || "—"}</TableCell>
                    <TableCell className="text-xs">{[r.country, r.exchange].filter(Boolean).join(" / ") || "—"}</TableCell>
                    <TableCell className="text-xs max-w-[150px] truncate" title={r.sector || ""}>{r.sector || "—"}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtMcap(r.marketCap, r.country)}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{r.price != null ? fmtNum(r.price, 2) : "—"}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtNum(r.forwardPE)}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtNum(r.peg, 2)}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtPct(r.epsGrowthNextYear)}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtPct(r.revenueGrowthTtm)}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{r.numAnalysts ?? "—"}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtPct(r.targetUpsidePct)}</TableCell>
                    <TableCell className="text-center">{scoreBadge(r.growthScore)}</TableCell>
                    <TableCell className="text-center">{scoreBadge(r.valueScore)}</TableCell>
                    <TableCell className="text-center">{scoreBadge(r.momentumScore)}</TableCell>
                    <TableCell className="text-center">{scoreBadge(r.compositeScore)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Sheet open={!!newsRow} onOpenChange={(o) => !o && setNewsRow(null)}>
        <SheetContent side="right" className="w-full sm:max-w-xl overflow-y-auto">
          {newsRow && (
            <>
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2" data-testid="text-news-title">
                  <Newspaper className="size-4 text-primary" />
                  <span className="font-mono text-sm">{newsRow.ticker}</span>
                  <span className="text-muted-foreground">·</span>
                  <span className="truncate">{newsRow.name || newsRow.ticker}</span>
                </SheetTitle>
                <SheetDescription>
                  {[newsRow.country, newsRow.exchange, newsRow.sector].filter(Boolean).join(" · ") || "Latest news and analyst research"}
                </SheetDescription>
                <div className="mt-3 flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="default"
                    onClick={() => openFullDossier(newsRow)}
                    disabled={openingDossier}
                    data-testid="button-view-full-dossier"
                  >
                    {openingDossier ? (
                      <Loader2 className="size-3.5 animate-spin mr-1.5" />
                    ) : (
                      <FileText className="size-3.5 mr-1.5" />
                    )}
                    {openingDossier ? "Opening..." : "View full dossier"}
                  </Button>
                  <Button
                    size="sm"
                    variant={pinnedSet.has(newsRow.ticker) ? "secondary" : "outline"}
                    onClick={() => togglePin(newsRow)}
                    data-testid="button-toggle-pin-drawer"
                    aria-pressed={pinnedSet.has(newsRow.ticker)}
                  >
                    {pinnedSet.has(newsRow.ticker) ? (
                      <>
                        <PinOff className="size-3.5 mr-1.5" />
                        Unpin
                      </>
                    ) : (
                      <>
                        <Pin className="size-3.5 mr-1.5" />
                        Pin
                      </>
                    )}
                  </Button>
                </div>
              </SheetHeader>

              <div className="mt-6 space-y-6">
                {newsLoading ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <Loader2 className="size-4 animate-spin inline mr-2" />Loading news…
                  </div>
                ) : (
                  <>
                    <div>
                      <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5">
                        <Newspaper className="size-3.5 text-blue-500" /> Company News
                      </h3>
                      {(newsData?.company || []).length === 0 ? (
                        <p className="text-xs text-muted-foreground py-2">No company-specific news found.</p>
                      ) : (
                        <ul className="space-y-2">
                          {(newsData?.company || []).map((n: any, i: number) => (
                            <li key={i}>
                              <a
                                href={n.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-start gap-2 text-xs hover:bg-muted/50 rounded p-2 -m-2 transition-colors"
                                data-testid={`link-screener-news-${i}`}
                              >
                                <ExternalLink className="size-3 text-muted-foreground mt-0.5 shrink-0" />
                                <div className="min-w-0">
                                  <div className="font-medium leading-snug">{n.title}</div>
                                  {(n.source || n.publishedAt) && (
                                    <div className="text-[10px] text-muted-foreground mt-0.5">
                                      {[n.source, n.publishedAt ? new Date(n.publishedAt).toLocaleDateString() : null].filter(Boolean).join(" · ")}
                                    </div>
                                  )}
                                </div>
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div>
                      <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5">
                        <Newspaper className="size-3.5 text-emerald-500" /> Analyst / Research
                      </h3>
                      {(newsData?.research || []).length === 0 ? (
                        <p className="text-xs text-muted-foreground py-2">No analyst research found.</p>
                      ) : (
                        <ul className="space-y-2">
                          {(newsData?.research || []).map((n: any, i: number) => (
                            <li key={i}>
                              <a
                                href={n.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-start gap-2 text-xs hover:bg-muted/50 rounded p-2 -m-2 transition-colors"
                                data-testid={`link-screener-research-${i}`}
                              >
                                <ExternalLink className="size-3 text-muted-foreground mt-0.5 shrink-0" />
                                <div className="min-w-0">
                                  <div className="font-medium leading-snug">{n.title}</div>
                                  {(n.source || n.publishedAt) && (
                                    <div className="text-[10px] text-muted-foreground mt-0.5">
                                      {[n.source, n.publishedAt ? new Date(n.publishedAt).toLocaleDateString() : null].filter(Boolean).join(" · ")}
                                    </div>
                                  )}
                                </div>
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2" data-testid="text-compare-title">
              <GitCompare className="size-4 text-primary" />
              Compare pinned tickers
            </DialogTitle>
            <DialogDescription>
              {compareRows.length > 0
                ? `Side-by-side view of your ${compareRows.length} pinned ticker${compareRows.length === 1 ? "" : "s"}. Click a column header to sort.`
                : "Pin tickers from the screener to compare them here."}
            </DialogDescription>
          </DialogHeader>
          <div className="border rounded overflow-x-auto md:overflow-x-visible max-h-[70vh]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8"></TableHead>
                  <CH k="ticker" label="Ticker" />
                  <TableHead>Name</TableHead>
                  <CH k="compositeScore" label="Composite" className="text-center" />
                  <CH k="growthScore" label="Growth" className="text-center" />
                  <CH k="valueScore" label="Value" className="text-center" />
                  <CH k="momentumScore" label="Mom." className="text-center" />
                  <CH k="forwardPE" label="Fwd P/E" className="text-right" />
                  <CH k="peg" label="PEG" className="text-right" />
                  <CH k="epsGrowthNextYear" label="EPS Gr (+1y)" className="text-right" />
                  <CH k="targetUpsidePct" label="Tgt Upside" className="text-right" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {compareRows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={11} className="text-center py-12 text-muted-foreground" data-testid="text-compare-empty">
                      <Pin className="size-5 mx-auto mb-2 text-muted-foreground/50" />
                      Nothing pinned yet. Pin tickers from the screener table to compare them.
                    </TableCell>
                  </TableRow>
                )}
                {compareRows.map((r) => (
                  <TableRow key={r.ticker} data-testid={`compare-row-${r.ticker}`}>
                    <TableCell className="w-8 p-1 text-center">
                      <button
                        type="button"
                        onClick={() => togglePin(r)}
                        className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                        title="Remove from compare (unpin)"
                        data-testid={`button-compare-remove-${r.ticker}`}
                      >
                        <X className="size-3.5" />
                      </button>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{r.ticker}</TableCell>
                    <TableCell className="text-xs max-w-[200px] truncate" title={r.name || ""}>{r.name || "—"}</TableCell>
                    <TableCell className="text-center">{scoreBadge(r.compositeScore)}</TableCell>
                    <TableCell className="text-center">{scoreBadge(r.growthScore)}</TableCell>
                    <TableCell className="text-center">{scoreBadge(r.valueScore)}</TableCell>
                    <TableCell className="text-center">{scoreBadge(r.momentumScore)}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtNum(r.forwardPE)}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtNum(r.peg, 2)}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtPct(r.epsGrowthNextYear)}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{fmtPct(r.targetUpsidePct)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
