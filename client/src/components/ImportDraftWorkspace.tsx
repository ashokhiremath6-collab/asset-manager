import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Download, FileText, RefreshCw, Upload } from "lucide-react";
import { api } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { pmsDraftDescription } from "@/lib/pms-draft-description";
import { DocumentHistoryDisclosure } from "@/components/DocumentHistoryDisclosure";

type Draft = {
  id: string;
  version: number;
  kind: string;
  portfolioId: string | null;
  fileName: string;
  status: "UPLOADED" | "READING" | "NEEDS_REVIEW" | "READY_FOR_REVIEW" | "REVIEWED" | "APPLIED" | string;
  parsed: any | null;
  review: any | null;
  issues: string[];
  appliedResult: any | null;
  createdAt: string;
  updatedAt: string;
};

type Review = {
  portfolioId?: string;
  name?: string;
  entityId?: string;
  asOfDate?: string;
  currentValue?: number | null;
  irrPct?: number | null;
};

type Portfolio = { id: string; name: string; type?: string; entityId?: string | null; currency?: string | null };
type Entity = { id: string; name: string };
type Props = { portfolioId?: string };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error: any = new Error(body.message || body.error || response.statusText || "Request failed");
    error.code = body.code;
    error.status = response.status;
    throw error;
  }
  return body as T;
}

function getExtracted(parsed: any, key: string) {
  return parsed?.[key] ?? parsed?.extracted?.[key] ?? parsed?.summary?.[key] ?? null;
}

function initialReview(draft: Draft): Review {
  const review = draft.review || {};
  const parsed = draft.parsed || {};
  const hasReviewValue = (key: keyof Review) => Object.prototype.hasOwnProperty.call(review, key);
  return {
    ...review,
    portfolioId: draft.portfolioId || review.portfolioId || "",
    name: hasReviewValue("name") ? review.name : parsed.name || parsed.fundName || "",
    entityId: hasReviewValue("entityId") ? review.entityId : "",
    asOfDate: hasReviewValue("asOfDate") ? review.asOfDate : getExtracted(parsed, "asOfDate") || getExtracted(parsed, "statementDate") || "",
    currentValue: hasReviewValue("currentValue") ? review.currentValue : getExtracted(parsed, "currentValue") ?? null,
    irrPct: hasReviewValue("irrPct") ? review.irrPct : getExtracted(parsed, "irrPct") ?? null,
  };
}

function numericOrNull(value: string): number | null {
  if (value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function displayValue(value: unknown) {
  if (value == null || value === "") return "Not extracted";
  const number = Number(value);
  return Number.isFinite(number) ? `₹${number.toLocaleString("en-IN")}` : String(value);
}

function statusLabel(status: string) {
  return status.toLowerCase().replaceAll("_", " ");
}

export function ImportDraftWorkspace({ portfolioId }: Props) {
  const queryClient = useQueryClient();
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [review, setReview] = useState<Review>({});
  const [acknowledgeWarnings, setAcknowledgeWarnings] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const initializedDetail = useRef("");
  const submitting = useRef(false);

  const listQuery = useQuery<{ drafts: Draft[] }>({
    queryKey: ["import-drafts", "PMS", portfolioId || ""],
    queryFn: () => {
      const query = new URLSearchParams({ kind: "PMS" });
      if (portfolioId) query.set("portfolioId", portfolioId);
      return request(`/api/import-drafts?${query.toString()}`);
    },
    enabled: draftsOpen,
  });
  const drafts = listQuery.data?.drafts || [];

  const detailQuery = useQuery<Draft>({
    queryKey: ["import-draft", selectedId],
    queryFn: () => request(`/api/import-drafts/${encodeURIComponent(selectedId)}`),
    enabled: Boolean(selectedId),
  });
  const selected = detailQuery.data;

  useEffect(() => {
    if (!selected || detailQuery.isLoading) return;
    const detailToken = `${selected.id}:${selected.version}`;
    if (initializedDetail.current === detailToken) return;
    initializedDetail.current = detailToken;
    setReview(initialReview(selected));
    setAcknowledgeWarnings(false);
  }, [selected, detailQuery.isLoading]);

  const portfoliosQuery = useQuery<Portfolio[]>({
    queryKey: ["/api/portfolios"],
    queryFn: () => request("/api/portfolios"),
  });
  const entitiesQuery = useQuery<Entity[]>({
    queryKey: ["/api/entities"],
    queryFn: () => request("/api/entities"),
  });
  const pmsPortfolios = useMemo(
    () => (portfoliosQuery.data || []).filter((portfolio) => portfolio.type === "PMS"),
    [portfoliosQuery.data],
  );

  const refreshDraft = async (id = selectedId) => {
    if (id) await queryClient.invalidateQueries({ queryKey: ["import-draft", id] });
    await queryClient.invalidateQueries({ queryKey: ["import-drafts", "PMS"] });
  };

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "PMS");
      if (portfolioId) form.append("portfolioId", portfolioId);
      return request<Draft>("/api/import-drafts", { method: "POST", body: form });
    },
    onSuccess: async (draft) => {
      setError("");
      setSelectedId(draft.id);
      setReview(initialReview(draft));
      setAcknowledgeWarnings(false);
      await refreshDraft(draft.id);
    },
    onError: (cause: Error) => setError(cause.message),
  });

  const updateReview = (key: keyof Review, value: string) => {
    setReview((previous) => ({
      ...previous,
      [key]: key === "currentValue" || key === "irrPct" ? numericOrNull(value) : value,
    }));
  };

  const loadDraft = async (draft: Draft) => {
    initializedDetail.current = "";
    setSelectedId(draft.id);
    setReview(initialReview(draft));
    setAcknowledgeWarnings(false);
    setPassword("");
    setError("");
    await queryClient.invalidateQueries({ queryKey: ["import-draft", draft.id] });
  };

  const readDraft = async () => {
    if (!selected) return;
    setBusy("read");
    setError("");
    try {
      const updated = await request<Draft>(`/api/import-drafts/${encodeURIComponent(selected.id)}/read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: selected.version, ...(password ? { password } : {}) }),
        signal: AbortSignal.timeout(100_000),
      });
      setPassword("");
      await refreshDraft(updated.id);
      setReview(initialReview(updated));
    } catch (cause: any) {
      setError(cause?.name === "TimeoutError" || cause?.name === "AbortError"
        ? "Reading timed out. The saved draft was not removed. Refresh this draft later; it will not be read again automatically."
        : cause.message);
      await refreshDraft(selected.id);
    } finally {
      setBusy("");
    }
  };

  const normalizedReview = (): Review => ({
    ...(selected?.portfolioId ? { portfolioId: selected.portfolioId } : review.portfolioId ? { portfolioId: review.portfolioId } : {}),
    ...(!selected?.portfolioId && !review.portfolioId ? { name: review.name?.trim() || "", entityId: review.entityId || "" } : {}),
    asOfDate: review.asOfDate || "",
    currentValue: review.currentValue ?? null,
    irrPct: review.irrPct ?? null,
  });

  const validationMessage = () => {
    const value = normalizedReview();
    if (!selected?.portfolioId && !value.portfolioId && (!value.name || !value.entityId)) return "Choose an existing PMS portfolio or enter a PMS name and investing entity.";
    if (!value.asOfDate || !/^\d{4}-\d{2}-\d{2}$/.test(value.asOfDate)) return "Enter a valid statement date.";
    if (value.currentValue == null || !Number.isFinite(value.currentValue) || value.currentValue < 0) return "Enter a nonnegative current value.";
    if (value.irrPct != null && !Number.isFinite(value.irrPct)) return "Enter a valid return percentage or leave it empty.";
    return "";
  };

  const saveReview = async (acknowledge: boolean, keepBusy = false) => {
    if (!selected) return;
    if (acknowledge) {
      const validation = validationMessage();
      if (validation) {
        setError(validation);
        return;
      }
    }
    setBusy(acknowledge ? "approve" : "save");
    setError("");
    try {
      const updated = await request<Draft>(`/api/import-drafts/${encodeURIComponent(selected.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: selected.version,
          review: normalizedReview(),
          acknowledgeWarnings: acknowledge,
        }),
      });
      setReview(initialReview(updated));
      await refreshDraft(updated.id);
      await queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      return updated;
    } catch (cause: any) {
      setError(cause.message);
      if (cause.status === 409 || /version|conflict/i.test(cause.message)) await refreshDraft(selected.id);
      return undefined;
    } finally {
      if (!keepBusy) setBusy("");
    }
  };

  const downloadSource = async (id: string): Promise<File> => {
    const response = await fetch(`/api/import-drafts/${encodeURIComponent(id)}/source`, { credentials: "include" });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.message || body.error || "Could not download original source");
    }
    const blob = await response.blob();
    const filename = selected?.fileName || "pms-statement";
    return new File([blob], filename, { type: blob.type || "application/octet-stream" });
  };

  const submitReviewed = async () => {
    if (!selected || submitting.current) return;
    submitting.current = true;
    try {
      const saved = await saveReview(true, true);
      if (!saved) return;
      setBusy("submit");
      setError("");
      const prepared = await request<{ draft: Draft; statementReceipt: string }>(
        `/api/import-drafts/${encodeURIComponent(saved.id)}/prepare`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: saved.version }),
        },
      );
      const file = await downloadSource(saved.id);
      const finalReview = normalizedReview();
      const submission = {
        asOfDate: finalReview.asOfDate!,
        currentValue: finalReview.currentValue!,
        irrPct: finalReview.irrPct ?? null,
        invested: null,
        capitalFlows: [],
        statementReceipt: prepared.statementReceipt,
        file,
        importDraftId: saved.id,
        importDraftVersion: prepared.draft.version,
      };
      if (finalReview.portfolioId) {
        await api.addPmsStatement(finalReview.portfolioId, submission);
      } else {
        await api.importNewPmsStatement({
          ...submission,
          name: finalReview.name || "",
          entityId: finalReview.entityId || null,
        });
      }
      await queryClient.invalidateQueries({ queryKey: ["pms-list"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await refreshDraft(saved.id);
      setError("");
    } catch (cause: any) {
      setError(cause.message || "Could not submit the reviewed PMS statement.");
      if (cause.status === 409 || /version|conflict/i.test(cause.message || "")) await refreshDraft(selected.id);
    } finally {
      submitting.current = false;
      setBusy("");
    }
  };

  const downloadOriginal = async () => {
    if (!selected) return;
    setBusy("download");
    setError("");
    try {
      const file = await downloadSource(selected.id);
      const url = URL.createObjectURL(file);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.name;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause: any) {
      setError(cause.message);
    } finally {
      setBusy("");
    }
  };

  const parsedIssues = selected?.parsed?.errors;
  const issues = [...(selected?.issues || []), ...(Array.isArray(parsedIssues) ? parsedIssues : [])];
  const extractedDate = selected ? getExtracted(selected.parsed, "asOfDate") ?? getExtracted(selected.parsed, "statementDate") : null;
  const extractedValue = selected ? getExtracted(selected.parsed, "currentValue") : null;
  const lockedPortfolio = Boolean(selected?.portfolioId);
  const isApplied = selected?.status === "APPLIED";
  const isBusy = Boolean(busy) || uploadMutation.isPending;

  return (
    <section className="space-y-4" aria-label="PMS import drafts">
      <div>
        <h2 className="text-lg font-semibold">PMS import drafts</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Saving a draft never changes holdings. Source parsing retains the original values; this summary editor does not fabricate cash flows.
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 space-y-2">
            <Label htmlFor="pms-import-draft-file">Add original statement</Label>
            <Input
              id="pms-import-draft-file"
              type="file"
              accept=".pdf,.csv,.xls,.xlsx,image/*"
              disabled={isBusy}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) uploadMutation.mutate(file);
              }}
            />
          </div>
          <p className="text-xs text-muted-foreground sm:max-w-xs">
            The source is stored first. Reading and applying it are separate, explicit steps.
          </p>
        </CardContent>
      </Card>

      {error && <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert">
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
        <span>{error}</span>
      </div>}

      <div className={`grid items-start gap-4 ${selectedId && draftsOpen ? "lg:grid-cols-[minmax(240px,0.8fr)_minmax(0,1.6fr)]" : "grid-cols-1"}`} data-testid="import-drafts-layout">
        <DocumentHistoryDisclosure title="Saved drafts" open={draftsOpen} onOpenChange={setDraftsOpen}>
          <CardContent className="space-y-2 p-4">
            {listQuery.isLoading ? (
              <div className="space-y-2" aria-label="Loading drafts"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
            ) : listQuery.isError ? (
              <div className="space-y-2 text-sm">
                <p role="alert">Drafts could not be loaded.</p>
              <Button variant="outline" size="sm" onClick={() => listQuery.refetch()} disabled={isBusy}>Try again</Button>
              </div>
            ) : drafts.length === 0 ? (
              <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No saved PMS drafts. Upload a source to begin.</p>
            ) : drafts.map((draft) => (
              <button
                key={draft.id}
                type="button"
                onClick={() => void loadDraft(draft)}
                disabled={isBusy}
                className={`w-full rounded-md border p-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedId === draft.id ? "border-primary bg-muted/30" : ""}`}
                aria-current={selectedId === draft.id ? "true" : undefined}
              >
                <span className="flex items-start gap-2">
                  <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-medium">{draft.fileName}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">{new Date(draft.updatedAt).toLocaleString()}</span>
                  </span>
                  <Badge variant={draft.status === "APPLIED" ? "default" : "secondary"}>{statusLabel(draft.status)}</Badge>
                </span>
                <span className="mt-2 block space-y-1 text-xs text-muted-foreground">
                  {pmsDraftDescription(draft, portfoliosQuery.data || [], entitiesQuery.data || [])
                    .filter(line => !line.startsWith("Saved statement reference:"))
                    .map(line => <span className="block break-words" key={line}>{line}</span>)}
                </span>
              </button>
            ))}
          </CardContent>
        </DocumentHistoryDisclosure>

        {selectedId && <Card data-testid="import-draft-details">
          {detailQuery.isLoading && selectedId ? (
            <CardContent className="space-y-3 p-5"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-10 w-full" /></CardContent>
          ) : detailQuery.isError ? (
            <CardContent className="space-y-3 p-5">
              <p role="alert">Draft details could not be loaded.</p>
              <Button variant="outline" onClick={() => detailQuery.refetch()} disabled={isBusy}>Refresh draft</Button>
            </CardContent>
          ) : !selected ? (
            <CardContent className="flex min-h-48 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
              <FileText className="size-8" />
              Select a saved draft to review or continue.
            </CardContent>
          ) : (
            <CardContent className="space-y-5 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="break-all font-semibold">{selected.fileName}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">Draft version {selected.version} · Updated {new Date(selected.updatedAt).toLocaleString()}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => { setDraftsOpen(true); setSelectedId(""); }} disabled={isBusy}>
                    Back to saved drafts
                  </Button>
                  <Badge variant={isApplied ? "default" : "secondary"}>{statusLabel(selected.status)}</Badge>
                  <Button size="sm" variant="outline" onClick={downloadOriginal} disabled={isBusy}>
                    <Download className="mr-1.5 size-4" /> Original source
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => { void refreshDraft(selected.id); }} disabled={isBusy}>
                    <RefreshCw className="mr-1.5 size-4" /> Refresh
                  </Button>
                </div>
              </div>

              {isApplied ? (
                <div className="rounded-md border border-emerald-600/30 bg-emerald-50/40 p-4 dark:bg-emerald-950/20">
                  <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="size-4" /> This draft has been applied</p>
                  <div className="mt-3 space-y-2 text-sm" aria-label="Applied statement details">
                    {pmsDraftDescription(selected, portfoliosQuery.data || [], entitiesQuery.data || [])
                      .map(line => <p className="break-words" key={line}>{line}</p>)}
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">Repeat submission is disabled. The original source remains available above.</p>
                </div>
              ) : (
                <>
                  {(selected.status === "UPLOADED" || selected.status === "NEEDS_REVIEW" || selected.status === "READING") && (
                    <div className="space-y-3 rounded-md border p-3">
                      <div>
                        <p className="text-sm font-medium">Read saved source</p>
                        <p className="text-xs text-muted-foreground">Reading is explicit. A password is sent only with this request and is not retained in browser storage.</p>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <div className="min-w-0 flex-1">
                          <Label htmlFor="draft-password">Document password (if required)</Label>
                          <Input id="draft-password" type="password" autoComplete="off" value={password} onChange={(event) => setPassword(event.target.value)} disabled={isBusy} />
                        </div>
                        <Button className="sm:mt-6" onClick={() => void readDraft()} disabled={isBusy}>
                          {busy === "read" ? "Reading…" : "Read saved source"}
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-4">
                    <div>
                      <h4 className="text-sm font-semibold">Source values and reviewed values</h4>
                      <div className="mt-2 grid gap-2 rounded-md border bg-muted/20 p-3 text-sm sm:grid-cols-2">
                        <p><span className="text-muted-foreground">Extracted date:</span> {extractedDate || "Not extracted"}</p>
                        <p><span className="text-muted-foreground">Reviewed date:</span> {review.asOfDate || "Not entered"}</p>
                        <p><span className="text-muted-foreground">Extracted current value:</span> {displayValue(extractedValue)}</p>
                        <p><span className="text-muted-foreground">Reviewed current value:</span> {displayValue(review.currentValue)}</p>
                      </div>
                    </div>

                    {issues.length > 0 && <div className="rounded-md border border-amber-600/30 bg-amber-50/40 p-3 dark:bg-amber-950/20">
                      <p className="mb-1 text-sm font-medium">Source issues requiring attention</p>
                      <ul className="list-disc space-y-1 pl-5 text-sm">{issues.map((issue, index) => <li key={`${index}-${issue}`}>{String(issue)}</li>)}</ul>
                      <p className="mt-2 text-xs text-muted-foreground">Manual acceptance records your review; it does not verify or correct source evidence.</p>
                    </div>}

                    <fieldset disabled={isBusy} className="space-y-3">
                      <legend className="text-sm font-semibold">Reviewed statement details</legend>
                      {lockedPortfolio ? (
                        <div className="space-y-1">
                          <Label>Bound PMS portfolio</Label>
                          <Input value={pmsPortfolios.find((item) => item.id === selected.portfolioId)?.name || selected.portfolioId || ""} readOnly />
                          <p className="text-xs text-muted-foreground">This draft is bound to its portfolio and cannot be reassigned.</p>
                        </div>
                      ) : (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <Label htmlFor="draft-portfolio">Existing PMS portfolio</Label>
                            <select id="draft-portfolio" value={review.portfolioId || ""} onChange={(event) => setReview((old) => ({ ...old, portfolioId: event.target.value, name: "", entityId: "" }))} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                              <option value="">Create a new PMS instead</option>
                              {pmsPortfolios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </select>
                          </div>
                          {!review.portfolioId && <>
                            <div className="space-y-1">
                              <Label htmlFor="draft-name">New PMS name</Label>
                              <Input id="draft-name" value={review.name || ""} onChange={(event) => updateReview("name", event.target.value)} />
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor="draft-entity">Investing entity</Label>
                              <select id="draft-entity" value={review.entityId || ""} onChange={(event) => updateReview("entityId", event.target.value)} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                                <option value="">Select entity</option>
                                {(entitiesQuery.data || []).map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
                              </select>
                              {entitiesQuery.isError && <p className="text-xs text-destructive">Entities could not be loaded. Refresh the page and try again.</p>}
                            </div>
                          </>}
                        </div>
                      )}
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1">
                          <Label htmlFor="draft-as-of">Statement date</Label>
                          <Input id="draft-as-of" type="date" value={review.asOfDate || ""} onChange={(event) => updateReview("asOfDate", event.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="draft-current-value">Current value (INR)</Label>
                          <Input id="draft-current-value" type="number" min="0" step="any" value={review.currentValue ?? ""} onChange={(event) => updateReview("currentValue", event.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="draft-irr">Reported return (%) — optional</Label>
                          <Input id="draft-irr" type="number" step="any" value={review.irrPct ?? ""} onChange={(event) => updateReview("irrPct", event.target.value)} />
                        </div>
                      </div>
                    </fieldset>

                    <label className="flex items-start gap-2 rounded-md border p-3 text-sm">
                      <input type="checkbox" className="mt-0.5" checked={acknowledgeWarnings} onChange={(event) => setAcknowledgeWarnings(event.target.checked)} disabled={isBusy} />
                      <span>I reviewed the source and values, and accept the listed issues for this submission. This is an explicit approval, not independent verification.</span>
                    </label>
                    <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
                      <Button variant="outline" onClick={() => void saveReview(false)} disabled={isBusy}>
                        {busy === "save" ? "Saving…" : "Save draft"}
                      </Button>
                      <Button onClick={() => void submitReviewed()} disabled={isBusy || !acknowledgeWarnings}>
                        {busy === "approve" || busy === "submit" ? "Submitting…" : "Approve and submit statement"}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          )}
        </Card>}
      </div>
      {uploadMutation.isPending && <p className="text-sm text-muted-foreground" role="status"><Upload className="mr-1 inline size-4" />Saving source draft…</p>}
    </section>
  );
}

export default ImportDraftWorkspace;
