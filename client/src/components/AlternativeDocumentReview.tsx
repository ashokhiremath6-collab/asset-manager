import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { apiRequest } from "@/lib/queryClient";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { DocumentHistoryDisclosure } from "@/components/DocumentHistoryDisclosure";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, CheckCircle2, Download, FileText, Loader2, RotateCw } from "lucide-react";

export type AlternativePortfolio = { id: string; name: string; currency?: string | null };
type ReviewValues = { portfolioId: string; asOfDate: string; currentValue: string; invested: string; irrPct: string; rSI: string };
type ImportDraft = {
  id: string;
  version: number;
  status?: string;
  fileName?: string;
  parsed?: any;
  review?: any;
  issues?: Array<any>;
  appliedResult?: any;
};
type AlternativeDocument = {
  id: string;
  portfolioId: string;
  portfolioName: string;
  fileName: string;
  statusLabel: "Awaiting review" | "Saved as supporting document" | "Valuation updated";
  valuationDate: string | null;
  sourceUrl: string | null;
  draftId?: string;
};

const blankReview = (portfolioId: string): ReviewValues => ({
  portfolioId, asOfDate: "", currentValue: "", invested: "", irrPct: "", rSI: "",
});
const nullableNumber = (value: string) => value.trim() === "" ? null : Number(value);
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Please try again.";
const statusTone = (status: string) => status === "Valuation updated"
  ? "border-emerald-600/25 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300"
  : status === "Awaiting review"
    ? "border-amber-600/25 bg-amber-600/10 text-amber-800 dark:text-amber-300"
    : "border-border bg-muted text-muted-foreground";

async function responseJson(response: Response) {
  return response.json().catch(() => ({}));
}
function valueFrom(draft: ImportDraft, key: string) {
  const review = draft.review || {};
  const parsed = draft.parsed || {};
  const candidates = [review[key], parsed[key], parsed.valuation?.[key], parsed.statement?.[key]];
  return candidates.find(value => value !== null && value !== undefined && value !== "") ?? "";
}
function initialReview(draft: ImportDraft, portfolioId: string): ReviewValues {
  const date = valueFrom(draft, "asOfDate") || valueFrom(draft, "valuationDate");
  const currentValue = valueFrom(draft, "currentValue");
  const invested = valueFrom(draft, "invested");
  const irrPct = valueFrom(draft, "irrPct");
  const rSI = valueFrom(draft, "rSI");
  return {
    portfolioId: String(draft.review?.portfolioId || portfolioId),
    asOfDate: date ? String(date).slice(0, 10) : "",
    currentValue: currentValue === "" ? "" : String(currentValue),
    invested: invested === "" ? "" : String(invested),
    irrPct: irrPct === "" ? "" : String(irrPct),
    rSI: rSI === "" ? "" : String(rSI),
  };
}

export function AlternativeDocumentReview({
  open,
  onOpenChange,
  portfolio,
  draftId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  portfolio: AlternativePortfolio | null;
  draftId?: string;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [values, setValues] = useState<ReviewValues>(() => blankReview(portfolio?.id || ""));
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState<"upload" | "read" | "apply" | "supporting" | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const editedFields = useRef(new Set<string>());
  const editValue = (key: keyof ReviewValues, value: string) => {
    editedFields.current.add(key);
    setValues(old => ({ ...old, [key]: value }));
  };
  const symbol = portfolio?.currency === "USD" ? "$" : portfolio?.currency === "EUR" ? "€" : portfolio?.currency === "GBP" ? "£" : "₹";

  useEffect(() => {
    if (!open) return;
    setError("");
    setNotice("");
    setAcknowledged(false);
    setSelectedFile(null);
    setPassword("");
    setDraft(null);
    setValues(blankReview(portfolio?.id || ""));
    editedFields.current.clear();
    if (draftId) {
      setBusy("read");
      apiRequest("GET", `/api/import-drafts/${encodeURIComponent(draftId)}`)
        .then(responseJson)
        .then(result => {
          const loaded = (result.draft || result) as ImportDraft;
          setDraft(loaded);
          setValues(initialReview(loaded, portfolio?.id || ""));
        })
        .catch(err => setError(errorMessage(err)))
        .finally(() => setBusy(current => current === "read" ? null : current));
    } else {
      setBusy(null);
    }
  }, [open, draftId, portfolio?.id]);

  const issueText = useMemo(() => (draft?.issues || []).map(issue =>
    typeof issue === "string" ? issue : issue?.message || issue?.label || JSON.stringify(issue)
  ).filter(Boolean), [draft?.issues]);

  const readSavedDraft = async (id: string, version: number, passwordOverride?: string) => {
    const startedWith = { ...values };
    setBusy("read");
    setError("");
    try {
      const response = await apiRequest("POST", `/api/import-drafts/${encodeURIComponent(id)}/read`, {
        version,
        ...(passwordOverride ? { password: passwordOverride } : {}),
      });
      const result = await responseJson(response);
      const updated = (result.draft || result) as ImportDraft;
      setDraft(updated);
      setAcknowledged(false);
      const extracted = initialReview(updated, values.portfolioId || portfolio?.id || "");
      setValues(current => Object.fromEntries(Object.entries(extracted).map(([key, value]) => [
        key, editedFields.current.has(key) || current[key as keyof ReviewValues] !== startedWith[key as keyof ReviewValues]
          ? current[key as keyof ReviewValues] : value,
      ])) as ReviewValues);
      setPassword("");
      setNotice("Saved source read. Check the extracted values and correct anything needed.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(current => current === "read" ? null : current);
    }
  };

  const uploadSource = async () => {
    if (!selectedFile || !portfolio) return;
    setBusy("upload");
    setError("");
    setNotice("");
    const body = new FormData();
    body.append("kind", "ALTERNATIVES");
    body.append("portfolioId", portfolio.id);
    body.append("file", selectedFile);
    try {
      const response = await fetch("/api/import-drafts", { method: "POST", body, credentials: "include" });
      const result = await responseJson(response);
      if (!response.ok) throw new Error(result.message || result.error || "The source could not be saved.");
      const saved = (result.draft || result) as ImportDraft;
      if (!saved.id) throw new Error("The upload response did not include a saved draft ID. Reload document history to confirm its status.");
      setDraft(saved);
      setValues(initialReview(saved, portfolio.id));
      if (saved.status === "APPLIED") {
        setNotice("This source already updated the valuation. No second valuation was created.");
        setBusy(null);
        return;
      }
      setNotice(`${saved.fileName || selectedFile.name} is safely saved and awaiting review. You can close this window and resume later.`);
      setSelectedFile(null);
      if (fileInput.current) fileInput.current.value = "";
      queryClient.invalidateQueries({ queryKey: ["alternative-documents"] });
      await readSavedDraft(saved.id, saved.version, password || undefined);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  const saveValuation = async () => {
    if (!draft || !portfolio) return;
    const date = assetDateToIso(values.asOfDate);
    const currentValue = Number(values.currentValue);
    const invested = nullableNumber(values.invested);
    const irrPct = nullableNumber(values.irrPct);
    const rSI = nullableNumber(values.rSI);
    if (!date || values.currentValue.trim() === "" || !Number.isFinite(currentValue) || currentValue < 0 ||
        (invested !== null && (!Number.isFinite(invested) || invested < 0)) ||
        (irrPct !== null && !Number.isFinite(irrPct)) || (rSI !== null && !Number.isFinite(rSI))) {
      setError("Enter a valid valuation date and current value. Optional figures may remain blank.");
      return;
    }
    if (!acknowledged) {
      setError("Confirm that you have reviewed these values before saving.");
      return;
    }
    setBusy("apply");
    setError("");
    try {
      const reviewedResponse = await apiRequest("PATCH", `/api/import-drafts/${encodeURIComponent(draft.id)}`, {
        version: draft.version,
        acknowledgeWarnings: true,
        review: { portfolioId: values.portfolioId || portfolio.id, asOfDate: date, currentValue, invested, irrPct, rSI },
      });
      const reviewedResult = await responseJson(reviewedResponse);
      const reviewed = (reviewedResult.draft || reviewedResult) as ImportDraft;
      if (reviewed.version == null) throw new Error("Review saved, but its current version was not returned. Reload this draft before continuing.");
      setDraft(reviewed);
      // This is the sole application write, made only after the user's explicit confirmation.
      await api.addPmsStatement(values.portfolioId || portfolio.id, {
        importDraftId: reviewed.id,
        importDraftVersion: reviewed.version,
        asOfDate: date,
        invested,
        currentValue,
        irrPct,
        rSI,
      });
      queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      queryClient.invalidateQueries({ queryKey: ["pms-statements", portfolio.id] });
      queryClient.invalidateQueries({ queryKey: ["alternative-documents"] });
      queryClient.invalidateQueries({ predicate: query => {
        const key = query.queryKey?.[0];
        return typeof key === "string" && ["snapshot", "scorecard", "portfolio", "dashboard"].some(part => key.includes(part));
      } });
      setNotice("Valuation updated. The source document remains available in document history.");
      onSaved?.();
      onOpenChange(false);
    } catch (err) {
      setError(`${errorMessage(err)} Reload the draft to check its current status before trying another save.`);
    } finally {
      setBusy(current => current === "apply" ? null : current);
    }
  };

  const saveSupporting = async () => {
    if (!draft) return;
    setBusy("supporting");
    setError("");
    try {
      const response = await apiRequest("POST", `/api/import-drafts/${encodeURIComponent(draft.id)}/supporting`, { version: draft.version });
      const result = await responseJson(response);
      setDraft((result.draft || result) as ImportDraft);
      queryClient.invalidateQueries({ queryKey: ["alternative-documents"] });
      setNotice("Saved as a supporting document. No valuation or transactions were created.");
      onOpenChange(false);
    } catch (err) {
      setError(`${errorMessage(err)} Reload the draft to check its current status.`);
    } finally {
      setBusy(current => current === "supporting" ? null : current);
    }
  };

  const close = (next: boolean) => {
    if (busy === "upload" || busy === "apply") return;
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{draftId ? "Resume document review" : "Review alternative document"}</DialogTitle>
          <p className="text-sm text-muted-foreground">{portfolio?.name || "Alternative investment"} · source documents are saved before reading.</p>
        </DialogHeader>
        <div className="space-y-4">
          {!draftId && !draft && (
            <>
              <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed border-input px-4 py-5 text-center hover:bg-muted/40">
                <FileText className="mb-1 size-5 text-muted-foreground" />
                <span className="text-sm font-medium">{selectedFile?.name || "Choose statement document"}</span>
                <span className="text-xs text-muted-foreground">PDF, image, or supported statement file</span>
                <input ref={fileInput} type="file" accept=".pdf,image/*" className="sr-only" onChange={event => setSelectedFile(event.target.files?.[0] || null)} />
              </label>
              <div className="space-y-1">
                <Label htmlFor="alternative-source-password">File password <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="alternative-source-password" type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} />
                <p className="text-xs text-muted-foreground">Used only to read the saved source; never stored in your draft or browser.</p>
              </div>
              {notice && <p role="status" className="rounded-md bg-emerald-600/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">{notice}</p>}
              <div className="flex justify-end">
                <Button disabled={!selectedFile || busy === "upload" || busy === "read"} onClick={uploadSource}>
                  {busy === "upload" ? <><Loader2 className="mr-2 size-4 animate-spin" />Saving source…</> : "Save source & review"}
                </Button>
              </div>
            </>
          )}

          {busy === "read" && !draft && <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-3 text-sm"><Loader2 className="size-4 animate-spin" />Opening saved document…</div>}
          {draft && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{draft.fileName || "Saved source document"}</p>
                  <p className="text-xs text-muted-foreground">Status: {draft.status === "APPLIED" ? "Valuation updated"
                    : draft.status === "SUPPORTING" ? "Saved as supporting document" : "Awaiting review"}</p>
                </div>
                {draft.id && <a className="inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline" href={`/api/import-drafts/${encodeURIComponent(draft.id)}/source`} target="_blank" rel="noreferrer"><Download className="size-3.5" />Download source</a>}
              </div>
              {notice && <p role="status" className="rounded-md bg-emerald-600/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">{notice}</p>}
              {issueText.length > 0 && <div className="space-y-1 rounded-md border border-amber-600/25 bg-amber-600/5 p-3 text-sm"><p className="font-medium">Items to check</p>{issueText.map((text, index) => <p key={index} className="text-muted-foreground">{text}</p>)}</div>}
              {busy === null && draft.status !== "APPLIED" && <div className="space-y-1">
                <Label htmlFor="alternative-retry-password">File password <span className="font-normal text-muted-foreground">(if needed)</span></Label>
                <Input id="alternative-retry-password" type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} />
                <p className="text-xs text-muted-foreground">For a protected source, enter its password and choose Read source again. No re-upload is needed; the password is not saved.</p>
              </div>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1 sm:col-span-2"><Label htmlFor="alt-review-date">Valuation date *</Label><Input id="alt-review-date" type="text" placeholder="DD-MM-YYYY" value={assetDateInputValue(values.asOfDate)} onChange={event => editValue("asOfDate", event.target.value)} /></div>
                <div className="space-y-1"><Label htmlFor="alt-review-current">Current value ({symbol}) *</Label><Input id="alt-review-current" inputMode="decimal" placeholder="Enter value" value={values.currentValue} onChange={event => editValue("currentValue", event.target.value)} /></div>
                <div className="space-y-1"><Label htmlFor="alt-review-invested">Invested / cost ({symbol})</Label><Input id="alt-review-invested" inputMode="decimal" placeholder="Not provided" value={values.invested} onChange={event => editValue("invested", event.target.value)} /></div>
                <div className="space-y-1"><Label htmlFor="alt-review-irr">Stated XIRR (%)</Label><Input id="alt-review-irr" inputMode="decimal" placeholder="Not provided" value={values.irrPct} onChange={event => editValue("irrPct", event.target.value)} /></div>
                <div className="space-y-1"><Label htmlFor="alt-review-rsi">Reported annualized return (%)</Label><Input id="alt-review-rsi" inputMode="decimal" placeholder="Not provided" value={values.rSI} onChange={event => editValue("rSI", event.target.value)} /></div>
              </div>
              <label className="flex cursor-pointer items-start gap-2 rounded-md border px-3 py-3 text-sm">
                <input type="checkbox" className="mt-0.5 accent-primary" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />
                <span>I reviewed and confirm the values shown above. Saving updates this investment’s valuation only; no capital flows are inferred.</span>
              </label>
              {busy === "read" && <p className="text-xs text-muted-foreground">Reading can safely finish in the background; closing keeps this saved draft.</p>}
              <div className="flex flex-wrap justify-between gap-2 border-t pt-3">
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={busy !== null || draft.status === "APPLIED"} onClick={() => readSavedDraft(draft.id, draft.version, password || undefined)}><RotateCw className="mr-1.5 size-3.5" />Read source again</Button>
                  <Button variant="ghost" size="sm" disabled={busy !== null || draft.status === "APPLIED"} onClick={saveSupporting}>Save as supporting</Button>
                </div>
                <Button size="sm" disabled={busy !== null || !acknowledged || draft.status === "APPLIED"} onClick={saveValuation}>
                  {busy === "apply" ? <><Loader2 className="mr-1.5 size-3.5 animate-spin" />Applying…</> : "Save valuation"}
                </Button>
              </div>
            </>
          )}
          {error && <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"><AlertCircle className="mt-0.5 size-4 shrink-0" /><div><p>{error}</p><Button variant="link" size="sm" className="h-auto p-0 text-destructive" onClick={() => { setError(""); if (draft?.id) { setBusy("read"); apiRequest("GET", `/api/import-drafts/${encodeURIComponent(draft.id)}`).then(responseJson).then(result => { const loaded = (result.draft || result) as ImportDraft; setDraft(loaded); setValues(initialReview(loaded, portfolio?.id || "")); }).catch(err => setError(errorMessage(err))).finally(() => setBusy(null)); } else { queryClient.invalidateQueries({ queryKey: ["alternative-documents"] }); } }}>Reload saved status</Button></div></div>}
          {draft?.appliedResult && <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="size-4" />This draft has already been applied.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AlternativeDocumentHistory({ onResume }: { onResume: (document: AlternativeDocument) => void }) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, error, refetch, isFetching } = useQuery<{ documents: AlternativeDocument[] }>({
    queryKey: ["alternative-documents"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/alternatives/documents");
      return response.json();
    },
    staleTime: 30_000,
    enabled: open,
  });
  const documents = data?.documents || [];

  return (
    <DocumentHistoryDisclosure title="Document history" open={open} onOpenChange={setOpen}>
      <CardContent className="space-y-3 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Saved sources and valuation review status</p>
          <Button variant="ghost" size="sm" className="h-8" disabled={isFetching} onClick={() => refetch()}><RotateCw className={`mr-1.5 size-3.5 ${isFetching ? "animate-spin" : ""}`} />Reload</Button>
        </div>
        {isLoading ? <div className="space-y-2"><div className="h-9 animate-pulse rounded bg-muted" /><div className="h-9 animate-pulse rounded bg-muted" /></div>
          : error ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/25 px-3 py-2 text-sm"><span className="text-destructive">Document history could not be loaded.</span><Button variant="outline" size="sm" onClick={() => refetch()}>Retry</Button></div>
          : documents.length === 0 ? <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">No alternative documents saved yet. Uploaded sources will stay here while awaiting review.</p>
          : <div className="divide-y rounded-md border">{documents.map(document => (
            <div key={document.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={document.fileName}>{document.fileName}</p>
                <p className="truncate text-xs text-muted-foreground">{document.portfolioName} · Valuation date: {document.valuationDate ? formatAssetDate(document.valuationDate) : "Not set"}</p>
              </div>
              <Badge variant="outline" className={`shrink-0 text-[10px] ${statusTone(document.statusLabel)}`}>{document.statusLabel}</Badge>
              {document.sourceUrl && <a className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" href={document.sourceUrl} target="_blank" rel="noreferrer" aria-label={`Download ${document.fileName}`}><Download className="size-3.5" />Download</a>}
              {document.draftId && document.statusLabel !== "Valuation updated" && <Button size="sm" variant="outline" className="h-8" onClick={() => onResume(document)}>Resume review</Button>}
            </div>
          ))}</div>}
      </CardContent>
    </DocumentHistoryDisclosure>
  );
}

