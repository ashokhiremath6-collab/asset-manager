import { useEntityFilter, resolveEntitySelection } from "@/contexts/EntityFilterContext";
import { useState, useRef, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { ValuationCoverageNotice, ValuationStatus, summarizeValuations } from "@/components/ValuationStatus";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu, AssetEntryAction } from "@/components/AssetEntryMenu";
import { FundRedemptionImport } from "@/components/FundRedemptionImport";
import { FundHistoryImport } from "@/components/FundHistoryImport";
import { FundHistoryReplacement } from "@/components/FundHistoryReplacement";
import { FundHistoryLink } from "@/components/FundHistoryLink";
import { FundHoldingsDateFilter } from "@/components/FundHoldingsDateFilter";
import { ApprovedFundRestoration } from "@/components/ApprovedFundRestoration";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Plus, Building2, ArrowRight, Trash2, Upload, Camera, CheckCircle, Users, ChevronDown, ChevronRight, AlertTriangle, FileSpreadsheet, FileText, Download, List, LayoutGrid } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CasStatementVault } from "@/components/CasStatementVault";
import { CasImport } from "@/pages/CasImport";
import { ManualTradeDialog } from "@/components/ManualTradeDialog";
import { assetDateToIso, formatAssetDate, formatAssetTimestamp } from "@shared/asset-date";
import { formatCurrency } from "@/lib/utils";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { calculateMfPortfolioXirr, type MfPortfolioPosition } from "@shared/mf-portfolio-xirr";
import { isEquityEtfHolding } from "@shared/equity-etf";
import { DatedMfHistoryPanel } from "@/components/DatedMfHistoryPanel";
import { FundXirrCoverage } from "@/components/FundXirrCoverage";
import { SipSchedules } from "@/components/SipSchedules";

export function ReconciliationWorkspace({ data, entities, loading, pending, resolutionVersion, onResolve, onCreate }: { data: any; entities: any[]; loading: boolean; pending: boolean; resolutionVersion: number; onResolve: (item: any, body: any) => void; onCreate: (item: any) => void }) {
  const runs = data?.runs || [];
  const latest = runs[0];
  const items = latest?.items || data?.openExceptions || [];
  const openItems = items.filter((i: any) => i.resolutionStatus === "OPEN" || i.resolution === "OPEN" || (!i.resolutionStatus && !i.resolution));
  const [reviewItem, setReviewItem] = useState<any>(null);
  const [ignoreItem, setIgnoreItem] = useState<any>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [sourceIsin, setSourceIsin] = useState("");
  const [sourceFolio, setSourceFolio] = useState("");
  const [destination, setDestination] = useState<"MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES" | "REVIEW">("REVIEW");
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  const [shortTermRegister, setShortTermRegister] = useState(false);
  const [selectedPublicCandidate, setSelectedPublicCandidate] = useState<any>(null);
  const { data: candidateData, isLoading: candidatesLoading, isFetching: candidatesFetching, isError: candidatesError } = useQuery({
    queryKey: ["mf-reconciliation-candidates", reviewItem?.runId, reviewItem?.id],
    queryFn: () => api.getMfReconciliationCandidates(reviewItem.runId, reviewItem.id),
    enabled: !!reviewItem?.runId && !!reviewItem?.id,
  });
  const source = candidateData?.item || reviewItem;
  const candidates = candidateData?.candidates || [];
  const publicLookup = candidateData?.publicLookup || source?.publicLookup;
  const publicCandidates = publicLookup?.candidates || [];
  const recommended = publicLookup?.recommended;
  const chosenPublicCandidate = [selectedPublicCandidate, recommended].find(candidate =>
    candidate?.isin === sourceIsin.trim().toUpperCase()) || null;
  const requiredInputs: string[] = candidateData?.requiredInputs || [];
  const hasSavedConfirmation = identityConfirmed
    && String(candidateData?.confirmedIdentity?.isin || "").trim().toUpperCase() === sourceIsin.trim().toUpperCase();
  const needsConfirmation = (!!publicLookup?.requiresConfirmation && !hasSavedConfirmation) || !!candidateData && (
    shortTermRegister !== (candidateData.confirmedIdentity?.register === "STF")
    ||
    sourceIsin.trim().toUpperCase() !== String(candidateData.item?.sourceIsin || "").trim().toUpperCase()
    || sourceFolio.trim() !== String(candidateData.item?.sourceFolio || "").trim()
    || destination !== (
      candidateData.confirmedIdentity?.destination
      || (publicLookup?.status === "EXACT_ISIN" ? recommended?.destination : "REVIEW")
    )
  );
  const confirmSource = useMutation({
    mutationFn: () => api.confirmMfReconciliationSource(reviewItem.runId, reviewItem.id, {
      action: "CONFIRM_SOURCE",
      sourceIsin: sourceIsin.trim(),
      sourceFolio: sourceFolio.trim(),
      destination: destination as "MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES",
      ...(shortTermRegister ? { register: "STF" as const } : {}),
      ...(chosenPublicCandidate?.schemeCode && chosenPublicCandidate.isin === sourceIsin.trim().toUpperCase()
        ? { schemeCode: chosenPublicCandidate.schemeCode }
        : {}),
    }),
    onSuccess: async () => {
      setIdentityConfirmed(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["mf-reconciliations"] }),
        queryClient.invalidateQueries({ queryKey: ["mf-reconciliation-candidates", reviewItem?.runId, reviewItem?.id] }),
      ]);
      // An unchanged response is structurally shared by React Query, so the
      // candidate-data effect may not run after reconfirming the same identity.
      setIdentityConfirmed(true);
      toast({ title: "Identification confirmed", description: "The AMFI identity is now available for the next reconciliation action." });
    },
    onError: (err: any) => toast({ title: "Could not confirm identification", description: err.message, variant: "destructive" }),
  });
  useEffect(() => {
    if (!reviewItem) return;
    setSourceIsin(reviewItem.sourceIsin || reviewItem.isin || "");
    setSourceFolio(reviewItem.sourceFolio || reviewItem.folioNo || "");
    setIdentityConfirmed(!!reviewItem.confirmedIdentity);
    setSelectedPublicCandidate(null);
    setDestination("REVIEW");
    setShortTermRegister(false);
  }, [reviewItem]);
  useEffect(() => {
    if (!candidateData) return;
    const item = candidateData.item || {};
    setSourceIsin(item.sourceIsin || item.isin || reviewItem?.sourceIsin || "");
    setSourceFolio(item.sourceFolio || item.folioNo || reviewItem?.sourceFolio || "");
    setIdentityConfirmed(!!candidateData.confirmedIdentity);
    setSelectedPublicCandidate(candidateData.publicLookup?.recommended || null);
    const suggested = candidateData.confirmedIdentity?.destination || candidateData.publicLookup?.recommended?.destination;
    setShortTermRegister(candidateData.confirmedIdentity?.register === "STF");
    if (suggested === "MUTUAL_FUND" || suggested === "SHORT_TERM_FUND" || suggested === "ALTERNATIVES") setDestination(suggested);
  }, [candidateData, reviewItem]);
  // Keep the server's order within each group while placing candidates with
  // explicit match signals ahead of unranked possibilities.
  const orderedCandidates = [...candidates].sort((a: any, b: any) =>
    Number((b.matchReasons || []).length > 0) - Number((a.matchReasons || []).length > 0));
  useEffect(() => {
    if (resolutionVersion > 0) {
      setReviewItem(null);
      setIgnoreItem(null);
    }
  }, [resolutionVersion]);
  const counts = latest?.summary || latest?.counts || {};
  const tally = latest?.summary?.tally || {};
  const runBlockers = latest?.summary?.blockers || [];
  const reviewBlockers = runs.find((run: any) => run.id === reviewItem?.runId)?.summary?.blockers || runBlockers;
  const reviewRunTally = runs.find((run: any) => run.id === reviewItem?.runId)?.summary?.tally || tally;
  const runReadyToApply = reviewRunTally.readyToConfirm === true;
  const coverage = data?.entityCoverage || [];
  const statusLabel = (s: string) => ({ MATCHED: "Matched", MISSING: "Missing", DIFFERENT: "Different", DUPLICATE: "Duplicate holding", SOURCE_DUPLICATE: "Duplicate in statement", UNMATCHED_ENTITY: "Unmatched entity", ENTITY_CONFLICT: "Entity conflict" } as any)[s] || s;
  const statusClass = (s: string) => s === "MATCHED" ? "text-emerald-700 bg-emerald-50 border-emerald-200" : s === "MISSING" || s === "DIFFERENT" ? "text-amber-700 bg-amber-50 border-amber-200" : "text-rose-700 bg-rose-50 border-rose-200";
  const money = (value: any) => value == null ? "—" : formatCurrency(Number(value));
  const destinationLabel = (value: string) => value === "STF" || value === "STF_HOLDING" ? "Short Term Funds" : value === "ALTERNATIVES" || value === "ALTERNATIVE_HOLDING" ? "Alternatives" : value === "SHORT_TERM_FUND" ? "Debt Funds" : value === "MUTUAL_FUND" || value === "MF_HOLDING" ? "Equity Mutual Funds" : "Choose destination";
  const identityReady = /^INF[A-Z0-9]{9}$/i.test(sourceIsin.trim()) && sourceFolio.trim().length > 0 && destination !== "REVIEW";
  const savedDestination = candidateData?.confirmedIdentity?.destination
    || (publicLookup?.status === "EXACT_ISIN" ? recommended?.destination : "REVIEW");
  const sourceDetailsDirty = !!candidateData && (
    sourceIsin.trim().toUpperCase() !== String(candidateData.item?.sourceIsin || "").trim().toUpperCase()
    || sourceFolio.trim() !== String(candidateData.item?.sourceFolio || "").trim()
    || destination !== savedDestination
  );
  const sourceMustBeSaved = needsConfirmation || sourceDetailsDirty;
  const sourceFolioMissing = true;
  const sourceIdentityNeedsEditing = true;
  const blockerLabel = (blocker: string) => ({
    owner: "assign an owner", isin: "enter a valid AMFI ISIN", folio: "enter a folio",
    destination: "choose Equity Mutual Funds, Debt Funds or Alternatives",
    public_match_confirmation: "confirm the AMFI identity",
    identity_conflict: "resolve the duplicate or identity conflict",
    demat_client_id: "supply a custody client identity", custody_match: "match the current custody statement",
    ignored: "this row was ignored and has no reopen path", amfi_catalog_unavailable: "AMFI catalogue is currently unavailable",
  } as Record<string, string>)[blocker] || blocker.replace(/_/g, " ");
  const currentBlocker = reviewBlockers.find((blocker: any) => blocker.id === reviewItem?.id);
  const reviewableBlockers = reviewBlockers.filter((blocker: any) => blocker.actionable);
  const currentRequiredInputs: string[] = candidateData?.requiredInputs || reviewItem?.requiredInputs || [];
  const currentRowReady = !!candidateData && !candidatesLoading && !candidatesFetching && !candidatesError && currentRequiredInputs.length === 0 && !sourceMustBeSaved;
  return <section className="space-y-4" data-testid="mf-reconciliation-workspace">
    {latest?.summary?.tally && (tally.alternativesCount ?? 0) > 0 && <p className="rounded-md border bg-muted/30 p-3 text-sm" data-testid="mf-alternatives-tally">
      Alternatives: {tally.alternativesCount} rows · {money(tally.alternativesValue)} — included in the source total.
    </p>}
    <div className="flex items-end justify-between"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">MF Central control room</p><h2 className="text-xl font-semibold tracking-tight">Reconciliation status</h2></div><Link href="/cas-import" className="text-sm font-medium text-primary hover:underline">Import a new CAS</Link></div>
    {loading ? <Card><CardContent className="py-8 text-sm text-muted-foreground">Loading reconciliation history...</CardContent></Card> : <div className="grid gap-3 md:grid-cols-[1.2fr_1fr_1fr]">
      <Card className="border-primary/20 bg-primary/[0.035]"><CardContent className="p-4"><p className="text-xs text-muted-foreground">Family coverage</p><div className="mt-2 flex items-baseline gap-2"><span className="text-3xl font-semibold">{counts.matched ?? counts.MATCHED ?? 0}</span><span className="text-sm text-muted-foreground">automatic matches</span></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${(counts.total || items.length) ? Math.round(((counts.matched || counts.MATCHED || 0) / (counts.total || items.length)) * 100) : 0}%` }} /></div><p className="mt-2 text-xs text-muted-foreground">{counts.resolved ?? counts.RESOLVED ?? 0} resolved · {openItems.length} open exception{openItems.length === 1 ? "" : "s"}</p><p className="mt-1 text-xs text-muted-foreground">Automatic matches are not a verification of current balances.</p></CardContent></Card>
      <Card><CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Entity coverage</CardTitle></CardHeader><CardContent className="p-4 pt-1 space-y-2">{entities.map((e: any) => { const row = coverage.find((c: any) => String(c.entityId) === String(e.id)); const checked = row?.reconciled === true; return <div key={e.id} className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{e.name}</span><div className="flex items-center gap-1.5"><Badge variant={checked ? "default" : "outline"}>{checked ? "Checked" : "Never checked"}</Badge>{row?.openExceptionCount > 0 && <Badge variant="destructive">{row.openExceptionCount} open</Badge>}</div></div>; })}{!entities.length && <p className="text-xs text-muted-foreground">Add entities to track folio coverage.</p>}</CardContent></Card>
      <Card><CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Source reports</CardTitle></CardHeader><CardContent className="max-h-56 space-y-3 overflow-y-auto p-4 pt-1">{runs.map((r: any) => <div key={r.id} className="border-b pb-3 last:border-0 last:pb-0"><div className="flex items-start justify-between gap-2 text-sm"><div className="min-w-0"><div className="truncate font-medium">{r.holderName || r.sourceFileName || "CAS statement"}</div><div className="text-xs text-muted-foreground">{r.statementDate ? formatAssetDate(r.statementDate) : formatAssetTimestamp(r.createdAt)} · {r.totalSourceRows ?? r.summary?.total ?? 0} source rows</div></div><Badge variant="outline">{r.status || "Complete"}</Badge></div><div className="mt-1.5 flex items-center gap-1.5 text-xs">{r.sourceDocument ? <><FileText className="size-3.5 text-muted-foreground" /><a className="min-w-0 truncate text-primary hover:underline" href={api.mfReconciliationDocumentUrl(r.id)} target="_blank" rel="noreferrer">{r.sourceDocument.fileName || r.sourceFileName}</a><Button asChild size="icon" variant="ghost" className="size-6 shrink-0" title="Download original source report"><a href={api.mfReconciliationDocumentUrl(r.id, true)}><Download className="size-3.5" /></a></Button></> : <span className="text-amber-700">Original PDF not retained · re-upload the same file to attach it</span>}</div></div>)}{!runs.length && <p className="text-xs text-muted-foreground">No reconciliation runs yet.</p>}</CardContent></Card>
     </div>}
     {latest?.summary?.tally && <Card className="border-primary/20 bg-primary/[0.025]"><CardHeader className="p-4 pb-2"><div className="flex items-start justify-between gap-3"><div><CardTitle className="text-sm">Run statement</CardTitle><p className="mt-1 text-xs text-muted-foreground">Source totals compared with the holdings register.</p></div><Badge variant={tally.readyToConfirm ? "default" : "outline"}>{tally.readyToConfirm ? "Ready to confirm" : "Not ready"}</Badge></div></CardHeader><CardContent className="grid gap-3 p-4 pt-2 sm:grid-cols-2 lg:grid-cols-4"><div className="rounded-md border bg-background/70 p-3"><p className="text-xs text-muted-foreground">MF Central source</p><p className="mt-1 text-lg font-semibold text-numeric">{tally.sourceCount ?? 0} <span className="text-xs font-normal text-muted-foreground">rows</span></p><p className="text-xs text-muted-foreground">{money(tally.sourceValue)}</p></div><div className="rounded-md border bg-background/70 p-3"><p className="text-xs text-muted-foreground">Equity Mutual Funds</p><p className="mt-1 text-lg font-semibold text-numeric">{tally.equityCount ?? 0} <span className="text-xs font-normal text-muted-foreground">rows</span></p><p className="text-xs text-muted-foreground">{money(tally.equityValue)}</p></div><div className="rounded-md border bg-background/70 p-3"><p className="text-xs text-muted-foreground">Debt Funds</p><p className="mt-1 text-lg font-semibold text-numeric">{tally.debtCount ?? 0} <span className="text-xs font-normal text-muted-foreground">rows</span></p><p className="text-xs text-muted-foreground">{money(tally.debtValue)}</p></div><div className="rounded-md border bg-background/70 p-3"><p className="text-xs text-muted-foreground">Needs attention</p><p className="mt-1 text-lg font-semibold text-numeric">{tally.unresolvedCount ?? 0} <span className="text-xs font-normal text-muted-foreground">unresolved</span></p><p className="text-xs text-muted-foreground">{money(tally.unresolvedValue)} unresolved · {money(tally.ignoredValue)} ignored</p></div></CardContent></Card>}
     {!tally.readyToConfirm && runBlockers.length > 0 && <Card data-testid="mf-run-blockers"><CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Complete these rows before linking or updating</CardTitle></CardHeader><CardContent className="space-y-2 p-4 pt-1">{runBlockers.map((blocker: any) => <div key={blocker.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm"><span><span className="font-medium">{blocker.sourceSchemeName || "Unknown scheme"}</span><span className="text-muted-foreground"> · {blocker.requiredInputs.map(blockerLabel).join(", ")}</span></span>{blocker.actionable ? <Button size="sm" variant="outline" onClick={() => setReviewItem(blocker)}>Review blocker</Button> : <span className="text-xs text-muted-foreground">No action available from this run</span>}</div>)}</CardContent></Card>}
    {openItems.length > 0 && <Card><CardHeader className="p-4 pb-3"><CardTitle className="flex items-center gap-2 text-sm"><AlertTriangle className="size-4 text-amber-600" />Open exceptions <Badge variant="secondary">{openItems.length}</Badge></CardTitle></CardHeader><CardContent className="p-0"><div className="divide-y max-h-[65vh] overflow-y-auto" data-testid="mf-open-exception-list">{openItems.map((item: any) => { const assignedId = item.assignedEntityId || item.entityId; const comparisonStatus = item.comparisonStatus || item.matchStatus; return <div key={item.id} data-testid={`mf-exception-${item.id}`} className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{item.sourceSchemeName || item.schemeName || "Unknown scheme"}</span><Badge variant="outline" className={statusClass(comparisonStatus)}>{statusLabel(comparisonStatus)}</Badge></div><p className="mt-1 truncate text-xs text-muted-foreground">{item.entityName || "Unassigned"} · Folio {item.sourceFolio || item.folioNo || "—"} · {item.sourceIsin || "ISIN unavailable"}</p>{!assignedId && <p className="mt-1 text-xs text-amber-700">Assign an owner before reviewing candidates.</p>}</div><div className="flex flex-wrap gap-2"><Select disabled={pending} value={assignedId || "none"} onValueChange={value => value !== "none" && onResolve(item, { action: "ASSIGN", entityId: value })}><SelectTrigger data-testid={`select-exception-entity-${item.id}`} className="h-8 w-[190px] text-xs"><SelectValue placeholder="Assign existing entity" /></SelectTrigger><SelectContent><SelectItem value="none">Assign existing entity</SelectItem>{entities.map((e: any) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent></Select><Button disabled={pending} data-testid={`button-create-entity-${item.id}`} size="sm" variant="outline" onClick={() => onCreate(item)}>New entity</Button><Button disabled={pending || !assignedId} title={!assignedId ? "Assign an owner before reviewing candidates" : undefined} data-testid={`button-review-exception-${item.id}`} size="sm" onClick={() => setReviewItem(item)}>Review</Button><Button disabled={pending} data-testid={`button-ignore-exception-${item.id}`} size="sm" variant="ghost" onClick={() => setIgnoreItem(item)}>Ignore</Button></div></div>; })}</div></CardContent></Card>}
    <Dialog open={!!reviewItem} onOpenChange={(open) => !open && !pending && setReviewItem(null)}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto" data-testid="mf-reconciliation-review-dialog">
        <DialogHeader><DialogTitle>Review reconciliation exception</DialogTitle><DialogDescription>No changes occur until you confirm one of the actions below.</DialogDescription></DialogHeader>
        <div className={`rounded-md border p-3 text-sm ${currentRowReady ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>{candidatesLoading ? <>Checking current row prerequisites…</> : candidatesError ? <>Blocked: current source details could not be loaded.</> : currentRowReady ? <>Ready: this row has the required source identity and destination.</> : <>Blocked: {(currentBlocker?.requiredInputs || currentRequiredInputs).map(blockerLabel).join(", ") || "save the edited source identity"}.</>}{reviewableBlockers.length > 0 && <div className="mt-2"><Button size="sm" variant="outline" onClick={() => { const index = reviewableBlockers.findIndex((blocker: any) => blocker.id === reviewItem.id); setReviewItem(reviewableBlockers[index < 0 ? 0 : (index + 1) % reviewableBlockers.length]); }}>Review next blocking row</Button></div>}</div>
        {!source?.assignedEntityId && <div className="rounded-md border p-3"><Label className="text-xs text-muted-foreground">Owner required before review</Label><Select disabled={pending} value="none" onValueChange={value => { if (value !== "none") { onResolve(reviewItem, { action: "ASSIGN", entityId: value }); setReviewItem(null); } }}><SelectTrigger className="mt-1"><SelectValue placeholder="Assign existing entity" /></SelectTrigger><SelectContent><SelectItem value="none">Assign existing entity</SelectItem>{entities.map((entity: any) => <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>)}</SelectContent></Select></div>}
         <Card className="border-primary/20"><CardHeader className="p-4 pb-2"><div className="flex items-center justify-between"><CardTitle className="text-sm">MF Central source</CardTitle><Badge variant="outline">Evidence: AMFI</Badge></div></CardHeader><CardContent className="grid gap-3 p-4 pt-1 text-sm sm:grid-cols-2"><div>Scheme: <span className="font-medium">{source?.sourceSchemeName || source?.schemeName || "—"}</span></div><div>Units: {source?.sourceUnits ?? source?.units ?? "—"}</div>{sourceIdentityNeedsEditing ? <div><Label htmlFor="mf-source-isin" className="text-xs text-muted-foreground">Source ISIN <span className="text-amber-700">required</span></Label><Input id="mf-source-isin" value={sourceIsin} onChange={e => { setSourceIsin(e.target.value.toUpperCase()); setIdentityConfirmed(false); setSelectedPublicCandidate(null); }} placeholder="INF followed by 9 letters or digits" className="mt-1 h-8 text-xs" /></div> : <div><span className="text-xs text-muted-foreground">Source ISIN</span><p className="font-mono text-xs">{sourceIsin}</p></div>}{sourceFolioMissing ? <div><Label htmlFor="mf-source-folio" className="text-xs text-muted-foreground">Source folio <span className="text-amber-700">required</span></Label><Input id="mf-source-folio" value={sourceFolio} onChange={e => { setSourceFolio(e.target.value); setIdentityConfirmed(false); }} placeholder="Enter folio" className="mt-1 h-8 text-xs" /></div> : <div><span className="text-xs text-muted-foreground">Source folio</span><p className="font-mono text-xs">{sourceFolio}</p></div>}<div>NAV: {source?.sourceNav ?? source?.nav ?? "—"}</div><div>Value: {source?.sourceValue ?? source?.currentValue ?? "—"}</div></CardContent></Card>
        <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">A matching scheme with a different folio may be a separate investment. Verify the folio before linking or updating.</p>
         {publicLookup && <Card className="border-slate-200 bg-slate-50/60"><CardHeader className="p-4 pb-2"><div className="flex items-center justify-between"><CardTitle className="text-sm">Public identity evidence</CardTitle><Badge variant="secondary">AMFI · {publicLookup.status?.replace(/_/g, " ")}</Badge></div><p className="text-xs text-muted-foreground">{publicLookup.message || "AMFI evidence is used to explain the proposed identity."}</p></CardHeader><CardContent className="space-y-3 p-4 pt-1">{chosenPublicCandidate && <div className="rounded-md border bg-background p-3"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{chosenPublicCandidate.schemeName}</span><Badge variant="outline">{chosenPublicCandidate.category || "Category unavailable"}</Badge><Badge variant={chosenPublicCandidate.confidence === "EXACT" ? "default" : "secondary"}>{chosenPublicCandidate.confidence === "EXACT" ? "Exact" : "Suggested"}</Badge><Badge variant="outline">{destinationLabel(chosenPublicCandidate.destination)}</Badge></div><p className="mt-2 font-mono text-xs">{chosenPublicCandidate.isin} · {chosenPublicCandidate.isinVariant}</p><p className="mt-1 text-xs text-muted-foreground">Why: {(chosenPublicCandidate.reasons || []).join(" · ") || "AMFI returned the closest available scheme identity."}</p></div>}{!chosenPublicCandidate && sourceDetailsDirty && <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">The edited ISIN has not been verified yet. Save it to recheck against the current AMFI catalogue.</p>}{publicCandidates.length > 1 && <div className="space-y-2"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Choose the exact AMFI plan and option</p>{publicCandidates.slice(0, 8).map((candidate: any) => <button type="button" key={`${candidate.schemeCode}-${candidate.isin}`} onClick={() => { setSelectedPublicCandidate(candidate); setSourceIsin(candidate.isin); setDestination(candidate.destination === "REVIEW" ? "REVIEW" : candidate.destination); setIdentityConfirmed(false); }} className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-left text-xs transition-colors ${selectedPublicCandidate?.isin === candidate.isin ? "border-primary bg-primary/5" : "bg-background hover:border-primary/50"}`}><span><span className="font-medium">{candidate.navName || candidate.schemeName}</span><span className="mt-0.5 block font-mono text-muted-foreground">{candidate.isin} · {candidate.isinVariant}</span></span><span className="text-muted-foreground">{candidate.category || "Category unavailable"} · {destinationLabel(candidate.destination)}</span></button>)}</div>}{needsConfirmation && <div className="flex flex-col gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 sm:flex-row sm:items-end sm:justify-between"><div className="text-xs text-amber-900"><p className="font-semibold">Identification requires your confirmation</p><p className="mt-1">Confirm the valid ISIN, folio and destination against current AMFI evidence.</p></div><Button size="sm" disabled={confirmSource.isPending || !identityReady} onClick={() => confirmSource.mutate()}>{confirmSource.isPending ? "Confirming…" : identityConfirmed ? "Identification confirmed" : "Confirm identification"}</Button></div>}</CardContent></Card>}
         {requiredInputs.length > 0 && <p className="text-xs text-amber-700">Required inputs: {requiredInputs.map((v) => v === "sourceIsin" ? "source ISIN" : v === "sourceFolio" ? "source folio" : v).join(", ")}.</p>}
         {!runReadyToApply && <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Applying remains locked until every row in this MF Central run has an owner, valid AMFI identity, folio and destination, and the Equity Mutual Funds, Debt Funds and Alternatives values reproduce the source total.</p>}
        {candidatesLoading && <p className="text-sm text-muted-foreground">Loading existing investments…</p>}
        {candidatesError && <p className="text-sm text-destructive">Could not load existing investment candidates. Leave this exception pending and retry the review.</p>}
        {!candidatesLoading && !candidatesError && <div className="space-y-2" data-testid="mf-candidate-section">
          <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Suggested existing investments</h3><span className="text-xs text-muted-foreground">Recommendations appear first</span></div>
          {candidates.length === 0 && <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">No existing investments were suggested. Review the CAS details and choose an appropriate destination only if this is a new holding.</p>}
            {orderedCandidates.map((candidate: any) => {
              const kind = candidate.targetKind || candidate.kind || candidate.type || "MUTUAL_FUND";
              const id = candidate.targetId || candidate.id;
              const reasons = (candidate.matchReasons || []).map((reason: string) => reason === "normalized_scheme_name" ? "Scheme name is similar" : reason === "close_units" ? "Units are close" : reason.replace(/_/g, " "));
              const candidateDestination = destinationLabel(kind);
              const wrongDestination = kind === "STF_HOLDING" ? !shortTermRegister
                : shortTermRegister || (kind === "ALTERNATIVE_HOLDING" ? destination !== "ALTERNATIVES"
                : kind === "SHORT_TERM_FUND" ? destination !== "SHORT_TERM_FUND" : destination !== "MUTUAL_FUND");
              return <Card key={`${kind}-${id}`} data-testid={`mf-candidate-${id}`}><CardContent className="p-4">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div className="text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{candidate.schemeName || candidate.name || candidate.portfolioName || "Existing investment"}</p>
                      <Badge variant="secondary">{candidateDestination}</Badge>
                      {reasons.length > 0 && <Badge variant="outline">Recommended</Badge>}
                    </div>
                    <p className="text-muted-foreground">ISIN: {candidate.isin || candidate.ISIN || candidate.sourceIsin || "—"} · Folio: {candidate.folioNo || candidate.folio || candidate.accountId || "—"} · Units: {candidate.units ?? candidate.quantity ?? "—"} · NAV: {candidate.nav ?? candidate.marketPrice ?? "—"} · Value: {candidate.value ?? candidate.currentValue ?? "—"}</p>
                    {reasons.length > 0 ? <p className="mt-1 text-xs text-muted-foreground">Why suggested: {reasons.join(" · ")}</p> : <p className="mt-1 text-xs text-muted-foreground">No automatic match signals — review carefully before linking.</p>}
                    {wrongDestination && <p className="mt-1 text-xs text-amber-700">This holding is in a different destination.</p>}
                  </div>
                  {id && <Button disabled={pending || confirmSource.isPending || candidatesFetching || !runReadyToApply || sourceMustBeSaved || !currentRowReady || wrongDestination}
                    data-testid={`button-link-candidate-${id}`}
                    onClick={() => onResolve(reviewItem, { action: "LINK_EXISTING", targetKind: kind, targetId: id })}>Link & update</Button>}
                </div>
              </CardContent></Card>;
            })}
        </div>}
        {!candidatesLoading && !candidatesError && (source?.matchStatus === "DIFFERENT" || source?.comparisonStatus === "DIFFERENT") && <Button disabled={pending || confirmSource.isPending || candidatesFetching || !runReadyToApply || sourceMustBeSaved || !currentRowReady || destination === "REVIEW"} variant="outline" data-testid="button-update-exact-mf" onClick={() => onResolve(reviewItem, { action: "UPDATE_EXISTING", ...(destination === "ALTERNATIVES" ? { destination } : {}) })}>Update exact {destination === "ALTERNATIVES" ? "Alternative investment" : "Mutual Fund"} comparison</Button>}
        {!candidatesLoading && !candidatesError && <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Destination</p>
          <Select value={shortTermRegister ? "STF" : destination} onValueChange={(value: any) => { setShortTermRegister(value === "STF"); setDestination(value === "STF" ? "SHORT_TERM_FUND" : value); setIdentityConfirmed(false); }}>
            <SelectTrigger data-testid="select-mf-destination" className="w-full sm:w-[260px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="MUTUAL_FUND">Equity Mutual Funds</SelectItem>
              <SelectItem value="SHORT_TERM_FUND">Debt Funds</SelectItem>
              <SelectItem value="STF">Short Term Funds</SelectItem>
              <SelectItem value="ALTERNATIVES">Alternatives</SelectItem>
              <SelectItem value="REVIEW">Choose destination</SelectItem>
            </SelectContent>
          </Select>
          <div className="flex flex-wrap gap-2">
            {(["MUTUAL_FUND", "SHORT_TERM_FUND", "STF", "ALTERNATIVES"] as const).map(value => <Button key={value}
              disabled={pending || confirmSource.isPending || candidatesFetching || !runReadyToApply || sourceMustBeSaved || !currentRowReady || (shortTermRegister ? value !== "STF" : destination !== value)}
              variant={value === "MUTUAL_FUND" ? "default" : "outline"}
              data-testid={value === "STF" ? "button-add-to-stf-register" : value === "ALTERNATIVES" ? "button-add-to-alternatives" : value === "MUTUAL_FUND" ? "button-add-to-mutual-funds" : "button-add-to-short-term-funds"}
              onClick={() => onResolve(reviewItem, { action: "ADD_NEW", destination: value === "STF" ? "SHORT_TERM_FUND" : value, ...(value === "STF" ? { register: "STF" } : {}) })}>
              Add to {destinationLabel(value)}
            </Button>)}
          </div>
        </div>}
        <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setReviewItem(null)} data-testid="button-leave-pending">Leave pending</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialog open={!!ignoreItem} onOpenChange={(open) => !open && setIgnoreItem(null)} title="Ignore this reconciliation exception?" description="This removes it from the open exception list. No holding will be created or updated." confirmLabel="Ignore exception" onConfirm={() => ignoreItem && onResolve(ignoreItem, { action: "IGNORE" })} />
  </section>;
}

export function EquityEtfs() {
  return <MutualFunds equityEtfs />;
}

export default function MutualFunds({ equityEtfs = false }: { equityEtfs?: boolean } = {}) {
  const sectionTitle = equityEtfs ? "Equity ETFs" : "Equity Mutual Funds";
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const globalEntityFilter = useEntityFilter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [newFund, setNewFund] = useState({
    name: "",
    manager: "",
    description: "",
    market: "India",
    currency: "INR",
    entityId: "",
  });

  const [uploading, setUploading] = useState(false);
  const [redemptionFile, setRedemptionFile] = useState<File | null>(null);
  const redemptionInputRef = useRef<HTMLInputElement>(null);
  const [historyFile, setHistoryFile] = useState<File | null>(null);
  const [historyLinkOpen, setHistoryLinkOpen] = useState(false);
  const historyInputRef = useRef<HTMLInputElement>(null);
  const [historyReplacementFile, setHistoryReplacementFile] = useState<File | null>(null);
  const historyReplacementInputRef = useRef<HTMLInputElement>(null);
  const [bulkPreview, setBulkPreview] = useState<any>(null);
  const [showBulkPreview, setShowBulkPreview] = useState(false);
  const [expandedEntities, setExpandedEntities] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [importSource, setImportSource] = useState<string>("MF Import");
  const [showNewEntity, setShowNewEntity] = useState(false);
  const [newEntityName, setNewEntityName] = useState("");
  const [entityForItem, setEntityForItem] = useState<any>(null);
  const [resolutionVersion, setResolutionVersion] = useState(0);

  const { data: allPortfolios, isLoading } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const mfPortfoliosRaw = (allPortfolios || []).filter((p: any) =>
    p.type === "MUTUAL_FUND" && (globalEntityFilter.matchesId(p.entityId) || globalEntityFilter.matchesName(p.entityName)));
  // Deduplicate by name — when the same portfolio name exists across shared-group users,
  // keep only the most recently created one (array is ordered by createdAt ASC, so last wins)
  const mfPortfolios = Object.values(
    mfPortfoliosRaw.reduce((acc: Record<string, any>, p: any) => {
      acc[p.name] = p;
      return acc;
    }, {})
  );

  // ── List view state (mirrors the LRS page) ─────────────────────────
  const [localScope, setLocalScope] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"list" | "cards">("list");
  const [holdingsDate, setHoldingsDate] = useState("");
  const [casImportOpen, setCasImportOpen] = useState(false);
  const [sipSchedulesOpen, setSipSchedulesOpen] = useState(false);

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

  const { data: mfConsolidated, isLoading: holdingsLoading } = useQuery({
    queryKey: ["mf-consolidated"],
    queryFn: () => api.getMfConsolidated(),
    staleTime: 60_000,
    refetchInterval: (query) => query.state.data?.navFreshness?.refreshPending ? 3000 : 30_000,
  });
  const { data: reconciliationData, isLoading: reconciliationLoading } = useQuery<any>({
    queryKey: ["mf-reconciliations"],
    queryFn: api.getMfReconciliations,
    staleTime: 30000,
  });
  const refreshReconciliations = () => {
    queryClient.invalidateQueries({ queryKey: ["mf-reconciliations"] });
    queryClient.invalidateQueries({ queryKey: ["mf-reconciliation"] });
  };
  const resolveItemMutation = useMutation({
    mutationFn: ({ runId, itemId, body }: any) => api.resolveMfReconciliationItem(runId, itemId, body),
    onSuccess: (_result, variables: any) => {
      refreshReconciliations();
      queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["short-term-funds"] });
      queryClient.invalidateQueries({ queryKey: ["/api/short-term-funds"] });
      setResolutionVersion(version => version + 1);
      setEntityForItem(null);
      const action = variables?.body?.action;
      trackEvent("mf_reconciliation_resolved", {
        resolution_action: ["LINK_EXISTING", "UPDATE_EXISTING", "ADD_NEW", "IGNORE", "ASSIGN"].includes(action)
          ? action.toLowerCase()
          : "other",
      });
      toast({ title: action === "LINK_EXISTING" ? "Investment linked and updated" : action === "UPDATE_EXISTING" ? "Existing investment updated" : action === "ADD_NEW" ? "Statement investment added" : action === "IGNORE" ? "Exception ignored" : "Exception updated" });
    },
    onError: (err: any) => toast({ title: "Could not update exception", description: err.message, variant: "destructive" }),
  });
  const createExceptionEntityMutation = useMutation({
    mutationFn: ({ runId, itemId, entityName }: { runId: string; itemId: string; entityName: string }) =>
      api.resolveMfReconciliationItem(runId, itemId, { action: "ASSIGN", entityName }),
    onSuccess: () => {
      trackEvent("mf_reconciliation_resolved", { resolution_action: "assign_new_entity" });
      refreshReconciliations();
      setShowNewEntity(false); setNewEntityName("");
      queryClient.invalidateQueries({ queryKey: ["entities"] });
      toast({ title: "Entity created and folio assigned" });
    },
    onError: (err: any) => toast({ title: "Could not create entity", description: err.message, variant: "destructive" }),
  });

  const localFilter = useMemo(
    () => resolveEntitySelection(localScope, entities || [], fgGroups, fg?.members || []),
    [localScope, entities, fgGroups, fg],
  );

  const filteredHoldings = useMemo(() => {
    return (mfConsolidated?.holdings || []).filter((h: any) =>
      // A fully sold fund belongs in transaction/performance history, not the active holdings table.
      !(h.quantity === 0 && h.currentValue === 0 && !(Number(h.purchaseValue) > 0)) &&
      isEquityEtfHolding(h) === equityEtfs &&
      (globalEntityFilter.matchesId(h.entityId) || globalEntityFilter.matchesName(h.entityName)) &&
      (localFilter.matchesId(h.entityId) || localFilter.matchesName(h.entityName)));
  }, [mfConsolidated, globalEntityFilter, localFilter, equityEtfs]);

  const performancePositions = useMemo(() => {
    const visibleIds = new Set(filteredHoldings.map((h: any) => h.id));
    return ((mfConsolidated as any)?.performancePositions || []).filter((position: MfPortfolioPosition) =>
      position.closed
        ? isEquityEtfHolding(position) === equityEtfs &&
          (globalEntityFilter.matchesId(position.entityId) || globalEntityFilter.matchesName(position.entityName)) &&
          (localFilter.matchesId(position.entityId) || localFilter.matchesName(position.entityName))
        : visibleIds.has(position.id)) as MfPortfolioPosition[];
  }, [mfConsolidated, filteredHoldings, globalEntityFilter, localFilter, equityEtfs]);
  // Recheck age even if the feed has not changed across midnight in India.
  const [xirrNow, setXirrNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setXirrNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const portfolioXirr = useMemo(() => calculateMfPortfolioXirr(performancePositions, xirrNow), [performancePositions, xirrNow]);
  const currentHoldingsXirr = useMemo(() => calculateMfPortfolioXirr(
    performancePositions.filter(position => !position.closed), xirrNow,
  ), [performancePositions, xirrNow]);
  const ownerXirr = useMemo(() => {
    const grouped = new Map<string, MfPortfolioPosition[]>();
    for (const position of performancePositions) {
      const key = position.entityName && position.entityName !== "Unknown" ? position.entityName : "Unassigned";
      grouped.set(key, [...(grouped.get(key) || []), position]);
    }
    return Object.fromEntries([...grouped].map(([owner, positions]) => {
      const result = calculateMfPortfolioXirr(positions, xirrNow);
      return [owner, result];
    }));
  }, [performancePositions, xirrNow]);

  const visibleMfPortfolios = useMemo(() => {
    const portfolioIdsInScope = new Set(filteredHoldings.map((h: any) => h.portfolioId).filter(Boolean));
    return mfPortfolios.filter((p: any) =>
      portfolioIdsInScope.has(p.id) ||
      (!(mfConsolidated?.holdings || []).some((h: any) => h.portfolioId === p.id) &&
        isEquityEtfHolding(p) === equityEtfs &&
        (localFilter.matchesId(p.entityId) || localFilter.matchesName(p.entityName))));
  }, [filteredHoldings, localFilter, mfPortfolios, mfConsolidated, equityEtfs]);

  // Chevron view: map filtered holdings to the shared ChevronHoldingsTable rows.
  const chevronRows = useMemo<ChevronRow[]>(() => {
    return (filteredHoldings || []).map((h: any) => ({
      id: h.id,
      deleteRequestBody: {
        expectedVersion: h.correction?.version || 0,
        expectedQuantity: Number(h.roundoff?.savedUnits ?? h.quantity ?? 0),
        expectedEntityId: h.entityId || allPortfolios?.find((p: any) => p.id === h.portfolioId)?.entityId || null,
        expectedName: h.companyName,
      },
      deleteDisabledReason: h.isAggregate || h.aggregateOnly || h.sourceHoldingIds?.length > 1
        ? "Open an individual holding to remove its entry." : null,
      deleteConfirmText: `Remove ${h.companyName} (${h.entityName || "Unassigned"}) from this mutual fund snapshot and current totals? Source evidence and linked transaction records are retained for audit; linked transactions are excluded from the working ledger. Other asset categories are not removed. This is not a sale and creates no proceeds.`,
      name: h.companyName,
      description: h.description ?? null,
       nameCaption: [h.roundoff ? "Closed · small residual rounded to zero" : null, h.isin ? `ISIN: ${h.isin}` : null].filter(Boolean).join(" · "),
      subLabel: h.portfolioName || null,
      groupId: h.entityName && h.entityName !== "Unknown" ? h.entityName : "Unassigned",
      groupLabel: h.entityName && h.entityName !== "Unknown" ? h.entityName : "Unassigned",
      irr: h.irr ?? null,
      performance: h.performance,
      quantity: h.quantity ?? null,
      avgCost: h.avgCost ?? null,
      marketPrice: h.marketPrice ?? null,
      priceDate: h.asOfDate ?? null,
      valuation: h.valuation ?? null,
      valuationSource: h.livePriced ? "nav" : "statement",
      purchaseDate: h.purchaseDate ?? null,
      purchaseValue: h.purchaseValue ?? null,
       roundoff: h.roundoff ?? null,
      sourcePurchaseValue: h.correction?.sourceValues?.purchaseValue ?? null,
      currentValue: h.currentValue ?? null,
      gainValue: h.gainValue ?? null,
      gainPct: h.gainPct ?? null,
       performanceEndpoint: h.roundoff ? undefined : `/api/holdings/${h.id}/performance`,
      currency: h.currency ?? null,
      entityName: h.entityName && h.entityName !== "Unknown" ? h.entityName : null,
      isin: h.isin ?? null,
      isinEditable: true,
      folio: h.accountId ?? null,
      extraFields: {
        ...(h.rawRowJson && typeof h.rawRowJson === "object" ? h.rawRowJson : {}),
         ...(h.roundoff ? {
           "Saved residual units (audit)": h.roundoff.savedUnits,
           "Saved residual value (audit)": h.roundoff.savedValue,
           "Recorded ledger remainder (audit)": h.roundoff.ledgerUnits,
         } : {}),
        "XIRR basis": h.performance?.calculationBasis,
        "XIRR unavailable reason": h.performance?.unavailableReason,
      },
       provenance: h.roundoff ? "A fully redeemed fund's negligible residual units and value are shown as zero. Source balances and transactions are retained." : null,
      statementHistoryHoldingId: h.id,
      historyTools: h.portfolioId ? <ManualTradeDialog initialHolding={{ id: h.id, entityId: h.entityId }} portfolios={[{ id: h.portfolioId, name: h.portfolioName || h.companyName, type: "MUTUAL_FUND" }]} unitLabel="Units" priceLabel="NAV" nameLabel="Fund" /> : undefined,
      detailActions: h.portfolioId ? [{ label: "Open portfolio", onClick: () => { window.location.href = `/mutual-funds/${h.portfolioId}`; } }] : undefined,
    }));
  }, [filteredHoldings, allPortfolios]);

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPortfolio({ ...data, type: "MUTUAL_FUND" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] });
      setShowCreate(false);
      setNewFund({ name: "", manager: "", description: "", market: "India", currency: "INR", entityId: "" });
      toast({ title: "Mutual fund portfolio created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePortfolio(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] });
      toast({ title: "Mutual fund portfolio deleted" });
    },
  });

  const markDefaultExclusions = (result: any) => {
    if (result?.entityGroups) {
      for (const key of Object.keys(result.entityGroups)) {
        result.entityGroups[key] = (result.entityGroups[key] || []).map((h: any) => ({
          ...h,
          excluded: !!h.likelyStock,
        }));
      }
    }
    return result;
  };

  const handleScreenshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const allFiles = Array.from(files);
    setUploading(true);
    try {
      const result = markDefaultExclusions(await api.bulkMfImport(allFiles));
      setBulkPreview(result);
      setShowBulkPreview(true);
      setImportSource("MF Screenshot Import");
      const allKeys = new Set<string>(Object.keys(result.entityGroups || {}));
      setExpandedEntities(allKeys);
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message || "Could not parse screenshots", variant: "destructive" });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const parsed = await api.bulkMfImportExcel(files[0]);
      if (parsed.kind === "redemption_statement") { setRedemptionFile(files[0]); return; }
      const result = markDefaultExclusions(parsed);
      setBulkPreview(result);
      setShowBulkPreview(true);
      setImportSource("MF Excel Import");
      const allKeys = new Set<string>(Object.keys(result.entityGroups || {}));
      setExpandedEntities(allKeys);
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message || "Could not parse file", variant: "destructive" });
    } finally {
      setUploading(false);
      if (excelInputRef.current) excelInputRef.current.value = "";
    }
  };

  const handleBulkConfirm = async () => {
    if (!bulkPreview) return;
    const canonicalAsOfDate = bulkPreview.asOfDate
      ? assetDateToIso(bulkPreview.asOfDate)
      : null;
    if (bulkPreview.asOfDate && !canonicalAsOfDate) {
      toast({
        title: "Invalid statement date",
        description: "The imported statement date could not be read.",
        variant: "destructive",
      });
      return;
    }
    setConfirming(true);
    try {
      const cleanedGroups: Record<string, any[]> = {};
      let savedCount = 0;
      for (const [key, hs] of Object.entries(bulkPreview.entityGroups || {})) {
        const active = (hs as any[]).filter((h) => !h.excluded);
        if (active.length > 0) {
          cleanedGroups[key] = active;
          savedCount += active.length;
        }
      }
      const result = await api.bulkMfConfirm({
        entityGroups: cleanedGroups,
        asOfDate: canonicalAsOfDate,
        sourceName: importSource,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["mf-consolidated"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({
        title: "Import successful",
        description: `Created ${result.totalPortfolios} portfolio(s) with ${savedCount} fund schemes`,
      });
      setShowBulkPreview(false);
      setBulkPreview(null);
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setConfirming(false);
    }
  };

  const removeHoldingFromPreview = (entityName: string, holdingIndex: number) => {
    if (!bulkPreview) return;
    const newEntityGroups = { ...bulkPreview.entityGroups };
    const entityHoldings = [...(newEntityGroups[entityName] || [])];
    entityHoldings.splice(holdingIndex, 1);

    if (entityHoldings.length === 0) {
      delete newEntityGroups[entityName];
    } else {
      newEntityGroups[entityName] = entityHoldings;
    }

    const allHoldings = Object.values(newEntityGroups).flat() as any[];
    const newTotalHoldings = allHoldings.length;
    const newParsedValue = allHoldings.reduce((sum: number, h: any) => { const v = Number(h.currentValue); return sum + (Number.isFinite(v) ? v : 0); }, 0);

    const newVerification = bulkPreview.verification ? {
      ...bulkPreview.verification,
      parsedTotalValue: newParsedValue,
      parsedTotalCount: newTotalHoldings,
      valueDifference: bulkPreview.verification.sourceTotalValue != null
        ? newParsedValue - bulkPreview.verification.sourceTotalValue : null,
      countDifference: bulkPreview.verification.sourceTotalCount != null
        ? newTotalHoldings - bulkPreview.verification.sourceTotalCount : null,
    } : null;

    setBulkPreview({
      ...bulkPreview,
      entityGroups: newEntityGroups,
      totalHoldings: newTotalHoldings,
      entityCount: Object.keys(newEntityGroups).length,
      verification: newVerification,
    });
  };

  const toggleExcludeHolding = (entityName: string, holdingIndex: number) => {
    if (!bulkPreview) return;
    const newEntityGroups = { ...bulkPreview.entityGroups };
    const entityHoldings = [...(newEntityGroups[entityName] || [])];
    if (!entityHoldings[holdingIndex]) return;
    const nextExcluded = !entityHoldings[holdingIndex].excluded;
    entityHoldings[holdingIndex] = {
      ...entityHoldings[holdingIndex],
      excluded: nextExcluded,
      // Explicit user override so the server keeps a flagged row when re-included.
      forceInclude: entityHoldings[holdingIndex].likelyStock ? !nextExcluded : undefined,
    };
    newEntityGroups[entityName] = entityHoldings;
    setBulkPreview({ ...bulkPreview, entityGroups: newEntityGroups });
  };

  const toggleEntity = (name: string) => {
    setExpandedEntities(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  return (
    <div className="min-w-0 space-y-6">
      {!equityEtfs && <>
        <ApprovedFundRestoration />
        <ApprovedFundRestoration kind="hdfc-flexi-october" />
        <ApprovedFundRestoration kind="hdfc-balanced-advantage" />
        <ApprovedFundRestoration kind="hdfc-switch-links" />
      </>}
      <FundRedemptionImport file={redemptionFile} onClose={() => setRedemptionFile(null)} />
      <FundHistoryImport file={historyFile} onClose={() => setHistoryFile(null)} />
      {!equityEtfs && <SipSchedules
        open={sipSchedulesOpen}
        onOpenChange={setSipSchedulesOpen}
        onImportCas={() => setCasImportOpen(true)}
        onImportHistory={() => historyInputRef.current?.click()}
      />}
      {historyReplacementFile && (
        <FundHistoryReplacement
          key={`${historyReplacementFile.name}:${historyReplacementFile.size}:${historyReplacementFile.lastModified}`}
          file={historyReplacementFile}
          onClose={() => setHistoryReplacementFile(null)}
        />
      )}
      <FundHistoryLink open={historyLinkOpen} onClose={() => setHistoryLinkOpen(false)} />
      <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold tracking-tight" data-testid="text-mf-title">{sectionTitle}</h1><div className="flex gap-2"><CasStatementVault compact /><AssetEntryMenu><Button variant="outline" data-testid="button-open-cas-import" onClick={() => setCasImportOpen(open => !open)}>{casImportOpen ? "Close CAS import" : "Import CAS statement"}</Button><input ref={redemptionInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => { setRedemptionFile(e.target.files?.[0] || null); e.target.value = ""; }} /><Button variant="outline" onClick={() => redemptionInputRef.current?.click()}>Import redemption statement</Button><input ref={historyInputRef} type="file" accept=".xlsx,.txt" className="hidden" onChange={e => { setHistoryFile(e.target.files?.[0] || null); e.target.value = ""; }} /><Button variant="outline" onClick={() => historyInputRef.current?.click()}>Import transaction history</Button>{!equityEtfs && <><Button variant="outline" onClick={() => setSipSchedulesOpen(open => !open)} aria-expanded={sipSchedulesOpen} data-testid="button-open-sip-schedules">SIP schedules</Button><input ref={historyReplacementInputRef} type="file" accept=".xlsx" className="hidden" onChange={e => { setHistoryReplacementFile(e.target.files?.[0] || null); e.target.value = ""; }} data-testid="input-kotak-flexi-history-replacement" /><Button variant="outline" onClick={() => historyReplacementInputRef.current?.click()} data-testid="button-replace-kotak-flexi-history">Replace Kotak Flexi Cap history (through Aug 2026)</Button><Button variant="outline" onClick={() => setHistoryLinkOpen(true)}>Link earlier manual history</Button></>}</AssetEntryMenu></div></div>
          <p className="text-muted-foreground text-sm mt-1">{equityEtfs ? "Exchange-traded equity funds, separate from individual stocks and conventional mutual funds." : "Track your fund investments. Recognized equity ETFs are shown separately."}</p>
          <Link href={equityEtfs ? "/mutual-funds" : "/equity-etfs"} className="text-sm text-primary underline underline-offset-4">
            {equityEtfs ? "View Equity Mutual Funds" : "View Equity ETFs"}
          </Link>
        </div>
        <AssetEntryAction><div className="flex flex-wrap gap-2">
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.pdf"
            className="hidden"
            onChange={handleExcelUpload}
            data-testid="input-mf-excel-upload"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp"
            multiple
            className="hidden"
            onChange={handleScreenshotUpload}
            data-testid="input-mf-screenshot-upload"
          />
          <Button
            variant="outline"
            onClick={() => excelInputRef.current?.click()}
            disabled={uploading}
            data-testid="button-import-mf-excel"
          >
            {uploading ? (
              <>
                <div className="size-4 mr-2 border-2 border-current border-t-transparent rounded-full animate-spin" />
                Parsing...
              </>
            ) : (
              <>
                <FileSpreadsheet className="size-4 mr-2" /> Import Excel/PDF
              </>
            )}
          </Button>
          <Button
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            data-testid="button-import-mf-screenshots"
          >
            {uploading ? (
              <>
                <div className="size-4 mr-2 border-2 border-current border-t-transparent rounded-full animate-spin" />
                Parsing...
              </>
            ) : (
              <>
                <Camera className="size-4 mr-2" /> Import Screenshots
              </>
            )}
          </Button>
          <ManualTradeDialog
            portfolios={(mfPortfolios as any[]).map((p: any) => ({ id: p.id, name: p.name }))}
            unitLabel="Units"
            priceLabel="NAV"
            nameLabel="Fund name"
            testIdPrefix="mf-trade"
          />
          <Dialog open={showCreate} onOpenChange={setShowCreate}>
            <DialogTrigger asChild>
              <Button data-testid="button-add-mf">
                <Plus className="size-4 mr-2" /> {equityEtfs ? "Add ETF Portfolio" : "Add Fund"}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{equityEtfs ? "Add Equity ETF Portfolio" : "Add Mutual Fund Portfolio"}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 mt-4">
                <div>
                  <Label>Portfolio Name *</Label>
                  <Input
                    data-testid="input-mf-name"
                    placeholder={equityEtfs ? "e.g., Nippon India ETF Nifty BeES" : "e.g., PPFAS Flexi Cap, Axis Small Cap"}
                    value={newFund.name}
                    onChange={(e) => setNewFund({ ...newFund, name: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Investing Entity *</Label>
                  <Select value={newFund.entityId} onValueChange={(v) => setNewFund({ ...newFund, entityId: v })}>
                    <SelectTrigger data-testid="select-mf-entity">
                      <SelectValue placeholder="Select entity..." />
                    </SelectTrigger>
                    <SelectContent>
                      {(entities || []).map((e: any) => (
                        <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>AMC / Fund House</Label>
                  <Input
                    data-testid="input-mf-manager"
                    placeholder="e.g., PPFAS Asset Management, Axis AMC"
                    value={newFund.manager}
                    onChange={(e) => setNewFund({ ...newFund, manager: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Description</Label>
                  <Textarea
                    data-testid="input-mf-description"
                    placeholder="Brief description of the fund strategy"
                    value={newFund.description}
                    onChange={(e) => setNewFund({ ...newFund, description: e.target.value })}
                    rows={2}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Market</Label>
                    <Select value={newFund.market} onValueChange={(v) => setNewFund({ ...newFund, market: v })}>
                      <SelectTrigger data-testid="select-mf-market">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="India">India</SelectItem>
                        <SelectItem value="US">US</SelectItem>
                        <SelectItem value="Global">Global</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Currency</Label>
                    <Select value={newFund.currency} onValueChange={(v) => setNewFund({ ...newFund, currency: v })}>
                      <SelectTrigger data-testid="select-mf-currency">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="INR">INR</SelectItem>
                        <SelectItem value="USD">USD</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <Button
                  data-testid="button-create-mf"
                  className="w-full"
                  disabled={!newFund.name.trim() || !newFund.entityId || createMutation.isPending}
                  onClick={() => createMutation.mutate(newFund)}
                >
                  {createMutation.isPending ? "Creating..." : equityEtfs ? "Create ETF Portfolio" : "Create Mutual Fund Portfolio"}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div></AssetEntryAction>
      </div>

      {casImportOpen && <section className="rounded-xl border bg-muted/20" data-testid="mutual-funds-cas-import"><CasImport embedded /></section>}

      {!equityEtfs && <ReconciliationWorkspace
        data={reconciliationData}
        entities={entities || []}
        loading={reconciliationLoading}
        pending={resolveItemMutation.isPending}
        resolutionVersion={resolutionVersion}
        onResolve={(item: any, body: any) => resolveItemMutation.mutate({ runId: item.runId, itemId: item.id, body })}
        onCreate={(item: any) => { setEntityForItem(item); setShowNewEntity(true); }}
      />}
      {equityEtfs && (
        <div className="rounded-md border bg-muted/30 px-4 py-3 text-sm text-muted-foreground" data-testid="equity-etf-scope-note">
          These holdings remain part of your equity exposure and are counted only once. Their original fund records, ISINs and transaction history are retained.
          Liquid, debt and commodity ETFs are not included in this equity section.
        </div>
      )}

      <DatedMfHistoryPanel equityEtfs={equityEtfs}
        periodContent={!equityEtfs ? <FundHoldingsDateFilter date={holdingsDate} onChange={setHoldingsDate}
          viewMode={viewMode} portfolios={mfPortfolios}
          matchesOwner={holding =>
            (globalEntityFilter.matchesId(holding.entityId) || globalEntityFilter.matchesName(holding.entityName)) &&
            (localFilter.matchesId(holding.entityId) || localFilter.matchesName(holding.entityName))} /> : undefined}
        scopeLabel={[globalEntityFilter.label, localFilter.label].filter(Boolean).join(" · ") || "All owners"}
        matches={row => (globalEntityFilter.matchesId(row.entityId) || globalEntityFilter.matchesName(row.entityName)) &&
          (localFilter.matchesId(row.entityId) || localFilter.matchesName(row.entityName))} />
      {mfPortfolios.length > 0 && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-muted-foreground" />
            <Select value={localScope} onValueChange={setLocalScope}>
              <SelectTrigger className="w-[240px]" data-testid="select-mf-scope">
                <SelectValue placeholder="View as..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Whole family — everything</SelectItem>
                {fgGroups.map((g: any) => (
                  <SelectItem key={g.id} value={`group:${g.id}`}>{g.name}</SelectItem>
                ))}
                {(entities || []).map((e: any) => (
                  <SelectItem key={e.id} value={`entity:${e.id}`}>{e.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="ml-auto flex items-center rounded-md border border-border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("list")}
              data-testid="button-mf-view-list"
            >
              <List className="size-3.5" /> List
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "cards" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("cards")}
              data-testid="button-mf-view-cards"
            >
              <LayoutGrid className="size-3.5" /> Portfolios
            </button>
          </div>
        </div>
      )}


      {(!holdingsDate || equityEtfs) && <>
      {!holdingsLoading && (filteredHoldings.length > 0 || performancePositions.length > 0) && (() => {
        const total = filteredHoldings.reduce((s: number, h: any) => s + (Number(h.currentValue) || 0), 0);
        const invested = filteredHoldings.reduce((s: number, h: any) => s + (Number(h.purchaseValue) || 0), 0);
        const gain = total - invested;
        const activeHoldings = filteredHoldings.filter((h: any) => !h.roundoff);
        const liveRows = activeHoldings.filter((h: any) => h.livePriced || h.valuation?.source === "nav");
        const liveHoldings = liveRows.filter((h: any) =>
          h.valuation
            ? h.valuation.status === "current" && h.valuation.source === "nav"
            : h.livePriced,
        ).length;
        const statementFallbackHoldings = activeHoldings.length - liveHoldings;
        const freshness = mfConsolidated?.navFreshness;
        const latestLiveRow = liveRows.reduce((latest: any, h: any) =>
          (Number(h.liveNavDateMs) || 0) > (Number(latest?.liveNavDateMs) || 0) ? h : latest, null);
        const latestLiveNavDate = latestLiveRow?.asOfDate || freshness?.latestLiveNavDate || null;
        const scopedLiveNavsAreStale = liveRows.length > 0 && liveRows.every((h: any) => h.liveNavStale === true);
        const staleNavFeed = freshness?.feedAvailable === false || liveHoldings === 0 || scopedLiveNavsAreStale;
        const fmt = (v: number) => Math.abs(v) >= 1e7 ? `₹${(v / 1e7).toFixed(2)} Cr` : Math.abs(v) >= 1e5 ? `₹${(v / 1e5).toFixed(2)} L` : `₹${Math.round(v).toLocaleString("en-IN")}`;
        return (
          <div className="space-y-3" data-testid="card-mf-summary">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <Card className="border-border/60">
                <CardContent className="px-5 py-4">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">{equityEtfs ? "Total Equity ETFs" : "Total Mutual Funds"}</p>
                  <p className="mt-1.5 text-2xl font-bold font-mono tracking-tight" data-private data-testid="text-mf-family-total">{fmt(total)}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Selected view</p>
                </CardContent>
              </Card>
              <Card className="border-border/60">
                <CardContent className="px-5 py-4">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Invested</p>
                  <p className="mt-1.5 text-2xl font-bold font-mono tracking-tight" data-private>{invested > 0 ? fmt(invested) : "—"}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Purchase value</p>
                </CardContent>
              </Card>
              <Card className="border-border/60">
                <CardContent className="px-5 py-4">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Unrealized Gain/Loss</p>
                  <p className={`mt-1.5 text-2xl font-bold font-mono tracking-tight ${gain >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-private>
                    {invested > 0 ? fmt(gain) : "—"}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{invested > 0 ? `${((gain / invested) * 100).toFixed(2)}%` : "Unavailable"}</p>
                </CardContent>
              </Card>
              <Card className="border-border/60">
                <CardContent className="px-5 py-4">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Portfolio XIRR</p>
                  <p
                    className={`mt-1.5 text-2xl font-bold font-mono tracking-tight ${
                      portfolioXirr.value == null
                        ? "text-muted-foreground"
                        : portfolioXirr.value >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-red-600 dark:text-red-400"
                    }`}
                    data-testid="text-mf-portfolio-xirr"
                  >
                    {portfolioXirr.value == null ? "Unavailable" : `${portfolioXirr.value.toFixed(2)}%`}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {portfolioXirr.reason || `Combined dated cash flows · ${portfolioXirr.positionCount} investments, including exited positions`}
                  </p>
                  <p className={`mt-1 text-xs ${portfolioXirr.partial ? "font-medium text-amber-800 dark:text-amber-300" : "text-muted-foreground"}`}>
                    Eligible positions: {portfolioXirr.positionCount} / {portfolioXirr.totalPositionCount}
                    {portfolioXirr.partial ? ` · Partial — ${portfolioXirr.excludedCount} excluded` : ""}
                  </p>
                  {portfolioXirr.value == null && !equityEtfs && (
                    <Button variant="link" size="sm" className="mt-1 h-auto px-0 text-xs"
                      data-testid="button-mf-portfolio-import-history"
                      onClick={() => historyInputRef.current?.click()}>
                      Upload fund transaction history (.xlsx)
                    </Button>
                  )}
                  {portfolioXirr.value != null && <p className="mt-1 text-xs text-muted-foreground">Uses saved transactions, or saved purchase details where no transactions exist.</p>}
                  {portfolioXirr.estimated && <p className="mt-1 text-xs text-muted-foreground" data-testid="text-mf-xirr-estimate">{portfolioXirr.description}</p>}
                </CardContent>
              </Card>
              <Card className="border-border/60">
                <CardContent className="px-5 py-4">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Current holdings XIRR</p>
                  <p className={`mt-1.5 text-2xl font-bold font-mono tracking-tight ${
                    currentHoldingsXirr.value == null ? "text-muted-foreground" :
                      currentHoldingsXirr.value >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"
                  }`} data-testid="text-mf-current-holdings-xirr">
                    {currentHoldingsXirr.value == null ? "Unavailable" : `${currentHoldingsXirr.value.toFixed(2)}%`}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {currentHoldingsXirr.reason || `Combined dated cash flows · ${currentHoldingsXirr.positionCount} still-held investments; excludes exited funds`}
                  </p>
                  <p className={`mt-1 text-xs ${currentHoldingsXirr.partial ? "font-medium text-amber-800 dark:text-amber-300" : "text-muted-foreground"}`}>
                    Eligible positions: {currentHoldingsXirr.positionCount} / {currentHoldingsXirr.totalPositionCount}
                    {currentHoldingsXirr.partial ? ` · Partial — ${currentHoldingsXirr.excludedCount} excluded` : ""}
                  </p>
                  {currentHoldingsXirr.value == null && !equityEtfs && (
                    <Button variant="link" size="sm" className="mt-1 h-auto px-0 text-xs" onClick={() => historyInputRef.current?.click()}>
                      Upload fund transaction history (.xlsx)
                    </Button>
                  )}
                  {currentHoldingsXirr.estimated && <p className="mt-1 text-xs text-muted-foreground">{currentHoldingsXirr.description}</p>}
                </CardContent>
              </Card>
              <Card className="border-border/60">
                <CardContent className="px-5 py-4">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Valuation Source</p>
                  <p className="mt-1.5 text-sm font-semibold leading-6">
                    <span className="text-emerald-700 dark:text-emerald-400" data-testid="text-mf-live-nav-count">{liveHoldings} live AMFI</span>
                    <span className="text-muted-foreground"> · </span>
                    <span className="text-amber-700 dark:text-amber-400" data-testid="text-mf-statement-fallback-count">{statementFallbackHoldings} fallback</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Current-value coverage</p>
                </CardContent>
              </Card>
            </div>
            <FundXirrCoverage positions={portfolioXirr.positionResults} />
            {staleNavFeed && (
              <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200" data-testid="alert-mf-stale-nav">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>
                    {freshness?.refreshPending
                      ? "Showing imported statement values while AMFI NAVs update in the background. This page remains usable during the refresh."
                      : freshness?.feedAvailable === false
                      ? "Live AMFI NAVs are unavailable. Values marked “Statement value” remain at their last imported statement price."
                      : liveHoldings === 0
                        ? "No holdings in this view could be safely priced from the current AMFI NAV feed. Values remain at their last imported statement price."
                        : `The newest live AMFI NAV in this view is from ${latestLiveNavDate ? formatAssetDate(latestLiveNavDate) : "an unknown date"}, which is older than expected. Statement fallbacks have not been force-matched.`}
                  </span>
              </div>
            )}
            <ValuationCoverageNotice coverage={summarizeValuations(filteredHoldings)} />
          </div>
        );
      })()}

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading portfolios...</div>
      ) : mfPortfolios.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Building2 className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">{equityEtfs ? "No equity ETF portfolios yet" : "No mutual fund portfolios yet"}</h3>
            <p className="text-muted-foreground text-sm text-center max-w-md mb-4">
              Add your {equityEtfs ? "equity ETF" : "mutual fund"} holdings to track them alongside your other investments.
              You can import holdings from screenshots or add them manually.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => excelInputRef.current?.click()} disabled={uploading} data-testid="button-import-mf-excel-empty">
                <FileSpreadsheet className="size-4 mr-2" /> Import Excel/PDF
              </Button>
              <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={uploading} data-testid="button-import-mf-empty">
                <Camera className="size-4 mr-2" /> Import Screenshots
              </Button>
              <Button data-testid="button-add-mf-empty" onClick={() => setShowCreate(true)}>
                <Plus className="size-4 mr-2" /> Add Manually
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : viewMode === "cards" ? (
        <>
          {visibleMfPortfolios.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {visibleMfPortfolios.map((mf: any, serialIndex: number) => (
                <MFCard key={mf.id} serialNumber={serialIndex + 1} fund={mf} holdings={filteredHoldings.filter((h: any) => h.portfolioId === mf.id)} sectionTitle={sectionTitle} />
              ))}
            </div>
          ) : (
            <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">No {sectionTitle.toLowerCase()} portfolios match this filter.</CardContent></Card>
          )}
        </>
      ) : (
        <>
          <Card>
            <CardContent className="p-0">
              {holdingsLoading ? (
                <div className="text-center py-12 text-muted-foreground">Loading holdings...</div>
              ) : (
                chevronRows.length === 0 ? <div className="px-4 py-12 text-center text-sm text-muted-foreground" data-testid="fund-section-empty">No {sectionTitle.toLowerCase()} match this filter.{equityEtfs && " Nifty BeES and other recognized equity ETFs appear here after import. Liquid, debt and commodity ETFs are excluded."}</div> :
                <ChevronHoldingsTable rows={chevronRows} groupXirr={ownerXirr} testIdPrefix="mf" showBenchmark rowSort="name" deleteEndpoint={(id) => `/api/holdings/${id}`} editEndpoint={(id) => `/api/holding-corrections/equity_holding/${id}`} editMethod="POST" correctionFamily="equity_holding" editNotice="The imported statement remains unchanged. Saving records an audited correction overlay." editSaveLabel="Record correction" editFields={[{ key: "name", apiKey: "companyName" }, { key: "folio", apiKey: "accountId" }, { key: "isin", apiKey: "isin" }, { key: "quantity", apiKey: "quantity", label: "Units" }, { key: "purchaseValue", apiKey: "purchaseValue" }, { key: "currentValue", apiKey: "currentValue" }, { key: "purchaseDate", apiKey: "purchaseDate", label: "Purchase Date" }, { key: "description", apiKey: "description" }]} />
              )}
            </CardContent>
          </Card>
        </>
      )}

      </>}
      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title="Are you sure you want to delete this fund portfolio?"
        description="This will permanently remove this mutual fund portfolio and all its snapshots and holdings. This action cannot be undone."
        confirmLabel="Delete Portfolio"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />

      <Dialog open={showBulkPreview} onOpenChange={(open) => { if (!open) { setShowBulkPreview(false); setBulkPreview(null); } }}>
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="size-5" />
              Mutual Fund Import Preview
            </DialogTitle>
          </DialogHeader>

          {bulkPreview && (
            <div className="space-y-4">
              {bulkPreview.verification && (() => {
                const activeAll = (Object.values(bulkPreview.entityGroups || {}).flat() as any[]).filter((h: any) => !h.excluded);
                const effParsedValue = activeAll.reduce((s: number, h: any) => { const v = Number(h.currentValue); return s + (Number.isFinite(v) ? v : 0); }, 0);
                const effParsedCount = activeAll.length;
                const src = bulkPreview.verification;
                const verification = {
                  ...src,
                  parsedTotalValue: effParsedValue,
                  parsedTotalCount: effParsedCount,
                  valueDifference: src.sourceTotalValue != null ? effParsedValue - src.sourceTotalValue : null,
                  countDifference: src.sourceTotalCount != null ? effParsedCount - src.sourceTotalCount : null,
                };
                return (
                <Card className="border-2" data-testid="card-verification">
                  <CardContent className="pt-4 pb-3">
                    <div className="flex items-center gap-2 mb-3">
                      <CheckCircle className="size-4 text-blue-500" />
                      <h3 className="font-semibold text-sm">Cross-Verification</h3>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                      <div className="bg-muted/50 rounded-lg p-2.5">
                        <p className="text-muted-foreground uppercase tracking-wider text-[10px]">Source Total</p>
                        <p className="font-bold text-sm mt-0.5" data-testid="text-source-total">
                          {verification.sourceTotalValue != null
                            ? <AmountWithTooltip value={verification.sourceTotalValue} />
                            : "Not detected"}
                        </p>
                      </div>
                      <div className="bg-muted/50 rounded-lg p-2.5">
                        <p className="text-muted-foreground uppercase tracking-wider text-[10px]">Parsed Total</p>
                        <p className="font-bold text-sm mt-0.5" data-testid="text-parsed-total">
                          <AmountWithTooltip value={verification.parsedTotalValue} />
                        </p>
                      </div>
                      <div className="bg-muted/50 rounded-lg p-2.5">
                        <p className="text-muted-foreground uppercase tracking-wider text-[10px]">Source Count</p>
                        <p className="font-bold text-sm mt-0.5" data-testid="text-source-count">
                          {verification.sourceTotalCount ?? "Not detected"}
                        </p>
                      </div>
                      <div className="bg-muted/50 rounded-lg p-2.5">
                        <p className="text-muted-foreground uppercase tracking-wider text-[10px]">Parsed Count</p>
                        <p className="font-bold text-sm mt-0.5" data-testid="text-parsed-count">
                          {verification.parsedTotalCount}
                        </p>
                      </div>
                    </div>

                    {(() => {
                      const v = verification;
                      const hasSourceValue = v.sourceTotalValue != null && v.sourceTotalValue > 0;
                      const hasSourceCount = v.sourceTotalCount != null && v.sourceTotalCount > 0;
                      const valuePctDiff = hasSourceValue ? Math.abs(v.valueDifference!) / v.sourceTotalValue! : 0;
                      const hasValueIssue = hasSourceValue && Math.abs(v.valueDifference!) > 1000;
                      const hasCountIssue = hasSourceCount && v.countDifference !== 0;
                      const allGood = hasSourceValue && hasSourceCount && !hasValueIssue && !hasCountIssue;

                      if (!hasSourceValue && !hasSourceCount) {
                        return (
                          <div className="mt-3 flex items-center gap-2 text-xs px-2 py-1.5 rounded bg-muted text-muted-foreground">
                            <AlertTriangle className="size-3.5 shrink-0" />
                            <span>Source totals could not be detected from screenshots. Please verify the data manually before confirming.</span>
                          </div>
                        );
                      }

                      return (
                        <div className="mt-3 space-y-1">
                          {hasValueIssue && (
                            <div className={`flex items-center gap-2 text-xs px-2 py-1.5 rounded ${
                              valuePctDiff > 0.05
                                ? "bg-red-500/10 text-red-600 dark:text-red-400"
                                : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                            }`}>
                              <AlertTriangle className="size-3.5 shrink-0" />
                              <span>
                                Value difference: {v.valueDifference! > 0 ? "+" : ""}
                                <AmountWithTooltip value={Math.abs(v.valueDifference!)} />
                                {" "}({(valuePctDiff * 100).toFixed(2)}%)
                                {valuePctDiff > 0.05
                                  ? " — significant discrepancy, please review individual holdings below"
                                  : " — minor, likely rounding"}
                              </span>
                            </div>
                          )}
                          {hasCountIssue && (
                            <div className="flex items-center gap-2 text-xs px-2 py-1.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400">
                              <AlertTriangle className="size-3.5 shrink-0" />
                              <span>
                                Count difference: {v.countDifference! > 0 ? "+" : ""}
                                {v.countDifference} schemes
                                {v.countDifference! < 0
                                  ? " — some holdings may not have been captured"
                                  : " — some extra entries may have been parsed"}
                              </span>
                            </div>
                          )}
                          {allGood && (
                            <div className="flex items-center gap-2 text-xs px-2 py-1.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-700 font-semibold">
                              <CheckCircle className="size-3.5 shrink-0" />
                              <span>Verification passed — totals and count match the source</span>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </CardContent>
                </Card>
                );
              })()}

              <div className="flex items-center gap-4 text-sm">
                <Badge variant="outline" className="gap-1">
                  <Users className="size-3" />
                  {bulkPreview.entityCount} {bulkPreview.entityCount === 1 ? "entity" : "entities"}
                </Badge>
                <Badge variant="outline">
                  {(Object.values(bulkPreview.entityGroups || {}).flat() as any[]).filter((h: any) => !h.excluded).length} fund schemes
                </Badge>
                {bulkPreview.asOfDate && (
                  <Badge variant="secondary">As of {formatAssetDate(bulkPreview.asOfDate)}</Badge>
                )}
              </div>

              {bulkPreview.errors && bulkPreview.errors.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 text-sm text-amber-700 dark:text-amber-400">
                  {bulkPreview.errors.join(", ")}
                </div>
              )}

              {(() => {
                const allHoldings = Object.values(bulkPreview.entityGroups || {}).flat() as any[];
                const flagged = allHoldings.filter((h) => h.likelyStock);
                const excludedFlagged = flagged.filter((h) => h.excluded);
                if (flagged.length === 0) return null;
                return (
                  <div
                    className="bg-red-500/10 border border-red-500/30 rounded-lg p-3 text-sm text-red-700 dark:text-red-400 space-y-1"
                    data-testid="banner-likely-stocks"
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="size-4 shrink-0" />
                      <span>
                        {flagged.length} row{flagged.length === 1 ? "" : "s"} look like direct equity stocks, not mutual funds
                        {excludedFlagged.length > 0 ? ` — ${excludedFlagged.length} excluded by default` : ""}
                      </span>
                    </div>
                    <p className="text-xs text-red-700/80 dark:text-red-400/80">
                      These are marked in red below and won't be imported into the fund portfolio. If any is genuinely a fund, click "Include" on that row to add it back.
                    </p>
                  </div>
                );
              })()}

              <p className="text-sm text-muted-foreground">
                A separate mutual fund portfolio will be created for each entity below. Review the extracted data and confirm to import.
              </p>

              <div className="space-y-3">
                {Object.entries(bulkPreview.entityGroups || {}).map(([entityName, holdings]: [string, any]) => {
                  const isExpanded = expandedEntities.has(entityName);
                  const activeHoldings = (holdings as any[]).filter((h: any) => !h.excluded);
                  const totalValue = activeHoldings.reduce((sum: number, h: any) => { const v = Number(h.currentValue); return sum + (Number.isFinite(v) ? v : 0); }, 0);
                  const totalPurchase = activeHoldings.reduce((sum: number, h: any) => { const v = Number(h.purchaseValue); return sum + (Number.isFinite(v) ? v : 0); }, 0);
                  const totalGain = totalValue - totalPurchase;
                  const gainPct = totalPurchase > 0 ? ((totalGain / totalPurchase) * 100) : 0;

                  return (
                    <Card key={entityName} className="overflow-hidden">
                      <div
                        className="flex items-center justify-between p-4 cursor-pointer hover:bg-muted/30 transition-colors"
                        onClick={() => toggleEntity(entityName)}
                        data-testid={`toggle-entity-${entityName}`}
                      >
                        <div className="flex items-center gap-3">
                          {isExpanded ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
                          <div>
                            <h3 className="font-semibold text-sm">{entityName}</h3>
                            <p className="text-xs text-muted-foreground">
                              {activeHoldings.length} schemes
                              {activeHoldings.length !== (holdings as any[]).length
                                ? ` · ${(holdings as any[]).length - activeHoldings.length} excluded`
                                : ""}
                            </p>
                          </div>
                        </div>
                        <div className="text-right" data-private>
                          <AmountWithTooltip value={totalValue} className="font-semibold text-sm" />
                          <p className={`text-xs ${totalGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                            {totalGain >= 0 ? "+" : ""}<AmountWithTooltip value={totalGain} /> ({gainPct.toFixed(2)}%)
                          </p>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t">
                          <div className="overflow-auto max-h-[calc(100vh-280px)]">
                            <Table>
                              <TableHeader>
                                <TableRow className="text-xs">
                                  <TableHead className="w-8"></TableHead>
                                  <TableHead className="min-w-[220px]">Scheme</TableHead>
                                  <TableHead className="text-right">Qty</TableHead>
                                  <TableHead className="text-right">Avg Cost</TableHead>
                                  <TableHead className="text-right">NAV</TableHead>
                                  <TableHead className="text-right">Purchase</TableHead>
                                  <TableHead className="text-right">Value</TableHead>
                                  <TableHead className="text-right">Gain/Loss</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody data-private>
                                {(holdings as any[]).map((h: any, i: number) => (
                                  <TableRow
                                    key={i}
                                    className={`text-xs group ${h.excluded ? "opacity-50 bg-red-500/5" : ""}`}
                                    data-testid={`row-preview-holding-${i}`}
                                  >
                                    <TableCell className="p-1">
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="size-6 opacity-30 group-hover:opacity-100 transition-opacity"
                                        onClick={() => removeHoldingFromPreview(entityName, i)}
                                        data-testid={`button-remove-holding-${i}`}
                                      >
                                        <Trash2 className="size-3 text-destructive" />
                                      </Button>
                                    </TableCell>
                                    <TableCell className="font-medium max-w-[260px]">
                                      <div className={`truncate ${h.excluded ? "line-through" : ""}`} title={h.companyName}>
                                        {h.companyName}
                                      </div>
                                      {h.likelyStock && (
                                        <div className="flex items-center gap-2 mt-1">
                                          <Badge
                                            variant="outline"
                                            className="gap-1 border-red-500/40 text-red-600 dark:text-red-400 text-[10px] py-0"
                                          >
                                            <AlertTriangle className="size-2.5" />
                                            Likely stock
                                          </Badge>
                                          <button
                                            type="button"
                                            className="text-[10px] underline text-muted-foreground hover:text-foreground"
                                            onClick={() => toggleExcludeHolding(entityName, i)}
                                            data-testid={`button-toggle-exclude-${i}`}
                                          >
                                            {h.excluded ? "Include" : "Exclude"}
                                          </button>
                                        </div>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      {h.quantity != null ? Number(h.quantity).toFixed(h.quantity % 1 ? 3 : 0) : "--"}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      {h.avgCost != null ? `₹${Number(h.avgCost).toFixed(2)}` : "--"}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      {h.marketPrice != null ? `₹${Number(h.marketPrice).toFixed(2)}` : "--"}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      <AmountWithTooltip value={h.purchaseValue} />
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      <AmountWithTooltip value={h.currentValue} />
                                    </TableCell>
                                    <TableCell className={`text-right font-mono ${(h.gainPct || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-500"}`}>
                                      {h.gainPct != null ? `${h.gainPct >= 0 ? "+" : ""}${Number(h.gainPct).toFixed(2)}%` : "--"}
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => { setShowBulkPreview(false); setBulkPreview(null); }}>
              Cancel
            </Button>
            <Button onClick={handleBulkConfirm} disabled={confirming} data-testid="button-confirm-mf-import">
              {confirming ? (
                <>
                  <div className="size-4 mr-2 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  Importing...
                </>
              ) : (
                <>
                  <CheckCircle className="size-4 mr-2" />
                  Confirm Import ({(Object.values(bulkPreview?.entityGroups || {}).flat() as any[]).filter((h: any) => !h.excluded).length} schemes)
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={showNewEntity} onOpenChange={setShowNewEntity}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create entity for this folio</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Label>Entity name</Label>
            <Input value={newEntityName} onChange={e => setNewEntityName(e.target.value)} placeholder="e.g. Arjun Mehta HUF" />
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowNewEntity(false)}>Cancel</Button><Button disabled={!newEntityName.trim() || !entityForItem || createExceptionEntityMutation.isPending} onClick={() => entityForItem && createExceptionEntityMutation.mutate({ runId: entityForItem.runId, itemId: entityForItem.id, entityName: newEntityName.trim() })}>{createExceptionEntityMutation.isPending ? "Creating..." : "Create and assign"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function MFCard({ fund, holdings, sectionTitle, serialNumber }: { fund: any; holdings: any[]; sectionTitle: string; serialNumber: number }) {
  const summary = {
    totalValue: holdings.reduce((total, h) => total + (Number(h.currentValue) || 0), 0),
    uniqueCompanies: new Set(holdings.map(h => h.companyName)).size,
  };

  return (
    <Card className="group hover:border-primary/30 transition-colors" data-testid={`card-mf-${fund.id}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <div className="size-9 rounded-lg bg-amber-500/10 flex items-center justify-center">
              <Building2 className="size-4 text-amber-500" />
            </div>
            <div>
              <CardTitle className="text-base"><AssetSerialNumber number={serialNumber} />{fund.name}</CardTitle>
              {fund.entityName && <p className="text-xs text-muted-foreground">{fund.entityName}</p>}
              {fund.manager && <p className="text-[10px] text-muted-foreground/70">{fund.manager}</p>}
            </div>
          </div>
          <span className="text-[11px] text-muted-foreground">Constituent source required</span>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {fund.description && (
          <p className="text-xs text-muted-foreground line-clamp-2">{fund.description}</p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{sectionTitle} value</p>
            {summary.totalValue != null
              ? <AmountWithTooltip value={summary.totalValue} className="text-sm font-semibold" testId={`text-mf-value-${fund.id}`} />
              : <p className="text-sm font-semibold" data-testid={`text-mf-value-${fund.id}`}>--</p>}
            {holdings[0] && <ValuationStatus valuation={holdings[0].valuation} source={holdings[0].livePriced ? "nav" : "statement"} asOfDate={holdings[0].asOfDate} compact className="mt-1" />}
          </div>
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Schemes</p>
            <p className="text-sm font-semibold" data-testid={`text-mf-schemes-${fund.id}`}>
              {summary?.uniqueCompanies || 0}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="bg-muted px-1.5 py-0.5 rounded">{fund.market || "India"}</span>
          <span className="bg-muted px-1.5 py-0.5 rounded">{fund.currency || "INR"}</span>
        </div>
        <p className="text-xs text-muted-foreground">Values above include only this section and selected owners. The source portfolio may contain other fund types.</p>

        <Link href={`/mutual-funds/${fund.id}`}>
          <Button variant="outline" size="sm" className="w-full mt-2" data-testid={`button-view-mf-${fund.id}`}>
            View Source Portfolio <ArrowRight className="size-3.5 ml-2" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}
