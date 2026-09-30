import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2 } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { EditRowDialog, type ChevronEditField, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { EditTradeTransactionDialog } from "@/components/EditTradeTransactionDialog";

type ReviewResponse = {
  readOnly: true;
  applyAvailable: false;
  note: {
    id: string;
    number: string;
    tradeDate: string;
    holdingApplicationStatus: string;
    entityName: string | null;
    portfolioId: string | null;
  };
  trades: Array<{
    isin: string;
    name: string;
    fillIds: string[];
    noteQuantity: number;
    noteAmount: number;
    noteDate: string;
    status: string;
    manualCandidates: Array<{
      id: string;
      name: string;
      identityVerified: boolean;
      quantity: number;
      amount: number;
      date: string;
      amountDifference: number;
      dateDifferenceDays: number | null;
      transaction: Record<string, any>;
    }>;
  }>;
  applicationSnapshots: Array<{
    id: string;
    date: string;
    sourceName: string | null;
    securities: Array<{ id: string; isin: string; quantity: number }>;
  }>;
  laterAuthoritativeStatement: {
    id: string;
    date: string;
    sourceName: string | null;
    securities: Array<{ id: string; isin: string; quantity: number }>;
  } | null;
  warnings: string[];
};

const fmt = (value: number) => `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const fmtDifference = (value: number) => `${value >= 0 ? "+" : "−"}₹${Math.abs(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (value: number) => value.toLocaleString("en-IN", { maximumFractionDigits: 3 });

const holdingFields: ChevronEditField[] = [
  { key: "quantity", apiKey: "quantity", label: "Shares" },
  { key: "avgCost", apiKey: "avgCost", label: "Average cost per share" },
  { key: "purchaseValue", apiKey: "purchaseValue", label: "Purchase value" },
  { key: "marketPrice", apiKey: "marketPrice", label: "Market price per share" },
  { key: "currentValue", apiKey: "currentValue", label: "Current value" },
  { key: "purchaseDate", apiKey: "purchaseDate", label: "Purchase date" },
];

function HoldingValueEditor({ holdingId, onClose }: { holdingId: string; onClose: () => void }) {
  const state = useQuery<{
    version: number;
    canDirectEdit: boolean;
    sourceKind: string;
    effectiveValues: Record<string, any>;
  }>({
    queryKey: ["holding-correction", "equity_holding", holdingId],
    queryFn: async ({ signal }) => (await apiRequest(
      "GET", `/api/holding-corrections/equity_holding/${holdingId}`,
      undefined, AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    )).json(),
  });

  if (state.isLoading) return <p className="text-xs text-muted-foreground">Loading the current holding values…</p>;
  if (!state.data) return (
    <div role="alert" className="space-x-2 text-xs text-destructive">
      <span>Could not load this holding for editing.</span>
      <Button size="sm" variant="outline" onClick={() => void state.refetch()}>Retry</Button>
      <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
    </div>
  );

  if (!state.data.canDirectEdit) return (
    <div role="alert" className="rounded border border-amber-500/40 p-3 text-xs">
      This holding is calculated from transactions, so its quantity and values cannot be edited directly.
      Correct its underlying transactions instead.
      <Button size="sm" variant="ghost" className="ml-2" onClick={onClose}>Close</Button>
    </div>
  );

  const value = state.data.effectiveValues;
  const row: ChevronRow = {
    id: holdingId,
    name: value.companyName || value.name || "Stock holding",
    groupId: "direct-equity",
    groupLabel: "Direct Stocks",
    quantity: value.quantity,
    avgCost: value.avgCost,
    purchaseValue: value.purchaseValue,
    marketPrice: value.marketPrice,
    currentValue: value.currentValue,
    purchaseDate: value.purchaseDate,
  };
  return <EditRowDialog
    key={`${holdingId}:${state.data.version}`}
    row={row}
    fields={holdingFields}
    endpoint={(id) => `/api/holdings/${id}`}
    method="POST"
    correctionFamily="equity_holding"
    notice="Correct the final statement holding only. This does not delete or reverse broker-note trades; check transaction history separately. The source statement is retained."
    onClose={onClose}
  />;
}

export function ContractNoteReconciliationPreview({ noteId }: { noteId: string }) {
  const [editingHoldingId, setEditingHoldingId] = useState<string | null>(null);
  const [editingTransaction, setEditingTransaction] = useState<Record<string, any> | null>(null);
  const review = useQuery<ReviewResponse>({
    queryKey: ["/api/contract-notes", noteId, "reconciliation-preview"],
    queryFn: async () => {
      const response = await fetch(`/api/contract-notes/${noteId}/reconciliation-preview`, { credentials: "include" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not load this reconciliation preview.");
      return data;
    },
    staleTime: 0,
    refetchOnMount: "always",
  });

  if (review.isLoading) return <div className="border rounded-md p-3 text-xs text-muted-foreground"><Loader2 className="inline h-3 w-3 animate-spin mr-2" />Checking retained note and manual history…</div>;
  if (review.error) return <div role="alert" className="border border-destructive/40 rounded-md p-3 text-xs text-destructive">{review.error instanceof Error ? review.error.message : "Could not load this preview."}</div>;
  if (!review.data) return null;

  const data = review.data;
  return (
    <section className="border rounded-md p-3 space-y-3 text-xs" data-testid="contract-note-reconciliation-preview">
      <div className="font-semibold">
        Review and edit · Note {data.note.number} · {data.note.tradeDate}
        {data.note.entityName ? ` · ${data.note.entityName}` : ""}
      </div>
      <p className="text-muted-foreground">
        Opening this window changes nothing. Review the final statement and manual transactions separately; saves use their existing audited correction forms.
      </p>
      {data.trades.length === 0 && <p>No BUY fills with a retained ISIN were available to compare.</p>}
      {data.trades.map((trade, index) => (
        <div key={`${trade.isin}-${trade.noteDate}-${index}`} className="rounded border p-2 space-y-1" data-testid={`reconciliation-trade-${trade.isin}`}>
          <div className="font-medium">{trade.name} · {trade.isin}</div>
          <div>Broker note: {qty(trade.noteQuantity)} shares · {fmt(trade.noteAmount)} · {trade.noteDate}</div>
          {trade.manualCandidates.length === 0
            ? <div className="text-amber-700 dark:text-amber-400">No candidate met the same owner, book, currency, action and quantity checks.</div>
            : trade.manualCandidates.map((candidate) => (
              <div key={candidate.id} className="text-muted-foreground">
                {!candidate.identityVerified && <strong className="text-amber-700 dark:text-amber-400">Identity unverified — candidate only; no automatic link. </strong>}
                Manual row {candidate.id} · {candidate.name}: {qty(candidate.quantity)} shares · {fmt(candidate.amount)} · {candidate.date}
                {" · "}amount difference {fmtDifference(candidate.amountDifference)}
                {candidate.dateDifferenceDays == null ? "" : ` · date difference ${candidate.dateDifferenceDays} day(s)`}
                <div className="mt-1"><Button size="sm" variant="outline" onClick={() => setEditingTransaction(candidate.transaction)}>
                  Edit {candidate.date} manual row
                  {candidate.dateDifferenceDays === 0 ? " (same date)" : " (different date)"}
                </Button></div>
              </div>
            ))}
          {trade.status === "SCOPE_MISMATCH" && <div className="text-amber-700 dark:text-amber-400">Fill owner, book, currency or date does not match the note scope; no manual row was suggested.</div>}
          {trade.status === "IDENTITY_UNVERIFIED_CANDIDATE" && <div className="text-amber-700 dark:text-amber-400">A manual row has no ISIN/listing identifiers. It is shown for review based on the same owner, book, currency, action and quantity only, and must never be linked automatically.</div>}
          {trade.status === "AMBIGUOUS" && <div className="text-amber-700 dark:text-amber-400">Ambiguous: {trade.manualCandidates.length} manual rows match the owner, book, currency, action and quantity. Compare their names, dates and amounts; none is selected.</div>}
          <div className="text-muted-foreground">Broker fill IDs: {trade.fillIds.join(", ")}</div>
        </div>
      ))}
      {data.applicationSnapshots.map((snapshot) => (
        <div key={snapshot.id} className="rounded border border-amber-500/40 p-2">
          <div className="font-medium"><AlertTriangle className="inline h-3 w-3 mr-1" />Applied-note snapshot retained for audit · {snapshot.date}</div>
          <div>{snapshot.sourceName || "Derived application snapshot"} · snapshot {snapshot.id}</div>
          {snapshot.securities.map((security) => (
            <div key={security.id}>{security.isin}: {qty(security.quantity)} shares · holding row {security.id}</div>
          ))}
        </div>
      ))}
      {data.laterAuthoritativeStatement && (
        <div className="rounded border p-2">
          Newer statement evidence: {data.laterAuthoritativeStatement.date}
          {data.laterAuthoritativeStatement.sourceName ? ` · ${data.laterAuthoritativeStatement.sourceName}` : ""}
          {" "}· snapshot {data.laterAuthoritativeStatement.id}
          {data.laterAuthoritativeStatement.securities.map((security) => (
            <div key={security.id} className="mt-1">
              {security.isin}: {qty(security.quantity)} shares · holding row {security.id}
              <Button size="sm" variant="outline" className="ml-2" onClick={() => setEditingHoldingId(security.id)}>Edit final holding and values</Button>
            </div>
          ))}
        </div>
      )}
      {data.warnings.map((warning) => <div key={warning} className="text-muted-foreground">{warning}</div>)}
      <div className="font-medium text-amber-700 dark:text-amber-400">
        These editors do not cancel broker-note fills or applied snapshots. Do not change real purchases just to make a history gap disappear, and do not re-apply the note.
      </div>
      {editingHoldingId && <HoldingValueEditor holdingId={editingHoldingId} onClose={() => setEditingHoldingId(null)} />}
      <EditTradeTransactionDialog txn={editingTransaction} open={!!editingTransaction} onOpenChange={open => { if (!open) setEditingTransaction(null); }} />
    </section>
  );
}