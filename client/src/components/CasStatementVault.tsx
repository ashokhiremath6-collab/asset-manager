import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Archive,
  CalendarDays,
  Download,
  Eye,
  FileText,
  FolderArchive,
  Pencil,
  Plus,
  RefreshCw,
  Upload,
} from "lucide-react";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { ActionsMenu } from "@/components/ActionsMenu";

type Statement = {
  id: string;
  entityId: string | null;
  entityName: string | null;
  statementDate: string | null;
  fileName: string | null;
  fileSize: number | null;
  createdAt: string | null;
  source: string | null;
  hasFile: boolean;
};
type StatementResponse = { statements: Statement[] };
const date = (value: string | null) => {
  if (!value || Number.isNaN(new Date(value).getTime())) return "Unknown date";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value.slice(0, 10)}T00:00:00`));
};
const bytes = (value: number | null) =>
  !value
    ? "Size unavailable"
    : value < 1024 * 1024
      ? `${Math.max(1, Math.round(value / 1024))} KB`
      : `${(value / 1024 / 1024).toFixed(1)} MB`;
export const canWrite = (role?: string) =>
  ["admin", "owner", "analyst"].includes((role || "").toLowerCase());
const sourceLabel = (source: string | null) =>
  ({
    ARCHIVE_UPLOAD: "Archived manually",
    CAS_IMPORT: "CAS import",
    MF_RECONCILIATION: "MF reconciliation",
  })[source || ""] || "Imported record";
const filingName = (statement: Statement) =>
  statement.fileName || "Original PDF name unavailable";
const dateValue = (value: string | null) =>
  value && !Number.isNaN(new Date(value).getTime()) ? value.slice(0, 10) : "";

export function CasStatementVault({ compact = false }: { compact?: boolean }) {
  const { entities, includeUnassigned, isActive, matchesId } =
    useEntityFilter();
  const { toast } = useToast();
  const client = useQueryClient();
  const [entityFilter, setEntityFilter] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [edit, setEdit] = useState<Statement | null>(null);
  const [replacement, setReplacement] = useState<Statement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [form, setForm] = useState({ entityId: "", statementDate: "" });
  const { data: workspace } = useQuery<{ myRole?: string }>({
    queryKey: ["/api/workspace/members"],
  });
  const writable = canWrite(workspace?.myRole);
  const { data, isLoading, isError, refetch } = useQuery<StatementResponse>({
    queryKey: ["/api/cas/statements"],
    queryFn: async () => {
      const r = await fetch("/api/cas/statements", { credentials: "include" });
      if (!r.ok) throw new Error("Vault unavailable");
      return r.json();
    },
    staleTime: 15_000,
  });
  const invalidate = () =>
    client.invalidateQueries({ queryKey: ["/api/cas/statements"] });
  const upload = useMutation({
    mutationFn: async () => {
      if (!file || !form.entityId || !form.statementDate)
        throw new Error("Choose a PDF, entity and statement date.");
      const body = new FormData();
      body.append("file", file);
      body.append("entityId", form.entityId);
      body.append("statementDate", form.statementDate);
      if (replacement) body.append("replaceStatementId", replacement.id);
      const r = await fetch("/api/cas/statements", {
        method: "POST",
        credentials: "include",
        body,
      });
      if (!r.ok)
        throw new Error(
          (await r.json().catch(() => ({}))).message ||
            "Could not archive statement",
        );
    },
    onSuccess: async () => {
      await invalidate();
      setUploadOpen(false);
      setFile(null);
      setForm({ entityId: "", statementDate: "" });
      toast({
        title: replacement ? "Statement replaced" : "Statement archived",
        description:
          "The PDF was filed without importing or changing investments.",
      });
      setReplacement(null);
    },
    onError: (error: Error) =>
      toast({
        title: "Archive not completed",
        description: error.message,
        variant: "destructive",
      }),
  });
  const remove = useMutation({
    mutationFn: async (statement: Statement) => {
      const response = await fetch(`/api/cas/statements/${encodeURIComponent(statement.id)}`, {
        method: "DELETE", credentials: "include",
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || "Could not delete statement");
    },
    onSuccess: async () => {
      await invalidate();
      toast({ title: "Statement removed from vault", description: "Holdings and transactions are unchanged." });
    },
    onError: (error: Error) => toast({ title: "Delete not completed", description: error.message, variant: "destructive" }),
  });
  const update = useMutation({
    mutationFn: async () => {
      if (!edit || !form.entityId || !form.statementDate)
        throw new Error("Entity and date are required.");
      const r = await fetch(`/api/cas/statements/${edit.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!r.ok) throw new Error("Could not update filing");
    },
    onSuccess: () => {
      invalidate();
      setEdit(null);
      toast({ title: "Filing updated" });
    },
    onError: (error: Error) =>
      toast({
        title: "Update not completed",
        description: error.message,
        variant: "destructive",
      }),
  });
  const statements = useMemo(
    () =>
      (data?.statements || [])
        .filter((s) =>
          s.entityId ? matchesId(s.entityId) : !isActive || includeUnassigned,
        )
        .filter(
          (s) =>
            entityFilter === "all" ||
            (entityFilter === "unassigned"
              ? !s.entityId
              : s.entityId === entityFilter),
        )
        .filter((s) => !from || (!!s.statementDate && s.statementDate >= from))
        .filter((s) => !to || (!!s.statementDate && s.statementDate <= to))
        .sort((a, b) =>
          (b.statementDate || "").localeCompare(a.statementDate || ""),
        ),
    [data, entityFilter, from, includeUnassigned, isActive, matchesId, to],
  );
  const groups = useMemo(
    () =>
      statements.reduce<Record<string, Statement[]>>((all, s) => {
        const id = s.entityId || "unassigned";
        (all[id] ||= []).push(s);
        return all;
      }, {}),
    [statements],
  );
  const openUpload = () => {
    setForm({
      entityId: entityFilter === "all" ? "" : entityFilter,
      statementDate: "",
    });
    setUploadOpen(true);
  };
  const formFields = (prefix: string) => (
    <div className="grid gap-4 py-2 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor={`${prefix}-entity`}>Family entity</Label>
        <Select
          value={form.entityId}
          onValueChange={(entityId) => setForm((p) => ({ ...p, entityId }))}
        >
          <SelectTrigger id={`${prefix}-entity`}>
            <SelectValue placeholder="Select entity" />
          </SelectTrigger>
          <SelectContent>
            {entities.map((entity) => (
              <SelectItem key={entity.id} value={entity.id}>
                {entity.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${prefix}-date`}>Statement date</Label>
        <Input
          id={`${prefix}-date`}
          type="date"
          value={form.statementDate}
          onChange={(e) =>
            setForm((p) => ({ ...p, statementDate: e.target.value }))
          }
        />
      </div>
    </div>
  );
  if (compact)
    return (
      <Button asChild variant="outline">
        <Link href="/statement-vault">
          <FolderArchive className="mr-2 size-4" /> Statement Vault
        </Link>
      </Button>
    );
  return (
    <main
      className="mx-auto max-w-6xl space-y-6 p-4 pb-12 sm:p-6"
      data-testid="cas-statement-vault"
    >
      <section className="relative overflow-hidden rounded-xl border bg-card p-6 shadow-sm">
        <div className="absolute inset-y-0 left-0 w-1 bg-primary" />
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              Evidence library
            </p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight">
              Statement Vault
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Original CAS PDFs, filed by family entity and statement date. A
              permanent reference point for your mutual-fund register.
            </p>
          </div>
          {writable && (
            <Button onClick={openUpload} data-testid="button-archive-cas">
              <Archive className="mr-2 size-4" /> Archive statement
            </Button>
          )}
        </div>
      </section>
      <Card className="border-primary/20 bg-primary/[0.04]">
        <CardContent className="flex gap-3 p-4 text-sm">
          <FileText className="mt-0.5 size-5 shrink-0 text-primary" />
          <p>
            <strong>Evidence and holdings are separate.</strong> Existing
            reconciliation PDFs and source reports appear here without copying
            their stored bytes. If an older import has no retained file, you can
            archive the original PDF now — this only files evidence and never
            duplicates investments or reimports holdings.
          </p>
        </CardContent>
      </Card>
      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-end">
        <div className="grid flex-1 gap-3 sm:grid-cols-3">
          <div>
            <Label className="text-xs">Entity</Label>
            <Select value={entityFilter} onValueChange={setEntityFilter}>
              <SelectTrigger className="mt-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All visible entities</SelectItem>
                <SelectItem value="unassigned">Unassigned / legacy</SelectItem>
                {entities
                  .filter((e) => matchesId(e.id))
                  .map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="vault-from" className="text-xs">
              From
            </Label>
            <Input
              id="vault-from"
              className="mt-1"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="vault-to" className="text-xs">
              To
            </Label>
            <Input
              id="vault-to"
              className="mt-1"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          data-testid="button-vault-clear-filters"
          onClick={() => {
            setEntityFilter("all");
            setFrom("");
            setTo("");
          }}
        >
          Clear filters
        </Button>
      </section>
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <Skeleton key={n} className="h-24" />
          ))}
        </div>
      ) : isError ? (
        <Card>
          <CardContent className="py-14 text-center">
            <p className="font-semibold">
              The statement vault could not be loaded.
            </p>
            <Button
              variant="outline"
              className="mt-4"
              data-testid="button-vault-retry"
              onClick={() => refetch()}
            >
              <RefreshCw className="mr-2 size-4" /> Try again
            </Button>
          </CardContent>
        </Card>
      ) : statements.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <FolderArchive className="mx-auto mb-4 size-11 text-muted-foreground" />
            <h2 className="font-semibold">
              No archived statements in this view
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
              Archive the original CAS PDF to preserve it alongside the
              register. This does not run an import.
            </p>
            {writable && (
              <Button className="mt-5" onClick={openUpload}>
                <Upload className="mr-2 size-4" /> Archive a PDF
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {Object.entries(groups).map(([id, rows]) => (
            <Card key={id}>
              <CardHeader className="border-b pb-4">
                <CardTitle className="flex items-center gap-2 text-base">
                  <FolderArchive className="size-5 text-amber-700" />{" "}
                  {rows[0].entityName || "Unassigned / legacy"}
                  <span className="ml-auto text-xs font-normal text-muted-foreground">
                    {rows.length}{" "}
                    {rows.length === 1 ? "statement" : "statements"}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="divide-y p-0">
                {rows.map((s) => (
                  <div
                    key={s.id}
                    data-testid={`vault-statement-${s.id}`}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="rounded-md bg-muted p-2">
                        <FileText className="size-5 text-muted-foreground" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{filingName(s)}</p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                          <CalendarDays className="size-3" /> Statement{" "}
                          {date(s.statementDate)} · {bytes(s.fileSize)} ·{" "}
                          {sourceLabel(s.source)}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {s.hasFile ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            data-testid={`button-vault-view-${s.id}`}
                            onClick={() =>
                              window.open(
                                `/api/cas/statements/${s.id}/file`,
                                "_blank",
                                "noopener,noreferrer",
                              )
                            }
                          >
                            <Eye className="mr-1.5 size-4" /> View
                          </Button>
                          <Button
                            size="icon"
                            variant="outline"
                            aria-label={`Download ${filingName(s)}`}
                            onClick={() => {
                              window.location.assign(
                                `/api/cas/statements/${s.id}/file?download=1`,
                              );
                            }}
                          >
                            <Download className="size-4" />
                          </Button>
                        </>
                      ) : (
                        <span className="self-center text-xs text-muted-foreground">
                          File unavailable
                        </span>
                      )}
                      {writable && (
                        <ActionsMenu
                          triggerLabel={`Actions for ${filingName(s)}`}
                          triggerTestId={`button-vault-actions-${s.id}`}
                          items={[
                            { label: "Edit filing", icon: <Pencil className="size-4" />,
                              testId: `button-vault-edit-${s.id}`,
                              onSelect: () => { setEdit(s); setForm({ entityId: s.entityId || "", statementDate: dateValue(s.statementDate) }); } },
                            { label: "Upload replacement", icon: <Upload className="size-4" />,
                              disabled: upload.isPending || remove.isPending,
                              onSelect: () => {
                                setReplacement(s); setFile(null);
                                setForm({ entityId: s.entityId || "", statementDate: dateValue(s.statementDate) });
                                setUploadOpen(true);
                              } },
                            { label: "Delete from vault", destructive: true, separatorBefore: true,
                              disabled: remove.isPending || upload.isPending,
                              onSelect: () => {
                                if (window.confirm(`Remove “${filingName(s)}” from Statement Vault? Holdings and transactions will not change. Original import evidence is retained for audit. You can upload a new PDF afterward.`))
                                  remove.mutate(s);
                              } },
                          ]}
                        />
                      )}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <Dialog open={uploadOpen} onOpenChange={(open) => {
        if (upload.isPending) return;
        setUploadOpen(open);
        if (!open) { setReplacement(null); setFile(null); setForm({ entityId: "", statementDate: "" }); }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{replacement ? "Upload replacement statement" : "Archive original CAS PDF"}</DialogTitle>
            <DialogDescription>
              {replacement
                ? `Replace “${filingName(replacement)}” in the vault. The current entry is removed only after the new PDF is safely saved. Holdings and transactions stay unchanged; original import evidence is retained for audit.`
                : "Filing is evidence-only. Holdings and investments will not be touched."}
            </DialogDescription>
          </DialogHeader>
          {formFields("archive")}
          <div className="space-y-2">
            <Label htmlFor="cas-vault-file">Original PDF</Label>
            <Input
              id="cas-vault-file"
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
            {file && (
              <p className="text-xs text-muted-foreground">
                {file.name} · {bytes(file.size)}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={upload.isPending} onClick={() => {
              setUploadOpen(false); setReplacement(null); setFile(null); setForm({ entityId: "", statementDate: "" });
            }}>
              Cancel
            </Button>
            <Button disabled={upload.isPending} onClick={() => upload.mutate()}>
              {upload.isPending ? "Saving..." : replacement ? "Replace statement" : "Archive PDF"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!edit} onOpenChange={(open) => !open && setEdit(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit filing</DialogTitle>
            <DialogDescription>
              Correct the entity folder or statement date for{" "}
              {filingName(edit || ({} as Statement))}.
            </DialogDescription>
          </DialogHeader>
          {formFields("edit")}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>
              Cancel
            </Button>
            <Button disabled={update.isPending} onClick={() => update.mutate()}>
              {update.isPending ? "Saving..." : "Save filing"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
