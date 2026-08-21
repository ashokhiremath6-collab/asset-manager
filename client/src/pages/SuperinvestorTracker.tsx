import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Upload, Users, TrendingUp, TrendingDown, Minus, ChevronsUpDown, Check } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { cn } from "@/lib/utils";

interface InvestorSummary { investorName: string; snapshots: string[]; latestDate: string; holdingsCount: number; }
interface Holding { id: string; investorName: string; asOfDate: string; ticker: string | null; companyName: string; sector: string | null; holdingPct: number | null; shares: number | null; marketValueCr: number | null; }
interface MovementRow { companyName: string; ticker: string | null; sector: string | null; prevPct: number | null; currPct: number | null; deltaPct: number | null; prevShares: number | null; currShares: number | null; deltaShares: number | null; action: "NEW" | "EXIT" | "ADDED" | "REDUCED" | "UNCHANGED"; }
interface MovementResp { fromDate: string | null; toDate: string | null; rows: MovementRow[]; }
interface OverlapRow { companyName: string; ticker: string | null; sector: string | null; count: number; investors: Array<{ investorName: string; asOfDate: string; holdingPct: number | null }>; }

const fmtPct = (n: number | null) => n == null ? "—" : `${n.toFixed(2)}%`;
const fmtNum = (n: number | null) => n == null ? "—" : n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
const fmtCr = (n: number | null) => n == null ? "—" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;

function InvestorPicker({ value, onChange, options, placeholder, testId }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string; testId: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const filtered = options.filter((n) => !query.trim() || n.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQuery(""); }}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="w-[280px] justify-between font-normal" data-testid={testId}>
          <span className={cn("truncate", !value && "text-muted-foreground")}>{value || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-0" align="start" side="top" sideOffset={4} avoidCollisions={false}>
        <div className="flex flex-col">
          <div className="border-b p-2">
            <Input autoFocus placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} className="h-8" />
          </div>
          <div style={{ maxHeight: 320, overflowY: "auto" }} className="py-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-2 text-sm text-muted-foreground">No match.</div>
            ) : filtered.map((n) => (
              <button key={n} type="button" onClick={() => { onChange(n); setOpen(false); }} className="flex w-full items-center px-3 py-1.5 text-sm hover:bg-accent text-left" data-testid={`${testId}-option-${n}`}>
                <Check className={cn("mr-2 h-4 w-4 shrink-0", value === n ? "opacity-100" : "opacity-0")} />
                <span className="truncate">{n}</span>
              </button>
            ))}
          </div>
          <div className="border-t px-3 py-1.5 text-xs text-muted-foreground">{options.length} investors · scroll for more</div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default function SuperinvestorTracker() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useState("portfolio");
  const [selectedInvestor, setSelectedInvestor] = useState<string>("");
  const [overlapSelected, setOverlapSelected] = useState<string[]>([]);
  const [uploadName, setUploadName] = useState("");
  const [uploadDate, setUploadDate] = useState("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [nameOpen, setNameOpen] = useState(false);

  const famousQ = useQuery<string[]>({ queryKey: ["/api/superinvestors/famous"], staleTime: 60_000, refetchOnMount: true });
  const investorsQ = useQuery<InvestorSummary[]>({ queryKey: ["/api/superinvestors/list"] });

  const portfolioQ = useQuery<Holding[]>({
    queryKey: ["/api/superinvestors/portfolio", selectedInvestor],
    enabled: !!selectedInvestor,
    queryFn: async () => {
      const r = await fetch(`/api/superinvestors/portfolio?name=${encodeURIComponent(selectedInvestor)}`);
      if (!r.ok) throw new Error("failed"); return r.json();
    },
  });

  const movementQ = useQuery<MovementResp>({
    queryKey: ["/api/superinvestors/movement", selectedInvestor],
    enabled: !!selectedInvestor && tab === "movement",
    queryFn: async () => {
      const r = await fetch(`/api/superinvestors/movement?name=${encodeURIComponent(selectedInvestor)}`);
      if (!r.ok) throw new Error("failed"); return r.json();
    },
  });

  const overlapQ = useQuery<OverlapRow[]>({
    queryKey: ["/api/superinvestors/overlap", overlapSelected.join("|")],
    enabled: tab === "overlap" && overlapSelected.length >= 2,
    queryFn: async () => {
      const r = await fetch(`/api/superinvestors/overlap?names=${encodeURIComponent(overlapSelected.join("|"))}`);
      if (!r.ok) throw new Error("failed"); return r.json();
    },
  });

  const uploadM = useMutation({
    mutationFn: async () => {
      if (!uploadFile || !uploadName.trim()) throw new Error("Investor name and CSV file are required");
      const fd = new FormData();
      fd.append("file", uploadFile);
      fd.append("investorName", uploadName.trim());
      if (uploadDate.trim()) fd.append("asOfDate", uploadDate.trim());
      const r = await fetch("/api/superinvestors/upload", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Upload failed");
      return j;
    },
    onSuccess: (j) => {
      const dates: string[] = j.dates || [];
      const range = dates.length > 1 ? `${dates.length} quarters (${dates[0]} → ${dates[dates.length - 1]})` : (dates[0] || "");
      toast({ title: "Upload complete", description: `${j.inserted} rows saved for ${j.investorName} across ${range}` });
      setUploadFile(null); setUploadName(""); setUploadDate("");
      const fi = document.getElementById("si-upload-file") as HTMLInputElement | null;
      if (fi) fi.value = "";
      qc.invalidateQueries({ queryKey: ["/api/superinvestors/list"] });
      qc.invalidateQueries({ queryKey: ["/api/superinvestors/portfolio"] });
      qc.invalidateQueries({ queryKey: ["/api/superinvestors/movement"] });
      qc.invalidateQueries({ queryKey: ["/api/superinvestors/overlap"] });
    },
    onError: (e: any) => toast({ title: "Upload failed", description: e.message, variant: "destructive" }),
  });

  const deleteM = useMutation({
    mutationFn: async ({ name, date }: { name: string; date: string }) => {
      const r = await fetch(`/api/superinvestors/snapshot?name=${encodeURIComponent(name)}&date=${encodeURIComponent(date)}`, { method: "DELETE" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Delete failed");
      return j;
    },
    onSuccess: () => {
      toast({ title: "Snapshot deleted" });
      qc.invalidateQueries({ queryKey: ["/api/superinvestors/list"] });
      qc.invalidateQueries({ queryKey: ["/api/superinvestors/portfolio"] });
    },
    onError: (e: any) => toast({ title: "Delete failed", description: e.message, variant: "destructive" }),
  });

  const allKnownInvestors = useMemo(() => {
    const set = new Set<string>();
    (investorsQ.data || []).forEach((i) => set.add(i.investorName));
    (famousQ.data || []).forEach((n) => set.add(n));
    return Array.from(set).sort();
  }, [investorsQ.data, famousQ.data]);

  const totalCurr = portfolioQ.data?.reduce((s, h) => s + (h.marketValueCr || 0), 0) || 0;

  return (
    <div className="container mx-auto p-6 space-y-6" data-testid="page-superinvestor-tracker">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Smart Investor Tracker</h1>
        <p className="text-muted-foreground mt-1">Track famous Indian investors' portfolios, quarterly movements, and overlap. Upload Trendlyne CSV exports below.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Upload className="h-5 w-5" /> Upload Holdings Snapshot</CardTitle>
          <CardDescription>
            Export an investor's portfolio CSV from Trendlyne (e.g. <code className="text-xs">trendlyne.com/superstars/&lt;investor-slug&gt;/</code> → "Download CSV"), then upload it here.
            A single Trendlyne CSV typically contains 4–12 quarters of history, so <strong>one upload populates the entire timeline</strong> — the Movement tab works immediately. The "As-of date" is only used as a fallback when the CSV has no date columns.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <Label htmlFor="si-upload-name">Investor name</Label>
              <Popover open={nameOpen} onOpenChange={setNameOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="si-upload-name"
                    data-testid="input-upload-name"
                    variant="outline"
                    role="combobox"
                    aria-expanded={nameOpen}
                    className="w-full justify-between font-normal"
                  >
                    <span className={cn("truncate", !uploadName && "text-muted-foreground")}>
                      {uploadName || "Pick or type an investor"}
                    </span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-[--radix-popover-trigger-width] p-0"
                  align="start"
                  side="top"
                  sideOffset={4}
                  avoidCollisions={false}
                >
                  <div className="flex flex-col">
                    <div className="border-b p-2">
                      <Input
                        autoFocus
                        placeholder="Search or type a new name…"
                        value={uploadName}
                        onChange={(e) => setUploadName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") setNameOpen(false); }}
                        className="h-8"
                      />
                    </div>
                    <div style={{ maxHeight: 320, overflowY: "auto" }} className="py-1">
                      {(() => {
                        const q = uploadName.trim().toLowerCase();
                        const filtered = (famousQ.data || []).filter((n) => !q || n.toLowerCase().includes(q));
                        if (filtered.length === 0) {
                          return (
                            <div className="px-3 py-2 text-sm text-muted-foreground">
                              No match. Click Upload to use "{uploadName}" as a new investor.
                            </div>
                          );
                        }
                        return filtered.map((n) => (
                          <button
                            key={n}
                            type="button"
                            data-testid={`option-investor-${n}`}
                            onClick={() => { setUploadName(n); setNameOpen(false); }}
                            className="flex w-full items-center px-3 py-1.5 text-sm hover:bg-accent text-left"
                          >
                            <Check className={cn("mr-2 h-4 w-4 shrink-0", uploadName === n ? "opacity-100" : "opacity-0")} />
                            <span className="truncate">{n}</span>
                          </button>
                        ));
                      })()}
                    </div>
                    <div className="border-t px-3 py-1.5 text-xs text-muted-foreground">
                      {(famousQ.data || []).length} investors · scroll for more
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
            <div>
              <Label htmlFor="si-upload-date">As-of date <span className="text-xs text-muted-foreground">(optional fallback)</span></Label>
              <Input id="si-upload-date" data-testid="input-upload-date" type="date" value={uploadDate} onChange={(e) => setUploadDate(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="si-upload-file">CSV file</Label>
              <Input id="si-upload-file" data-testid="input-upload-file" type="file" accept=".csv,text/csv" onChange={(e) => setUploadFile(e.target.files?.[0] || null)} />
            </div>
            <Button onClick={() => uploadM.mutate()} disabled={uploadM.isPending || !uploadFile || !uploadName} data-testid="button-upload">
              {uploadM.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Upload className="h-4 w-4 mr-2" />}Upload
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Users className="h-5 w-5" /> Loaded Investors ({investorsQ.data?.length ?? 0})</CardTitle></CardHeader>
        <CardContent>
          {investorsQ.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> :
            !investorsQ.data?.length ? <div className="text-sm text-muted-foreground">No investor data yet. Upload a CSV above to get started.</div> :
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {investorsQ.data.map((inv) => (
                <div key={inv.investorName} className="flex items-center justify-between p-3 border rounded-md hover:bg-accent" data-testid={`row-investor-${inv.investorName}`}>
                  <div className="min-w-0 flex-1">
                    <button className="font-medium text-left hover:underline truncate block w-full" onClick={() => { setSelectedInvestor(inv.investorName); setTab("portfolio"); }} data-testid={`button-select-${inv.investorName}`}>{inv.investorName}</button>
                    <div className="text-xs text-muted-foreground">{inv.holdingsCount} holdings · latest {inv.latestDate} · {inv.snapshots.length} snapshot{inv.snapshots.length === 1 ? "" : "s"}</div>
                  </div>
                  <DeleteActionMenu
                    itemLabel={`snapshot (${inv.latestDate})`}
                    onDelete={() => {
                      if (confirm(`Delete latest snapshot (${inv.latestDate}) for ${inv.investorName}?`)) {
                        deleteM.mutate({ name: inv.investorName, date: inv.latestDate });
                      }
                    }}
                    triggerLabel={`${inv.investorName} actions`}
                    triggerTestId={`button-delete-${inv.investorName}`}
                  />
                </div>
              ))}
            </div>
          }
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="portfolio" data-testid="tab-portfolio">Portfolio</TabsTrigger>
          <TabsTrigger value="movement" data-testid="tab-movement">Q-o-Q Movement</TabsTrigger>
          <TabsTrigger value="overlap" data-testid="tab-overlap">Overlap</TabsTrigger>
        </TabsList>

        <TabsContent value="portfolio" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Holdings</CardTitle>
              <div className="flex gap-2 items-center pt-2">
                <Label className="text-sm">Investor:</Label>
                <InvestorPicker value={selectedInvestor} onChange={setSelectedInvestor} options={allKnownInvestors} placeholder="Pick an investor" testId="select-portfolio-investor" />
              </div>
            </CardHeader>
            <CardContent>
              {!selectedInvestor ? <div className="text-sm text-muted-foreground">Pick an investor to view holdings.</div> :
                portfolioQ.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> :
                !portfolioQ.data?.length ? <div className="text-sm text-muted-foreground">No holdings found. Upload a snapshot for this investor first.</div> :
                <>
                  <div className="text-sm text-muted-foreground mb-3">As of <strong>{portfolioQ.data[0]?.asOfDate}</strong> · {portfolioQ.data.length} holdings · Total value <strong>{fmtCr(totalCurr)}</strong></div>
                  <Table>
                    <TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Ticker</TableHead><TableHead>Sector</TableHead><TableHead className="text-right">Holding %</TableHead><TableHead className="text-right">Shares</TableHead><TableHead className="text-right">Value (Cr)</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {[...portfolioQ.data].sort((a, b) => (b.marketValueCr ?? 0) - (a.marketValueCr ?? 0)).map((h) => (
                        <TableRow key={h.id} data-testid={`row-holding-${h.id}`}>
                          <TableCell className="font-medium">{h.companyName}</TableCell>
                          <TableCell className="font-mono text-xs">{h.ticker || "—"}</TableCell>
                          <TableCell className="text-xs">{h.sector || "—"}</TableCell>
                          <TableCell className="text-right">{fmtPct(h.holdingPct)}</TableCell>
                          <TableCell className="text-right">{fmtNum(h.shares)}</TableCell>
                          <TableCell className="text-right">{fmtCr(h.marketValueCr)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </>
              }
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="movement" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Quarter-over-Quarter Movement</CardTitle>
              <div className="flex gap-2 items-center pt-2">
                <Label className="text-sm">Investor:</Label>
                <InvestorPicker value={selectedInvestor} onChange={setSelectedInvestor} options={allKnownInvestors} placeholder="Pick an investor" testId="select-movement-investor" />
              </div>
            </CardHeader>
            <CardContent>
              {!selectedInvestor ? <div className="text-sm text-muted-foreground">Pick an investor to view movement.</div> :
                movementQ.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> :
                !movementQ.data?.rows.length ? <div className="text-sm text-muted-foreground">No movement data available. You need at least 2 snapshots to compute Q-o-Q deltas.</div> :
                <>
                  <div className="text-sm text-muted-foreground mb-3">Comparing <strong>{movementQ.data.fromDate || "(none)"}</strong> → <strong>{movementQ.data.toDate}</strong> · {movementQ.data.rows.length} changes</div>
                  <Table>
                    <TableHeader><TableRow><TableHead>Action</TableHead><TableHead>Company</TableHead><TableHead>Ticker</TableHead><TableHead className="text-right">Prev %</TableHead><TableHead className="text-right">Curr %</TableHead><TableHead className="text-right">Δ %</TableHead><TableHead className="text-right">Δ Shares</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {movementQ.data.rows.map((r, i) => {
                        const variant: any = r.action === "NEW" || r.action === "ADDED" ? "default" : r.action === "EXIT" || r.action === "REDUCED" ? "destructive" : "secondary";
                        const Icon = r.action === "NEW" || r.action === "ADDED" ? TrendingUp : r.action === "EXIT" || r.action === "REDUCED" ? TrendingDown : Minus;
                        return (
                          <TableRow key={i} data-testid={`row-movement-${i}`}>
                            <TableCell><Badge variant={variant} className="gap-1"><Icon className="h-3 w-3" />{r.action}</Badge></TableCell>
                            <TableCell className="font-medium">{r.companyName}</TableCell>
                            <TableCell className="font-mono text-xs">{r.ticker || "—"}</TableCell>
                            <TableCell className="text-right">{fmtPct(r.prevPct)}</TableCell>
                            <TableCell className="text-right">{fmtPct(r.currPct)}</TableCell>
                            <TableCell className={`text-right font-medium ${(r.deltaPct ?? 0) > 0 ? "text-green-600" : (r.deltaPct ?? 0) < 0 ? "text-red-600" : ""}`}>{r.deltaPct == null ? "—" : `${r.deltaPct > 0 ? "+" : ""}${r.deltaPct.toFixed(2)}%`}</TableCell>
                            <TableCell className="text-right">{r.deltaShares == null ? "—" : `${r.deltaShares > 0 ? "+" : ""}${fmtNum(r.deltaShares)}`}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </>
              }
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="overlap" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Common Holdings Across Investors</CardTitle>
              <CardDescription>Companies held by 2 or more of the selected investors (latest snapshot each).</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-4">
                <Label className="text-sm mb-2 block">Select investors (click to toggle):</Label>
                <div className="flex flex-wrap gap-2">
                  {(investorsQ.data || []).map((inv) => {
                    const sel = overlapSelected.includes(inv.investorName);
                    return (
                      <Button key={inv.investorName} size="sm" variant={sel ? "default" : "outline"} onClick={() => setOverlapSelected((p) => sel ? p.filter((n) => n !== inv.investorName) : [...p, inv.investorName])} data-testid={`button-overlap-toggle-${inv.investorName}`}>{inv.investorName}</Button>
                    );
                  })}
                </div>
                {!investorsQ.data?.length && <div className="text-sm text-muted-foreground">Upload data for at least 2 investors first.</div>}
              </div>
              {overlapSelected.length < 2 ? <div className="text-sm text-muted-foreground">Select at least 2 investors above.</div> :
                overlapQ.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> :
                !overlapQ.data?.length ? <div className="text-sm text-muted-foreground">No overlapping holdings among the {overlapSelected.length} selected investors.</div> :
                <Table>
                  <TableHeader><TableRow><TableHead className="w-16 text-center">#</TableHead><TableHead>Company</TableHead><TableHead>Ticker</TableHead><TableHead>Held by</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {overlapQ.data.map((r, i) => (
                      <TableRow key={i} data-testid={`row-overlap-${i}`}>
                        <TableCell className="text-center"><Badge variant="default">{r.count}</Badge></TableCell>
                        <TableCell className="font-medium">{r.companyName}</TableCell>
                        <TableCell className="font-mono text-xs">{r.ticker || "—"}</TableCell>
                        <TableCell><div className="flex flex-wrap gap-1">{r.investors.map((inv) => <Badge key={inv.investorName} variant="secondary" className="text-xs">{inv.investorName} {inv.holdingPct != null ? `(${inv.holdingPct.toFixed(2)}%)` : ""}</Badge>)}</div></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              }
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
