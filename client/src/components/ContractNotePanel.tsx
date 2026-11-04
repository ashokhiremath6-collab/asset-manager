import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { trackEvent } from "@/lib/analytics";
import { api } from "@/lib/api";
import { uploadContractNotePreview } from "@/lib/contract-note-upload";
import { AlertTriangle, Loader2, Upload } from "lucide-react";
import { findUniqueContractNoteEntityName } from "@shared/contract-note-entity";
import type { ImportAlias } from "@shared/import-name-matching";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { ContractNoteHoldingsReview } from "./ContractNoteHoldingsReview";
import { ContractNoteAssetSummary } from "./ContractNoteAssetSummary";
import { ContractNoteReconciliationPreview } from "./ContractNoteReconciliationPreview";
import { ContractNoteManualEntry } from "./ContractNoteManualEntry";

/**
 * Shared contract-note import panel: upload a broker contract note,
 * review the extracted trades, and confirm — trades are added to the trade
 * history ledger first, followed by a separate reviewed holding application.
 * Includes recent imports and retained audit history.
 */

function fmtINR(val: number | null | undefined) {
  if (val == null) return "—";
  return `₹${val.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}
function fmtUnit(val: number | null | undefined) {
  if (val == null) return "—";
  return `₹${val.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}
function fmtQty(val: number | null | undefined) {
  if (val == null) return "—";
  return val.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

type ContractNoteTrade = {
  name: string;
  symbol: string | null;
  originalName?: string | null;
  isin?: string | null;
  exchange?: string | null;
  series?: string | null;
  tradeId?: string | null;
  orderId?: string | null;
  originalEntityName?: string | null;
  action: "BUY" | "SELL";
  quantity: number;
  price: number;
  netAmount: number;
  charges?: number | null;
  rawSourceText?: string | null;
  sourceRows?: string[];
  rawIdentifiers?: Record<string, unknown> | null;
  confidence?: number | null;
  needsReview?: boolean;
  reviewReasons?: string[];
  summaryVerified?: boolean;
  identitySource?: "DETAIL" | "EQUITY_SEGMENT_SUMMARY";
  rowId: string;
};

type ContractNoteParse = {
  broker: string | null;
  noteNumber: string | null;
  tradeDate: string | null;
  clientName: string | null;
  trades: ContractNoteTrade[];
  equitySummary?: Array<{
    name: string;
    buyQuantity: number | null;
    sellQuantity: number | null;
  }>;
  summaryReconciliationComplete?: boolean | null;
  summaryReconciliationIssues?: string[];
  warnings: string[];
  alreadyImported: boolean;
  fileHash?: string | null;
  parserVersion?: string | null;
  sourceFormat?: "pdf" | "html" | "csv" | "xls" | "xlsx" | "unknown" | null;
  documentType?: string | null;
  documentConfidence?: number | null;
  sourceMetadata?: Record<string, unknown> | null;
  parseSessionId: string;
};

type ContractNoteReconciliationItem = {
  rowId: string;
  status: "MATCHED_EXISTING" | "RECORDED_NEW" | "CONFLICT" | "UNAVAILABLE";
  matchedTransactionIds: string[];
  reason: string;
  manualQuantity: number;
  importQuantity: number;
  manualAmount: number;
  importAmount: number;
};

type ContractNoteReconciliationPreview = {
  items: ContractNoteReconciliationItem[];
  summary: Record<string, number>;
};

type HoldingLinkRequest = {
  security: {
    name: string;
    isin: string | null;
    exchange: string | null;
    symbol: string | null;
    series: string | null;
  };
  rowIds: string[];
  sellQuantity: number;
  candidates: Array<{
    holdingId: string;
    name: string;
    quantity: number;
    entityName: string | null;
  }>;
};

type RecentContractNote = {
  id: string;
  broker: string | null;
  noteNumber: string;
  tradeDate: string;
  bucket: string;
  entityName: string | null;
  entryMode: "APPLIED" | "HISTORY_ONLY";
  tradesCount: number;
  createdAt: string;
  reversed?: boolean;
  holdingApplicationStatus?: string;
  hasOriginalDocument?: boolean;
};

type EntityAlias = ImportAlias & {
  id: string;
  source?: "directory" | "reviewed_contract_note";
  readOnly?: boolean;
};

export type ContractNoteBucket = "PROMOTER" | "IIFL" | "STF";

/** Where the note's trades land: an equity-line bucket or a snapshot-based direct-equity portfolio. */
export type ContractNoteTarget =
  | { bucket: ContractNoteBucket }
  | { portfolioId: string };

// Recent contract-note imports for this target. Reversal appends compensating
// ledger entries; it never removes the original audit trail.
export function RecentContractNotes({ target, invalidateKeys = [] }: { target: ContractNoteTarget; invalidateKeys?: string[] }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const recentKey = "bucket" in target
    ? `/api/contract-notes/recent?bucket=${target.bucket}`
    : `/api/contract-notes/recent?portfolioId=${target.portfolioId}`;
  const { data: recent = [] } = useQuery<RecentContractNote[]>({
    queryKey: [recentKey],
    queryFn: () => fetch(recentKey, { credentials: "include" }).then((r) => r.json()),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [reconciliationReviewId, setReconciliationReviewId] = useState<string | null>(null);

  const undoMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/contract-notes/${id}/undo`, { method: "POST", credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Reversal failed");
      return data;
    },
    onSuccess: (data) => {
      trackEvent("contract_note_reversal_succeeded", {
        reversed_count: Number(data.reversed) || 0,
        entry_mode: data.entryMode === "HISTORY_ONLY" ? "history_only" : "current_holdings",
      });
      toast({
        title: "Reversal recorded",
        description: data.entryMode === "HISTORY_ONLY"
          ? `Added ${data.reversed} compensating historical trade${data.reversed === 1 ? "" : "s"}. Current holdings were not changed.`
          : `Added ${data.reversed} compensating trade${data.reversed === 1 ? "" : "s"} and restored current holdings.`,
      });
      queryClient.invalidateQueries({ queryKey: [recentKey] });
      for (const k of invalidateKeys) queryClient.invalidateQueries({ queryKey: [k] });
      queryClient.invalidateQueries({ queryKey: ["/api/trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
    },
    onError: (err: any) => {
      toast({ title: "Cannot reverse", description: err.message, variant: "destructive" });
    },
    onSettled: () => setUndoingId(null),
  });

  if (recent.length === 0) return null;
  return (
    <div className="space-y-2" data-testid="section-recent-contract-notes">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Recent imports</p>
      <div className="border rounded-md divide-y max-h-48 overflow-auto">
        {recent.map((n) => (
          <div key={n.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs" data-testid={`row-recent-note-${n.id}`}>
            <div className="min-w-0">
              <div className="font-medium truncate">
                Note {n.noteNumber} · {formatAssetDate(n.tradeDate)}
                {n.broker && <span className="text-muted-foreground font-normal"> — {n.broker}</span>}
              </div>
              <div className="text-muted-foreground">
                {n.tradesCount} trade{n.tradesCount === 1 ? "" : "s"}
                {n.entityName ? ` · ${n.entityName}` : ""}
                {n.entryMode === "APPLIED" || n.holdingApplicationStatus === "APPLIED" ? " · Holdings applied" : " · Holdings not yet applied"}
                {n.reversed ? " · Reversed" : ""}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
            {n.hasOriginalDocument && <Button size="sm" variant="outline" asChild><a href={`/api/contract-notes/${encodeURIComponent(n.id)}/source-document`}>Original document</a></Button>}
            {!n.reversed && n.entryMode === "HISTORY_ONLY" && <Button size="sm" variant="outline" onClick={() => setReviewId(n.id)}>{n.holdingApplicationStatus === "APPLIED" ? "View application" : "Review holding changes"}</Button>}
            {!n.reversed && n.entryMode === "HISTORY_ONLY" && <Button size="sm" variant="outline" onClick={() => setReconciliationReviewId(reconciliationReviewId === n.id ? null : n.id)}>Reconciliation preview</Button>}
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 h-7 text-xs"
              disabled={undoMutation.isPending || n.reversed || n.holdingApplicationStatus === "APPLIED"}
              onClick={() => {
                if (confirm(`Reverse contract note ${n.noteNumber} (${formatAssetDate(n.tradeDate)})? This adds compensating entries and preserves the original ${n.tradesCount} ledger entr${n.tradesCount === 1 ? "y" : "ies"} for audit.`)) {
                  setUndoingId(n.id);
                  undoMutation.mutate(n.id);
                }
              }}
              data-testid={`button-undo-note-${n.id}`}
            >
              {undoMutation.isPending && undoingId === n.id ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
              {n.reversed ? "Reversed" : "Reverse"}
            </Button>
            </div>
          </div>
        ))}
      </div>
      {reviewId && <ContractNoteHoldingsReview noteId={reviewId} onClose={() => setReviewId(null)} />}
      {reconciliationReviewId && <ContractNoteReconciliationPreview key={reconciliationReviewId} noteId={reconciliationReviewId} />}
    </div>
  );
}

export function ContractNotePanel({ target, invalidateKeys = [], onDone, initialFile }: {
  target: ContractNoteTarget;
  invalidateKeys?: string[];
  onDone: () => void;
  initialFile?: File | null;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [password, setPassword] = useState("");
  const entryMode = "HISTORY_ONLY" as const;
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [manualEntry, setManualEntry] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importedNoteId, setImportedNoteId] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ContractNoteParse | null>(null);
  const [selected, setSelected] = useState<boolean[]>([]);
  const [noteNumber, setNoteNumber] = useState("");
  const [tradeDate, setTradeDate] = useState("");
  const [entityName, setEntityName] = useState("");
  const [holdingLinkRequest, setHoldingLinkRequest] = useState<HoldingLinkRequest | null>(null);
  const [holdingLinks, setHoldingLinks] = useState<Record<string, string>>({});
  const entitySelectionTouched = useRef(false);
  const lastInitialFile = useRef<File | null>(null);
  const latestFile = useRef<File | null>(null);
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => { const r = await fetch("/api/entities", { credentials: "include" }); return r.json(); },
  });
  const { data: entityAliases = [], isSuccess: aliasesReady, isFetching: aliasesFetching, error: aliasesError } = useQuery<EntityAlias[]>({
    queryKey: ["entity-aliases"],
    queryFn: api.getEntityAliases,
    retry: false,
  });
  const importAliases = useMemo<ImportAlias[]>(
    () => entityAliases.map(({ entityId, alias }) => ({ entityId, alias })),
    [entityAliases],
  );
  const reconciliationDate = assetDateToIso(tradeDate);
  const { data: reconciliationPreview, isFetching: reconciliationLoading, error: reconciliationError, refetch: retryReconciliation } = useQuery<ContractNoteReconciliationPreview>({
    queryKey: [
      "contract-note-reconciliation-preview",
      parsed?.parseSessionId,
      reconciliationDate,
      entityName,
      "bucket" in target ? target.bucket : target.portfolioId,
    ],
    enabled: !!parsed?.parseSessionId && !!reconciliationDate && (!parsed?.clientName?.trim() || !!entityName),
    queryFn: async ({ signal }) => {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) controller.abort();
      const timeout = window.setTimeout(cancel, 30_000);
      try {
      const res = await fetch("/api/contract-notes/reconcile-preview", {
        method: "POST",
        signal: controller.signal,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parseSessionId: parsed!.parseSessionId,
          tradeDate: reconciliationDate,
          ...("bucket" in target ? { bucket: target.bucket } : { portfolioId: target.portfolioId }),
          entityName: entityName || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not reconcile this preview");
      return data;
      } catch (error) {
        if (controller.signal.aborted && !signal.aborted) {
          throw new Error("Reconciliation timed out. Retry the check; no trades have been imported.");
        }
        throw error;
      } finally {
        window.clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
      }
    },
    retry: false,
  });
  const reconciliationByRowId = new Map(
    (reconciliationPreview?.items || []).map((item) => [item.rowId, item]),
  );

  const parseFile = async (
    file: File,
    selectedEntryMode: "HISTORY_ONLY" = entryMode,
    manualReview?: unknown,
  ) => {
    latestFile.current = file;
    setFileName(file.name);
    setParsing(true);
    setParseError(null);
    setParsed(null);
    setEntityName("");
    setHoldingLinkRequest(null);
    setHoldingLinks({});
    entitySelectionTouched.current = false;
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (manualReview) fd.append("manualReview", JSON.stringify(manualReview));
      else if (password) fd.append("password", password);
      fd.append("entryMode", selectedEntryMode);
      if ("bucket" in target) fd.append("bucket", target.bucket);
      else fd.append("portfolioId", target.portfolioId);
      const isHtml = /\.html?$/i.test(file.name) || /html/i.test(file.type);
      const p = await uploadContractNotePreview<ContractNoteParse>(fd, isHtml ? 45_000 : 120_000);
      if (p.trades.length === 0) {
        toast({ title: "No trades found", description: "Couldn't detect any supported trades in that file.", variant: "destructive" });
      }
      setParsed(p);
      setManualEntry(false);
      const acceptedDocumentType = p.documentType === "CONTRACT_NOTE" ||
        p.documentType === "STATEMENT_OF_TRADES";
      setSelected(p.trades.map((trade) =>
        !trade.needsReview &&
        acceptedDocumentType &&
        p.documentConfidence != null &&
        p.documentConfidence >= 0.8
      ));
      setNoteNumber(p.noteNumber || "");
      setTradeDate(p.tradeDate || "");
      trackEvent("contract_note_parse_succeeded", {
        extracted_count: p.trades.length,
        needs_review: p.trades.some((trade) => !!trade.needsReview),
        accepted_document_type: acceptedDocumentType,
        confidence_band: p.documentConfidence == null
          ? "unknown"
          : p.documentConfidence >= 0.8
            ? "high"
            : p.documentConfidence >= 0.5
              ? "medium"
              : "low",
      });
    } catch (err: any) {
      const message = err instanceof Error ? err.message : "Could not read the contract note. Retry the file.";
      setParseError(message);
      toast({ title: manualReview ? "Check entered details" : "Automatic reading could not finish", description: manualReview ? message : `${message} You can enter the trades from the original document instead.`, variant: "destructive" });
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setManualEntry(false);
    const file = e.target.files?.[0];
    if (file) await parseFile(file);
  };

  useEffect(() => {
    if (!initialFile || lastInitialFile.current === initialFile) return;
    lastInitialFile.current = initialFile;
    void parseFile(initialFile);
    // parseFile intentionally runs only for a newly supplied File object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  useEffect(() => {
    if (!parsed?.clientName || entityName || entitySelectionTouched.current || !aliasesReady || aliasesFetching || aliasesError) return;
    const matchedEntityName = findUniqueContractNoteEntityName(parsed.clientName, entities, importAliases);
    if (matchedEntityName) setEntityName(matchedEntityName);
  }, [entities, entityName, importAliases, parsed?.clientName, aliasesReady, aliasesFetching, aliasesError]);

  const chosen = parsed ? parsed.trades.filter((_, i) => selected[i]) : [];
  const chosenRowIds = new Set(chosen.map((trade) => trade.rowId));
  const unresolvedHoldingLinkRows = holdingLinkRequest
    ? holdingLinkRequest.rowIds.filter((rowId) => chosenRowIds.has(rowId) && !holdingLinks[rowId])
    : [];
  const extractedCandidateRows = parsed && typeof parsed.sourceMetadata?.extractedCandidateRows === "number"
    ? parsed.sourceMetadata.extractedCandidateRows
    : parsed?.trades.length ?? 0;

  const handleImport = async () => {
    if (!parsed || chosen.length === 0) return;
    if (parsed.clientName?.trim() && !entityName) {
      toast({
        title: "Select the reviewed investor",
        description: "This note names a client. Choose the existing workspace owner before checking reconciliation or recording trades.",
        variant: "destructive",
      });
      return;
    }
    const canonicalTradeDate = assetDateToIso(tradeDate);
    if (!noteNumber.trim() || !canonicalTradeDate) {
      toast({ title: "Missing details", description: "Please fill the note number and trade date (DD-MM-YY).", variant: "destructive" });
      return;
    }
    setImporting(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 45_000);
    try {
      const res = await fetch("/api/contract-notes/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          parseSessionId: parsed.parseSessionId,
          noteNumber: noteNumber.trim(),
          tradeDate: canonicalTradeDate,
          ...("bucket" in target ? { bucket: target.bucket } : { portfolioId: target.portfolioId }),
          entityName: entityName || null,
          selectedRowIds: chosen.map((trade) => trade.rowId),
          reviewedRowIds: chosen
            .filter((trade) =>
              !!trade.needsReview ||
              !["CONTRACT_NOTE", "STATEMENT_OF_TRADES"].includes(parsed.documentType || "") ||
              parsed.documentConfidence == null ||
              parsed.documentConfidence < 0.8)
            .map((trade) => trade.rowId),
          holdingLinks: Object.entries(holdingLinks)
            .filter(([rowId]) => chosenRowIds.has(rowId))
            .map(([rowId, holdingId]) => ({ rowId, holdingId })),
        }),
      });
      const data = await res.json();
      if (!res.ok && data.code === "HOLDING_LINK_REQUIRED" && data.linkRequest) {
        setHoldingLinkRequest(data.linkRequest);
        setHoldingLinks({});
        toast({
          title: "Link the existing holding",
          description: data.message,
        });
        return;
      }
      if (!res.ok && data.code === "HOLDING_LINK_STALE") {
        setHoldingLinkRequest(null);
        setHoldingLinks({});
      }
      if (!res.ok) throw new Error(data.message || "Import failed");
      // Recording is already committed even if the subsequent holding review
      // is closed. Keep the saved note visible so it can be resumed, not reimported.
      void queryClient.invalidateQueries({ predicate: query => {
        const key = String(query.queryKey[0]);
        return key.startsWith("/api/contract-notes/recent") ||
          ["/api/trade-transactions", "trade-transactions", "gains-summary", "direct-equity-complete-history"].includes(key);
      } });
      void queryClient.invalidateQueries({ queryKey: ["entity-aliases"] });
      void queryClient.invalidateQueries({ queryKey: ["import-owner-diagnostics"] });
      trackEvent("contract_note_import_succeeded", {
        imported_count: Number(data.imported) || 0,
        duplicate_count: Number(data.duplicatesSkipped) || 0,
        matched_existing_count: Number(data.reconciliationSummary?.MATCHED_EXISTING) || 0,
        conflict_count: Number(data.reconciliationSummary?.CONFLICT) || 0,
        entry_mode: data.entryMode === "HISTORY_ONLY" ? "history_only" : "current_holdings",
      });
      toast({
        title: `Step 1 complete: ${data.imported} trade${data.imported === 1 ? "" : "s"} recorded`,
        description: [
          data.duplicatesSkipped
            ? `${data.duplicatesSkipped} duplicate fill${data.duplicatesSkipped === 1 ? " was" : "s were"} skipped.`
            : null,
          data.reconciliationSummary?.MATCHED_EXISTING
            ? `${data.reconciliationSummary.MATCHED_EXISTING} trade${data.reconciliationSummary.MATCHED_EXISTING === 1 ? "" : "s"} linked to existing manual history without adding another cash flow.`
            : null,
          data.reconciliationSummary?.CONFLICT
            ? `${data.reconciliationSummary.CONFLICT} conflict${data.reconciliationSummary.CONFLICT === 1 ? "" : "s"} retained as evidence; manual history remains authoritative.`
            : null,
          "Holdings have not been updated. Complete Step 2 to review and apply the holding changes.",
        ].filter(Boolean).join(" "),
      });
      if (data.noteId) setImportedNoteId(data.noteId);
      else onDone();
    } catch (err: any) {
      const timedOut = err?.name === "AbortError";
      toast({
        title: timedOut ? "Import is taking too long" : "Import failed",
        description: timedOut
          ? "The server did not respond within 45 seconds. Refresh Recent Imports before trying again, because the original request may still finish."
          : err.message,
        variant: "destructive",
      });
    } finally {
      window.clearTimeout(timeoutId);
      setImporting(false);
    }
  };

  if (importedNoteId) return <ContractNoteHoldingsReview noteId={importedNoteId} onClose={onDone} />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <Label>Contract note file</Label>
          <input ref={fileRef} type="file" accept=".pdf,.htm,.html,.csv,.xls,.xlsx" onChange={handleFile} className="hidden" data-testid="input-contract-note-file" />
          <Button variant="outline" className="w-full justify-start" onClick={() => fileRef.current?.click()} disabled={parsing} data-testid="button-choose-contract-note">
            {parsing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Upload className="h-4 w-4 mr-2" />}
            {parsing ? `Reading ${fileName}…` : fileName || "Choose PDF, HTML, CSV or Excel"}
          </Button>
          {parseError && (
            <div role="alert" className="text-sm text-destructive space-y-2" data-testid="contract-note-parse-error">
              <p>{parseError}</p>
              <Button type="button" variant="outline" size="sm" disabled={parsing}
                data-testid="button-retry-contract-note"
                onClick={() => { if (latestFile.current) void parseFile(latestFile.current); }}>
                Retry same file
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            PDF, HTML (.htm/.html), CSV, XLS or XLSX. Legacy Kotak HTML notes are supported, with extracted fills checked against the note’s printed totals.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label>PDF password (if protected)</Label>
          <Input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Usually your PAN" data-testid="input-contract-note-password" />
        </div>
        <div className="space-y-1.5">
          <Label>Import protection</Label>
          <div className="flex h-10 items-center rounded-md border bg-muted/40 px-3 text-sm" data-testid="text-contract-note-history-only">
            Record history, then review holdings
          </div>
        </div>
      </div>
      {latestFile.current && !parsing && !manualEntry && !parsed?.alreadyImported && <Button variant="outline" onClick={() => setManualEntry(true)}>Enter or correct trades from original document</Button>}
      {manualEntry && latestFile.current && <ContractNoteManualEntry fileName={fileName} entities={entities} busy={parsing}
        initial={parsed || undefined}
        onCancel={() => setManualEntry(false)}
        onReview={details => { if (latestFile.current) void parseFile(latestFile.current, entryMode, details); }} />}
      <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        First record the audited BUY/SELL trades, then review and explicitly apply their changes to current holdings. Already imported a note? Use Review holding changes under Recent imports below.
      </div>

      {!manualEntry && parsed && parsed.trades.length > 0 && (
        <div className="space-y-3">
          {parsed.alreadyImported && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400" data-testid="text-already-imported">
              This contract note looks like it was already imported — confirming again will be blocked to prevent double-counting.
            </div>
          )}
          {(parsed.documentConfidence == null || parsed.documentConfidence < 0.8) && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              Document type is uncertain
              {parsed.documentConfidence != null ? ` (${Math.round(parsed.documentConfidence * 100)}% confidence)` : ""}.
              {" "}No rows were selected automatically.
            </div>
          )}
          {parsed.summaryReconciliationComplete === false && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              Equity Segment Summary and detailed fills do not fully reconcile. No rows were selected automatically;
              review the warnings and affected rows before importing.
            </div>
          )}
          {reconciliationLoading && (
            <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              Checking the selected trades against existing manual history…
            </div>
          )}
          {!!reconciliationError && !reconciliationLoading && (
            <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs" data-testid="text-contract-note-reconciliation-error">
              <p>{reconciliationError instanceof Error ? reconciliationError.message : "Could not reconcile this preview."}</p>
              <p>No trades have been imported by this check. If the review session expired, parse the source file again.</p>
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void retryReconciliation()}>
                Retry reconciliation
              </Button>
            </div>
          )}
          {!!reconciliationPreview?.summary?.MATCHED_EXISTING && (
            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400" data-testid="text-contract-note-matched-history">
              {reconciliationPreview.summary.MATCHED_EXISTING} trade{reconciliationPreview.summary.MATCHED_EXISTING === 1 ? "" : "s"} match existing manual history. The source evidence will be linked without creating another performance cash flow.
            </div>
          )}
          {(!!reconciliationPreview?.summary?.CONFLICT || !!reconciliationPreview?.summary?.UNAVAILABLE) && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400" data-testid="text-contract-note-reconciliation-warning">
              {reconciliationPreview.summary.CONFLICT || 0} conflicting and {reconciliationPreview.summary.UNAVAILABLE || 0} unavailable trade{(reconciliationPreview.summary.CONFLICT || 0) + (reconciliationPreview.summary.UNAVAILABLE || 0) === 1 ? "" : "s"} will be retained as evidence only. Manual history remains authoritative and current holdings will not change.
            </div>
          )}
          {parsed.warnings.map((w, i) => (
            <div key={i} className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{w}</div>
          ))}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label>Note number</Label>
              <Input
                value={noteNumber}
                onChange={(e) => setNoteNumber(e.target.value)}
                readOnly={!!parsed.noteNumber}
                data-testid="input-note-number"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Trade date</Label>
              <Input
                type="text"
                placeholder="DD-MM-YY"
                value={assetDateInputValue(tradeDate)}
                onChange={(e) => setTradeDate(e.target.value)}
                readOnly={!!parsed.tradeDate}
                data-testid="input-trade-date"
              />
            </div>
            <div className="space-y-1.5">
              <Label>{parsed.clientName?.trim() ? "Select investor (required)" : "Family member (optional)"}</Label>
              <Select
                value={entityName || "__none__"}
                onValueChange={(v) => {
                  entitySelectionTouched.current = true;
                  setEntityName(v === "__none__" ? "" : v);
                  setHoldingLinkRequest(null);
                  setHoldingLinks({});
                }}
              >
                <SelectTrigger data-testid="select-entity"><SelectValue placeholder={parsed.clientName?.trim() ? "Select the reviewed investor" : "Select"} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Not specified</SelectItem>
                  {entities.map((e) => <SelectItem key={e.id} value={e.name}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {aliasesError && <p className="text-xs text-amber-700 dark:text-amber-400" role="alert">
                Approved investor names are unavailable. Please select the investor manually; automatic name selection has been paused.
              </p>}
              {parsed.clientName?.trim() && !entityName && (
                <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="text-contract-note-owner-required">
                  Broker client: <span className="font-medium">{parsed.clientName}</span>. Select the existing workspace owner before reconciliation or import. No owner or alias will be created.
                  {findUniqueContractNoteEntityName(parsed.clientName, entities, importAliases)
                    ? " The unique existing-name match is preselected; confirm it here."
                    : " Select the intended investor; no unique existing match was found."}
                </p>
              )}
              {parsed.clientName?.trim() && entityName && (
                <p className="text-xs text-muted-foreground">
                  Broker client “{parsed.clientName}” will be recorded under “{entityName}”. Normal case, spacing, or punctuation differences do not require a correction.
                </p>
              )}
            </div>
          </div>
          <div className="text-xs text-muted-foreground">
            {parsed.broker && <span className="mr-3">Broker: <span className="font-medium text-foreground">{parsed.broker}</span></span>}
            {parsed.clientName && <span>Client: <span className="font-medium text-foreground">{parsed.clientName}</span></span>}
            {!!parsed.equitySummary?.length && (
              <span className="ml-3">
                Summary securities: <span className="font-medium text-foreground">{parsed.equitySummary.length}</span>
              </span>
            )}
          </div>
          {holdingLinkRequest && (
            <div
              className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 space-y-2"
              data-testid="section-contract-note-holding-link"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <div>
                  <p className="text-sm font-medium text-foreground">Link this sale to the existing holding</p>
                  <p className="text-xs text-muted-foreground">
                    The contract note identifies {holdingLinkRequest.security.name}
                    {holdingLinkRequest.security.isin ? ` as ${holdingLinkRequest.security.isin}` : ""}
                    , but the older holding has no security identifier. Choose it once; the server will
                    verify the portfolio and family member before applying {fmtQty(holdingLinkRequest.sellQuantity)} sold shares.
                  </p>
                </div>
              </div>
              <Select
                value={
                  holdingLinkRequest.rowIds
                    .map((rowId) => holdingLinks[rowId])
                    .find(Boolean) || ""
                }
                onValueChange={(holdingId) => {
                  setHoldingLinks((current) => ({
                    ...current,
                    ...Object.fromEntries(
                      holdingLinkRequest.rowIds.map((rowId) => [rowId, holdingId]),
                    ),
                  }));
                }}
              >
                <SelectTrigger data-testid="select-contract-note-holding-link">
                  <SelectValue placeholder="Choose the existing holding" />
                </SelectTrigger>
                <SelectContent>
                  {holdingLinkRequest.candidates.map((candidate) => (
                    <SelectItem key={candidate.holdingId} value={candidate.holdingId}>
                      {candidate.name} · {fmtQty(candidate.quantity)} shares
                      {candidate.entityName ? ` · ${candidate.entityName}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs">
            <span>
              <span className="font-semibold text-foreground">{parsed.trades.length}</span> reviewable trade{parsed.trades.length === 1 ? "" : "s"} shown
              {extractedCandidateRows !== parsed.trades.length ? ` from ${extractedCandidateRows} extracted candidates` : ""}
              {" · "}<span className="font-semibold text-foreground">{chosen.length}</span> selected
            </span>
            <span className="flex gap-2">
              <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setSelected(parsed.trades.map(() => true))}>
                Select all
              </Button>
              <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setSelected(parsed.trades.map(() => false))}>
                Clear
              </Button>
            </span>
          </div>
          <ContractNoteAssetSummary trades={parsed.trades} selectedRowIds={chosen.map(trade => trade.rowId)} />
          <div className="border rounded-md max-h-64 overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr className="text-left">
                  <th className="px-2 py-1.5 w-8"></th>
                  <th className="px-2 py-1.5 font-semibold">Stock</th>
                  <th className="px-2 py-1.5 font-semibold">Identifiers</th>
                  <th className="px-2 py-1.5 font-semibold">Side</th>
                   <th className="px-2 py-1.5 font-semibold">Reconciliation</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Qty</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Price</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Net Amount</th>
                </tr>
              </thead>
              <tbody>
                {parsed.trades.map((t, i) => {
                  const reconciliation = reconciliationByRowId.get(t.rowId);
                  const reconciliationLabel = reconciliationLoading ? "Checking…"
                    : reconciliationError ? "Check failed"
                    : reconciliation?.status === "MATCHED_EXISTING"
                    ? "Matches manual history"
                    : reconciliation?.status === "RECORDED_NEW"
                      ? "New history"
                      : reconciliation?.status === "CONFLICT"
                        ? "Conflict"
                        : reconciliation?.status === "UNAVAILABLE"
                          ? "Evidence only"
                          : "Not checked";
                  return (
                  <tr key={i} className={`border-t ${t.needsReview ? "bg-amber-500/5" : ""}`} data-testid={`row-cn-trade-${i}`}>
                    <td className="px-2 py-1.5">
                      <input type="checkbox" checked={selected[i]} onChange={(e) => setSelected((s) => s.map((v, j) => (j === i ? e.target.checked : v)))} data-testid={`checkbox-cn-trade-${i}`} />
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="font-medium">{t.name}</div>
                      {t.originalName && t.originalName !== t.name && <div className="text-muted-foreground">Source: {t.originalName}</div>}
                      {t.summaryVerified && (
                        <Badge
                          variant="outline"
                          className="mt-1 border-emerald-300 text-emerald-700 dark:text-emerald-400"
                        >
                          {t.identitySource === "EQUITY_SEGMENT_SUMMARY"
                            ? "Identity verified from summary"
                            : "Quantity verified from summary"}
                        </Badge>
                      )}
                      {t.needsReview && (
                        <div className="mt-1 flex items-center gap-1 text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="size-3" />
                          Review required
                        </div>
                      )}
                      {t.reviewReasons?.map((reason) => (
                        <div key={reason} className="text-[10px] text-amber-700 dark:text-amber-400">{reason}</div>
                      ))}
                      {t.rawSourceText && (
                        <div className="mt-1 max-w-sm truncate text-[10px] text-muted-foreground" title={t.rawSourceText}>
                          Source: {t.rawSourceText}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-muted-foreground">
                      {t.isin && <div className="font-mono">{t.isin}</div>}
                      {(t.exchange || t.symbol || t.series) && (
                        <div>{[t.exchange, t.symbol, t.series].filter(Boolean).join(" · ")}</div>
                      )}
                      {!t.isin && !t.symbol && <div>Not supplied</div>}
                    </td>
                    <td className="px-2 py-1.5">
                      <Badge variant="outline" className={t.action === "BUY" ? "text-emerald-700 border-emerald-300" : "text-red-700 border-red-300"}>{t.action}</Badge>
                    </td>
                    <td className="px-2 py-1.5">
                      <Badge
                        variant="outline"
                        className={reconciliation?.status === "MATCHED_EXISTING"
                          ? "border-emerald-300 text-emerald-700 dark:text-emerald-400"
                          : reconciliation?.status === "CONFLICT" || reconciliation?.status === "UNAVAILABLE"
                            ? "border-amber-300 text-amber-700 dark:text-amber-400"
                            : ""}
                        title={reconciliation?.reason}
                      >
                        {reconciliationLabel}
                      </Badge>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtQty(t.quantity)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtUnit(t.price)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtINR(t.netAmount)}</td>
                  </tr>
                );})}
              </tbody>
            </table>
          </div>
          <Button
            onClick={handleImport}
            disabled={importing || reconciliationLoading || !!reconciliationError || !reconciliationPreview || chosen.length === 0 || unresolvedHoldingLinkRows.length > 0 || (!!parsed.clientName?.trim() && !entityName) || ("bucket" in target && target.bucket === "STF" && !entityName)}
            className="w-full"
            data-testid="button-confirm-contract-note"
          >
            {importing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            {holdingLinkRequest
              ? `Record link & ${chosen.length} trade${chosen.length === 1 ? "" : "s"} — continue to holdings review`
              : `Record ${chosen.length} trade${chosen.length === 1 ? "" : "s"} — continue to holdings review`}
          </Button>
        </div>
      )}

      <RecentContractNotes target={target} invalidateKeys={invalidateKeys} />
    </div>
  );
}
