import React, { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ResearchReport } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ExternalLink, FileText, Globe2, Link2, Loader2, Pencil, RefreshCw, Search, ShieldCheck, Trash2, Upload, UserRound } from "lucide-react";

type Props = { companyId: string };
type FormState = { title: string; publisher: string; analyst: string; reportDate: string; notes: string; url: string };
const emptyForm: FormState = { title: "", publisher: "", analyst: "", reportDate: "", notes: "", url: "" };

function dateLabel(value?: string | null) {
  if (!value) return "Date not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "short", year: "numeric" }).format(date);
}
function sizeLabel(bytes?: number | null) {
  if (!bytes) return "";
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function ResearchReportsTab({ companyId }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"ALL" | "PUBLIC_LINK" | "PROPRIETARY_PDF">("ALL");
  const [dialog, setDialog] = useState<"link" | "upload" | "edit" | "delete" | null>(null);
  const [selected, setSelected] = useState<ResearchReport | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [file, setFile] = useState<File | null>(null);

  const reportsQuery = useQuery<ResearchReport[]>({
    queryKey: ["company-research-reports", companyId],
    queryFn: () => api.getCompanyResearchReports(companyId),
    staleTime: 60_000,
  });
  const accessQuery = useQuery({
    queryKey: ["company-research-report-access", companyId],
    queryFn: () => api.getCompanyResearchReportAccess(companyId),
    staleTime: 5 * 60_000,
  });
  const canManage = accessQuery.data?.canManage === true;
  const reports = reportsQuery.data || [];
  const visibleReports = useMemo(() => reports
    .filter((report) => filter === "ALL" || report.kind === filter)
    .filter((report) => [report.title, report.publisher, report.analyst, report.fileName].filter(Boolean).join(" ").toLowerCase().includes(search.toLowerCase())), [reports, filter, search]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["company-research-reports", companyId] });
  const discover = useMutation({
    mutationFn: () => api.discoverCompanyResearchReports(companyId),
    onSuccess: (result: any) => { refresh(); toast({ title: "Public sources refreshed", description: `${result?.added || 0} new reports added from ${result?.discovered || 0} candidates.` }); },
    onError: (error: any) => toast({ title: "Discovery failed", description: error?.message || "Try again in a moment.", variant: "destructive" }),
  });
  const addLink = useMutation({
    mutationFn: () => api.addPublicResearchReport(companyId, { url: form.url.trim(), title: form.title.trim() || undefined, publisher: form.publisher.trim() || undefined, reportDate: form.reportDate || undefined, notes: form.notes.trim() || undefined }),
    onSuccess: () => { refresh(); setDialog(null); setForm(emptyForm); toast({ title: "Public report added" }); },
    onError: (error: any) => toast({ title: "Could not add report", description: error?.message, variant: "destructive" }),
  });
  const upload = useMutation({
    mutationFn: () => file ? api.uploadResearchReport(companyId, { file, title: form.title.trim() || file.name, publisher: form.publisher.trim() || undefined, analyst: form.analyst.trim() || undefined, reportDate: form.reportDate || undefined, notes: form.notes.trim() || undefined }) : Promise.reject(new Error("Choose a PDF first")),
    onSuccess: () => { refresh(); setDialog(null); setForm(emptyForm); setFile(null); toast({ title: "Proprietary report uploaded", description: "Shared with the active workspace." }); },
    onError: (error: any) => toast({ title: "Upload failed", description: error?.message, variant: "destructive" }),
  });
  const update = useMutation({
    mutationFn: () => selected ? api.updateResearchReport(selected.id, { title: form.title.trim(), publisher: form.publisher.trim() || null, analyst: form.analyst.trim() || null, reportDate: form.reportDate || null, notes: form.notes.trim() || null }) : Promise.reject(new Error("No report selected")),
    onSuccess: () => { refresh(); setDialog(null); toast({ title: "Report details updated" }); },
    onError: (error: any) => toast({ title: "Could not update report", description: error?.message, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: () => selected ? api.deleteResearchReport(selected.id) : Promise.reject(new Error("No report selected")),
    onSuccess: () => { refresh(); setDialog(null); setSelected(null); toast({ title: "Report removed" }); },
    onError: (error: any) => toast({ title: "Could not remove report", description: error?.message, variant: "destructive" }),
  });

  const openEdit = (report: ResearchReport) => {
    setSelected(report);
    setForm({ title: report.title, publisher: report.publisher || "", analyst: report.analyst || "", reportDate: report.reportDate ? report.reportDate.slice(0, 10) : "", notes: report.notes || "", url: report.sourceUrl || "" });
    setDialog("edit");
  };
  const openAdd = (kind: "link" | "upload") => { setForm(emptyForm); setFile(null); setDialog(kind); };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 border-b pb-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="flex items-center gap-2"><ShieldCheck className="size-4 text-primary" /><p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Research library</p></div>
          <h3 className="mt-1 text-xl font-semibold tracking-tight">Reports & evidence</h3>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Keep the source trail attached to every conclusion. Public links stay at the publisher; proprietary PDFs are shared with this workspace.</p>
        </div>
        {canManage && <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => discover.mutate()} disabled={discover.isPending}><Search className="mr-1.5 size-3.5" />{discover.isPending ? "Discovering…" : "Discover public"}</Button>
          <Button variant="outline" size="sm" onClick={() => openAdd("link")}><Link2 className="mr-1.5 size-3.5" />Add link</Button>
          <Button size="sm" onClick={() => openAdd("upload")}><Upload className="mr-1.5 size-3.5" />Upload PDF</Button>
        </div>}
      </div>

      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <div className="relative flex-1"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, publisher, analyst…" className="pl-9" /></div>
        <div className="flex rounded-md border bg-muted/30 p-0.5 text-xs">
          {([["ALL", "All reports"], ["PUBLIC_LINK", "Public"], ["PROPRIETARY_PDF", "Proprietary"]] as const).map(([value, label]) => <button key={value} onClick={() => setFilter(value)} className={`rounded px-3 py-1.5 transition-colors ${filter === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>{label}</button>)}
        </div>
        <Button variant="ghost" size="icon" aria-label="Refresh reports" onClick={() => refresh()}><RefreshCw className="size-4" /></Button>
      </div>

      {reportsQuery.isLoading ? <div className="space-y-2">{[1, 2, 3].map((item) => <Skeleton key={item} className="h-[92px] w-full" />)}</div> :
        reportsQuery.isError ? <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center"><p className="text-sm font-medium">Reports could not be loaded</p><p className="text-xs text-muted-foreground">The source register is temporarily unavailable.</p><Button size="sm" variant="outline" onClick={() => reportsQuery.refetch()}>Try again</Button></CardContent></Card> :
        visibleReports.length === 0 ? <Card className="border-dashed"><CardContent className="flex flex-col items-center gap-3 py-14 text-center"><div className="rounded-full bg-primary/10 p-3"><FileText className="size-5 text-primary" /></div><p className="text-sm font-medium">{reports.length ? "No reports match these filters" : "No research reports yet"}</p><p className="max-w-md text-xs text-muted-foreground">{reports.length ? "Try a broader search or switch the report type." : canManage ? "Add a publisher URL for public research, or upload a PDF shared with this workspace." : "Workspace analysts can add public sources and proprietary PDF research here."}</p>{!reports.length && canManage && <div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => openAdd("link")}><Link2 className="mr-1.5 size-3.5" />Add public link</Button><Button size="sm" onClick={() => openAdd("upload")}><Upload className="mr-1.5 size-3.5" />Upload PDF</Button></div>}</CardContent></Card> :
        <div className="space-y-2">{visibleReports.map((report) => <ReportRow key={report.id} report={report} canManage={canManage} onEdit={() => openEdit(report)} onDelete={() => { setSelected(report); setDialog("delete"); }} />)}</div>}

      <Dialog open={dialog === "link" || dialog === "upload" || dialog === "edit"} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{dialog === "link" ? "Add public report" : dialog === "upload" ? "Upload proprietary PDF" : "Edit report details"}</DialogTitle><DialogDescription>{dialog === "link" ? "This stores a reference only. The original publisher remains the source of truth." : dialog === "upload" ? "The file will be available to members of the active workspace." : "Update the evidence metadata without changing its source."}</DialogDescription></DialogHeader>
          <div className="space-y-4 py-2">
            {dialog === "link" && <Field label="Source URL" required><Input autoFocus type="url" placeholder="https://publisher.com/report" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /></Field>}
            {dialog === "upload" && <div><Label>PDF file <span className="text-destructive">*</span></Label><button type="button" onClick={() => fileRef.current?.click()} className="mt-1.5 flex w-full items-center gap-3 rounded-md border border-dashed px-3 py-3 text-left hover:bg-muted/40"><FileText className="size-5 text-primary" /><span className="min-w-0 flex-1 text-sm">{file ? <><span className="block truncate font-medium">{file.name}</span><span className="text-xs text-muted-foreground">{sizeLabel(file.size)}</span></> : <><span className="block font-medium">Choose a PDF</span><span className="text-xs text-muted-foreground">PDF files only</span></>}</span><span className="text-xs text-primary">Browse</span></button><input ref={fileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} /></div>}
            <Field label="Report title" required><Input autoFocus={dialog !== "link"} placeholder="Q3 2024 Initiation Note" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
            <div className="grid gap-4 sm:grid-cols-2"><Field label="Publisher"><Input placeholder="Bernstein" value={form.publisher} onChange={(e) => setForm({ ...form, publisher: e.target.value })} /></Field><Field label="Analyst"><Input placeholder="Analyst name" value={form.analyst} onChange={(e) => setForm({ ...form, analyst: e.target.value })} /></Field></div>
            <Field label="Report date"><Input type="date" value={form.reportDate} onChange={(e) => setForm({ ...form, reportDate: e.target.value })} /></Field>
            <Field label="Notes"><Textarea placeholder="What should a future reader know about this source?" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={3} /></Field>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button onClick={() => dialog === "link" ? addLink.mutate() : dialog === "upload" ? upload.mutate() : update.mutate()} disabled={addLink.isPending || upload.isPending || update.isPending || !form.title.trim() || (dialog === "link" && !form.url.trim()) || (dialog === "upload" && !file)}>{(addLink.isPending || upload.isPending || update.isPending) && <Loader2 className="mr-1.5 size-4 animate-spin" />}{dialog === "edit" ? "Save changes" : dialog === "link" ? "Add source" : "Upload report"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "delete"} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="max-w-md"><DialogHeader><DialogTitle>Remove this report?</DialogTitle><DialogDescription>{selected?.kind === "PUBLIC_LINK" ? "The reference will be removed from this dossier. The original publisher’s report is not affected." : "This permanently removes the PDF from the active workspace."}</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setDialog(null)}>Keep report</Button><Button variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>{remove.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}Remove report</Button></DialogFooter></DialogContent>
      </Dialog>
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return <div className="space-y-1.5"><Label>{label}{required && <span className="ml-1 text-destructive">*</span>}</Label>{children}</div>;
}

function ReportRow({ report, canManage, onEdit, onDelete }: { report: ResearchReport; canManage: boolean; onEdit: () => void; onDelete: () => void }) {
  const isPublic = report.kind === "PUBLIC_LINK";
  return <Card className="transition-colors hover:border-primary/30">
    <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
      <div className={`mt-0.5 rounded-md p-2 ${isPublic ? "bg-sky-500/10 text-sky-700" : "bg-amber-500/10 text-amber-700"}`}>{isPublic ? <Globe2 className="size-4" /> : <FileText className="size-4" />}</div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2"><h4 className="truncate text-sm font-semibold">{report.title}</h4><Badge variant="outline" className="text-[10px]">{isPublic ? "PUBLIC LINK" : "PROPRIETARY PDF"}</Badge></div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"><span>{report.publisher || "Publisher not recorded"}</span>{report.analyst && <><span className="text-border">·</span><span>{report.analyst}</span></>}<span className="text-border">·</span><span>{dateLabel(report.reportDate)}</span>{!isPublic && report.fileSize && <><span className="text-border">·</span><span>{sizeLabel(report.fileSize)}</span></>}</div>
        {report.notes && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{report.notes}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground"><span className="inline-flex items-center gap-1">{isPublic ? <ExternalLink className="size-3" /> : <UserRound className="size-3" />}{isPublic ? "Opens original source" : `Shared by ${report.uploadedByUsername || "workspace member"}`}</span>{!isPublic && report.fileName && <span className="truncate font-mono">{report.fileName}</span>}</div>
      </div>
      <div className="flex shrink-0 gap-1 sm:ml-2">{isPublic && report.sourceUrl && <Button variant="outline" size="sm" onClick={() => window.open(report.sourceUrl!, "_blank", "noopener,noreferrer")}><ExternalLink className="mr-1.5 size-3.5" />Open source</Button>}{!isPublic && <Button variant="outline" size="sm" onClick={() => window.open(api.researchReportDownloadUrl(report.id), "_blank", "noopener,noreferrer")}><FileText className="mr-1.5 size-3.5" />Download PDF</Button>}{canManage && <><Button variant="ghost" size="icon" aria-label="Edit report" onClick={onEdit}><Pencil className="size-4" /></Button><Button variant="ghost" size="icon" aria-label="Delete report" onClick={onDelete}><Trash2 className="size-4 text-destructive" /></Button></>}</div>
    </CardContent>
  </Card>;
}