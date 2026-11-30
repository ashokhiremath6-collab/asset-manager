import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { AnnualFinding, AnnualReportAnalysis, AnnualReportCandidate, PreparedAnnualReport } from "@shared/annual-reports";
import { annualReportSections } from "@shared/annual-reports";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertCircle, ArrowUpRight, BookOpen, CheckCircle2, FileText, Globe2, Link2, Search, ShieldAlert, Upload } from "lucide-react";

type Props = { companyId: string; companyName: string };
type Access = { canAnalyze: boolean };
const base = (id: string) => `/api/companies/${encodeURIComponent(id)}/annual-reports`;

async function responseError(response: Response) {
  const text = await response.text();
  try {
    const body = JSON.parse(text);
    return body.message || body.error || text || response.statusText;
  } catch {
    return text || response.statusText;
  }
}

function toneClass(tone: AnnualFinding["tone"]) {
  return tone === "positive"
    ? "border-emerald-300/70 bg-emerald-50/60 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-300"
    : tone === "risk"
      ? "border-rose-300/70 bg-rose-50/60 text-rose-800 dark:border-rose-900 dark:bg-rose-950/20 dark:text-rose-300"
      : "border-border bg-muted/30 text-muted-foreground";
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function AnnualReportsTab({ companyId, companyName }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preparedFile, setPreparedFile] = useState<File | null>(null);
  const [prepared, setPrepared] = useState<PreparedAnnualReport | null>(null);
  const [financialYear, setFinancialYear] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [candidates, setCandidates] = useState<AnnualReportCandidate[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"discover" | "prepare" | "analyze" | null>(null);
  const [analysis, setAnalysis] = useState<AnnualReportAnalysis | null>(null);

  const access = useQuery<Access>({
    queryKey: ["annual-report-access", companyId],
    queryFn: async () => {
      const response = await apiRequest("GET", `${base(companyId)}/access`);
      return response.json();
    },
    staleTime: 60_000,
  });

  const discover = async () => {
    if (busy) return;
    setBusy("discover");
    setError("");
    setMessage("");
    try {
      const response = await apiRequest("POST", `${base(companyId)}/discover`, {});
      const result = await response.json() as { candidates: AnnualReportCandidate[]; message: string };
      setCandidates(result.candidates || []);
      setMessage(result.message || "Candidate sources found. Confirm each document before analysis.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not search for report sources.");
    } finally {
      setBusy(null);
    }
  };

  const prepareSource = async (sourceUrl?: string, upload?: File) => {
    if (busy) return;
    if (upload && (upload.size > 20 * 1024 * 1024 || (!upload.type.includes("pdf") && !upload.name.toLowerCase().endsWith(".pdf")))) {
      setError(upload.size > 20 * 1024 * 1024 ? "PDF exceeds the 20 MB upload limit." : "Choose a PDF file.");
      return;
    }
    if (sourceUrl) {
      try {
        const parsed = new URL(sourceUrl);
        if (parsed.protocol !== "https:") throw new Error();
      } catch {
        setError("Enter a valid HTTPS PDF link.");
        return;
      }
    }
    setBusy("prepare");
    setError("");
    try {
      let response: Response;
      if (upload) {
        const body = new FormData();
        body.append("file", upload);
        response = await fetch(`${base(companyId)}/prepare`, { method: "POST", body, credentials: "include" });
        if (!response.ok) throw new Error(await responseError(response));
      } else {
        response = await apiRequest("POST", `${base(companyId)}/prepare`, { url: sourceUrl });
      }
      const result = await response.json() as PreparedAnnualReport;
      setPrepared(result);
      setPreparedFile(upload || null);
      setFinancialYear("");
      setConfirmed(false);
      setAnalysis(null);
      setMessage("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not prepare this report. Your link or file is still selected; retry when ready.");
    } finally {
      setBusy(null);
    }
  };

  const runAnalysis = async () => {
    if (!prepared || !financialYear.trim() || !confirmed || busy) return;
    setBusy("analyze");
    setError("");
    try {
      const endpoint = `${base(companyId)}/${encodeURIComponent(prepared.id)}/analyze`;
      let response: Response;
      if (preparedFile) {
        const body = new FormData();
        body.append("file", preparedFile);
        body.append("financialYear", financialYear.trim());
        body.append("confirmed", "true");
        body.append("expectedSha256", prepared.sha256);
        response = await fetch(endpoint, { method: "POST", body, credentials: "include" });
        if (!response.ok) throw new Error(await responseError(response));
      } else {
        response = await apiRequest("POST", endpoint, {
          financialYear: financialYear.trim(),
          confirmed: true,
          expectedSha256: prepared.sha256,
          url: prepared.sourceUrl,
        });
      }
      setAnalysis(await response.json() as AnnualReportAnalysis);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Analysis failed. Your selected report and fiscal year are unchanged; retry explicitly.");
    } finally {
      setBusy(null);
    }
  };

  const openCitation = async (page: number) => {
    if (!prepared) return;
    if (preparedFile) {
      const localUrl = URL.createObjectURL(preparedFile);
      window.open(`${localUrl}#page=${page}`, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(localUrl), 60_000);
      return;
    }
    const documentUrl = `${base(companyId)}/${encodeURIComponent(prepared.id)}/document`;
    try {
      const response = await fetch(documentUrl, { credentials: "include" });
      if (!response.ok) throw new Error("Preview expired");
      const objectUrl = URL.createObjectURL(await response.blob());
      window.open(`${objectUrl}#page=${page}`, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch {
      if (prepared.sourceUrl) window.open(`${prepared.sourceUrl}#page=${page}`, "_blank", "noopener,noreferrer");
      else setError("The temporary PDF preview has expired. Re-prepare this report to open its cited pages.");
    }
  };

  const downloadSummary = () => {
    if (!analysis) return;
    const rows = [
      `${companyName} — Annual report analysis`,
      `Fiscal year: ${analysis.financialYear}`,
      `Generated: ${formatDate(analysis.generatedAt)}`,
      `Source: ${prepared?.sourceUrl || "Uploaded PDF"}`,
      `SHA-256: ${prepared?.sha256 || "Not available"}`,
      `Reported entity: ${analysis.reportedCompany || "Not identified"}`,
      `Reported period: ${analysis.reportedPeriod || "Not identified"}`,
      `Coverage: ${analysis.pagesRead.length}/${analysis.totalPages} pages read`,
      "",
      ...analysis.findings.flatMap((finding) => [
        `${annualReportSections[finding.section]} | ${finding.tone.toUpperCase()} | significance ${finding.significance}/5`,
        `Reported fact: ${finding.fact}`,
        `Interpretation: ${finding.implication}`,
        ...finding.citations.map((citation) => `PDF page ${citation.page}: “${citation.quote}”`),
        "",
      ]),
      "Limitations:",
      ...analysis.limitations.map((item) => `- ${item}`),
    ];
    const blob = new Blob([rows.join("\n")], { type: "text/plain;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${companyName.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${analysis.financialYear}-annual-report-analysis.txt`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2"><BookOpen className="size-4 text-primary" /><p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Primary source review</p></div>
          <h3 className="mt-1 text-xl font-semibold tracking-tight">Annual reports</h3>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Source-led reading of business performance, cash quality, capital choices and risks. Facts stay separate from interpretation.</p>
        </div>
        <Button variant="outline" size="sm" onClick={discover} disabled={busy !== null || access.isLoading || access.data?.canAnalyze === false}>
          <Search className="mr-1.5 size-3.5" />{busy === "discover" ? "Searching…" : "Find report candidates"}
        </Button>
      </div>

      {access.isLoading ? <Skeleton className="h-16 w-full" /> : access.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"><span>Report access could not be checked.</span><Button size="sm" variant="outline" onClick={() => access.refetch()}>Retry</Button></div>
      ) : access.data?.canAnalyze === false ? (
        <div className="rounded-md border bg-muted/30 p-4 text-sm text-muted-foreground">Annual report analysis is not available for this company in the current workspace.</div>
      ) : <>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)]">
          <Card><CardContent className="space-y-3 p-4">
            <div className="flex items-center gap-2"><Globe2 className="size-4 text-primary" /><h4 className="text-sm font-semibold">Choose a source</h4></div>
            <p className="text-xs text-muted-foreground">Discovery returns unverified candidates; confirm the actual company and financial year from the document before analysis.</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input aria-label="HTTPS PDF URL" type="url" placeholder="https://…/annual-report.pdf" value={url} onChange={(e) => setUrl(e.target.value)} />
              <Button variant="outline" onClick={() => prepareSource(url.trim())} disabled={busy !== null || !url.trim()}><Link2 className="mr-1.5 size-3.5" />Prepare link</Button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={busy !== null}><Upload className="mr-1.5 size-3.5" />Choose PDF (20 MB max)</Button>
              {file && <span className="min-w-0 truncate text-xs text-muted-foreground">{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</span>}
              {file && <Button size="sm" onClick={() => prepareSource(undefined, file)} disabled={busy !== null}>{busy === "prepare" ? "Preparing…" : "Prepare upload"}</Button>}
            </div>
          </CardContent></Card>
          <Card className="border-primary/20 bg-primary/[0.035]"><CardContent className="flex gap-3 p-4">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-primary" />
            <div><p className="text-sm font-semibold">Temporary source session</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">The server session may expire after one hour or on restart. Analyze can reuse this exact link or in-memory file and verify its SHA-256. Nothing is persisted in this browser; download the summary before leaving.</p></div>
          </CardContent></Card>
        </div>

        {error && <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive"><AlertCircle className="mt-0.5 size-4 shrink-0" /><span>{error}</span></div>}
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}

        {candidates.length > 0 && <section className="space-y-2">
          <div className="flex items-baseline justify-between"><h4 className="text-sm font-semibold">Candidate sources</h4><span className="text-xs text-muted-foreground">Not independently verified</span></div>
          {candidates.map((candidate, index) => <Card key={`${candidate.url}-${index}`}><CardContent className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
            <FileText className="size-4 shrink-0 text-muted-foreground" /><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{candidate.title}</p><p className="truncate text-xs text-muted-foreground">{candidate.domain} · {candidate.url}</p></div>
            <Button size="sm" variant="outline" onClick={() => { setUrl(candidate.url); void prepareSource(candidate.url); }} disabled={busy !== null}>Prepare candidate <ArrowUpRight className="ml-1.5 size-3.5" /></Button>
          </CardContent></Card>)}
        </section>}

        {prepared && <Card className="border-primary/25">
          <CardContent className="space-y-4 p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div><div className="flex flex-wrap items-center gap-2"><h4 className="text-sm font-semibold">Review before analysis</h4><Badge variant="outline">{prepared.pageCount} PDF pages</Badge></div><p className="mt-1 text-xs text-muted-foreground">{prepared.fileName} · Prepared for {prepared.companyName}{prepared.ticker ? ` (${prepared.ticker})` : ""}</p></div>
              {prepared.sourceUrl && <Button variant="ghost" size="sm" onClick={() => window.open(prepared.sourceUrl!, "_blank", "noopener,noreferrer")}><ArrowUpRight className="mr-1.5 size-3.5" />Original source</Button>}
            </div>
            <div className="grid max-h-72 gap-2 overflow-auto rounded-md border bg-muted/20 p-3">
              {prepared.preview.map((page) => <article key={page.page} className="border-b pb-2 last:border-0">
                <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">PDF file page {page.page}</p>
                <p className="whitespace-pre-wrap text-xs leading-relaxed">{page.text || "No preview text extracted from this page."}</p>
              </article>)}
            </div>
            <div className="grid gap-3 sm:grid-cols-[minmax(180px,0.6fr)_1fr] sm:items-end">
              <div className="space-y-1.5"><Label htmlFor="annual-fy">Financial year</Label><Input id="annual-fy" placeholder="e.g. FY2024 or 2023–24" value={financialYear} disabled={busy === "analyze"} onChange={(e) => { setFinancialYear(e.target.value); setConfirmed(false); }} /></div>
              <label className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"><input className="mt-0.5 accent-primary" type="checkbox" checked={confirmed} disabled={busy === "analyze"} onChange={(e) => setConfirmed(e.target.checked)} /><span>I confirm this document reports on <strong className="text-foreground">{prepared.companyName}</strong> for <strong className="text-foreground">{financialYear.trim() || "the financial year entered above"}</strong>, based on the pages shown.</span></label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <details className="text-xs text-muted-foreground"><summary className="cursor-pointer select-none">Source and integrity details</summary><div className="mt-2 space-y-1 font-mono text-[10px]"><p>Source: {prepared.sourceUrl || "Uploaded PDF"}</p><p className="break-all">SHA-256: {prepared.sha256}</p><p>Session expires: {formatDate(prepared.expiresAt)}</p></div></details>
              <Button onClick={runAnalysis} disabled={busy !== null || !confirmed || !financialYear.trim()}>{busy === "analyze" ? "Reading report…" : analysis ? "Run analysis again" : "Analyze confirmed report"}</Button>
            </div>
          </CardContent>
        </Card>}

        {analysis && <AnalysisResult analysis={analysis} openCitation={openCitation} onDownload={downloadSummary} />}
      </>}
    </div>
  );
}

function AnalysisResult({ analysis, openCitation, onDownload }: { analysis: AnnualReportAnalysis; openCitation: (page: number) => void; onDownload: () => void }) {
  const grouped = Object.keys(annualReportSections) as Array<keyof typeof annualReportSections>;
  return <section className="space-y-4">
    <div className="flex flex-col gap-2 border-b pb-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Evidence review · {analysis.financialYear}</p><h3 className="mt-1 text-lg font-semibold">What the report says — and what it may mean</h3><p className="mt-1 text-xs text-muted-foreground">{analysis.reportedCompany || "Reported company not identified"} · {analysis.reportedPeriod || "Period not identified"} · {analysis.documentType || "Document type not identified"}</p></div>
      <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{analysis.pagesRead.length}/{analysis.totalPages} pages read</Badge><Button size="sm" variant="outline" onClick={onDownload}>Download text summary</Button></div>
    </div>
    {grouped.map((section) => {
      const findings = analysis.findings.filter((finding) => finding.section === section);
      if (!findings.length) return <div key={section} className="rounded-md border p-3"><h4 className="text-sm font-semibold">{annualReportSections[section]}</h4><p className="mt-1 text-xs text-muted-foreground">No verified finding was extracted for this topic. This does not establish an absence of risk or disclosure.</p></div>;
      return <div key={section} className="space-y-2">
        <h4 className="text-sm font-semibold">{annualReportSections[section]}</h4>
        <div className="space-y-2">{findings.map((finding, i) => <Card key={`${section}-${i}`} className={toneClass(finding.tone)}><CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2"><Badge variant="outline" className="text-[10px]">{finding.tone.toUpperCase()}</Badge><span className="text-[11px] opacity-75">Significance {finding.significance}/5</span></div>
          <div className="grid gap-3 md:grid-cols-2">
            <div><p className="text-[10px] font-semibold uppercase tracking-wider opacity-70">Reported fact</p><p className="mt-1 text-sm leading-relaxed">{finding.fact}</p></div>
            <div><p className="text-[10px] font-semibold uppercase tracking-wider opacity-70">Interpretation</p><p className="mt-1 text-sm leading-relaxed">{finding.implication}</p></div>
          </div>
          <div className="space-y-1.5 border-t border-current/10 pt-2">{finding.citations.map((citation, ci) => <blockquote key={ci} className="border-l-2 border-current/30 pl-3 text-xs italic leading-relaxed"><span className="not-italic">&ldquo;{citation.quote}&rdquo; </span><button type="button" className="inline-flex items-center gap-1 font-medium underline underline-offset-2" onClick={() => openCitation(citation.page)}>PDF page {citation.page} <ArrowUpRight className="size-3" /></button></blockquote>)}</div>
        </CardContent></Card>)}</div>
      </div>;
    })}
    {analysis.limitations.length > 0 && <Card className="border-amber-300/60 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/15"><CardContent className="p-4"><h4 className="flex items-center gap-2 text-sm font-semibold"><AlertCircle className="size-4" />Limitations</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">{analysis.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul></CardContent></Card>}
    <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><CheckCircle2 className="size-3.5" />Generated {formatDate(analysis.generatedAt)}. Treat as a reading aid; verify material claims against the cited report pages.</p>
  </section>;
}
