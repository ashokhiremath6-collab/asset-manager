import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { activeTradeRows } from "@/lib/trade-lineage";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { ActionsMenu } from "@/components/ActionsMenu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { mfStoredUnitRoundingTolerance } from "@shared/mf-history-review";
import { transactionLabel } from "@shared/transaction-label";
import { EditTradeTransactionDialog } from "@/components/EditTradeTransactionDialog";

export type FundRoundoff = {
  savedUnits: number;
  savedValue: number;
  savedPurchaseValue: number;
  ledgerUnits: number;
  terminalDate: string;
};

export function HoldingTransactionHistory({ trades, allTrades, loading, error, money, showRunningBalance = false, terminalUnits, roundoff }: {
  trades: any[]; allTrades: any[]; loading: boolean; error: boolean;
  money: (amount: number, currency?: string | null) => string;
  showRunningBalance?: boolean;
  terminalUnits?: number | null;
  roundoff?: FundRoundoff | null;
}) {
  const [audit, setAudit] = useState(false);
  const [removing, setRemoving] = useState<any>(null);
  const [failure, setFailure] = useState("");
  const [editingTransaction, setEditingTransaction] = useState<any>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const activeIds = new Set(activeTradeRows(allTrades).map(t => t.id));
  const current = trades.filter(t => activeIds.has(t.id));
  const ordered = current.map((trade, index) => ({ trade, index })).sort((a, b) =>
    String(assetDateToIso(a.trade.tradeDate) || "").localeCompare(String(assetDateToIso(b.trade.tradeDate) || "")) ||
    String(a.trade.createdAt || "").localeCompare(String(b.trade.createdAt || "")) || a.index - b.index);
  const balances = new Map<string, number>();
  const hasOpeningPurchase = ordered.some(({ trade }) => ["BUY", "SWITCH_IN"].includes(trade.action));
  let balance = 0;
  let wentNegative = false;
  let balanceIssue: string | null = !hasOpeningPurchase && ordered.length
    ? "No recorded purchase establishes the opening unit balance." : null;
  for (const { trade } of ordered) {
    const quantity = Number(trade.quantity);
    const direction = ["BUY", "SWITCH_IN"].includes(trade.action) ? 1
      : ["SELL", "SWITCH_OUT"].includes(trade.action) ? -1
      : trade.action === "DIVIDEND" ? 0 : null;
    if (!assetDateToIso(trade.tradeDate) || direction == null ||
      !Number.isFinite(quantity) || (direction !== 0 && quantity <= 0)) {
      balanceIssue = "A transaction has an invalid date, type or unit quantity.";
    }
    if (!balanceIssue) {
      balance = Math.round((balance + direction! * quantity) * 1e6) / 1e6;
      if (balance < -1e-4) wentNegative = true;
      balances.set(trade.id, balance);
    }
  }
  const roundedFinal = !!roundoff && !balanceIssue && ordered.length > 0
    && Math.abs(balance - roundoff.ledgerUnits) < 1e-4;
  if (roundedFinal) {
    balances.set(ordered[ordered.length - 1].trade.id, 0);
    balance = 0;
  }
  if (!balanceIssue && ordered.length && terminalUnits != null && Number.isFinite(terminalUnits)
    && Math.abs(balance - terminalUnits) > Math.max(1e-4,
      mfStoredUnitRoundingTolerance(Math.max(Math.abs(balance), Math.abs(terminalUnits))))) {
    balanceIssue = `Recorded transactions calculate ${balance.toLocaleString("en-IN", { maximumFractionDigits: 6 })} units; the saved holding has ${terminalUnits.toLocaleString("en-IN", { maximumFractionDigits: 6 })} units. The saved balance may have counted a transaction already included in a statement. Use Reconcile history with statement to review and restore the statement balance. No units have been changed automatically.`;
  }
  if (wentNegative && !roundedFinal) {
    balanceIssue = `${balanceIssue ? `${balanceIssue} ` : ""}The recorded balance goes below zero; check the purchase lots, transaction dates and redemption units.`;
  }
  const visible = audit
    ? trades.slice().sort((a, b) => String(b.tradeDate || "").localeCompare(String(a.tradeDate || "")) ||
        String(b.createdAt || "").localeCompare(String(a.createdAt || "")) || String(b.id).localeCompare(String(a.id)))
    : ordered.slice().reverse().map(({ trade }) => trade);
  const remove = useMutation({
    mutationFn: async () => {
      if (!removing) throw new Error("Choose a transaction first.");
      await apiRequest("DELETE", `/api/trade-transactions/${encodeURIComponent(removing.id)}`);
    },
    onSuccess: async () => {
      setRemoving(null);
      // Ledger changes can affect valuation, XIRR, gains, and related views.
      await queryClient.invalidateQueries();
      toast({ title: "Transaction removed from final version", description: "The original and its reversal remain in the audit history." });
    },
    onError: (e: Error) => setFailure(e.message || "Could not remove transaction. Nothing has been hidden."),
  });
  const download = () => {
    const cell = (value: unknown) => {
      const text = String(value ?? "");
      // Spreadsheet formula injection protection for user-supplied text.
      return `"${(/^\s*[=+@]/.test(text) || /^[\t\r]/.test(text) || (text.startsWith("-") && !Number.isFinite(Number(text))) ? "'" : "") + text.replace(/"/g, '""')}"`;
    };
    const lines = [
      ["Date", "Type", "Holding", "Owner", "Units", ...(showRunningBalance ? ["Balance after (units)", "Balance note"] : []), "Price", "Amount", "Currency", "Realized gain", "Transaction ID"],
      ...ordered.slice().reverse().map(({ trade: t }) => [t.tradeDate, transactionLabel(t), t.name, t.entityName, t.quantity,
        ...(showRunningBalance ? [balances.get(t.id) ?? "",
          roundedFinal && t.id === ordered[ordered.length - 1].trade.id
            ? `Rounded from ${roundoff!.ledgerUnits} units; saved units ${roundoff!.savedUnits}, saved value ${roundoff!.savedValue}. Original transactions retained.`
            : ""] : []), t.price, t.amount, t.currency, t.realizedGain, t.id]),
    ];
    const url = URL.createObjectURL(new Blob(["\uFEFF" + lines.map(line => line.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "holding-final-transactions.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="space-y-3" data-testid="holding-transaction-history">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-sm font-semibold">{audit ? "Audit history" : "Final version"} · {visible.length} transactions</h3>
        <p className="text-xs text-muted-foreground">Transactions recorded in this app. Final version excludes reversed and superseded entries.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" onClick={() => { setAudit(!audit); setEditingTransaction(null); }}>{audit ? "Show final version" : "Show audit history"}</Button>
        <Button size="sm" variant="outline" disabled={loading || error || !current.length} onClick={download}>Download final CSV</Button>
      </div>
    </div>
    {!audit && <p className="text-xs text-muted-foreground">Click Edit beside a transaction to change its date, units or price here. Original records remain in audit history.</p>}
    {showRunningBalance && !audit && !loading && !error && ordered.length > 0 && <>
      <p className="text-xs text-muted-foreground">Balance after each transaction is calculated from the final recorded rows, oldest first. Same-day rows follow their saved order.</p>
      {roundedFinal && <p role="status" data-testid="transaction-roundoff-note" className="rounded border border-amber-500/50 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200" data-private>
        The final recorded balance of {roundoff!.ledgerUnits.toLocaleString("en-IN", { maximumFractionDigits: 6 })} units and saved residual of {roundoff!.savedUnits.toLocaleString("en-IN", { maximumFractionDigits: 6 })} units ({money(roundoff!.savedValue, "INR")}) are treated as zero for this fully redeemed fund. The original transactions and saved values remain in the audit record.
      </p>}
      {balanceIssue && <p role="status" data-testid="transaction-balance-warning" className="rounded border border-amber-500/50 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">{balanceIssue}</p>}
    </>}
    <EditTradeTransactionDialog txn={editingTransaction} open={!!editingTransaction} inline onOpenChange={open => { if (!open) setEditingTransaction(null); }} />
    {loading ? <p className="text-xs">Loading transactions…</p> : error ? <p role="alert" className="text-sm text-destructive">Transaction history could not be loaded. Retry before editing or exporting.</p> : !visible.length ? <p className="text-xs text-muted-foreground">No {audit ? "recorded" : "effective"} transactions. Earlier transactions appear only when imported or entered.</p> : <div className="overflow-x-auto"><table className="w-full text-xs">
      <thead><tr className="border-b text-muted-foreground">
        {["Transaction date", "Type", "Units", ...(showRunningBalance && !audit ? ["Balance after (units)"] : []), "Price / NAV", "Total amount", "Income", "Realized gain", ...(audit ? ["Status"] : ["Actions"])].map(label => <th key={label} className="p-1 text-left font-medium">{label}</th>)}
      </tr></thead>
      <tbody>{visible.map(t => <tr key={t.id} data-testid={`history-transaction-${t.id}`} className="border-b">
        <td className="p-1 whitespace-nowrap">{formatAssetDate(t.tradeDate)}</td>
        <td className="p-1">{transactionLabel(t)}</td>
        <td className="p-1 text-right" data-private>{t.quantity == null ? "—" : Number(t.quantity).toLocaleString("en-IN", { maximumFractionDigits: 4 })}</td>
        {showRunningBalance && !audit && <td className="p-1 text-right font-medium tabular-nums whitespace-nowrap" data-private data-testid={`balance-after-${t.id}`}>
          {balances.has(t.id) ? balances.get(t.id)!.toLocaleString("en-IN", { maximumFractionDigits: 6 }) : "—"}
        </td>}
        <td className="p-1 text-right" data-private>{t.price == null ? "—" : Number(t.price).toLocaleString("en-IN", { maximumFractionDigits: 4 })}</td>
        <td className="p-1 text-right whitespace-nowrap" data-private>{t.amount == null ? "—" : money(t.amount, t.currency)}</td>
        <td className="p-1 text-right whitespace-nowrap" data-private>{t.action === "DIVIDEND" && t.amount != null ? money(t.amount, t.currency) : "—"}</td>
        <td className={`p-1 text-right ${t.realizedGain == null ? "" : t.realizedGain >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`} data-private>{t.realizedGain == null ? "—" : money(t.realizedGain, t.currency)}</td>
        {audit && <td className="p-1">{activeIds.has(t.id) ? "Current" : t.reversalOfTransactionId ? "Reversal" : "Removed / superseded"}</td>}
        {!audit && <td><div className="flex items-center gap-1">
          {["BUY", "SELL", "SWITCH_IN", "SWITCH_OUT", "DIVIDEND"].includes(t.action) && <Button size="sm" variant="outline" data-testid={`button-edit-history-${t.id}`} onClick={() => setEditingTransaction(t)}>Edit</Button>}
          <ActionsMenu triggerLabel={`Transaction actions ${t.id}`} items={[{ label: "Remove duplicate / transaction", destructive: true, disabled: remove.isPending, onSelect: () => { setFailure(""); setRemoving(t); } }]} />
        </div></td>}
      </tr>)}</tbody>
    </table></div>}
    <Dialog open={!!removing} onOpenChange={open => { if (!open && !remove.isPending) setRemoving(null); }}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
        <DialogHeader><DialogTitle>Remove this transaction from the final version?</DialogTitle><DialogDescription>
          This records an audited reversal, not a permanent deletion. History-only entries leave stored holding balances unchanged; applied entries reverse their balance effect. Returns may change. Linked fund switches are reversed together.
        </DialogDescription></DialogHeader>
        {removing && <div className="rounded border p-3 text-sm" data-private>
          <p className="font-semibold">{removing.name} · {transactionLabel(removing)}</p>
          <p>{removing.entityName || "Owner not recorded"} · {formatAssetDate(removing.tradeDate)}</p>
          <p>Units: {removing.quantity ?? "—"} · Amount: {removing.amount == null ? "—" : money(removing.amount, removing.currency)}</p>
          <p className="mt-1 break-all text-xs text-muted-foreground">Transaction: {removing.id}</p>
        </div>}
        {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={remove.isPending} onClick={() => setRemoving(null)}>Cancel</Button>
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>{remove.isPending ? "Removing…" : "Confirm removal"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}