import { cloneElement, isValidElement, useEffect, useMemo, useRef, useState, useId, type ReactElement, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { activeInvitRows, invitDate, invitDistributionSchema, type InvitDistribution } from "@shared/invit";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, Download, FileText, Plus, RefreshCw, Save, Upload } from "lucide-react";

type Target = { id: string; name: string; entityId: string | null; entityName: string | null; currency: string };
type RecordRow = { id: string; kind: string; entryKind: string; supersedesId: string | null; data: Record<string, any>; reason?: string | null; documentId?: string | null; cashFlowId?: string | null; createdAt?: string };
type DocumentRow = { id: string; fileName?: string; sourceKind?: string; page?: string | number | null; rawFields?: unknown; extraction?: any; createdAt?: string; [key: string]: any };
type Payload = {
  portfolio?: any; records: RecordRow[]; documents: DocumentRow[]; setup?: any; distributions?: any[];
  projection?: { lots?: any[]; sales?: any[]; adjustments?: any[]; warnings?: string[] };
  summary?: { gross?: number | null; income?: number | null; capital?: number | null; tds?: number | null; net?: number | null; cashYield?: number | null; incomeYield?: number | null };
  trades?: any[];
};
type DraftMode = "SETUP" | "DISTRIBUTION" | "TRADE";
type SetupDraft = { isin: string; issuer: string; symbol: string; openingDate: string; bookValue: string; accountingPolicy: string; lots: Array<{ id: string; date: string; quantity: string; amount: string; charges: string }> };
type TradeDraft = { action: "BUY" | "SELL"; tradeDate: string; quantity: string; price: string; charges: string; reference: string };
type UploadResult = { document: DocumentRow; extraction?: { payouts?: Partial<InvitDistribution>[]; warnings?: string[]; sourceValues?: any; page?: unknown; sourcePage?: unknown; discrepancies?: unknown; rawFields?: unknown; [key: string]: any }; matches?: Array<{ payoutIndex: number; recordId: string; reference: string }> };

const today = () => new Date().toISOString().slice(0, 10);
const blankDistribution = (): InvitDistribution => ({
  reference: "", isin: "", eligibleUnits: null, recordDate: null, paymentDate: null, gross: null, tds: null, net: null,
  status: "DRAFT", components: [], taxEvidence: { method: "PENDING", originalIssuePrice: null, cumulativeQualifyingPerUnit: null, previouslyTaxedPerUnit: null, caCostReduction: null, evidence: "" },
  bankReference: "", reviewNotes: "",
});
const blankSetup = (): SetupDraft => ({ isin: "", issuer: "", symbol: "", openingDate: "", bookValue: "", accountingPolicy: "", lots: [] });
const blankTrade = (): TradeDraft => ({ action: "BUY", tradeDate: today(), quantity: "", price: "", charges: "0", reference: "" });
const numOrNull = (value: string) => value.trim() === "" ? null : Number(value);
const money = (value: unknown, currency = "INR") => value == null || !Number.isFinite(Number(value))
  ? "—" : Number(value).toLocaleString(undefined, { style: "currency", currency: /^[A-Z]{3}$/.test(currency) ? currency : "INR", maximumFractionDigits: 2 });
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
const documentPayouts = (doc: DocumentRow): Partial<InvitDistribution>[] => {
  const payouts = doc.extraction?.payouts || doc.payouts || doc.extractedPayouts;
  if (Array.isArray(payouts)) return payouts;
  const refs = doc.payoutReferences || doc.extraction?.payoutReferences || doc.extraction?.sourceValues?.payoutReferences || (doc.rawFields as any)?.payoutReferences;
  return Array.isArray(refs) ? refs.map((reference: unknown) => typeof reference === "string" ? { reference } : reference as Partial<InvitDistribution>) : [];
};
const setupSchema = z.object({
  isin: z.string().trim().toUpperCase().regex(/^IN[A-Z0-9]{10}$/, "Enter the InvIT ISIN"),
  issuer: z.string().trim().min(1, "Enter the issuer"),
  symbol: z.string().trim(),
  openingDate: invitDate.nullable(),
  openingLots: z.array(z.object({
    id: z.string().trim().min(1), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), quantity: z.number().positive(), amount: z.number().nonnegative(), charges: z.number().nonnegative(),
  })),
  bookValue: z.number().nonnegative().nullable(),
  accountingPolicy: z.string().trim(),
});

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  const id = useId();
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<{ id?: string }>, { id })
    : children;
  return <div className="space-y-1.5"><Label htmlFor={id}>{label}</Label>{control}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
}
function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="rounded-md border bg-card px-3 py-3"><p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">{label}</p><p className="mt-1 font-mono text-lg font-semibold">{value}</p>{note && <p className="mt-0.5 text-[11px] text-muted-foreground">{note}</p>}</div>;
}

export function InvitWorkbench({ targets, embedded = false, onBusyChange }: {
  targets: Target[];
  embedded?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState("");
  const [mode, setMode] = useState<DraftMode>("DISTRIBUTION");
  const [setupDraft, setSetupDraft] = useState<SetupDraft>(blankSetup);
  const [draft, setDraft] = useState<InvitDistribution>(blankDistribution);
  const [tradeDraft, setTradeDraft] = useState<TradeDraft>(blankTrade);
  const [components, setComponents] = useState<InvitDistribution["components"]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [auditReason, setAuditReason] = useState("");
  const [reversing, setReversing] = useState<RecordRow | null>(null);
  const [reversalReason, setReversalReason] = useState("");
  const [sourceKind, setSourceKind] = useState("ISSUER_NOTICE");
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
  const [selectedPayout, setSelectedPayout] = useState<number | null>(null);
  const [draftDocumentId, setDraftDocumentId] = useState<string | null>(null);
  const [attachRecordId, setAttachRecordId] = useState("");
  const [evidenceNotes, setEvidenceNotes] = useState("");
  const [financialYear, setFinancialYear] = useState("2026-27");
  const fileRef = useRef<HTMLInputElement>(null);
  const target = targets.find(item => item.id === selectedId) || targets[0];
  const portfolioId = target?.id || "";
  const entityId = target?.entityId || "";
  const queryKey = ["invit-workbench", portfolioId, entityId];
  const activeTargetKey = `${portfolioId}:${entityId}`;
  const activeTargetKeyRef = useRef(activeTargetKey);
  activeTargetKeyRef.current = activeTargetKey;
  const query = useQuery<Payload>({
    queryKey,
    enabled: !!portfolioId && !!entityId,
    queryFn: async () => (await apiRequest("GET", `/api/invit/${encodeURIComponent(portfolioId)}?entityId=${encodeURIComponent(entityId)}`)).json(),
  });
  const records = query.data?.records || [];
  const active = useMemo(() => activeInvitRows(records), [records]);
  const distributions = active.filter(row => row.kind === "DISTRIBUTION");
  const setupRecord = active.find(row => row.kind === "SETUP");
  const summary = query.data?.summary || {};
  const projection = query.data?.projection || {};
  const documents = query.data?.documents || [];
  const documentCoverage = (doc: DocumentRow) => {
    const payouts = documentPayouts(doc);
    const evidence = active.filter(row => row.kind === "EVIDENCE" && row.documentId === doc.id);
    const directRecords = distributions.filter(row => row.documentId === doc.id);
    const matches = doc.matches || [];
    const payoutReview = payouts.map((payout, index) => {
      const ref = String(payout.reference || "").trim().toUpperCase();
      const matchIds = matches.filter((match: any) => match.payoutIndex === index).map((match: any) => String(match.recordId));
      const linkedByEvidence = evidence.some(link => {
        const distributionId = String(link.data?.distributionId || "");
        const linkedDistribution = distributions.find(row => row.id === distributionId);
        return linkedDistribution && (matchIds.includes(linkedDistribution.id) || (!!ref && String(linkedDistribution.data.reference || "").trim().toUpperCase() === ref));
      });
      const linkedDirectly = directRecords.some(row =>
        matchIds.includes(row.id) || (!!ref && String(row.data.reference || "").trim().toUpperCase() === ref),
      );
      return { reference: payout.reference || `Payout ${index + 1}`, reviewed: linkedByEvidence || linkedDirectly };
    });
    const linkedReferences = Array.from(new Set([
      ...evidence.map(link => distributions.find(row => row.id === String(link.data?.distributionId || ""))?.data.reference),
      ...directRecords.map(row => row.data.reference),
    ].filter(Boolean).map(String)));
    const reviewedCount = payoutReview.filter(item => item.reviewed).length;
    const isAnnual = doc.sourceKind === "ANNUAL";
    const status = payoutReview.length
      ? `${reviewedCount} of ${payoutReview.length} payouts reviewed`
      : isAnnual
        ? `${linkedReferences.length} payout${linkedReferences.length === 1 ? "" : "s"} linked · extracted payout count unavailable`
        : linkedReferences.length
          ? `Evidence linked · ${linkedReferences.join(", ")}`
          : "Unmatched / unreviewed";
    return { payoutReview, linkedReferences, reviewedCount, status, isAnnual };
  };
  const unmatchedCount = documents.filter(doc => {
    const coverage = documentCoverage(doc);
    return coverage.payoutReview.length
      ? coverage.reviewedCount < coverage.payoutReview.length
      : coverage.status === "Unmatched / unreviewed" || coverage.isAnnual;
  }).length;

  const refresh = async (portfolio = portfolioId, owner = entityId) => {
    const keys: unknown[][] = [
      ["invit-workbench", portfolio, owner],
      ["alternatives-list"],
      ["manual-cash-flows"],
      ["pms-cash-flows", portfolio],
      ["pms-real-irr", portfolio],
      ["dashboard"],
      ["/api/dashboard"],
      ["family-summary"],
    ];
    await Promise.all(keys.map(key => qc.invalidateQueries({ queryKey: key })));
  };
  const saveRecord = useMutation({
    retry: false,
    mutationFn: async (submitted: { portfolioId: string; entityId: string; body: Record<string, unknown> }) =>
      (await apiRequest("POST", `/api/invit/${encodeURIComponent(submitted.portfolioId)}/records`, { entityId: submitted.entityId, ...submitted.body })).json(),
    onSuccess: async (_result, submitted) => {
      await refresh(submitted.portfolioId, submitted.entityId);
      if (activeTargetKeyRef.current !== `${submitted.portfolioId}:${submitted.entityId}`) return;
      const body = submitted.body;
      setEditing(null); setAuditReason(""); setError("");
      if (body.entryKind === "REVERSAL") { setReversing(null); setReversalReason(""); }
      if (body.kind === "DISTRIBUTION") { setDraft(blankDistribution()); setComponents([]); setDraftDocumentId(null); setSelectedPayout(null); setUploadResult(null); }
      if (body.kind === "EVIDENCE") { setUploadResult(null); setEvidenceNotes(""); setAttachRecordId(""); }
      setNotice(`${body.kind === "SETUP" ? "Opening setup" : body.kind === "EVIDENCE" ? "Evidence link" : "Distribution"} saved.`);
    },
    onError: (e, submitted) => {
      if (activeTargetKeyRef.current === `${submitted.portfolioId}:${submitted.entityId}`)
        setError(`${errorMessage(e)} Your draft is still here. Refresh records before deciding whether to submit again.`);
    },
  });
  const saveTrade = useMutation({
    retry: false,
    mutationFn: async (submitted: { portfolioId: string; entityId: string; body: Record<string, unknown> }) =>
      (await apiRequest("POST", `/api/invit/${encodeURIComponent(submitted.portfolioId)}/trades`, { entityId: submitted.entityId, ...submitted.body })).json(),
    onSuccess: async (_result, submitted) => {
      await refresh(submitted.portfolioId, submitted.entityId);
      if (activeTargetKeyRef.current !== `${submitted.portfolioId}:${submitted.entityId}`) return;
      setTradeDraft(blankTrade()); setError(""); setNotice("Trade saved.");
    },
    onError: (e, submitted) => {
      if (activeTargetKeyRef.current === `${submitted.portfolioId}:${submitted.entityId}`)
        setError(`${errorMessage(e)} The entered trade is preserved. Refresh records before deciding whether to submit again.`);
    },
  });
  const writeRecord = (body: Record<string, unknown>) => saveRecord.mutate({ portfolioId, entityId, body });
  const busy = saveRecord.isPending || saveTrade.isPending || uploading;
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);

  const startEdit = (row: RecordRow) => {
    setError(""); setNotice(""); setEditing(row); setAuditReason("");
    if (row.kind === "DISTRIBUTION") {
      setDraft({ ...blankDistribution(), ...row.data, taxEvidence: { ...blankDistribution().taxEvidence, ...row.data.taxEvidence } });
      setComponents(row.data.components || []);
      setMode("DISTRIBUTION");
    }
    if (row.kind === "SETUP") {
      const d = row.data;
      setSetupDraft({ isin: d.isin || "", issuer: d.issuer || "", symbol: d.symbol || "", openingDate: d.openingDate || "", bookValue: d.bookValue == null ? "" : String(d.bookValue), accountingPolicy: d.accountingPolicy || "", lots: (d.openingLots || []).map((lot: any) => ({ id: lot.id || "", date: lot.date || "", quantity: String(lot.quantity ?? ""), amount: String(lot.amount ?? ""), charges: String(lot.charges ?? 0) })) });
      setMode("SETUP");
    }
  };
  const submitRecord = (kind: "SETUP" | "DISTRIBUTION") => {
    setError(""); setNotice("");
    try {
      const parsed = kind === "DISTRIBUTION" ? invitDistributionSchema.parse({ ...draft, components }) : setupSchema.parse({
        isin: setupDraft.isin, issuer: setupDraft.issuer, symbol: setupDraft.symbol, openingDate: setupDraft.openingDate || null,
        openingLots: setupDraft.lots.map(lot => ({ id: lot.id.trim(), date: lot.date, quantity: Number(lot.quantity), amount: Number(lot.amount), charges: Number(lot.charges || 0) })),
        bookValue: numOrNull(setupDraft.bookValue), accountingPolicy: setupDraft.accountingPolicy,
      });
      if (editing && !auditReason.trim()) { setError("A reason is required for a correction."); return; }
      writeRecord({ kind, entryKind: editing ? "CORRECTION" : "ORIGINAL", ...(editing ? { supersedesId: editing.id, reason: auditReason.trim() } : {}), ...(kind === "DISTRIBUTION" && draftDocumentId ? { documentId: draftDocumentId } : {}), data: parsed });
    } catch (e) {
      setError(e instanceof z.ZodError ? e.issues.map(issue => issue.message).join(" · ") : errorMessage(e));
    }
  };
  const reverseRecord = (row: RecordRow) => {
    if (!reversalReason.trim()) { setError("Enter an audit reason before recording a reversal."); return; }
    setError(""); setNotice("");
    writeRecord({ kind: row.kind, entryKind: "REVERSAL", supersedesId: row.id, reason: reversalReason.trim(), data: {} });
  };
  const uploadDocument = async (file?: File) => {
    if (!file || !portfolioId || !entityId) return;
    const submittedPortfolio = portfolioId;
    const submittedEntity = entityId;
    const submittedTargetKey = `${submittedPortfolio}:${submittedEntity}`;
    setError(""); setNotice(""); setUploading(true);
    const form = new FormData(); form.append("file", file); form.append("entityId", submittedEntity); form.append("sourceKind", sourceKind);
    try {
      const response = await fetch(`/api/invit/${encodeURIComponent(submittedPortfolio)}/documents`, { method: "POST", credentials: "include", body: form });
      if (!response.ok) throw new Error(`${response.status}: ${(await response.text()) || response.statusText}`);
      const result: UploadResult = await response.json();
      await refresh(submittedPortfolio, submittedEntity);
      if (activeTargetKeyRef.current === submittedTargetKey) {
        setUploadResult(result); setSelectedPayout(null); setDraftDocumentId(null); setAttachRecordId("");
      }
    } catch (e) {
      if (activeTargetKeyRef.current === submittedTargetKey) setError(errorMessage(e));
    }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = ""; }
  };
  const downloadDocument = async (doc: DocumentRow) => {
    setError("");
    try {
      const response = await apiRequest("GET", `/api/invit/${encodeURIComponent(portfolioId)}/documents/${encodeURIComponent(doc.id)}?entityId=${encodeURIComponent(entityId)}`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
      anchor.href = url; anchor.download = doc.fileName || "invit-evidence"; anchor.click(); URL.revokeObjectURL(url);
    } catch (e) { setError(errorMessage(e)); }
  };
  const exportCsv = async () => {
    setError("");
    try {
      const response = await apiRequest("GET", `/api/invit/${encodeURIComponent(portfolioId)}/export?entityId=${encodeURIComponent(entityId)}&financialYear=${encodeURIComponent(financialYear)}`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `invit-${financialYear}.csv`; anchor.click(); URL.revokeObjectURL(url);
    } catch (e) { setError(errorMessage(e)); }
  };
  const reviewPayout = (payout: Partial<InvitDistribution>, index: number) => {
    const defaults = blankDistribution();
    setDraft({ ...defaults, ...payout, reference: payout.reference ?? "", isin: payout.isin ?? setupRecord?.data?.isin ?? "", taxEvidence: { ...defaults.taxEvidence, ...(payout.taxEvidence || {}) }, components: payout.components || [] } as InvitDistribution);
    setComponents(payout.components || []); setSelectedPayout(index); setDraftDocumentId(uploadResult?.document.id || null); setEditing(null); setMode("DISTRIBUTION"); setError(""); setNotice("");
  };
  const saveEvidence = () => {
    if (!uploadResult || !attachRecordId) { setError("Choose the existing payout this document supports."); return; }
    const row = active.find(record => record.id === attachRecordId);
    if (!row) { setError("The selected payout is no longer active. Refresh records and choose it again."); return; }
    setError("");
    writeRecord({ kind: "EVIDENCE", entryKind: "ORIGINAL", documentId: uploadResult.document.id, data: { distributionId: attachRecordId, notes: evidenceNotes.trim() } });
  };
  const addComponent = () => setComponents(rows => [...rows, { label: "", category: "INTEREST", amount: 0, basis: "TOTAL", taxStatus: "PENDING" }]);
  const setComponent = (index: number, key: string, value: any) => setComponents(rows => rows.map((row, i) => i === index ? { ...row, [key]: value } : row));

  if (!targets.length) return null;
  return <section className="space-y-4" aria-labelledby="invit-workbench-title" data-testid="invit-workbench">
    <Card className="overflow-hidden border-primary/20">
      <CardHeader className="bg-muted/25 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-[0.15em] text-primary">InvIT register</p><CardTitle id="invit-workbench-title" className="mt-1">Distributions, lots & tax review</CardTitle>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Append-only financial entries with source documents retained. Review imported figures before saving; cash reconciliation and tax treatment are independent.</p></div>
          <div className="flex flex-wrap items-center gap-2">
            {!embedded && <select aria-label="InvIT holding" disabled={busy} className="h-9 max-w-[min(100%,22rem)] rounded-md border bg-background px-3 text-sm" value={target.id} onChange={e => { setSelectedId(e.target.value); setEditing(null); setReversing(null); setUploadResult(null); setError(""); setNotice(""); }}>
              {targets.map(item => <option key={item.id} value={item.id}>{item.name}{item.entityName ? ` · ${item.entityName}` : ""}</option>)}
            </select>}
            <Button type="button" variant="outline" onClick={exportCsv}><Download className="mr-2 size-4" />Export CSV</Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 p-4 sm:p-6">
        {!entityId && <div role="alert" className="rounded-md border border-amber-400/60 bg-amber-50 p-3 text-sm text-amber-950">This InvIT has no linked entity. Link its holding owner before entering audited records.</div>}
        {(query.isError || error) && <div role="alert" className="flex flex-wrap items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" /><span className="flex-1">{error || errorMessage(query.error)}</span>{query.isError && <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}><RefreshCw className="mr-2 size-3.5" />Retry load</Button>}</div>}
        {notice && <p role="status" className="rounded-md border border-emerald-700/20 bg-emerald-700/5 p-2.5 text-sm text-emerald-800">{notice}</p>}
        <fieldset disabled={busy} className="min-w-0 space-y-5">
        {query.isLoading ? <div className="grid animate-pulse gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Loading InvIT register">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-20 rounded-md bg-muted" />)}</div> : query.isSuccess && <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <Metric label="Gross distributions" value={money(summary.gross, target.currency)} />
            <Metric label="Income components" value={money(summary.income, target.currency)} />
            <Metric label="Capital returned" value={money(summary.capital, target.currency)} />
            <Metric label="TDS" value={money(summary.tds, target.currency)} note="Unknown remains unknown" />
            <Metric label="Net cash received" value={money(summary.net, target.currency)} />
            <Metric label="Cash / income yield" value={`${summary.cashYield == null ? "—" : `${(Number(summary.cashYield) * 100).toFixed(2)}%`} / ${summary.incomeYield == null ? "—" : `${(Number(summary.incomeYield) * 100).toFixed(2)}%`}`} note="Observed totals; not annualized" />
          </div>
          <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
            <section className="rounded-md border p-3" aria-labelledby="invit-lot-heading">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div><h3 id="invit-lot-heading" className="text-sm font-semibold">Tax lots & realised sales</h3><p className="text-xs text-muted-foreground">FIFO projection from trade evidence and reconciled distributions</p></div><Button type="button" size="sm" variant="outline" onClick={() => { setMode("SETUP"); setEditing(null); setError(""); }}><Plus className="mr-1.5 size-3.5" />Opening setup</Button></div>
              {projection.warnings?.length ? <ul className="mb-2 space-y-1 rounded bg-amber-50 p-2 text-xs text-amber-950">{projection.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul> : null}
              <div className="max-h-44 overflow-auto">
                {(projection.lots || []).length ? <table className="w-full text-xs"><thead className="text-left text-muted-foreground"><tr><th className="py-1">Acquired</th><th>Units</th><th>Remaining original cost</th><th>Adjusted tax cost</th><th>Status</th></tr></thead><tbody>{projection.lots!.map((lot: any) => <tr key={lot.id} className="border-t"><td className="py-1.5">{lot.date}</td><td>{Number(lot.units).toLocaleString()}</td><td>{money(lot.remainingOriginalCost, target.currency)}</td><td>{money(lot.adjustedTaxCost, target.currency)}</td><td>{lot.pending ? <Badge variant="outline">Review pending</Badge> : "Reviewed"}</td></tr>)}</tbody></table> : <p className="rounded border border-dashed p-3 text-xs text-muted-foreground">No purchase lots projected. Add actual trades or reviewed opening lots; costs are never inferred.</p>}
              </div>
              {!!projection.sales?.length && <div className="mt-3 border-t pt-2"><h4 className="mb-1 text-xs font-semibold">Realised tax gains</h4>{projection.sales.map((sale: any) => <p key={sale.id} className="flex justify-between gap-2 py-1 text-xs"><span>{sale.date} · {Number(sale.quantity).toLocaleString()} units</span><span>{money(sale.realisedTaxGain, target.currency)}</span></p>)}</div>}
            </section>
            <section className="rounded-md border p-3" aria-labelledby="invit-documents-heading">
              <div className="mb-2 flex items-start justify-between gap-2"><div><h3 id="invit-documents-heading" className="text-sm font-semibold">Source documents</h3><p className="text-xs text-muted-foreground">Imported payouts remain drafts until reviewed and saved.</p></div><FileText className="size-4 text-muted-foreground" /></div>
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <select aria-label="Document source" className="h-9 rounded-md border bg-background px-2 text-sm" value={sourceKind} onChange={e => setSourceKind(e.target.value)}>{["ISSUER_NOTICE", "REGISTRAR", "ANNUAL", "BANK", "BROKER"].map(value => <option key={value}>{value}</option>)}</select>
                <input ref={fileRef} type="file" aria-label="Upload InvIT document" disabled={uploading} className="min-w-0 rounded-md border bg-background p-1.5 text-xs file:mr-2 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1" onChange={e => void uploadDocument(e.target.files?.[0])} />
                <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => fileRef.current?.click()}><Upload className="mr-1.5 size-3.5" />{uploading ? "Uploading…" : "Choose file"}</Button>
              </div>
            {!!documents.length && <div className="mt-3 space-y-2">
              <p className="text-xs font-medium">Document review · {unmatchedCount} with payouts still to review</p>
              {documents.map(doc => {
                const coverage = documentCoverage(doc);
                return <div key={doc.id} className="flex flex-wrap items-start justify-between gap-2 rounded bg-muted/30 px-2 py-1.5 text-xs">
                  <div className="min-w-0 flex-1"><span className="block truncate">{doc.fileName || `Document ${doc.id}`} · {doc.sourceKind || "Source"} · page {doc.page ?? doc.pageNumber ?? doc.extraction?.page ?? doc.extraction?.sourcePage ?? "—"} · {coverage.status}</span>
                    {coverage.payoutReview.length > 0 && <ul className="mt-1 space-y-0.5 text-muted-foreground">{coverage.payoutReview.map((payout, index) => <li key={index}>{payout.reference}: {payout.reviewed ? "linked to a payout" : "remaining — choose the existing payout and attach evidence"}</li>)}</ul>}
                    {!coverage.payoutReview.length && coverage.linkedReferences.length > 0 && <p className="mt-1 text-muted-foreground">Linked payout references: {coverage.linkedReferences.join(" · ")}</p>}
                    <details><summary className="cursor-pointer text-muted-foreground">Source fields and discrepancies</summary><pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words">{JSON.stringify({ page: doc.page ?? doc.pageNumber ?? doc.extraction?.page ?? doc.extraction?.sourcePage, sourceValues: doc.extraction?.sourceValues, discrepancies: doc.extraction?.discrepancies ?? doc.discrepancies, rawFields: doc.rawFields ?? doc.extraction?.rawFields }, null, 2)}</pre></details>
                  </div>
                  <div className="flex shrink-0 gap-1"><Button type="button" variant="outline" size="sm" onClick={() => { setUploadResult({ document: doc, extraction: doc.extraction, matches: doc.matches }); setAttachRecordId(""); setError(""); }}>Review / attach</Button><Button type="button" variant="ghost" size="sm" onClick={() => void downloadDocument(doc)}>Download</Button></div>
                </div>;
              })}
            </div>}
            </section>
          </div>
          {uploadResult && <section className="space-y-3 rounded-md border border-primary/20 bg-primary/[0.025] p-3" aria-label="Review uploaded document">
            <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold">Review source · {uploadResult.document.fileName || "uploaded document"}</h3><p className="text-xs text-muted-foreground">{uploadResult.document.sourceKind || sourceKind} · source evidence is retained on the server</p></div><Button type="button" variant="ghost" size="sm" onClick={() => setUploadResult(null)}>Close review</Button></div>
            {uploadResult.extraction?.warnings?.length ? <ul className="list-inside list-disc rounded bg-amber-50 p-2 text-xs text-amber-950">{uploadResult.extraction.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul> : null}
            <details className="rounded border bg-background p-2 text-xs"><summary className="cursor-pointer font-medium">Source page, extracted fields and discrepancies</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[11px]">{JSON.stringify({ page: uploadResult.document.page ?? uploadResult.document.pageNumber ?? uploadResult.extraction?.page ?? uploadResult.extraction?.sourcePage, sourceValues: uploadResult.extraction?.sourceValues, discrepancies: uploadResult.extraction?.discrepancies, rawFields: uploadResult.document.rawFields ?? uploadResult.extraction?.rawFields, extraction: uploadResult.extraction }, null, 2)}</pre></details>
            {!!uploadResult.extraction?.payouts?.length && <div className="space-y-2">{uploadResult.extraction.payouts.map((payout, index) => {
              const match = uploadResult.matches?.find(item => item.payoutIndex === index);
              const matchedRow = match ? active.find(row => row.id === match.recordId) : undefined;
              const differences = matchedRow ? (["reference", "recordDate", "paymentDate", "gross", "tds", "net"] as const)
                .filter(key => payout[key] != null && matchedRow.data[key] != null && (typeof payout[key] === "number" ? Math.abs(Number(payout[key]) - Number(matchedRow.data[key])) > 0.01 : payout[key] !== matchedRow.data[key])) : [];
              return <div key={index} className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background p-2 text-xs"><div><span>Extracted payout {index + 1} · {payout.reference || "Reference not extracted"} · {payout.paymentDate || "Date unknown"} · gross {money(payout.gross, target.currency)}{match ? ` · Possible match: ${match.reference}` : ""}</span>{match && <p className={differences.length ? "mt-1 text-amber-800" : "mt-1 text-muted-foreground"}>{differences.length ? `Mismatch: ${differences.join(", ")}` : "No differences in shared extracted fields."}</p>}</div><Button type="button" size="sm" variant="outline" onClick={() => reviewPayout(payout, index)}>Review payout</Button></div>;
            })}</div>}
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <select aria-label="Existing distribution to attach evidence" className="h-9 rounded-md border bg-background px-2 text-sm" value={attachRecordId} onChange={e => setAttachRecordId(e.target.value)}><option value="">Choose existing payout for evidence</option>{distributions.map(row => <option key={row.id} value={row.id}>{row.data.reference} · {row.data.paymentDate || "date unknown"} · {money(row.data.net, target.currency)}</option>)}</select>
              <Input aria-label="Evidence note" value={evidenceNotes} onChange={e => setEvidenceNotes(e.target.value)} placeholder="Bank credit / annual statement note" />
              <Button type="button" size="sm" onClick={saveEvidence} disabled={!entityId || !attachRecordId || saveRecord.isPending}>Attach to payout</Button>
            </div>
            <p className="text-xs text-muted-foreground">Attaching evidence creates an EVIDENCE record only; it does not create another payment. Review imported payout rows separately to save a distribution.</p>
          </section>}
          <div className="flex flex-wrap gap-2 border-b pb-3" role="tablist" aria-label="InvIT record entry">
            {(["DISTRIBUTION", "TRADE", "SETUP"] as DraftMode[]).map(item => <Button type="button" key={item} role="tab" aria-selected={mode === item} variant={mode === item ? "default" : "outline"} size="sm" onClick={() => { setMode(item); setEditing(null); setReversing(null); if (item === "DISTRIBUTION") { setSelectedPayout(null); setDraftDocumentId(null); } setError(""); setNotice(""); }}>{item === "DISTRIBUTION" ? "Distribution" : item === "TRADE" ? "Trade" : "Opening setup"}</Button>)}
            <div className="ml-auto flex items-center gap-2"><Label htmlFor="invit-financial-year" className="text-xs">Financial year</Label><Input id="invit-financial-year" className="h-8 w-24" value={financialYear} onChange={e => setFinancialYear(e.target.value)} /></div>
          </div>
          {editing && <div className="flex flex-wrap items-end gap-2 rounded-md border border-amber-400/50 bg-amber-50 p-3">
            <p className="mr-auto text-xs text-amber-950">Correcting {editing.kind.toLowerCase()} {editing.id}. Original evidence remains in audit history; no approval stage is required.</p>
            <Field label="Audit reason"><Input className="min-w-56" value={auditReason} onChange={e => setAuditReason(e.target.value)} placeholder="What changed and why" /></Field>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setEditing(null); setAuditReason(""); setError(""); }}>Cancel correction</Button>
          </div>}
          {mode === "SETUP" && <div className="space-y-4 rounded-md border p-3">
            <p className="text-xs text-muted-foreground">Record an explicitly reviewed opening baseline. Leave opening lots empty when costs are unknown; there is no inferred acquisition cost.</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="ISIN"><Input value={setupDraft.isin} onChange={e => setSetupDraft({ ...setupDraft, isin: e.target.value.toUpperCase() })} placeholder="IN…" /></Field>
              <Field label="Issuer"><Input value={setupDraft.issuer} onChange={e => setSetupDraft({ ...setupDraft, issuer: e.target.value })} /></Field>
              <Field label="Symbol"><Input value={setupDraft.symbol} onChange={e => setSetupDraft({ ...setupDraft, symbol: e.target.value })} /></Field>
              <Field label="Opening date"><Input type="date" value={setupDraft.openingDate} onChange={e => setSetupDraft({ ...setupDraft, openingDate: e.target.value })} /></Field>
              <Field label="Reviewed book value"><Input type="number" min="0" step="0.01" value={setupDraft.bookValue} onChange={e => setSetupDraft({ ...setupDraft, bookValue: e.target.value })} /></Field>
              <Field label="Accounting policy"><Input value={setupDraft.accountingPolicy} onChange={e => setSetupDraft({ ...setupDraft, accountingPolicy: e.target.value })} placeholder="Reviewed policy" /></Field>
            </div>
            <div className="space-y-2"><div className="flex items-center justify-between"><div><h3 className="text-sm font-medium">Opening lots</h3><p className="text-xs text-muted-foreground">Explicit acquisition date, quantity, cost and charges.</p></div><Button type="button" size="sm" variant="outline" onClick={() => setSetupDraft(d => ({ ...d, lots: [...d.lots, { id: crypto.randomUUID(), date: "", quantity: "", amount: "", charges: "0" }] }))}><Plus className="mr-1 size-3.5" />Add lot</Button></div>
              {setupDraft.lots.map((lot, i) => <div key={lot.id} className="grid gap-2 rounded border p-2 sm:grid-cols-5"><Field label="Acquired"><Input type="date" value={lot.date} onChange={e => setSetupDraft(d => ({ ...d, lots: d.lots.map((x, j) => j === i ? { ...x, date: e.target.value } : x) }))} /></Field><Field label="Quantity"><Input type="number" min="0" step="any" value={lot.quantity} onChange={e => setSetupDraft(d => ({ ...d, lots: d.lots.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x) }))} /></Field><Field label="Cost"><Input type="number" min="0" step="0.01" value={lot.amount} onChange={e => setSetupDraft(d => ({ ...d, lots: d.lots.map((x, j) => j === i ? { ...x, amount: e.target.value } : x) }))} /></Field><Field label="Charges"><Input type="number" min="0" step="0.01" value={lot.charges} onChange={e => setSetupDraft(d => ({ ...d, lots: d.lots.map((x, j) => j === i ? { ...x, charges: e.target.value } : x) }))} /></Field><div className="flex items-end"><Button type="button" variant="ghost" className="w-full" onClick={() => setSetupDraft(d => ({ ...d, lots: d.lots.filter((_, j) => j !== i) }))}>Remove</Button></div></div>)}
            </div>
            <Button type="button" disabled={!entityId || saveRecord.isPending} onClick={() => submitRecord("SETUP")}><Save className="mr-2 size-4" />{saveRecord.isPending ? "Saving…" : "Save reviewed setup"}</Button>
          </div>}
          {mode === "DISTRIBUTION" && <div className="space-y-4 rounded-md border p-3">
            <p className="text-xs text-muted-foreground">{selectedPayout != null ? `Imported payout ${selectedPayout + 1} loaded as a draft. Compare its source values before saving.` : "Manual and imported payouts use the same editable review form. Cash reconciliation does not imply tax treatment."}</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Reference"><Input value={draft.reference} onChange={e => setDraft({ ...draft, reference: e.target.value })} /></Field>
              <Field label="ISIN"><Input value={draft.isin} onChange={e => setDraft({ ...draft, isin: e.target.value.toUpperCase() })} /></Field>
              <Field label="Eligible units" hint="Keep blank if not established"><Input type="number" min="0" step="any" value={draft.eligibleUnits ?? ""} onChange={e => setDraft({ ...draft, eligibleUnits: numOrNull(e.target.value) })} /></Field>
              <Field label="Record date"><Input type="date" value={draft.recordDate || ""} onChange={e => setDraft({ ...draft, recordDate: e.target.value || null })} /></Field>
              <Field label="Payment date"><Input type="date" value={draft.paymentDate || ""} onChange={e => setDraft({ ...draft, paymentDate: e.target.value || null })} /></Field>
              <Field label="Gross"><Input type="number" min="0" step="0.01" value={draft.gross ?? ""} onChange={e => setDraft({ ...draft, gross: numOrNull(e.target.value) })} /></Field>
              <Field label="TDS" hint="Blank = unknown, not zero"><Input type="number" min="0" step="0.01" value={draft.tds ?? ""} onChange={e => setDraft({ ...draft, tds: numOrNull(e.target.value) })} /></Field>
              <Field label="Actual net cash"><Input type="number" min="0" step="0.01" value={draft.net ?? ""} onChange={e => setDraft({ ...draft, net: numOrNull(e.target.value) })} /></Field>
              <Field label="Cash status"><select className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as "DRAFT" | "RECONCILED" })}><option value="DRAFT">Draft / not reconciled</option><option value="RECONCILED">Reconciled</option></select></Field>
              <Field label="Bank reference"><Input value={draft.bankReference} onChange={e => setDraft({ ...draft, bankReference: e.target.value })} /></Field>
              <Field label="Review notes"><Input value={draft.reviewNotes} onChange={e => setDraft({ ...draft, reviewNotes: e.target.value })} /></Field>
            </div>
            <div className="space-y-2 rounded-md border bg-muted/10 p-3"><div className="flex items-center justify-between gap-2"><div><h3 className="text-sm font-medium">Gross components</h3><p className="text-xs text-muted-foreground">Independent from cash and tax reconciliation.</p></div><Button type="button" size="sm" variant="outline" onClick={addComponent}><Plus className="mr-1 size-3.5" />Add component</Button></div>
              {components.length === 0 && <p className="text-xs text-muted-foreground">No component split entered.</p>}
              {components.map((component, i) => <div key={i} className="grid gap-2 rounded border bg-background p-2 sm:grid-cols-6">
                <Field label="Description"><Input value={component.label} onChange={e => setComponent(i, "label", e.target.value)} /></Field>
                <Field label="Category"><select className="h-9 w-full rounded-md border bg-background px-2 text-xs" value={component.category} onChange={e => setComponent(i, "category", e.target.value)}>{["INTEREST", "TAXABLE_DIVIDEND", "EXEMPT_DIVIDEND", "CAPITAL_REPAYMENT", "TAXABLE_CAPITAL", "OTHER"].map(value => <option key={value}>{value}</option>)}</select></Field>
                <Field label="Amount"><Input type="number" min="0" step="0.01" value={component.amount} onChange={e => setComponent(i, "amount", Number(e.target.value))} /></Field>
                <Field label="Basis"><select className="h-9 w-full rounded-md border bg-background px-2 text-xs" value={component.basis} onChange={e => setComponent(i, "basis", e.target.value)}><option value="TOTAL">Total</option><option value="PER_UNIT">Per unit</option></select></Field>
                <Field label="Tax status"><select className="h-9 w-full rounded-md border bg-background px-2 text-xs" value={component.taxStatus} onChange={e => setComponent(i, "taxStatus", e.target.value)}>{["TAXABLE", "EXEMPT", "PENDING"].map(value => <option key={value}>{value}</option>)}</select></Field>
                <div className="flex items-end"><Button type="button" variant="ghost" className="w-full" onClick={() => setComponents(rows => rows.filter((_, j) => j !== i))}>Remove</Button></div>
              </div>)}
            </div>
            <div className="space-y-3 rounded-md border p-3"><div><h3 className="text-sm font-medium">Capital repayment tax evidence</h3><p className="text-xs text-muted-foreground">Issuer cumulative history includes previous holders. Unknown inputs remain pending; do not treat missing history as zero.</p></div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Tax treatment"><select className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={draft.taxEvidence.method} onChange={e => setDraft({ ...draft, taxEvidence: { ...draft.taxEvidence, method: e.target.value as any } })}><option value="PENDING">Pending</option><option value="ISSUER_HISTORY">Issuer history</option><option value="CA_APPROVED">CA approved</option></select></Field>
                {(["originalIssuePrice", "cumulativeQualifyingPerUnit", "previouslyTaxedPerUnit", "caCostReduction"] as const).map(key => <Field key={key} label={key === "originalIssuePrice" ? "Original issue price / unit" : key === "cumulativeQualifyingPerUnit" ? "Cumulative qualifying / unit" : key === "previouslyTaxedPerUnit" ? "Previously taxed / unit" : "CA-approved cost reduction"}><Input type="number" min="0" step="0.0001" value={draft.taxEvidence[key] ?? ""} onChange={e => setDraft({ ...draft, taxEvidence: { ...draft.taxEvidence, [key]: numOrNull(e.target.value) } })} /></Field>)}
                <Field label="Retained evidence / CA rationale"><Textarea rows={2} value={draft.taxEvidence.evidence} onChange={e => setDraft({ ...draft, taxEvidence: { ...draft.taxEvidence, evidence: e.target.value } })} /></Field>
              </div>
            </div>
            <Button type="button" disabled={!entityId || saveRecord.isPending} onClick={() => submitRecord("DISTRIBUTION")}><Save className="mr-2 size-4" />{saveRecord.isPending ? "Saving…" : editing ? "Save correction" : "Save reviewed distribution"}</Button>
          </div>}
          {mode === "TRADE" && <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Action"><select className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={tradeDraft.action} onChange={e => setTradeDraft({ ...tradeDraft, action: e.target.value as "BUY" | "SELL" })}><option value="BUY">Buy</option><option value="SELL">Sell</option></select></Field>
            <Field label="Trade date"><Input type="date" value={tradeDraft.tradeDate} onChange={e => setTradeDraft({ ...tradeDraft, tradeDate: e.target.value })} /></Field>
            <Field label="Quantity"><Input type="number" min="0" step="any" value={tradeDraft.quantity} onChange={e => setTradeDraft({ ...tradeDraft, quantity: e.target.value })} /></Field>
            <Field label="Price per unit"><Input type="number" min="0" step="0.0001" value={tradeDraft.price} onChange={e => setTradeDraft({ ...tradeDraft, price: e.target.value })} /></Field>
            <Field label="Charges"><Input type="number" min="0" step="0.01" value={tradeDraft.charges} onChange={e => setTradeDraft({ ...tradeDraft, charges: e.target.value })} /></Field>
            <Field label="Reference"><Input value={tradeDraft.reference} onChange={e => setTradeDraft({ ...tradeDraft, reference: e.target.value })} /></Field>
            <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-3">Trades use the server-side trade workflow and are not duplicated into a separate financial ledger.</p>
            <Button type="button" className="w-fit" disabled={!entityId || saveTrade.isPending} onClick={() => {
              setError(""); setNotice("");
              const checked = z.object({ tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), quantity: z.coerce.number().positive(), price: z.coerce.number().nonnegative(), charges: z.coerce.number().nonnegative(), reference: z.string() }).safeParse(tradeDraft);
              if (!checked.success) { setError(checked.error.issues.map(issue => issue.message).join(" · ")); return; }
              saveTrade.mutate({ portfolioId, entityId, body: { ...tradeDraft, quantity: Number(tradeDraft.quantity), price: Number(tradeDraft.price), charges: Number(tradeDraft.charges) } });
            }}><Save className="mr-2 size-4" />{saveTrade.isPending ? "Saving…" : "Save trade"}</Button>
          </div>}
          {setupRecord && <p className="text-xs text-muted-foreground">Opening setup on file: {setupRecord.data.openingDate || "date not supplied"} · policy {setupRecord.data.accountingPolicy || "not specified"} <Button type="button" size="sm" variant="link" className="h-auto p-0" onClick={() => startEdit(setupRecord)}>Correct setup</Button><Button type="button" size="sm" variant="link" className="h-auto p-0 text-destructive" onClick={() => { setReversing(setupRecord); setReversalReason(""); setError(""); }}>Reverse setup…</Button></p>}
          <section className="space-y-2" aria-labelledby="invit-history-heading">
            <div className="flex items-center justify-between"><div><h3 id="invit-history-heading" className="text-sm font-semibold">Active payout records</h3><p className="text-xs text-muted-foreground">Originals, corrections and reversals remain auditable. No blocking approval stage.</p></div></div>
            {!distributions.length ? <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No active distributions. Add a reviewed payout or upload source documents to extract draft values.</div> : <div className="overflow-x-auto rounded-md border"><table className="w-full min-w-[760px] text-xs"><thead className="bg-muted/40 text-left"><tr><th className="px-3 py-2">Payment / reference</th><th className="px-3 py-2">Gross · components</th><th className="px-3 py-2">TDS</th><th className="px-3 py-2">Net / status</th><th className="px-3 py-2">Tax method</th><th className="px-3 py-2">Audit</th><th className="px-3 py-2">Actions</th></tr></thead><tbody>{distributions.map(row => <tr key={row.id} className="border-t align-top"><td className="px-3 py-2">{row.data.paymentDate || "Date unknown"}<br /><span className="text-muted-foreground">{row.data.reference}</span></td><td className="px-3 py-2">{money(row.data.gross, target.currency)}<br /><span className="text-muted-foreground">{(row.data.components || []).map((c: any) => `${c.label}: ${money(c.amount, target.currency)}${c.basis === "PER_UNIT" ? "/unit" : ""}`).join(" · ") || "No split"}</span></td><td className="px-3 py-2">{money(row.data.tds, target.currency)}</td><td className="px-3 py-2">{money(row.data.net, target.currency)}<br /><Badge variant="outline">{row.data.status}</Badge></td><td className="px-3 py-2">{row.data.taxEvidence?.method || "PENDING"}</td><td className="px-3 py-2">{row.entryKind}{row.reason ? <span className="block text-muted-foreground">{row.reason}</span> : null}</td><td className="px-3 py-2"><div className="flex flex-wrap gap-1"><Button type="button" size="sm" variant="outline" onClick={() => startEdit(row)}>Correct</Button><Button type="button" size="sm" variant="ghost" onClick={() => { setReversing(row); setReversalReason(""); setError(""); }}>Reverse…</Button></div></td></tr>)}</tbody></table></div>}
            {reversing && <div className="flex flex-wrap items-end gap-2 rounded-md border p-2"><p className="mr-auto text-xs">Reverse {reversing.data.reference || reversing.id}. This appends a record with an audit reason; no separate approval step.</p><Field label="Reversal reason"><Input value={reversalReason} onChange={e => setReversalReason(e.target.value)} /></Field><Button type="button" variant="destructive" size="sm" disabled={saveRecord.isPending} onClick={() => reverseRecord(reversing)}>Save reversal</Button><Button type="button" variant="ghost" size="sm" onClick={() => setReversing(null)}>Cancel</Button></div>}
          </section>
          <section className="rounded-md border p-3">
            <h3 className="text-sm font-semibold">Distribution tax / lot adjustments</h3>
            {!projection.adjustments?.length ? <p className="mt-1 text-xs text-muted-foreground">No capital repayment adjustments projected.</p> : <div className="mt-2 space-y-1">{projection.adjustments.map((adj: any, index: number) => <p key={`${adj.distributionId}-${adj.lotId}-${index}`} className="flex flex-wrap justify-between gap-2 border-t pt-1.5 text-xs"><span>{adj.rule} · lot {adj.lotId} · {adj.reason || "Reviewed allocation"}</span><span>Cost reduction {money(adj.costReduction, target.currency)} · taxable capital {money(adj.taxableCapital, target.currency)}</span></p>)}</div>}
          </section>
        </>}
        </fieldset>
      </CardContent>
    </Card>
  </section>;
}
