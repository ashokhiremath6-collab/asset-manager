import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { submitWithDiscrepancyReview } from "@/lib/report-discrepancy-submit";
import type { BankCashAccount } from "@/lib/api";
import { compareBankHistory, type BankStatementHistory, type BankHistoryTransaction } from "@shared/bank-statement-history";
import type { BankDatedBalance, buildBankRunningStatement } from "@shared/bank-running-statement";

const amount = (value: string, currency = "INR") => {
  const [whole, fraction = "00"] = value.replace("-", "").split(".");
  const sign = value.startsWith("-") ? "-" : "";
  const symbol = new Intl.NumberFormat("en-IN", { style: "currency", currency }).formatToParts(0).find(p => p.type === "currency")?.value || currency;
  const digits = whole.length > 3 ? `${whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${whole.slice(-3)}` : whole;
  return `${sign}${symbol}${digits}.${fraction.padEnd(2, "0")}`;
};
async function jsonResponse(response: Response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "Could not complete the request");
  return data;
}
type Source = { id: string; accountId: string; fileName: string | null; history: BankStatementHistory | null; hasFile?: boolean; replacementStatementId?: string | null };
type Reviewed = { hash: string; fileName: string; history: BankStatementHistory; candidateAccountId: string | null; duplicate: boolean };

export function BankHistoryImport({ accounts }: { accounts: BankCashAccount[] }) {
  const qc = useQueryClient();
  const { privacyMode } = usePrivacy();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [review, setReview] = useState<Reviewed[]>([]);
  const [choices, setChoices] = useState<Array<{ hash: string; accountId?: string; entityId?: string; legacyHoldingId?: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const { data: entities = [] } = useQuery<Array<{ id: string; name: string }>>({
    queryKey: ["/api/entities"], enabled: open,
    queryFn: async () => jsonResponse(await fetch("/api/entities")),
  });
  const submit = async (stage: "preview" | "confirm") => {
    setBusy(true); setError(""); setSaved("");
    try {
      const body = new FormData();
      files.forEach(file => body.append("files", file));
      if (stage === "confirm") body.append("selections", JSON.stringify(choices));
      const result = stage === "confirm" ? await submitWithDiscrepancyReview(async review => {
        if (review) {
          body.set("discrepancyToken", review.discrepancyToken);
          body.set("acknowledgeDiscrepancies", String(review.acknowledgeDiscrepancies));
        }
        return fetch("/api/bank-cash/history/confirm", { method: "POST", body });
      }) : await jsonResponse(await fetch("/api/bank-cash/history/preview", { method: "POST", body }));
      if (stage === "preview") {
        setReview(result.statements);
        setChoices(result.statements.map((s: Reviewed) => ({ hash: s.hash, accountId: s.candidateAccountId || undefined })));
      } else {
        setSaved(`${result.fileCount ?? files.length} PDF files processed across ${new Set(result.saved.map((s: any) => s.accountId)).size} accounts (${result.saved.length} account sections). Fully covered PDFs are removed after verification; transactions and audit records remain. Repeated uploads and overlapping transactions are not counted twice.`);
        setReview([]); setFiles([]); setChoices([]);
        if (fileInput.current) fileInput.current.value = "";
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["/api/bank-cash"] }),
          qc.invalidateQueries({ queryKey: ["/api/bank-cash/history-register"] }),
          qc.invalidateQueries({ queryKey: ["/api/bank-cash/snapshot"] }),
          qc.invalidateQueries({ queryKey: ["bank-statement-history"] }),
        ]);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save statements. Files remain selected; retrying the same batch is safe."); }
    finally { setBusy(false); }
  };
  return <>
    <Button variant="outline" onClick={() => setOpen(true)}>Import statements & transactions</Button>
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>Import bank history and retain statements</DialogTitle>
          <DialogDescription>Select up to 12 INR Kotak PDFs or ICICI Detailed Statements. Each account is reviewed separately and matched by its full account number. ICICI reports without a printed period cover only the first through last listed transaction dates, not the full financial year. All files save together; older statements do not replace newer dated balances. Redundant PDF copies are permanently removed only after a retained replacement fully covers and reconciles their financial history.</DialogDescription></DialogHeader>
        {saved && <p role="status" className="rounded-md bg-primary/10 p-3">{saved}</p>}
        {error && <p role="alert" className="rounded-md border border-destructive p-3 text-destructive">{error}</p>}
        <Input ref={fileInput} aria-label="Bank statement PDFs" type="file" accept="application/pdf,.pdf" multiple disabled={busy}
          onChange={e => { setFiles(Array.from(e.target.files || [])); setReview([]); setChoices([]); setError(""); setSaved(""); }} />
        <p className="text-xs text-muted-foreground">{files.length} selected · up to 5 MB per PDF, 30 MB per batch. Files stay selected if a request fails.</p>
        {!!files.length && !review.length && <Button disabled={busy} onClick={() => submit("preview")}>{busy ? "Checking statements…" : "Review selected statements"}</Button>}
        {!!review.length && <p className="text-sm font-semibold">{files.length} PDFs · {review.length} account sections. Review every owner before confirming.</p>}
        {review.map((s, i) => <div key={`${s.hash}-${i}`} className="space-y-2 rounded-lg border p-3">
          <p className="break-all text-sm font-semibold">{s.fileName}</p>
          <p className="text-sm">{s.history.accountHolder} · {privacyMode ? `…${s.history.accountNumber.slice(-4)}` : s.history.accountNumber} · {s.history.accountType || "Account type not stated"}</p>
          {s.history.crn && <p className="text-xs text-muted-foreground">CRN: {privacyMode ? "••••••" : s.history.crn}{s.history.branch ? ` · Branch: ${s.history.branch}` : ""}</p>}
          <p className="text-sm">{s.history.startDate} to {s.history.endDate} · {s.history.transactions.length} transactions read from the report</p>
          {!!s.history.reportWarnings?.length && <div className="rounded border border-amber-400 p-3 text-sm">
            <p className="font-semibold">Report differences — review before saving</p>
            {s.history.reportWarnings.map((warning, index) => <p key={index}>{warning}</p>)}
            <p>The printed closing balance above will be saved, without balancing transactions. You can confirm these differences when saving or cancel and choose a corrected report.</p>
          </div>}
          <p className="text-sm">Closing balance: {privacyMode ? "••••••" : amount(s.history.closingBalance, s.history.currency)} {s.duplicate && " · Already recorded"}</p>
          {s.candidateAccountId ? <p className="text-sm text-primary">Matched existing account: {accounts.find(a => a.id === s.candidateAccountId)?.bankName || "saved account"} · Owner: {accounts.find(a => a.id === s.candidateAccountId)?.entityName || "as recorded in the account"}. No duplicate account will be created.</p>
            : <label className="block text-sm">Link to account or choose a new owner
              <select aria-label={`Destination for ${s.fileName}`} className="mt-1 h-10 w-full rounded border bg-background" disabled={busy}
                value={choices[i]?.accountId ? `account:${choices[i].accountId}` : choices[i]?.legacyHoldingId ? `legacy:${choices[i].legacyHoldingId}` : choices[i]?.entityId ? `entity:${choices[i].entityId}` : ""}
                onChange={e => setChoices(current => current.map((c, index) => index !== i
                  && !(e.target.value.startsWith("entity:") && !c.accountId && !c.entityId && !c.legacyHoldingId
                    && review[index].history.accountHolder === s.history.accountHolder) ? c : {
                  hash: c.hash, accountId: e.target.value.startsWith("account:") ? e.target.value.slice(8) : undefined,
                  legacyHoldingId: e.target.value.startsWith("legacy:") ? e.target.value.slice(7) : undefined,
                  entityId: e.target.value.startsWith("entity:") ? e.target.value.slice(7)
                    : e.target.value.startsWith("legacy:")
                      ? accounts.find(account => account.id === e.target.value)?.entityId || undefined
                      : undefined,
                }))}>
                <option value="">Choose explicitly</option>
                {accounts.filter(a => !a.legacy && a.accountNumber?.replace(/[\s-]/g, "") === s.history.accountNumber)
                  .map(a => <option key={a.id} value={`account:${a.id}`}>{a.entityName} — {a.bankName}</option>)}
                {accounts.filter(a => a.legacy && !!a.entityId && /kotak/i.test(a.bankName))
                  .map(a => <option key={a.id} value={a.id}>Link legacy row — {a.entityName} — {a.bankName}</option>)}
                {entities.map(entity => <option key={entity.id} value={`entity:${entity.id}`}>New account — {entity.name}</option>)}
              </select>
            </label>}
        </div>)}
        {!!review.length && <>
          <p className="text-sm text-muted-foreground">Confirm the owners above. Choosing an owner also fills other unassigned sections for the same statement holder. Transactions, dated balances and audit details stay private and are always retained. Each account keeps its necessary PDFs; fully covered PDF copies are removed after verification and linked to their replacement. Partial overlaps and incomplete statements are kept. Negative and zero balances are preserved. Account types not stated in a PDF are not guessed.</p>
          <Button disabled={busy || choices.some(c => !c.accountId && !c.entityId && !c.legacyHoldingId)} onClick={() => submit("confirm")}>
            {busy ? "Saving statements…" : "Confirm and save all statements"}
          </Button>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}

export function BankHistoryDetail({ account }: { account: BankCashAccount }) {
  const qc = useQueryClient();
  const { privacyMode } = usePrivacy();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [asOf, setAsOf] = useState("");
  const [page, setPage] = useState(0);
  const [optimizing, setOptimizing] = useState(false);
  const [storageStatus, setStorageStatus] = useState("");
  const [storageError, setStorageError] = useState("");
  const optimize = async () => {
    setOptimizing(true); setStorageStatus(""); setStorageError("");
    try {
      const result = await jsonResponse(await fetch(`/api/bank-cash/${account.id}/optimize-pdfs`, { method: "POST" }));
      setStorageStatus(result.removed
        ? `${result.removed} redundant PDF copies removed (${(result.bytesFreed / 1024).toFixed(1)} KB). Transactions, balances and audit records are unchanged.`
        : "No fully covered PDF copies to remove. All remaining documents are needed or could not be safely verified.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["bank-statement-history", account.id] }),
        qc.invalidateQueries({ queryKey: ["/api/bank-cash/history-register"] }),
      ]);
    } catch (e) { setStorageError(e instanceof Error ? e.message : "Could not optimize PDF storage."); }
    finally { setOptimizing(false); }
  };
  const { data, error, isLoading } = useQuery<{
    sources: Source[]; transactions: (BankHistoryTransaction & { status?: string })[]; comparison: ReturnType<typeof compareBankHistory>;
    running: ReturnType<typeof buildBankRunningStatement>; asOf: BankDatedBalance; dates: { from: string; to: string; asOf: string };
  }>({
    queryKey: ["bank-statement-history", account.id, from, to, asOf], enabled: !account.legacy,
    queryFn: async () => jsonResponse(await fetch(`/api/bank-cash/${account.id}/history?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&asOf=${encodeURIComponent(asOf)}`)),
  });
  if (account.legacy) return null;
  const shown = (value: string) => privacyMode ? "••••••" : amount(value, account.currency);
  const sourceCard = (source: Source) => <div key={source.id} className="rounded-md border p-3 text-sm">
    <p className="break-all font-medium">{source.fileName || "Earlier balance-only import — original file not retained"}</p>
    {source.history && <p>{source.history.startDate} to {source.history.endDate} · {source.history.transactions.length} source transactions · Opening {shown(source.history.openingBalance)} · Closing {shown(source.history.closingBalance)}</p>}
    {source.hasFile ? <div className="mt-2 flex gap-4">
      <a className="underline" target="_blank" rel="noreferrer" href={`/api/bank-cash/${account.id}/statements/${source.id}`}>View original PDF</a>
      <a className="underline" href={`/api/bank-cash/${account.id}/statements/${source.id}?download=1`}>Download</a>
    </div> : source.history?.pdfRetention && <div className="mt-2 space-y-1 text-muted-foreground">
      <p>Original PDF removed on {source.history.pdfRetention.removedAt.slice(0, 10)} after verified full coverage. Financial history and this audit record are retained.</p>
      {source.replacementStatementId
        ? <a className="underline" target="_blank" rel="noreferrer" href={`/api/bank-cash/${account.id}/statements/${source.replacementStatementId}`}>View retained replacement PDF</a>
        : <p>Replacement PDF unavailable. Please review this account’s source documents.</p>}
    </div>}
  </div>;
  return <section className="space-y-4 border-t pt-4">
    <h3 className="font-semibold">Running bank statement</h3>
    <p className="text-sm text-muted-foreground">A single consolidated account history. Each upload extends this statement; overlapping transactions appear only once.</p>
    {data?.running && <div className="space-y-2 text-sm">
      <p>{data.running.sourceCount} source statements · {data.transactions.length} transactions · Complete through {data.running.completeThrough || "not yet established"}</p>
      {!!data.running.gaps.length && <p>Coverage gaps: {data.running.gaps.map(gap => `${gap.startDate} to ${gap.endDate}`).join("; ")}. Balances within these gaps are unavailable.</p>}
      {!!data.running.sourceCount && <a className="inline-block underline" href={`/api/bank-cash/${account.id}/running-statement.csv`}>Download running statement (CSV)</a>}
    </div>}
    {isLoading && <p>Loading…</p>}{error && <p role="alert">{error.message}</p>}
    {data?.sources.filter(source => source.history?.discrepancyReview).map(source => <details key={source.id} className="rounded border p-2 text-sm">
      <summary>Reviewed report differences · {source.fileName || "Statement"}</summary>
      <p>Confirmed {new Date(source.history!.discrepancyReview!.confirmedAt).toLocaleString()}. Original figures retained; not independently reconciled.</p>
      {source.history!.reportWarnings?.map((issue, index) => <p key={index}>{issue}</p>)}
    </details>)}
    <div className="flex flex-wrap gap-3">
      <label className="text-sm">Balance as of<Input type="date" aria-label="Account balance as of" value={asOf || data?.dates?.asOf || ""} onChange={e => setAsOf(e.target.value)} /></label>
      <label className="text-sm">Bridge from<Input type="date" aria-label="History from" value={from || data?.dates?.from || ""} onChange={e => { setFrom(e.target.value); setPage(0); }} /></label>
      <label className="text-sm">Bridge to<Input type="date" aria-label="History to" value={to || data?.dates?.to || ""} onChange={e => { setTo(e.target.value); setPage(0); }} /></label>
    </div>
    {data?.asOf && <div className="rounded-md border p-3 text-sm" data-testid="bank-account-as-of">
      <p>End-of-day balance on {data.asOf.date}</p>
      {data.asOf.available ? <p className="font-mono font-semibold">{shown(data.asOf.balance)}</p>
        : <p>Unavailable — {data.asOf.reason}</p>}
    </div>}
    {data?.comparison.available ? <div className="grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3 text-sm">
      {([["Opening close", data.comparison.opening], ["Credits", data.comparison.credits], ["Debits", data.comparison.debits],
        ["Closing close", data.comparison.closing], ["Cash change", data.comparison.change]]).map(([label, value]) =>
        <div key={label}><p className="text-muted-foreground">{label}</p><p className="font-mono font-semibold">{shown(value)}</p></div>)}
      <p className="col-span-2 text-xs">Includes transactions after the From date through the To date. Cash movement is not investment profit.</p>
    </div> : data && <p className="text-sm text-amber-700">{data.comparison.reason}</p>}
    {data && <details className="rounded-md border p-3">
      <summary className="cursor-pointer text-sm">Source documents & audit ({data.sources.filter(source => source.hasFile).length} retained PDFs)</summary>
      <div className="mt-3 space-y-2">
      {!data.sources.length && <p className="text-sm">No statements retained yet.</p>}
      {data.sources.filter(source => source.hasFile).map(sourceCard)}
      {!!data.sources.filter(source => !source.hasFile).length && <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm">Earlier statement audit records ({data.sources.filter(source => !source.hasFile).length})</summary>
        <div className="mt-2 max-h-80 space-y-2 overflow-y-auto">{data.sources.filter(source => !source.hasFile).map(sourceCard)}</div>
      </details>}
      {!!data.sources.length && <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm">PDF storage</summary>
        <p className="my-2 text-xs text-muted-foreground">New imports automatically remove redundant PDF copies. To check existing documents, optimize storage below. This permanently removes an original only when another retained PDF covers the full period and agrees on transactions and balances. History and audit details are kept.</p>
        <Button variant="outline" disabled={optimizing} onClick={optimize}>{optimizing ? "Verifying coverage…" : "Optimize PDF storage"}</Button>
        {storageStatus && <p className="mt-2 text-sm" role="status">{storageStatus}</p>}
        {storageError && <p className="mt-2 text-sm text-destructive" role="alert">{storageError}</p>}
      </details>}
      </div>
    </details>}
    {data && data.transactions.length > 0 && <>
      <p className="text-sm font-semibold">All retained transactions ({data.transactions.length}, overlaps counted once)</p>
      <p className="text-xs text-muted-foreground">Narrations are bank evidence, not verified income or transfer classifications. The list includes the full retained history, not just the comparison period.</p>
      <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b text-left">
        {["Date", "Description / reference", "Debit", "Credit", "Running balance"].map(label => <th key={label} className="p-2">{label}</th>)}
      </tr></thead><tbody>{data.transactions.slice(page * 25, (page + 1) * 25).map((row, i) => <tr key={`${page}-${i}`} className="border-b">
        <td className="whitespace-nowrap p-2">{row.date}{row.status === "PROVISIONAL_DAY" && <span className="block text-muted-foreground">Incomplete day</span>}</td><td className="min-w-64 p-2">{row.description}<p className="mt-1 text-muted-foreground">{privacyMode ? "Reference hidden" : row.reference || "No reference recorded"}</p></td>
        {[row.debit, row.credit, row.balance].map((value, j) => <td className="whitespace-nowrap p-2 font-mono" key={j}>{shown(value)}</td>)}
      </tr>)}</tbody></table></div>
      <div className="flex items-center justify-between"><Button variant="outline" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</Button>
        <span className="text-xs">Page {page + 1} of {Math.ceil(data.transactions.length / 25)}</span>
        <Button variant="outline" disabled={(page + 1) * 25 >= data.transactions.length} onClick={() => setPage(p => p + 1)}>Next</Button></div>
    </>}
  </section>;
}