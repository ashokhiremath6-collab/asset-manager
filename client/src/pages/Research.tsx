import { useState, useEffect } from "react";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Search, Plus, Building2, TrendingUp, Newspaper, FileText, Target, BookOpen, ArrowLeft, X, ExternalLink, Users, BarChart3 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

function formatNum(val: number | null | undefined, opts?: { pct?: boolean; crore?: boolean; decimals?: number }) {
  if (val === null || val === undefined) return "—";
  if (opts?.pct) return `${(val * 100).toFixed(opts.decimals ?? 1)}%`;
  if (opts?.crore && Math.abs(val) >= 10000000) return `₹${(val / 10000000).toFixed(2)} Cr`;
  if (opts?.crore && Math.abs(val) >= 100000) return `₹${(val / 100000).toFixed(2)} L`;
  if (opts?.crore) return `₹${val.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  return val.toFixed(opts?.decimals ?? 2);
}

export default function Research() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedCompany, setSelectedCompany] = useState<any>(null);
  const [showManualAdd, setShowManualAdd] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualTicker, setManualTicker] = useState("");

  const { data: companies } = useQuery({
    queryKey: ["companies"],
    queryFn: api.getCompanies,
  });

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const results = await api.searchSecurities(searchQuery);
      setSearchResults(results);
    } catch (err) {
      toast({ title: "Search failed", variant: "destructive" });
    } finally {
      setSearching(false);
    }
  };

  const handleSelectResult = async (result: any) => {
    try {
      const existing = (companies || []).find(
        (c: any) => c.ticker === result.ticker
      );
      if (existing) {
        setSelectedCompany(existing);
      } else {
        const created = await api.createCompany({
          name: result.name,
          ticker: result.ticker,
          exchange: result.exchange,
          market: result.market,
          currency: result.currency,
        });
        queryClient.invalidateQueries({ queryKey: ["companies"] });
        setSelectedCompany(created);
      }
      setSearchResults([]);
      setSearchQuery("");
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  const handleManualAdd = async () => {
    if (!manualName.trim()) return;
    try {
      const created = await api.createCompany({
        name: manualName,
        ticker: manualTicker || null,
      });
      queryClient.invalidateQueries({ queryKey: ["companies"] });
      setSelectedCompany(created);
      setShowManualAdd(false);
      setManualName("");
      setManualTicker("");
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  if (selectedCompany) {
    return <CompanyDossier company={selectedCompany} onBack={() => setSelectedCompany(null)} />;
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-research-title">Research</h2>
        <p className="text-muted-foreground">Search for companies and build your investment thesis.</p>
      </div>

      <div className="flex gap-3 max-w-2xl">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search company name or ticker..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            className="pl-10"
            data-testid="input-search-company"
          />
        </div>
        <Button onClick={handleSearch} disabled={searching} data-testid="button-search">
          {searching ? "Searching..." : "Search"}
        </Button>
        <Button variant="outline" onClick={() => setShowManualAdd(true)} data-testid="button-manual-add">
          <Plus className="mr-1 h-4 w-4" /> Manual
        </Button>
      </div>

      {searchResults.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Search Results</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {searchResults.map((r: any, i: number) => (
                <button
                  key={i}
                  onClick={() => handleSelectResult(r)}
                  className="w-full flex items-center justify-between p-3 rounded-lg hover:bg-muted/50 transition-colors text-left border border-border"
                  data-testid={`button-result-${i}`}
                >
                  <div className="flex items-center gap-3">
                    <Building2 className="size-5 text-muted-foreground" />
                    <div>
                      <p className="font-medium text-sm">{r.name}</p>
                      <p className="text-xs text-muted-foreground">{r.exchange} • {r.market}</p>
                    </div>
                  </div>
                  <Badge variant="outline" className="font-mono text-xs">{r.ticker}</Badge>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {(companies || []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your Companies</CardTitle>
            <CardDescription>Companies you've researched</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(companies || []).map((c: any) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedCompany(c)}
                  className="p-3 rounded-lg border border-border hover:bg-muted/50 transition-colors text-left"
                  data-testid={`button-company-${c.id}`}
                >
                  <p className="font-medium text-sm">{c.name}</p>
                  <div className="flex items-center gap-2 mt-1">
                    {c.ticker && <Badge variant="outline" className="text-xs font-mono">{c.ticker}</Badge>}
                    {c.sector && <span className="text-xs text-muted-foreground">{c.sector}</span>}
                  </div>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={showManualAdd} onOpenChange={setShowManualAdd}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Company Manually</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Input placeholder="Company name" value={manualName} onChange={(e) => setManualName(e.target.value)} data-testid="input-manual-name" />
            <Input placeholder="NSE Ticker (e.g. RELIANCE)" value={manualTicker} onChange={(e) => setManualTicker(e.target.value)} data-testid="input-manual-ticker" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowManualAdd(false)}>Cancel</Button>
            <Button onClick={handleManualAdd} data-testid="button-save-manual">Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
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

function CompanyDossier({ company, onBack }: { company: any; onBack: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: metrics, isLoading: metricsLoading } = useQuery({
    queryKey: ["metrics", company.id],
    queryFn: () => api.getCompanyMetrics(company.id),
    enabled: !!company.ticker,
    staleTime: 5 * 60 * 1000,
  });

  const { data: news, isLoading: newsLoading } = useQuery({
    queryKey: ["news", company.id],
    queryFn: () => api.getCompanyNews(company.id),
    enabled: !!company.ticker,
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

  const hasMetrics = metrics && !metrics.error;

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
            {hasMetrics && metrics.currentPrice && (
              <span className="font-mono text-sm font-semibold ml-2">
                ₹{metrics.currentPrice.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
              </span>
            )}
          </div>
        </div>
        <Button size="sm" onClick={() => setShowDecisionForm(true)} data-testid="button-new-decision">
          <Plus className="mr-1 h-4 w-4" /> Decision Entry
        </Button>
      </div>

      <Tabs defaultValue="metrics" className="w-full">
        <TabsList className="grid w-full grid-cols-6">
          <TabsTrigger value="metrics"><BarChart3 className="size-3.5 mr-1.5" />Metrics</TabsTrigger>
          <TabsTrigger value="peers"><Users className="size-3.5 mr-1.5" />Peers</TabsTrigger>
          <TabsTrigger value="news"><Newspaper className="size-3.5 mr-1.5" />News</TabsTrigger>
          <TabsTrigger value="thesis"><FileText className="size-3.5 mr-1.5" />Notes</TabsTrigger>
          <TabsTrigger value="catalysts"><Target className="size-3.5 mr-1.5" />Catalysts</TabsTrigger>
          <TabsTrigger value="journal"><BookOpen className="size-3.5 mr-1.5" />Journal</TabsTrigger>
        </TabsList>

        {/* Metrics Tab */}
        <TabsContent value="metrics" className="mt-4">
          {!company.ticker ? (
            <Card><CardContent className="py-8 text-center text-muted-foreground text-sm">Add a ticker to this company to fetch live metrics.</CardContent></Card>
          ) : metricsLoading ? (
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
                  <MetricRow label="Market Cap" value={formatNum(metrics?.marketCap, { crore: true })} />
                  <MetricRow label="Trailing P/E" value={formatNum(metrics?.trailingPE, { decimals: 1 })} />
                  <MetricRow label="Forward P/E" value={formatNum(metrics?.forwardPE, { decimals: 1 })} />
                  <MetricRow label="EV/EBITDA" value={formatNum(metrics?.evToEbitda, { decimals: 1 })} />
                  <MetricRow label="P/B" value={formatNum(metrics?.priceToBook, { decimals: 2 })} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Profitability & Growth</CardTitle>
                </CardHeader>
                <CardContent>
                  <MetricRow label="ROE" value={formatNum(metrics?.roe, { pct: true })} />
                  <MetricRow label="Operating Margin" value={formatNum(metrics?.operatingMargin, { pct: true })} />
                  <MetricRow label="Net Margin" value={formatNum(metrics?.netMargin, { pct: true })} />
                  <MetricRow label="EPS Growth (QoQ)" value={formatNum(metrics?.epsGrowth, { pct: true })} />
                  <MetricRow label="Revenue Growth" value={formatNum(metrics?.revenueGrowth, { pct: true })} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Price & Risk</CardTitle>
                </CardHeader>
                <CardContent>
                  <MetricRow label="Current Price" value={metrics?.currentPrice ? `₹${metrics.currentPrice.toLocaleString("en-IN")}` : "—"} />
                  <MetricRow label="52W High" value={metrics?.fiftyTwoWeekHigh ? `₹${metrics.fiftyTwoWeekHigh.toLocaleString("en-IN")}` : "—"} />
                  <MetricRow label="52W Low" value={metrics?.fiftyTwoWeekLow ? `₹${metrics.fiftyTwoWeekLow.toLocaleString("en-IN")}` : "—"} />
                  <MetricRow label="Beta" value={formatNum(metrics?.beta, { decimals: 2 })} />
                  <MetricRow label="Dividend Yield" value={formatNum(metrics?.dividendYield, { pct: true })} />
                  <MetricRow label="D/E Ratio" value={formatNum(metrics?.debtToEquity, { decimals: 1 })} />
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>

        {/* Peers Tab */}
        <TabsContent value="peers" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Peer Set</CardTitle>
              <CardDescription>Add peers to compare fundamentals side-by-side</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input value={newPeerName} onChange={(e) => setNewPeerName(e.target.value)} placeholder="Peer company name" className="flex-1" data-testid="input-peer-name" />
                <Input value={newPeerTicker} onChange={(e) => setNewPeerTicker(e.target.value)} placeholder="NSE Ticker" className="w-40" data-testid="input-peer-ticker" />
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

          {/* Comps Table */}
          {company.ticker && (peersList || []).length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Comps Table</CardTitle>
              </CardHeader>
              <CardContent>
                {compsLoading ? (
                  <Skeleton className="h-40" />
                ) : (peerComps || []).length > 0 ? (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Company</TableHead>
                          <TableHead className="text-right">Mkt Cap</TableHead>
                          <TableHead className="text-right">Tr. P/E</TableHead>
                          <TableHead className="text-right">Fwd P/E</TableHead>
                          <TableHead className="text-right">EV/EBITDA</TableHead>
                          <TableHead className="text-right">P/B</TableHead>
                          <TableHead className="text-right">ROE</TableHead>
                          <TableHead className="text-right">Net Margin</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(peerComps || []).map((p: any) => (
                          <TableRow key={p.ticker} className={p.isSubject ? "bg-primary/5 font-semibold" : ""}>
                            <TableCell>
                              <div>
                                <span className="text-sm">{p.name}</span>
                                <span className="text-[10px] font-mono text-muted-foreground ml-1.5">{p.ticker}</span>
                              </div>
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs">{formatNum(p.marketCap, { crore: true })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{formatNum(p.trailingPE, { decimals: 1 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{formatNum(p.forwardPE, { decimals: 1 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{formatNum(p.evToEbitda, { decimals: 1 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{formatNum(p.priceToBook, { decimals: 2 })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{formatNum(p.roe, { pct: true })}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{formatNum(p.netMargin, { pct: true })}</TableCell>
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

        {/* News Tab */}
        <TabsContent value="news" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Latest News</CardTitle>
            </CardHeader>
            <CardContent>
              {!company.ticker ? (
                <p className="text-sm text-muted-foreground text-center py-4">Add a ticker to fetch news.</p>
              ) : newsLoading ? (
                <div className="space-y-3">{[1,2,3,4,5].map(i => <Skeleton key={i} className="h-16" />)}</div>
              ) : (news || []).length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">No recent news found.</p>
              ) : (
                <div className="space-y-2">
                  {(news || []).map((n: any, i: number) => (
                    <a
                      key={i}
                      href={n.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-start gap-3 p-3 rounded-lg border border-border hover:bg-muted/50 transition-colors"
                      data-testid={`link-news-${i}`}
                    >
                      <Newspaper className="size-4 text-muted-foreground mt-0.5 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium leading-snug line-clamp-2">{n.title}</p>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-[10px] text-muted-foreground">{n.source}</span>
                          {n.publishedAt && (
                            <span className="text-[10px] text-muted-foreground">
                              {new Date(n.publishedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                            </span>
                          )}
                        </div>
                      </div>
                      <ExternalLink className="size-3.5 text-muted-foreground shrink-0 mt-1" />
                    </a>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Notes/Thesis Tab */}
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
                  <label className="text-sm font-medium mb-1.5 block text-emerald-600">Bull Case</label>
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

        {/* Catalysts & Triggers Tab */}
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

        {/* Journal Tab */}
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

      {/* Decision Entry Dialog */}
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
