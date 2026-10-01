import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";

const endpoint = "/api/iifl-investments/historical-reports";
type Owner = { id: string; name: string };
type Holding = { name: string; identifier: string | null; category: string; quantity: number | null; holdingCost: number | null; marketValue: number; priceDate?: string | null };
type Transaction = { date: string; type: string; amount: number; holdingName: string | null };
type CashFlow = { date: string; amount: number; ledgerName: string; narration: string | null };
type Report = {
  reportDate: string; periodFrom: string | null; periodTo: string | null;
  holdings: Holding[]; transactions: Transaction[]; cashFlows: CashFlow[];
  cashFlowCoverage?: "not_provided" | "printed_no_data" | "rows_present";
  portfolioTotal: number | null; warnings: string[];
};
type SavedReport = {
  id: string; reportDate: string; periodFrom: string | null; periodTo: string | null;
  entityId: string; fileName: string; report: Report; createdAt: string;
};

async function json<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || "Could not process statement");
  return body as T;
}
const amount = (value: number | null | undefined) =>
  value == null ? "—" : `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function ReportDetails({ report }: { report: Report }) {
  const hasPriceDates = report.holdings.some((holding) => holding.priceDate);
  return (
    <div className="space-y-4 text-sm">
      <div className="rounded-md border p-3">
        <p><strong>Value as of:</strong> {report.reportDate}</p>
        <p><strong>Transaction period:</strong> {report.periodFrom || "—"} to {report.periodTo || "—"}</p>
        <p><strong>Reported portfolio total:</strong> {amount(report.portfolioTotal)} (may include cash and other categories)</p>
      </div>
      <section>
        <h3 className="font-semibold mb-2">Dated holdings ({report.holdings.length})</h3>
        <div className="overflow-x-auto border rounded-md">
          <table className="min-w-full text-xs">
            <thead><tr className="bg-muted text-left">
              <th className="p-2">Position</th><th className="p-2">Category</th><th className="p-2 text-right">Quantity</th>
              <th className="p-2 text-right">Cost</th><th className="p-2 text-right">Value</th>
              {hasPriceDates && <th className="p-2">Price as on</th>}
            </tr></thead>
            <tbody>{report.holdings.map((row, i) => {
              const displayIdentifier = row.category === "BANK" && row.identifier && /^\d{8,24}$/.test(row.identifier)
                ? `••••${row.identifier.slice(-4)}`
                : row.identifier;
              return (
                <tr key={i} className="border-t">
                  <td className="p-2 min-w-48">{row.name}{displayIdentifier && <span className="block text-muted-foreground">{displayIdentifier}</span>}</td>
                  <td className="p-2">{row.category}</td>
                  <td className="p-2 text-right">{row.quantity?.toLocaleString("en-IN") ?? "—"}</td>
                  <td className="p-2 text-right">{amount(row.holdingCost)}</td>
                  <td className="p-2 text-right">{amount(row.marketValue)}</td>
                  {hasPriceDates && <td className="p-2">{row.priceDate || "—"}</td>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </section>
      <details>
        <summary className="cursor-pointer font-semibold">Printed transactions ({report.transactions.length})</summary>
        <p className="text-muted-foreground my-2">Opening balances are prior holdings, not fresh investments. Signed values are retained as printed.</p>
        <div className="overflow-x-auto border rounded-md"><table className="min-w-full text-xs">
          <thead><tr className="bg-muted text-left"><th className="p-2">Date</th><th className="p-2">Position</th><th className="p-2">Type</th><th className="p-2 text-right">Reported value</th></tr></thead>
          <tbody>{report.transactions.map((row, i) => <tr key={i} className="border-t">
            <td className="p-2">{row.date}</td><td className="p-2">{row.holdingName || "—"}</td>
            <td className="p-2">{row.type}</td><td className="p-2 text-right">{amount(row.amount)}</td>
          </tr>)}</tbody>
        </table></div>
      </details>
      {report.cashFlowCoverage === "not_provided" ? (
        <section className="rounded-md border p-3">
          <h3 className="font-semibold">Cash-flow section not provided</h3>
          <p className="text-muted-foreground mt-1">Its absence does not establish zero flows or complete cash-flow coverage.</p>
        </section>
      ) : (
        <details>
          <summary className="cursor-pointer font-semibold">
            {report.cashFlowCoverage === "printed_no_data"
              ? "Cash-flow section printed a no-data notice"
              : `Printed cash-flow lines (${report.cashFlows.length})`}
          </summary>
          {report.cashFlowCoverage === "printed_no_data" && (
            <p className="text-muted-foreground my-2">The report printed a no-data notice; this does not establish complete cash-flow coverage.</p>
          )}
          <p className="text-muted-foreground my-2">These may overlap with transactions or tax deductions; they are not automatically counted again.</p>
          <div className="overflow-x-auto border rounded-md"><table className="min-w-full text-xs">
            <thead><tr className="bg-muted text-left"><th className="p-2">Date</th><th className="p-2">Ledger</th><th className="p-2">Narration</th><th className="p-2 text-right">Reported amount</th></tr></thead>
            <tbody>{report.cashFlows.map((row, i) => <tr key={i} className="border-t">
              <td className="p-2">{row.date}</td><td className="p-2">{row.ledgerName}</td>
              <td className="p-2">{row.narration || "—"}</td><td className="p-2 text-right">{amount(row.amount)}</td>
            </tr>)}</tbody>
          </table></div>
        </details>
      )}
      {report.warnings.length > 0 && <div className="rounded-md border border-amber-500/40 p-3">
        <strong>Review limits</strong>
        <ul className="list-disc pl-5 mt-1">{report.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>
      </div>}
    </div>
  );
}

export function IiflHistoricalReportReader({ open, onOpenChange, matchesOwner }: {
  open: boolean; onOpenChange: (open: boolean) => void; matchesOwner: (name: string) => boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState<{ report: Report; fingerprint: string } | null>(null);
  const [ownerId, setOwnerId] = useState("");
  const [busy, setBusy] = useState<"preview" | "save" | null>(null);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [passwordRetry, setPasswordRetry] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const file = files[index];
  const ownersQuery = useQuery<Owner[]>({
    queryKey: ["/api/entities"],
    queryFn: () => fetch("/api/entities").then(json<Owner[]>),
    enabled: open,
  });
  const reportsQuery = useQuery<SavedReport[]>({
    queryKey: [endpoint],
    queryFn: () => fetch(endpoint).then(json<SavedReport[]>),
    enabled: open,
  });
  const owners = (ownersQuery.data || []).filter((owner) => matchesOwner(owner.name));
  const names = new Map((ownersQuery.data || []).map((owner) => [owner.id, owner.name]));
  const reports = (reportsQuery.data || []).filter((row) => matchesOwner(names.get(row.entityId) || ""));

  useEffect(() => {
    if (!open || !file) return;
    const controller = new AbortController();
    setPreview(null);
    setError("");
    setNeedsPassword(false);
    setBusy("preview");
    const body = new FormData();
    body.append("file", file);
    if (passwordRetry && password) body.append("password", password);
    fetch(`${endpoint}/preview`, { method: "POST", body, signal: controller.signal })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) {
          const requestError = new Error(result.message || "Could not process statement") as Error & { code?: string };
          requestError.code = result.code;
          throw requestError;
        }
        return result as { report: Report; fingerprint: string };
      })
      .then((result) => {
        setPreview(result);
        setError("");
        setNeedsPassword(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err.message || "Could not read this PDF");
        if (err.code === "PASSWORD_REQUIRED") setNeedsPassword(true);
      })
      .finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, [file, open, previewAttempt]);

  const reset = () => {
    setFiles([]);
    setIndex(0);
    setPreview(null);
    setOwnerId("");
    setBusy(null);
    setError("");
    setPassword("");
    setNeedsPassword(false);
    setPasswordRetry(false);
    setPreviewAttempt(0);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) reset();
    onOpenChange(nextOpen);
  };

  const advance = () => {
    setOwnerId("");
    setError("");
    setPassword("");
    setNeedsPassword(false);
    setPasswordRetry(false);
    if (index + 1 < files.length) setIndex(index + 1);
    else {
      setFiles([]);
      setIndex(0);
      setPreview(null);
    }
  };

  const save = async () => {
    if (!file || !preview || !ownerId || busy) return;
    setBusy("save");
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("fingerprint", preview.fingerprint);
      body.append("entityId", ownerId);
      if (password) body.append("password", password);
      await json<{ id: string }>(await fetch(endpoint, { method: "POST", body }));
      await queryClient.invalidateQueries({ queryKey: [endpoint] });
      toast({ title: "Historical statement saved", description: `${preview.report.reportDate} was archived without changing current holdings.` });
      advance();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the statement");
    } finally {
      setBusy(null);
    }
  };

  return <Dialog open={open} onOpenChange={handleOpenChange}>
    <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto" data-testid="dialog-iifl-historical-reader">
      <DialogHeader>
        <DialogTitle>Read historical IIFL statements</DialogTitle>
        <DialogDescription>
          Upload 360 ONE Portfolio Analysis Report PDFs from prior years. Review each report before archiving it.
          This reader does not create current holdings, assume missing positions are sold, or add transactions to XIRR.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <label className="block rounded-md border border-dashed p-4 cursor-pointer hover:bg-muted/30">
          <span className="flex items-center gap-2 font-medium"><Upload className="size-4" /> Select historical report PDFs</span>
          <span className="block text-xs text-muted-foreground mt-1">Choose up to three PDFs at once (10 MB per file). Each is reviewed separately.</span>
          <input aria-label="Select historical IIFL report PDFs" data-testid="input-iifl-historical-pdfs"
            type="file" accept=".pdf,application/pdf" multiple disabled={busy === "save"} className="mt-2 block w-full text-sm"
            onChange={(event) => {
              const chosen = Array.from(event.target.files || []);
              event.target.value = "";
              setFiles([]);
              setIndex(0);
              setPreview(null);
              setOwnerId("");
              setBusy(null);
              setPassword("");
              setNeedsPassword(false);
              setPasswordRetry(false);
              setError("");
              if (chosen.length > 3) {
                setError("Select no more than three PDFs at a time.");
                return;
              }
              setFiles(chosen);
            }} />
        </label>
        {file && <p className="font-medium text-sm">Reviewing {index + 1} of {files.length}: {file.name}</p>}
        {busy === "preview" && <p className="flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" /> Reading PDF…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {needsPassword && file && !preview && (
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-sm text-muted-foreground">
              We tried the saved tenant PANs first. Enter the PDF password to retry this same file.
            </p>
            <label htmlFor="iifl-historical-password" className="text-sm font-medium">PAN/PDF password</label>
            <input
              id="iifl-historical-password"
              type="password"
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="block w-full max-w-sm border rounded px-3 py-2 text-sm bg-background"
              data-testid="input-iifl-historical-password"
            />
            <Button
              onClick={() => { setPasswordRetry(true); setPreviewAttempt((attempt) => attempt + 1); }}
              disabled={!password || !!busy}
              data-testid="button-retry-iifl-historical-password"
            >
              Retry same file
            </Button>
          </div>
        )}
        {error && file && !preview && !busy && !needsPassword && <Button variant="outline" onClick={advance}>Skip this PDF</Button>}
        {preview && <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">Account holder for this report</label>
            <Select value={ownerId} onValueChange={setOwnerId} disabled={busy === "save"}>
              <SelectTrigger data-testid="select-iifl-historical-owner"><SelectValue placeholder="Choose the account holder" /></SelectTrigger>
              <SelectContent>{owners.map((owner) => <SelectItem key={owner.id} value={owner.id}>{owner.name}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Choose the person named in the PDF, not the person uploading it. No account holder is selected automatically.</p>
          </div>
          <ReportDetails report={preview.report} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={save} disabled={!ownerId || !!busy} data-testid="button-save-iifl-historical-report">
              {busy === "save" && <Loader2 className="mr-2 size-4 animate-spin" />}
              Save reviewed report
            </Button>
            <Button variant="outline" disabled={!!busy} onClick={advance}>Skip this PDF</Button>
          </div>
        </div>}
        {(ownersQuery.isError || reportsQuery.isError) && <p role="alert" className="text-sm text-destructive">
          Could not load account holders or saved reports. Close and reopen to retry.
        </p>}
        <section className="border-t pt-4 space-y-2">
          <h3 className="font-semibold">Saved historical reports ({reports.length})</h3>
          {reports.map((saved) => <details key={saved.id} className="border rounded-md p-3">
            <summary className="cursor-pointer flex flex-wrap items-center gap-2">
              <FileText className="size-4" />
              <span className="font-medium">{saved.reportDate}</span>
              <span className="text-sm text-muted-foreground">{names.get(saved.entityId) || "Unknown owner"} · {saved.fileName}</span>
            </summary>
            <div className="mt-3 space-y-3">
              <a className="text-sm text-primary underline" href={`${endpoint}/${saved.id}/pdf`} target="_blank" rel="noopener noreferrer">Open original PDF</a>
              <ReportDetails report={saved.report} />
            </div>
          </details>)}
          {!reportsQuery.isLoading && !reports.length && <p className="text-sm text-muted-foreground">No historical reports saved in this view.</p>}
        </section>
      </div>
    </DialogContent>
  </Dialog>;
}