import { useState, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { Loader2 } from "lucide-react";

interface BaseProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

// Master fields used for create/edit/JSON-paste
const MASTER_FIELDS: Array<{ key: string; label: string; type?: "number" | "text" | "textarea" }> = [
  { key: "amc", label: "AMC *" },
  { key: "name", label: "Name *" },
  { key: "shortName", label: "Short name" },
  { key: "sebiCategory", label: "SEBI category" },
  { key: "strategyType", label: "Strategy type" },
  { key: "structure", label: "Structure (open/interval/closed)" },
  { key: "intervalWindowDays", label: "Interval window (days)", type: "number" },
  { key: "minInvestmentInr", label: "Min investment (INR)", type: "number" },
  { key: "minTopUpInr", label: "Min top-up (INR)", type: "number" },
  { key: "benchmark", label: "Benchmark" },
  { key: "launchDate", label: "Launch date (YYYY-MM-DD)" },
  { key: "expenseRatioPct", label: "TER %", type: "number" },
  { key: "performanceFeeTerms", label: "Performance fee terms", type: "textarea" },
  { key: "exitLoad", label: "Exit load", type: "textarea" },
  { key: "lockInMonths", label: "Lock-in (months)", type: "number" },
  { key: "derivativeGrossLimitPct", label: "Derivative gross limit %", type: "number" },
  { key: "shortExposureLimitPct", label: "Short exposure limit %", type: "number" },
  { key: "unhedgedShortLimitPct", label: "Unhedged short limit %", type: "number" },
  { key: "singleIssuerLimitPct", label: "Single issuer cap %", type: "number" },
  { key: "sectorLimitPct", label: "Sector cap %", type: "number" },
  { key: "factsheetUrl", label: "Factsheet URL" },
  { key: "sidUrl", label: "SID URL" },
  { key: "kimUrl", label: "KIM URL" },
  { key: "monthlyDisclosureUrlTemplate", label: "Monthly disclosure URL template" },
  { key: "aumInrCr", label: "AUM (₹ Cr)", type: "number" },
  { key: "aumAsOf", label: "AUM as-of (YYYY-MM-DD)" },
];

function buildPayload(form: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of MASTER_FIELDS) {
    const v = form[f.key];
    if (v === undefined || v === "") continue;
    if (f.type === "number") {
      const n = Number(v);
      if (!Number.isNaN(n)) out[f.key] = n;
    } else {
      out[f.key] = v;
    }
  }
  return out;
}

function MasterForm({ form, setForm }: { form: Record<string, string>; setForm: (v: Record<string, string>) => void }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[60vh] overflow-y-auto pr-2">
      {MASTER_FIELDS.map((f) => (
        <div key={f.key} className={f.type === "textarea" ? "sm:col-span-2 space-y-1" : "space-y-1"}>
          <Label htmlFor={`sif-field-${f.key}`} className="text-xs">{f.label}</Label>
          {f.type === "textarea" ? (
            <Textarea
              id={`sif-field-${f.key}`}
              value={form[f.key] ?? ""}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              rows={2}
              data-testid={`textarea-${f.key}`}
            />
          ) : (
            <Input
              id={`sif-field-${f.key}`}
              type={f.type === "number" ? "number" : "text"}
              step="any"
              value={form[f.key] ?? ""}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              data-testid={`input-${f.key}`}
            />
          )}
        </div>
      ))}
    </div>
  );
}

// ───────── Create / Ingest (used from directory) ─────────
export function SifAdminDialog({ open, onOpenChange, mode }: BaseProps & { mode: "create" | "ingest" }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState<Record<string, string>>({});
  const [bulkJson, setBulkJson] = useState("");
  const [tab, setTab] = useState<"form" | "bulk">("form");
  const [file, setFile] = useState<File | null>(null);
  const [ingestResult, setIngestResult] = useState<unknown>(null);

  useEffect(() => { if (!open) { setForm({}); setBulkJson(""); setFile(null); setIngestResult(null); } }, [open]);

  const createMut = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/sif/admin/master", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload(form)),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || "Create failed");
      return j;
    },
    onSuccess: () => { toast({ title: "SIF created" }); qc.invalidateQueries({ queryKey: ["/api/sif"] }); onOpenChange(false); },
    onError: (e: any) => toast({ title: "Create failed", description: e.message, variant: "destructive" }),
  });
  const bulkMut = useMutation({
    mutationFn: async () => {
      const parsed = JSON.parse(bulkJson);
      const r = await fetch("/api/sif/admin/master/bulk", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || "Bulk failed");
      return j;
    },
    onSuccess: (j: any) => { toast({ title: `Bulk upserted ${j.count} SIFs` }); qc.invalidateQueries({ queryKey: ["/api/sif"] }); onOpenChange(false); },
    onError: (e: any) => toast({ title: "Bulk failed", description: e.message, variant: "destructive" }),
  });
  const ingestMut = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("No file selected");
      const fd = new FormData();
      fd.append("file", file);
      const r = await fetch("/api/sif/admin/ingest-factsheet", { method: "POST", credentials: "include", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || "Ingest failed");
      return j;
    },
    onSuccess: (j: any) => { setIngestResult(j); toast({ title: "Preview ready", description: "No data was written — copy values into a new SIF." }); },
    onError: (e: any) => toast({ title: "Ingest failed", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl" data-testid="dialog-sif-admin">
        <DialogHeader>
          <DialogTitle>{mode === "ingest" ? "Upload factsheet (preview only)" : "Add SIF"}</DialogTitle>
          <DialogDescription>
            {mode === "ingest"
              ? "Phase 2 returns parsed JSON only. No data is written until you commit it via the Add SIF form."
              : "Global reference record. No tenant data."}
          </DialogDescription>
        </DialogHeader>

        {mode === "ingest" ? (
          <div className="space-y-4">
            <Input
              type="file"
              accept="image/*"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              data-testid="input-factsheet-file"
            />
            <Button onClick={() => ingestMut.mutate()} disabled={!file || ingestMut.isPending} data-testid="button-run-ingest">
              {ingestMut.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}Parse preview
            </Button>
            {ingestResult ? (
              <pre className="bg-muted p-3 rounded text-xs overflow-auto max-h-[40vh]" data-testid="text-ingest-result">
                {JSON.stringify(ingestResult, null, 2)}
              </pre>
            ) : null}
          </div>
        ) : (
          <Tabs value={tab} onValueChange={(v) => setTab(v as "form" | "bulk")}>
            <TabsList>
              <TabsTrigger value="form" data-testid="tab-form">Form</TabsTrigger>
              <TabsTrigger value="bulk" data-testid="tab-bulk">Bulk JSON</TabsTrigger>
            </TabsList>
            <TabsContent value="form" className="mt-3">
              <MasterForm form={form} setForm={setForm} />
              <DialogFooter className="mt-4">
                <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                <Button onClick={() => createMut.mutate()} disabled={!form.amc || !form.name || createMut.isPending} data-testid="button-submit-create">
                  {createMut.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}Create
                </Button>
              </DialogFooter>
            </TabsContent>
            <TabsContent value="bulk" className="mt-3 space-y-2">
              <Label className="text-xs">JSON array of SIF master records</Label>
              <Textarea
                value={bulkJson}
                onChange={(e) => setBulkJson(e.target.value)}
                rows={14}
                placeholder='[{"amc":"...","name":"...","strategyType":"long-short"}]'
                className="font-mono text-xs"
                data-testid="textarea-bulk-json"
              />
              <DialogFooter>
                <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                <Button onClick={() => bulkMut.mutate()} disabled={!bulkJson || bulkMut.isPending} data-testid="button-submit-bulk">
                  {bulkMut.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}Upsert
                </Button>
              </DialogFooter>
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ───────── Edit existing master (from detail page) ─────────
export function SifMasterEditDialog({ open, onOpenChange, sif }: BaseProps & { sif: any }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open && sif) {
      const init: Record<string, string> = {};
      for (const f of MASTER_FIELDS) {
        const v = sif[f.key];
        if (v != null) init[f.key] = String(v);
      }
      setForm(init);
    }
  }, [open, sif]);

  const updateMut = useMutation({
    mutationFn: async () => {
      const r = await fetch(`/api/sif/admin/master/${sif.id}`, {
        method: "PATCH", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload(form)),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || "Update failed");
      return j;
    },
    onSuccess: () => {
      toast({ title: "SIF updated" });
      qc.invalidateQueries({ queryKey: [`/api/sif/${sif.id}`] });
      qc.invalidateQueries({ queryKey: ["/api/sif"] });
      onOpenChange(false);
    },
    onError: (e: any) => toast({ title: "Update failed", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl" data-testid="dialog-sif-edit">
        <DialogHeader><DialogTitle>Edit SIF</DialogTitle></DialogHeader>
        <MasterForm form={form} setForm={setForm} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => updateMut.mutate()} disabled={updateMut.isPending} data-testid="button-submit-edit">
            {updateMut.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────── NAV upload (CSV-ish text: YYYY-MM-DD,nav per line) ─────────
export function SifNavUploadDialog({ open, onOpenChange, sifId }: BaseProps & { sifId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [source, setSource] = useState("manual");

  useEffect(() => { if (!open) { setText(""); setSource("manual"); } }, [open]);

  const mut = useMutation({
    mutationFn: async () => {
      const rows: Array<{ asOfDate: string; nav: number; source: string }> = [];
      for (const line of text.split("\n")) {
        const s = line.trim();
        if (!s) continue;
        const parts = s.split(/[,\s]+/);
        if (parts.length < 2) throw new Error(`Bad row: "${s}". Expected "YYYY-MM-DD, nav".`);
        const nav = Number(parts[1]);
        if (Number.isNaN(nav)) throw new Error(`Bad NAV in row: "${s}".`);
        rows.push({ asOfDate: parts[0], nav, source });
      }
      if (rows.length === 0) throw new Error("No rows.");
      const r = await fetch(`/api/sif/admin/${sifId}/nav-history`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rows),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || "Upload failed");
      return j;
    },
    onSuccess: (j: any) => {
      toast({ title: `Upserted ${j.count} NAV rows` });
      qc.invalidateQueries({ queryKey: [`/api/sif/${sifId}/nav-history`] });
      onOpenChange(false);
    },
    onError: (e: any) => toast({ title: "Upload failed", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="dialog-sif-nav">
        <DialogHeader>
          <DialogTitle>Upload NAV history</DialogTitle>
          <DialogDescription>One per line: <code>YYYY-MM-DD, NAV</code>. Existing dates are overwritten.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label className="text-xs">Source</Label>
          <Input value={source} onChange={(e) => setSource(e.target.value)} data-testid="input-nav-source" />
          <Label className="text-xs">Rows</Label>
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={10}
            placeholder="2025-12-31, 10.4523"
            className="font-mono text-xs"
            data-testid="textarea-nav-rows"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => mut.mutate()} disabled={!text || mut.isPending} data-testid="button-submit-nav">
            {mut.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}Upload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────── Holdings disclosure upload (JSON array) ─────────
export function SifHoldingsUploadDialog({ open, onOpenChange, sifId }: BaseProps & { sifId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [asOfDate, setAsOfDate] = useState("");
  const [json, setJson] = useState("");
  const [replace, setReplace] = useState(true);

  useEffect(() => { if (!open) { setAsOfDate(""); setJson(""); setReplace(true); } }, [open]);

  const mut = useMutation({
    mutationFn: async () => {
      const rows = JSON.parse(json);
      const r = await fetch(`/api/sif/admin/${sifId}/holdings-disclosure`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asOfDate, replace, rows }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || "Upload failed");
      return j;
    },
    onSuccess: (j: any) => {
      toast({ title: `Saved ${j.count} holdings` });
      qc.invalidateQueries({ queryKey: [`/api/sif/${sifId}/holdings-disclosure`] });
      onOpenChange(false);
    },
    onError: (e: any) => toast({ title: "Upload failed", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="dialog-sif-holdings">
        <DialogHeader>
          <DialogTitle>Upload holdings disclosure</DialogTitle>
          <DialogDescription>JSON array of <code>{`{instrumentName, isin?, instrumentType?, weightPct?, notionalPct?, source?}`}</code>.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label className="text-xs">As-of date (YYYY-MM-DD)</Label>
          <Input value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} placeholder="2025-12-31" data-testid="input-holdings-date" />
          <div className="flex items-center gap-2">
            <Checkbox id="holdings-replace" checked={replace} onCheckedChange={(v) => setReplace(v === true)} />
            <Label htmlFor="holdings-replace" className="text-xs">Replace existing rows for this date</Label>
          </div>
          <Label className="text-xs">Rows JSON</Label>
          <Textarea
            value={json}
            onChange={(e) => setJson(e.target.value)}
            rows={10}
            placeholder='[{"instrumentName":"RELIANCE","isin":"INE002A01018","instrumentType":"EQUITY","weightPct":4.2}]'
            className="font-mono text-xs"
            data-testid="textarea-holdings-json"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => mut.mutate()} disabled={!asOfDate || !json || mut.isPending} data-testid="button-submit-holdings">
            {mut.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────── Disclosure event (single row) ─────────
export function SifEventDialog({ open, onOpenChange, sifId }: BaseProps & { sifId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [eventDate, setEventDate] = useState("");
  const [eventType, setEventType] = useState("");
  const [summary, setSummary] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");

  useEffect(() => { if (!open) { setEventDate(""); setEventType(""); setSummary(""); setSourceUrl(""); } }, [open]);

  const mut = useMutation({
    mutationFn: async () => {
      const r = await fetch(`/api/sif/admin/${sifId}/disclosure-event`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventDate, eventType: eventType || undefined, summary, sourceUrl: sourceUrl || undefined }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || "Failed");
      return j;
    },
    onSuccess: () => {
      toast({ title: "Event added" });
      qc.invalidateQueries({ queryKey: [`/api/sif/${sifId}/disclosure-events`] });
      onOpenChange(false);
    },
    onError: (e: any) => toast({ title: "Add failed", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="dialog-sif-event">
        <DialogHeader><DialogTitle>Add disclosure event</DialogTitle></DialogHeader>
        <div className="space-y-2">
          <Label className="text-xs">Event date</Label>
          <Input value={eventDate} onChange={(e) => setEventDate(e.target.value)} placeholder="2025-12-31" data-testid="input-event-date" />
          <Label className="text-xs">Event type (optional)</Label>
          <Input value={eventType} onChange={(e) => setEventType(e.target.value)} placeholder="manager_change | mandate_change | factsheet_update" data-testid="input-event-type" />
          <Label className="text-xs">Summary</Label>
          <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} rows={3} data-testid="textarea-event-summary" />
          <Label className="text-xs">Source URL (optional)</Label>
          <Input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} data-testid="input-event-source" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => mut.mutate()} disabled={!eventDate || !summary || mut.isPending} data-testid="button-submit-event">
            {mut.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────── Manager history (single row) ─────────
export function SifManagerDialog({ open, onOpenChange, sifId }: BaseProps & { sifId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [managerName, setManagerName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [isCurrent, setIsCurrent] = useState(true);

  useEffect(() => { if (!open) { setManagerName(""); setStartDate(""); setEndDate(""); setIsCurrent(true); } }, [open]);

  const mut = useMutation({
    mutationFn: async () => {
      const r = await fetch(`/api/sif/admin/${sifId}/manager-history`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          managerName,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          isCurrent,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || "Failed");
      return j;
    },
    onSuccess: () => {
      toast({ title: "Manager appended" });
      qc.invalidateQueries({ queryKey: [`/api/sif/${sifId}/manager-history`] });
      onOpenChange(false);
    },
    onError: (e: any) => toast({ title: "Append failed", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="dialog-sif-manager">
        <DialogHeader>
          <DialogTitle>Append manager</DialogTitle>
          <DialogDescription>Marking as current will close any existing current manager entry.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label className="text-xs">Manager name</Label>
          <Input value={managerName} onChange={(e) => setManagerName(e.target.value)} data-testid="input-manager-name" />
          <Label className="text-xs">Start date</Label>
          <Input value={startDate} onChange={(e) => setStartDate(e.target.value)} placeholder="2024-01-01" data-testid="input-manager-start" />
          <Label className="text-xs">End date (optional)</Label>
          <Input value={endDate} onChange={(e) => setEndDate(e.target.value)} data-testid="input-manager-end" />
          <div className="flex items-center gap-2">
            <Checkbox id="manager-current" checked={isCurrent} onCheckedChange={(v) => setIsCurrent(v === true)} />
            <Label htmlFor="manager-current" className="text-xs">Mark as current manager</Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => mut.mutate()} disabled={!managerName || mut.isPending} data-testid="button-submit-manager">
            {mut.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}Append
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
