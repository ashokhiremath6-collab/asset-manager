import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Telescope, Loader2, ExternalLink, ChevronDown, ChevronUp, Eye, BarChart3, ArrowUpDown } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

function fmtNum(val: number | null | undefined, opts?: { decimals?: number; pct?: boolean; prefix?: string }) {
  if (val === null || val === undefined || isNaN(val)) return "—";
  const d = opts?.decimals ?? 1;
  const formatted = val.toFixed(d);
  return `${opts?.prefix || ""}${formatted}${opts?.pct ? "%" : ""}`;
}

function colorVal(val: number | null | undefined, good: number, ok: number) {
  if (val === null || val === undefined || isNaN(val)) return "";
  if (val >= good) return "text-emerald-700 dark:text-emerald-700 font-semibold";
  if (val >= ok) return "text-amber-600 dark:text-amber-400";
  if (val < 0) return "text-red-600 dark:text-red-400";
  return "";
}

export default function Opportunities() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selectedSector, setSelectedSector] = useState("");
  const [geography, setGeography] = useState("India");
  const [activeThemeId, setActiveThemeId] = useState<string | null>(null);
  const [expandedCompany, setExpandedCompany] = useState<string | null>(null);
  const [financialsSortKey, setFinancialsSortKey] = useState<string>("marketCap");
  const [financialsSortDir, setFinancialsSortDir] = useState<"asc" | "desc">("desc");

  const { data: sectors } = useQuery({
    queryKey: ["sectors"],
    queryFn: api.getSectors,
  });

  const { data: themes } = useQuery({
    queryKey: ["themes"],
    queryFn: api.getThemes,
  });

  const { data: activeTheme, isLoading: loadingTheme } = useQuery({
    queryKey: ["theme", activeThemeId],
    queryFn: () => api.getTheme(activeThemeId!),
    enabled: !!activeThemeId,
  });

  const { data: financials, isLoading: loadingFinancials } = useQuery({
    queryKey: ["theme-financials", activeThemeId],
    queryFn: () => api.getThemeFinancials(activeThemeId!),
    enabled: !!activeThemeId,
    staleTime: 5 * 60 * 1000,
  });

  const generateMut = useMutation({
    mutationFn: (data: { query?: string; sectorKey?: string; geography: string }) => api.generateTheme(data),
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["themes"] });
      setActiveThemeId(result.id);
      setSelectedSector("");
      toast({ title: "Theme generated successfully" });
    },
    onError: (err: any) => {
      toast({ title: "Generation failed", description: err.message, variant: "destructive" });
    },
  });

  const addToWatchlistMut = useMutation({
    mutationFn: (data: any) => api.addToWatchlist(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["watchlist"] });
      toast({ title: "Added to watchlist" });
    },
  });

  const handleGenerate = () => {
    if (!selectedSector) return;
    generateMut.mutate({ sectorKey: selectedSector, geography });
  };

  const getScoreColor = (score: number) => {
    if (score >= 80) return "text-emerald-700 dark:text-emerald-700 font-semibold";
    if (score >= 60) return "text-amber-600 dark:text-amber-400";
    return "text-red-600 dark:text-red-400";
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-opportunities-title">Opportunity Explorer</h2>
        <p className="text-muted-foreground">Discover investment themes and screen for relevant companies.</p>
      </div>

      <div className="flex flex-wrap gap-3 items-end">
        <div className="flex-1 min-w-[280px]">
          <Select value={selectedSector} onValueChange={setSelectedSector}>
            <SelectTrigger data-testid="select-sector">
              <SelectValue placeholder="Select a sector to explore..." />
            </SelectTrigger>
            <SelectContent>
              {(sectors || []).map((s: any) => (
                <SelectItem key={s.key} value={s.key} data-testid={`select-sector-${s.key}`}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Select value={geography} onValueChange={setGeography}>
          <SelectTrigger className="w-[140px]" data-testid="select-geography">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="India">India</SelectItem>
            <SelectItem value="US">US</SelectItem>
            <SelectItem value="Global">Global</SelectItem>
          </SelectContent>
        </Select>
        <Button onClick={handleGenerate} disabled={generateMut.isPending || !selectedSector} data-testid="button-generate-theme">
          {generateMut.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Generating...</> : <><Telescope className="mr-2 h-4 w-4" /> Generate Brief</>}
        </Button>
      </div>

      {/* Previous Themes */}
      {(themes || []).length > 0 && (
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium text-muted-foreground whitespace-nowrap">Saved Themes</span>
          <Select value={activeThemeId || ""} onValueChange={(val) => setActiveThemeId(val || null)}>
            <SelectTrigger className="w-[300px]" data-testid="select-theme">
              <SelectValue placeholder="Select a theme..." />
            </SelectTrigger>
            <SelectContent>
              {(themes || []).map((t: any) => (
                <SelectItem key={t.id} value={t.id} data-testid={`select-theme-${t.id}`}>
                  <span className="capitalize">{t.name}</span>
                  <span className="ml-2 text-xs text-muted-foreground">({t.geography})</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Theme Details */}
      {loadingTheme && (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      )}

      {activeTheme && !loadingTheme && (
        <Tabs defaultValue="brief" className="space-y-4">
          <TabsList>
            <TabsTrigger value="brief">Industry Brief</TabsTrigger>
            <TabsTrigger value="shortlist">Shortlist ({(activeTheme.companies || []).length})</TabsTrigger>
            <TabsTrigger value="financials"><BarChart3 className="size-3.5 mr-1" />Financials</TabsTrigger>
            <TabsTrigger value="sources">Sources ({(activeTheme.sources || []).length})</TabsTrigger>
            <TabsTrigger value="risks">Risks</TabsTrigger>
          </TabsList>

          <TabsContent value="brief">
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Industry Brief</CardTitle>
                  <CardDescription>{activeTheme.name} — {activeTheme.geography}</CardDescription>
                </CardHeader>
                <CardContent>
                  <p className="text-sm leading-relaxed whitespace-pre-wrap">{activeTheme.industryBrief}</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Sector Snapshot</CardTitle>
                  <CardDescription>Aggregated from {(financials || []).length} companies with data</CardDescription>
                </CardHeader>
                <CardContent>
                  {loadingFinancials ? (
                    <div className="space-y-3">{[1,2,3,4].map(i => <Skeleton key={i} className="h-8" />)}</div>
                  ) : !financials || financials.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Loading sector data...</p>
                  ) : (
                    <SectorSnapshot financials={financials} />
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="shortlist">
            <Card>
              <CardContent className="p-0 overflow-auto max-h-[calc(100vh-280px)]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[40px]">#</TableHead>
                      <TableHead>Company</TableHead>
                      <TableHead className="text-center">Relevance</TableHead>
                      <TableHead className="text-center">Quality</TableHead>
                      <TableHead className="text-center">Growth</TableHead>
                      <TableHead className="text-center">Valuation</TableHead>
                      <TableHead className="text-center">Overall</TableHead>
                      <TableHead className="w-[100px]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(activeTheme.companies || [])
                      .sort((a: any, b: any) => (b.relevanceScore || 0) - (a.relevanceScore || 0))
                      .map((c: any, i: number) => {
                        const overall = Math.round(
                          ((c.relevanceScore || 0) * 0.3 +
                            (c.qualityScore || 0) * 10 * 0.25 +
                            (c.growthScore || 0) * 10 * 0.25 +
                            (c.valuationScore || 0) * 10 * 0.2)
                        );
                        return (
                          <TableRow key={c.id} className="group cursor-pointer" onClick={() => setExpandedCompany(expandedCompany === c.id ? null : c.id)} data-testid={`row-theme-company-${c.id}`}>
                            <TableCell className="font-mono text-muted-foreground">{i + 1}</TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <div>
                                  <p className="font-medium text-sm">{c.companyName}</p>
                                  {c.ticker && <span className="text-xs font-mono text-muted-foreground">{c.ticker}</span>}
                                </div>
                                {expandedCompany === c.id ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5 opacity-0 group-hover:opacity-100" />}
                              </div>
                            </TableCell>
                            <TableCell className="text-center">
                              <span className={`font-mono text-sm font-medium ${getScoreColor(c.relevanceScore || 0)}`}>{c.relevanceScore || "—"}</span>
                            </TableCell>
                            <TableCell className="text-center">
                              <ScoreBar value={c.qualityScore} />
                            </TableCell>
                            <TableCell className="text-center">
                              <ScoreBar value={c.growthScore} />
                            </TableCell>
                            <TableCell className="text-center">
                              <ScoreBar value={c.valuationScore} />
                            </TableCell>
                            <TableCell className="text-center">
                              <span className={`font-mono text-sm font-bold ${getScoreColor(overall)}`}>{overall}</span>
                            </TableCell>
                            <TableCell>
                              <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => addToWatchlistMut.mutate({ companyName: c.companyName, ticker: c.ticker })} data-testid={`button-watchlist-${c.id}`}>
                                  <Eye className="size-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="financials">
            <Card>
              <CardContent className="p-0">
                {loadingFinancials ? (
                  <div className="p-6 space-y-3">{[1,2,3,4,5].map(i => <Skeleton key={i} className="h-10" />)}</div>
                ) : !financials || financials.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">No financial data available for companies without tickers.</p>
                ) : (
                  <div className="overflow-auto max-h-[calc(100vh-280px)]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[40px]">#</TableHead>
                          <TableHead className="sticky left-0 bg-background z-10">Company</TableHead>
                          {[
                            { key: "currentPrice", label: "CMP" },
                            { key: "marketCap", label: "MCap (Cr)" },
                            { key: "trailingPE", label: "P/E" },
                            { key: "priceToBook", label: "P/B" },
                            { key: "evToEbitda", label: "EV/EBITDA" },
                            { key: "roce", label: "ROCE %" },
                            { key: "roe", label: "ROE %" },
                            { key: "operatingMargin", label: "OPM %" },
                            { key: "netMargin", label: "NPM %" },
                            { key: "revenueGrowth", label: "Rev Gr %" },
                            { key: "epsGrowth", label: "EPS Gr %" },
                            { key: "debtToEquity", label: "D/E" },
                            { key: "dividendYield", label: "Div Yld %" },
                          ].map(col => (
                            <TableHead
                              key={col.key}
                              className="text-right cursor-pointer hover:bg-muted/50 whitespace-nowrap text-xs"
                              onClick={() => {
                                if (financialsSortKey === col.key) setFinancialsSortDir(d => d === "asc" ? "desc" : "asc");
                                else { setFinancialsSortKey(col.key); setFinancialsSortDir("desc"); }
                              }}
                            >
                              <span className="inline-flex items-center gap-0.5">
                                {col.label}
                                {financialsSortKey === col.key && <ArrowUpDown className="size-3" />}
                              </span>
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {[...financials]
                          .sort((a: any, b: any) => {
                            const av = a[financialsSortKey] ?? -Infinity;
                            const bv = b[financialsSortKey] ?? -Infinity;
                            return financialsSortDir === "desc" ? bv - av : av - bv;
                          })
                          .map((f: any, i: number) => (
                            <TableRow key={f.ticker} data-testid={`row-financial-${f.ticker}`}>
                              <TableCell className="font-mono text-muted-foreground text-xs">{i + 1}</TableCell>
                              <TableCell className="sticky left-0 bg-background z-10">
                                <p className="text-xs font-medium leading-tight">{f.companyName}</p>
                                <span className="text-[10px] font-mono text-muted-foreground">{f.ticker}</span>
                              </TableCell>
                              <TableCell className="text-right font-mono text-xs">{fmtNum(f.currentPrice, { prefix: "₹" })}</TableCell>
                              <TableCell className="text-right font-mono text-xs">{fmtNum(f.marketCap ? f.marketCap / 1e7 : null, { decimals: 0 })}</TableCell>
                              <TableCell className="text-right font-mono text-xs">{fmtNum(f.trailingPE)}</TableCell>
                              <TableCell className="text-right font-mono text-xs">{fmtNum(f.priceToBook)}</TableCell>
                              <TableCell className="text-right font-mono text-xs">{fmtNum(f.evToEbitda)}</TableCell>
                              <TableCell className={`text-right font-mono text-xs ${colorVal(f.roce ? f.roce * 100 : null, 15, 10)}`}>{fmtNum(f.roce ? f.roce * 100 : null, { pct: true, decimals: 2 })}</TableCell>
                              <TableCell className={`text-right font-mono text-xs ${colorVal(f.roe ? f.roe * 100 : null, 15, 10)}`}>{fmtNum(f.roe ? f.roe * 100 : null, { pct: true, decimals: 2 })}</TableCell>
                              <TableCell className={`text-right font-mono text-xs ${colorVal(f.operatingMargin ? f.operatingMargin * 100 : null, 15, 8)}`}>{fmtNum(f.operatingMargin ? f.operatingMargin * 100 : null, { pct: true, decimals: 2 })}</TableCell>
                              <TableCell className={`text-right font-mono text-xs ${colorVal(f.netMargin ? f.netMargin * 100 : null, 10, 5)}`}>{fmtNum(f.netMargin ? f.netMargin * 100 : null, { pct: true, decimals: 2 })}</TableCell>
                              <TableCell className={`text-right font-mono text-xs ${colorVal(f.revenueGrowth ? f.revenueGrowth * 100 : null, 15, 5)}`}>{fmtNum(f.revenueGrowth ? f.revenueGrowth * 100 : null, { pct: true, decimals: 2 })}</TableCell>
                              <TableCell className={`text-right font-mono text-xs ${colorVal(f.epsGrowth ? f.epsGrowth * 100 : null, 15, 0)}`}>{fmtNum(f.epsGrowth ? f.epsGrowth * 100 : null, { pct: true, decimals: 2 })}</TableCell>
                              <TableCell className="text-right font-mono text-xs">{fmtNum(f.debtToEquity)}</TableCell>
                              <TableCell className="text-right font-mono text-xs">{fmtNum(f.dividendYield != null ? f.dividendYield * 100 : null, { pct: true, decimals: 2 })}</TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="sources">
            <Card>
              <CardContent className="pt-6">
                <div className="space-y-3">
                  {(activeTheme.sources || []).map((s: any, i: number) => (
                    <div key={s.id || i} className="flex items-start gap-3 p-3 rounded-lg border border-border">
                      <span className="text-xs font-mono text-muted-foreground mt-0.5">[{i + 1}]</span>
                      <div className="flex-1">
                        <p className="text-sm font-medium">{s.title}</p>
                        <p className="text-xs text-muted-foreground mt-1">{s.snippet}</p>
                        <div className="flex items-center gap-3 mt-2">
                          <span className="text-xs font-medium text-muted-foreground">{s.source}</span>
                          <span className="text-xs text-muted-foreground">{s.publishedAt}</span>
                          {s.url && (
                            <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary flex items-center gap-1">
                              Open <ExternalLink className="size-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  {(activeTheme.sources || []).length === 0 && (
                    <p className="text-sm text-muted-foreground text-center py-4">No sources available.</p>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="risks">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Risks & What Breaks the Thesis</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed whitespace-pre-wrap">{activeTheme.risksText || "No risks documented yet."}</p>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

function SectorSnapshot({ financials }: { financials: any[] }) {
  const vals = (key: string, mult = 1) => financials.map(f => f[key]).filter((v: any) => v != null && !isNaN(v)).map((v: number) => v * mult);
  const median = (arr: number[]) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const avg = (arr: number[]) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const range = (arr: number[]) => arr.length ? { min: Math.min(...arr), max: Math.max(...arr) } : null;

  const pe = vals("trailingPE");
  const roce = vals("roce", 100);
  const roe = vals("roe", 100);
  const opm = vals("operatingMargin", 100);
  const revGr = vals("revenueGrowth", 100);
  const de = vals("debtToEquity");
  const mcap = vals("marketCap").map(v => v / 1e7);
  const divYld = vals("dividendYield", 100);

  const metrics = [
    { label: "Median P/E", value: median(pe), fmt: (v: number) => v.toFixed(1) + "x", color: (v: number) => v < 20 ? "text-emerald-700 font-semibold" : v < 35 ? "text-amber-600" : "text-red-600" },
    { label: "Avg ROCE", value: avg(roce), fmt: (v: number) => v.toFixed(2) + "%", color: (v: number) => v >= 15 ? "text-emerald-700 font-semibold" : v >= 10 ? "text-amber-600" : "text-red-600" },
    { label: "Avg ROE", value: avg(roe), fmt: (v: number) => v.toFixed(2) + "%", color: (v: number) => v >= 15 ? "text-emerald-700 font-semibold" : v >= 10 ? "text-amber-600" : "text-red-600" },
    { label: "Avg OPM", value: avg(opm), fmt: (v: number) => v.toFixed(2) + "%", color: (v: number) => v >= 15 ? "text-emerald-700 font-semibold" : v >= 8 ? "text-amber-600" : "text-red-600" },
    { label: "Median Rev Growth", value: median(revGr), fmt: (v: number) => (v >= 0 ? "+" : "") + v.toFixed(2) + "%", color: (v: number) => v >= 15 ? "text-emerald-700 font-semibold" : v >= 5 ? "text-amber-600" : "text-red-600" },
    { label: "Avg D/E", value: avg(de), fmt: (v: number) => v.toFixed(2), color: (v: number) => v < 0.5 ? "text-emerald-700 font-semibold" : v < 1 ? "text-amber-600" : "text-red-600" },
    { label: "Avg Div Yield", value: avg(divYld), fmt: (v: number) => v.toFixed(2) + "%", color: () => "" },
    { label: "Total MCap", value: mcap.length ? mcap.reduce((a, b) => a + b, 0) : null, fmt: (v: number) => v >= 100000 ? (v / 100000).toFixed(0) + "L Cr" : v.toFixed(0) + " Cr", color: () => "" },
  ];

  const peRange = range(pe);
  const roceRange = range(roce);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {metrics.map(m => (
          <div key={m.label} className="p-2 rounded bg-muted/40 border border-border">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{m.label}</p>
            <p className={`text-sm font-mono font-semibold ${m.value != null ? m.color(m.value) : ""}`}>
              {m.value != null ? m.fmt(m.value) : "—"}
            </p>
          </div>
        ))}
      </div>
      {peRange && (
        <div className="text-[11px] text-muted-foreground px-1">
          P/E range: <span className="font-mono">{peRange.min.toFixed(1)}x</span> – <span className="font-mono">{peRange.max.toFixed(1)}x</span>
          {roceRange && <> &nbsp;|&nbsp; ROCE range: <span className="font-mono">{roceRange.min.toFixed(2)}%</span> – <span className="font-mono">{roceRange.max.toFixed(2)}%</span></>}
        </div>
      )}
    </div>
  );
}

function ScoreBar({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <div className="flex items-center gap-1.5 justify-center">
      <Progress value={value * 10} className="h-1.5 w-12" />
      <span className="text-xs font-mono text-muted-foreground">{value}/10</span>
    </div>
  );
}
