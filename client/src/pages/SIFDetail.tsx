import { useState } from "react";
import { useParams, Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeft, ExternalLink, Plus, Pencil } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { SifMasterEditDialog } from "@/components/SifAdminDialog";
import { SifNavUploadDialog, SifHoldingsUploadDialog, SifEventDialog, SifManagerDialog } from "@/components/SifAdminDialog";
import { useToast } from "@/hooks/use-toast";
import { ValuationStatus } from "@/components/ValuationStatus";

interface SifMaster {
  id: string;
  amc: string;
  name: string;
  shortName: string | null;
  sebiCategory: string | null;
  strategyType: string | null;
  structure: string | null;
  intervalWindowDays: number | null;
  minInvestmentInr: number | null;
  minTopUpInr: number | null;
  benchmark: string | null;
  launchDate: string | null;
  expenseRatioPct: number | null;
  performanceFeeTerms: string | null;
  exitLoad: string | null;
  lockInMonths: number | null;
  derivativeGrossLimitPct: number | null;
  shortExposureLimitPct: number | null;
  unhedgedShortLimitPct: number | null;
  singleIssuerLimitPct: number | null;
  sectorLimitPct: number | null;
  factsheetUrl: string | null;
  sidUrl: string | null;
  kimUrl: string | null;
  aumInrCr: number | null;
  aumAsOf: string | null;
  isActive: boolean;
}
interface NavRow { id: string; asOfDate: string | null; nav: number | null; source: string | null; }
interface Holding { id: string; asOfDate: string; instrumentName: string; isin: string | null; instrumentType: string | null; weightPct: number | null; notionalPct: number | null; }
interface EventRow { id: string; eventDate: string; eventType: string | null; summary: string; sourceUrl: string | null; }
interface ManagerRow { id: string; managerName: string; startDate: string | null; endDate: string | null; isCurrent: boolean; }
interface User { id: string; username: string; isSystemAdmin?: boolean; }

function fmt(n: number | null | undefined, suffix = ""): string {
  if (n == null) return "—";
  return `${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}${suffix}`;
}
function fmtPct(n: number | null | undefined): string {
  return n == null ? "—" : `${n.toFixed(2)}%`;
}
function fmtInr(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return `₹${n.toLocaleString("en-IN")}`;
}

function parseStatementDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const text = String(value).trim();
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  const time = dmy
    ? Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))
    : Date.parse(text);
  return Number.isFinite(time) ? time : null;
}

function isStatementNavStale(value: string | null | undefined): boolean {
  const time = parseStatementDate(value);
  return time != null && Date.now() - time > 365 * 24 * 60 * 60 * 1000;
}

function getStatementNavDate(value: string | null | undefined): string | null {
  return parseStatementDate(value) == null ? null : value || null;
}

function FieldCard({ label, value, testId }: { label: string; value: React.ReactNode; testId?: string }) {
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-sm font-medium">{value ?? "—"}</div>
    </div>
  );
}

export default function SIFDetail() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const qc = useQueryClient();
  const { toast } = useToast();
  const [editOpen, setEditOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [holdingsOpen, setHoldingsOpen] = useState(false);
  const [eventOpen, setEventOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | undefined>(undefined);

  const { data: user } = useQuery<User>({
    queryKey: ["/api/user"],
    queryFn: async () => (await fetch("/api/user", { credentials: "include" })).json(),
    staleTime: Infinity,
  });
  const isAdmin = user?.isSystemAdmin === true;

  const { data: sif, isLoading } = useQuery<SifMaster>({
    queryKey: [`/api/sif/${id}`],
    queryFn: async () => {
      const r = await fetch(`/api/sif/${id}`, { credentials: "include" });
      if (!r.ok) throw new Error("Not found");
      return r.json();
    },
    enabled: !!id,
  });

  const { data: navHistory } = useQuery<NavRow[]>({
    queryKey: [`/api/sif/${id}/nav-history`],
    queryFn: async () => (await fetch(`/api/sif/${id}/nav-history`, { credentials: "include" })).json(),
    enabled: !!id,
  });
  const { data: disclosureDates } = useQuery<{ dates: string[] }>({
    queryKey: [`/api/sif/${id}/holdings-disclosure`, "dates"],
    queryFn: async () => (await fetch(`/api/sif/${id}/holdings-disclosure?dates=1`, { credentials: "include" })).json(),
    enabled: !!id,
  });
  const { data: holdings } = useQuery<Holding[]>({
    queryKey: [`/api/sif/${id}/holdings-disclosure`, selectedDate ?? "latest"],
    queryFn: async () => {
      const url = selectedDate
        ? `/api/sif/${id}/holdings-disclosure?asOf=${selectedDate}`
        : `/api/sif/${id}/holdings-disclosure`;
      return (await fetch(url, { credentials: "include" })).json();
    },
    enabled: !!id,
  });
  const { data: events } = useQuery<EventRow[]>({
    queryKey: [`/api/sif/${id}/disclosure-events`],
    queryFn: async () => (await fetch(`/api/sif/${id}/disclosure-events`, { credentials: "include" })).json(),
    enabled: !!id,
  });
  const { data: managers } = useQuery<ManagerRow[]>({
    queryKey: [`/api/sif/${id}/manager-history`],
    queryFn: async () => (await fetch(`/api/sif/${id}/manager-history`, { credentials: "include" })).json(),
    enabled: !!id,
  });

  const deleteMut = useMutation({
    mutationFn: async () => {
      const r = await fetch(`/api/sif/admin/master/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!r.ok) throw new Error((await r.json()).message || "Delete failed");
    },
    onSuccess: () => {
      toast({ title: "SIF deleted" });
      qc.invalidateQueries({ queryKey: ["/api/sif"] });
      window.location.href = "/sif";
    },
    onError: (e: any) => toast({ title: "Delete failed", description: e.message, variant: "destructive" }),
  });

  if (isLoading) {
    return <div className="p-6"><Skeleton className="h-32 w-full" /></div>;
  }
  if (!sif) {
    return (
      <div className="p-6 space-y-4">
        <Link href="/sif"><Button variant="ghost" size="sm"><ArrowLeft className="size-4 mr-1" />Back</Button></Link>
        <div className="text-muted-foreground">SIF not found.</div>
      </div>
    );
  }

  const navChartData = (navHistory ?? [])
    .slice()
    .reverse()
    .filter((r) => r.asOfDate && r.nav != null)
    .map((r) => ({ date: r.asOfDate, nav: r.nav }));
  const latestNav = (navHistory ?? [])
    .slice()
    .sort((a, b) => (parseStatementDate(b.asOfDate) ?? -Infinity) - (parseStatementDate(a.asOfDate) ?? -Infinity))[0] ?? null;

  return (
    <div className="p-6 space-y-6" data-testid={`page-sif-detail-${id}`}>
      <div>
        <Link href="/sif"><Button variant="ghost" size="sm"><ArrowLeft className="size-4 mr-1" />All SIFs</Button></Link>
      </div>

      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight" data-testid="text-sif-name">
            {sif.shortName || sif.name}
          </h1>
          <div className="text-sm text-muted-foreground">{sif.amc}</div>
          <div className="flex flex-wrap gap-2">
            {sif.strategyType && <Badge variant="outline">{sif.strategyType}</Badge>}
            {sif.structure && <Badge variant="secondary">{sif.structure}</Badge>}
            {sif.sebiCategory && <Badge>{sif.sebiCategory}</Badge>}
            {!sif.isActive && <Badge variant="destructive">Inactive</Badge>}
          </div>
          <div className="flex flex-wrap gap-3 text-xs pt-1">
            {sif.factsheetUrl && (
              <a href={sif.factsheetUrl} target="_blank" rel="noopener noreferrer"
                 className="text-primary hover:underline inline-flex items-center gap-1" data-testid="link-factsheet">
                Factsheet <ExternalLink className="size-3" />
              </a>
            )}
            {sif.sidUrl && (
              <a href={sif.sidUrl} target="_blank" rel="noopener noreferrer"
                 className="text-primary hover:underline inline-flex items-center gap-1" data-testid="link-sid">
                SID <ExternalLink className="size-3" />
              </a>
            )}
            {sif.kimUrl && (
              <a href={sif.kimUrl} target="_blank" rel="noopener noreferrer"
                 className="text-primary hover:underline inline-flex items-center gap-1" data-testid="link-kim">
                KIM <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        </div>
        {isAdmin && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditOpen(true)} data-testid="button-edit-sif">
              <Pencil className="size-4 mr-1" />Edit
            </Button>
            <DeleteActionMenu
              itemLabel="SIF"
              onDelete={() => { if (confirm(`Delete "${sif.name}"? This cascades NAV, holdings, events, and manager history.`)) deleteMut.mutate(); }}
              disabled={deleteMut.isPending}
              triggerTestId="button-delete-sif"
            />
          </div>
        )}
      </div>

      <Tabs defaultValue="overview" className="w-full">
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
          <TabsTrigger value="nav-holdings" data-testid="tab-nav-holdings">NAV &amp; Holdings</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4 mt-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Strategy &amp; Liquidity</CardTitle></CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <FieldCard label="Structure" value={sif.structure} />
                <FieldCard label="Interval window" value={sif.intervalWindowDays ? `${sif.intervalWindowDays} days` : null} />
                <FieldCard label="Min investment" value={fmtInr(sif.minInvestmentInr)} />
                <FieldCard label="Min top-up" value={fmtInr(sif.minTopUpInr)} />
                <FieldCard label="Lock-in" value={sif.lockInMonths != null ? `${sif.lockInMonths} months` : null} />
                <FieldCard label="Exit load" value={sif.exitLoad} />
                <FieldCard label="Launch date" value={sif.launchDate} />
                <FieldCard label="Benchmark" value={sif.benchmark} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Fees</CardTitle></CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-4">
                <FieldCard label="Expense ratio (TER)" value={fmtPct(sif.expenseRatioPct)} />
                <FieldCard label="Performance fee terms" value={sif.performanceFeeTerms} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Limits &amp; Disclosures</CardTitle></CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
                <FieldCard label="Derivative gross limit" value={fmtPct(sif.derivativeGrossLimitPct)} />
                <FieldCard label="Short exposure limit" value={fmtPct(sif.shortExposureLimitPct)} />
                <FieldCard label="Unhedged short limit" value={fmtPct(sif.unhedgedShortLimitPct)} />
                <FieldCard label="Single issuer cap" value={fmtPct(sif.singleIssuerLimitPct)} />
                <FieldCard label="Sector cap" value={fmtPct(sif.sectorLimitPct)} />
                <FieldCard label="AUM" value={sif.aumInrCr != null ? `₹${sif.aumInrCr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr (${sif.aumAsOf ?? "n/a"})` : null} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">Manager history</CardTitle>
              {isAdmin && (
                <Button size="sm" variant="outline" onClick={() => setManagerOpen(true)} data-testid="button-append-manager">
                  <Plus className="size-4 mr-1" />Append
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {!managers || managers.length === 0 ? (
                <div className="text-sm text-muted-foreground" data-testid="text-no-managers">No manager history.</div>
              ) : (
                <ul className="space-y-2">
                  {managers.map((m) => (
                    <li key={m.id} className="flex items-baseline justify-between text-sm" data-testid={`row-manager-${m.id}`}>
                      <div className="font-medium">{m.managerName} {m.isCurrent && <Badge variant="secondary" className="ml-1">current</Badge>}</div>
                      <div className="text-muted-foreground text-xs">{m.startDate ?? "?"} → {m.endDate ?? (m.isCurrent ? "present" : "?")}</div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">Disclosure events</CardTitle>
              {isAdmin && (
                <Button size="sm" variant="outline" onClick={() => setEventOpen(true)} data-testid="button-append-event">
                  <Plus className="size-4 mr-1" />Append
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {!events || events.length === 0 ? (
                <div className="text-sm text-muted-foreground" data-testid="text-no-events">No disclosure events.</div>
              ) : (
                <ul className="space-y-3">
                  {events.map((e) => (
                    <li key={e.id} className="border-l-2 border-muted pl-3 text-sm" data-testid={`row-event-${e.id}`}>
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-xs text-muted-foreground tabular-nums">{e.eventDate}</span>
                        {e.eventType && <Badge variant="outline" className="font-normal text-xs">{e.eventType}</Badge>}
                      </div>
                      <div className="mt-1">{e.summary}</div>
                      {e.sourceUrl && (
                        <a href={e.sourceUrl} target="_blank" rel="noopener noreferrer"
                           className="text-xs text-primary hover:underline inline-flex items-center gap-1 mt-1">
                          Source <ExternalLink className="size-3" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="nav-holdings" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">NAV history</CardTitle>
              {isAdmin && (
                <Button size="sm" variant="outline" onClick={() => setNavOpen(true)} data-testid="button-upload-nav">
                  <Plus className="size-4 mr-1" />Upload NAV
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {!navHistory || navHistory.length === 0 ? (
                <div className="text-sm text-muted-foreground" data-testid="text-no-nav">No NAV history yet.</div>
              ) : (
                <>
                  <div className="h-64 w-full" data-testid="chart-nav">
                    <ResponsiveContainer>
                      <LineChart data={navChartData}>
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} domain={["auto", "auto"]} />
                        <Tooltip />
                        <Line type="monotone" dataKey="nav" stroke="hsl(var(--primary))" dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                   {latestNav && (
                     <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                       <div>
                         Latest recorded NAV: {getStatementNavDate(latestNav.asOfDate) || "date unavailable"} → {latestNav.nav != null ? `₹${latestNav.nav.toFixed(4)}` : "value unavailable"}
                       </div>
                       <ValuationStatus
                         valuation={{
                           value: latestNav.nav,
                           currency: "INR",
                           asOfDate: getStatementNavDate(latestNav.asOfDate),
                           source: "statement",
                           status: latestNav.nav == null
                             ? "unavailable"
                             : !getStatementNavDate(latestNav.asOfDate)
                               ? "undated"
                               : isStatementNavStale(getStatementNavDate(latestNav.asOfDate))
                                 ? "stale"
                                 : "current",
                           reason: "Uploaded SIF NAV statement/history; not a live market quote",
                         }}
                         compact
                       />
                       <div>
                         Source: {latestNav.source || "Uploaded statement"}
                         <span className="ml-1">· Uploaded NAV evidence is not used to create a newer price.</span>
                       </div>
                     </div>
                   )}
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
              <CardTitle className="text-base">Holdings disclosure</CardTitle>
              <div className="flex items-center gap-2">
                {disclosureDates?.dates && disclosureDates.dates.length > 0 && (
                  <select
                    className="text-sm border rounded px-2 py-1 bg-background"
                    value={selectedDate ?? ""}
                    onChange={(e) => setSelectedDate(e.target.value || undefined)}
                    data-testid="select-holdings-date"
                  >
                    <option value="">Latest ({disclosureDates.dates[0]})</option>
                    {disclosureDates.dates.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                )}
                {isAdmin && (
                  <Button size="sm" variant="outline" onClick={() => setHoldingsOpen(true)} data-testid="button-upload-holdings">
                    <Plus className="size-4 mr-1" />Upload disclosure
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {!holdings || holdings.length === 0 ? (
                <div className="p-6 text-sm text-muted-foreground" data-testid="text-no-holdings">No holdings disclosed yet.</div>
              ) : (
                <div className="overflow-x-auto md:overflow-x-visible">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-20 bg-muted text-xs uppercase text-muted-foreground">
                      <tr>
                        <th className="text-left px-4 py-2">Instrument</th>
                        <th className="text-left px-4 py-2">ISIN</th>
                        <th className="text-left px-4 py-2">Type</th>
                        <th className="text-right px-4 py-2">Weight %</th>
                        <th className="text-right px-4 py-2">Notional %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {holdings.map((h) => (
                        <tr key={h.id} className="border-t" data-testid={`row-holding-${h.id}`}>
                          <td className="px-4 py-2 font-medium">{h.instrumentName}</td>
                          <td className="px-4 py-2 text-muted-foreground text-xs">{h.isin ?? "—"}</td>
                          <td className="px-4 py-2">
                            {h.instrumentType ? <Badge variant="outline" className="font-normal text-xs">{h.instrumentType}</Badge> : "—"}
                          </td>
                          <td className={`px-4 py-2 text-right tabular-nums ${h.weightPct != null && h.weightPct < 0 ? "text-destructive" : ""}`}>
                            {fmt(h.weightPct, "%")}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">{fmt(h.notionalPct, "%")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {isAdmin && (
        <>
          <SifMasterEditDialog open={editOpen} onOpenChange={setEditOpen} sif={sif} />
          <SifNavUploadDialog open={navOpen} onOpenChange={setNavOpen} sifId={sif.id} />
          <SifHoldingsUploadDialog open={holdingsOpen} onOpenChange={setHoldingsOpen} sifId={sif.id} />
          <SifEventDialog open={eventOpen} onOpenChange={setEventOpen} sifId={sif.id} />
          <SifManagerDialog open={managerOpen} onOpenChange={setManagerOpen} sifId={sif.id} />
        </>
      )}
    </div>
  );
}
