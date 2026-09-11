import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { activeTradeRows } from "@/lib/trade-lineage";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { ActionsMenu } from "@/components/ActionsMenu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatAssetDate } from "@shared/asset-date";
import { transactionLabel } from "@shared/transaction-label";

export function HoldingTransactionHistory({ trades, allTrades, loading, error, money }: {
  trades: any[]; allTrades: any[]; loading: boolean; error: boolean;
  money: (amount: number, currency?: string | null) => string;
}) {
  const [editing, setEditing] = useState(false);
  const [audit, setAudit] = useState(false);
  const [removing, setRemoving] = useState<any>(null);
  const [failure, setFailure] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const activeIds = new Set(activeTradeRows(allTrades).map(t => t.id));
  const current = trades.filter(t => activeIds.has(t.id));
  const visible = audit ? trades : current;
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
      ["Date", "Type", "Holding", "Owner", "Units", "Price", "Amount", "Currency", "Realized gain", "Transaction ID"],
      ...current.map(t => [t.tradeDate, transactionLabel(t), t.name, t.entityName, t.quantity, t.price, t.amount, t.currency, t.realizedGain, t.id]),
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
        <Button size="sm" variant="outline" disabled={loading || error} onClick={() => { setEditing(!editing); setAudit(false); }}>{editing ? "Done editing" : "Edit history"}</Button>
        <Button size="sm" variant="ghost" onClick={() => { setAudit(!audit); setEditing(false); }}>{audit ? "Show final version" : "Show audit history"}</Button>
        <Button size="sm" variant="outline" disabled={loading || error || !current.length} onClick={download}>Download final CSV</Button>
      </div>
    </div>
    {editing && <p className="rounded border p-2 text-xs">Use a row’s three-dot menu to remove a confirmed duplicate. Keep one valid entry for each actual transaction. Matching dates or amounts alone do not prove duplication.</p>}
    {loading ? <p className="text-xs">Loading transactions…</p> : error ? <p role="alert" className="text-sm text-destructive">Transaction history could not be loaded. Retry before editing or exporting.</p> : !visible.length ? <p className="text-xs text-muted-foreground">No {audit ? "recorded" : "effective"} transactions. Earlier transactions appear only when imported or entered.</p> : <div className="overflow-x-auto"><table className="w-full text-xs">
      <thead><tr className="border-b text-muted-foreground">
        {["Date", "Type", "Units", "Price", "Amount", "Realized Gain", ...(audit ? ["Status"] : []), ...(editing ? ["Actions"] : [])].map(label => <th key={label} className="p-1 text-left font-medium">{label}</th>)}
      </tr></thead>
      <tbody>{visible.map(t => <tr key={t.id} data-testid={`history-transaction-${t.id}`} className="border-b">
        <td className="p-1 whitespace-nowrap">{formatAssetDate(t.tradeDate)}</td>
        <td className="p-1">{transactionLabel(t)}</td>
        <td className="p-1 text-right" data-private>{t.quantity == null ? "—" : Number(t.quantity).toLocaleString("en-IN", { maximumFractionDigits: 4 })}</td>
        <td className="p-1 text-right" data-private>{t.price == null ? "—" : Number(t.price).toLocaleString("en-IN", { maximumFractionDigits: 4 })}</td>
        <td className="p-1 text-right whitespace-nowrap" data-private>{t.amount == null ? "—" : money(t.amount, t.currency)}</td>
        <td className={`p-1 text-right ${t.realizedGain == null ? "" : t.realizedGain >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`} data-private>{t.realizedGain == null ? "—" : money(t.realizedGain, t.currency)}</td>
        {audit && <td className="p-1">{activeIds.has(t.id) ? "Current" : t.reversalOfTransactionId ? "Reversal" : "Removed / superseded"}</td>}
        {editing && <td><ActionsMenu triggerLabel={`Transaction actions ${t.id}`} items={[{ label: "Remove duplicate / transaction", destructive: true, disabled: remove.isPending, onSelect: () => { setFailure(""); setRemoving(t); } }]} /></td>}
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