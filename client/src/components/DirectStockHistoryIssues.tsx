type SecurityIssue = {
  entityName: string;
  name: string;
  securityKey: string;
  xirrPct: number | null;
  terminalValue: number;
  historyBasis?: "SAVED_PURCHASE" | "TRANSACTIONS";
  quantityReconciliation: { ledgerQuantity: number; currentQuantity: number; status: string };
  reconciliation: { warnings: string[] };
};

function reason(row: SecurityIssue): string {
  const warnings = row.reconciliation?.warnings || [];
  const mergerIssue = warnings.find(w => /Merger shares are a non-cash transfer/i.test(w));
  if (mergerIssue) return mergerIssue;
  const groupIssue = warnings.find(w => /Allocation-specific|uniquely linked cash-flow|different quantities or valuations/i.test(w));
  if (groupIssue) return groupIssue;
  const identityIssue = warnings.find(w => /Conflicting security identity|Legacy unassigned record/i.test(w));
  if (identityIssue) return identityIssue;
  const historyIssue = warnings.find(w => /original holding record|historical source|saved history association|More than one current position/i.test(w));
  if (historyIssue) return historyIssue;
  if (warnings.some(w => /exceeds acquired/i.test(w))) return row.quantityReconciliation.status === "MATCHED"
    ? "Ending quantities reconcile, but an earlier sale exceeds the shares acquired by that date. Check the dated sequence."
    : "A sale exceeds the quantity acquired before that sale.";
  if (warnings.some(w => /after the dated ending valuation/i.test(w))) return "A purchase/sale is dated after the displayed valuation. Check the actual transaction date, not the date the history was entered.";
  if (warnings.some(w => /SPLIT/i.test(w))) return "Corporate-action history needs review.";
  if (warnings.length) return "Transaction or historical-statement reconciliation needs review.";
  const q = row.quantityReconciliation;
  if (q.currentQuantity === 0 && q.ledgerQuantity !== 0) return "Ledger-only record: no matching current holding. Check ownership and identity.";
  if (q.ledgerQuantity === 0 && q.currentQuantity > 0) return "No qualifying transactions linked to this current record. Saved history may belong to another record.";
  if (q.status !== "MATCHED") return "Net transaction quantity differs from the current holding.";
  if (q.currentQuantity > 0 && !(row.terminalValue > 0)) return "Quantities reconcile, but the report has no positive ending valuation.";
  return "Quantities reconcile; dated cash flows and ending valuation do not yield a valid XIRR.";
}

export function DirectStockHistoryIssues({ currencies }: {
  currencies: { currency: string; securities: SecurityIssue[] }[];
}) {
  const issues = currencies.flatMap(c => (c.securities || [])
    .filter(s => s.xirrPct == null).map(s => ({ ...s, currency: c.currency })));
  if (!issues.length) return null;
  return <details className="border-t px-5 py-3 text-sm" data-testid="direct-stock-history-issues">
    <summary className="cursor-pointer font-medium">Review {issues.length} XIRR calculation issues</summary>
    <p className="my-3 text-xs text-muted-foreground">These are calculation or matching limitations, not a statement that your saved histories are missing. A partial strategy allocation may lack its own dated history even when the full holding's history is complete. Review the owner and reason before entering transactions again.</p>
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs" data-private>
        <thead><tr className="border-b"><th className="p-2">Owner / position</th><th className="p-2">Ledger units</th><th className="p-2">Holding units</th><th className="p-2">Reason</th></tr></thead>
        <tbody>{issues.map((row, i) => <tr key={`${row.currency}:${row.securityKey}:${i}`} className="border-b last:border-0">
          <td className="p-2"><p className="font-medium">{row.name}</p><p className="text-muted-foreground">{row.entityName} · {row.currency}</p></td>
          <td className="p-2 tabular-nums">{row.historyBasis === "SAVED_PURCHASE" ? "Saved purchase basis" : row.quantityReconciliation.ledgerQuantity.toLocaleString("en-IN")}</td>
          <td className="p-2 tabular-nums">{row.quantityReconciliation.currentQuantity.toLocaleString("en-IN")}</td>
          <td className="min-w-56 p-2">{reason(row)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}