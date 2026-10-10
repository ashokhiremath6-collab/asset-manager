import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useEntityFilter } from "@/contexts/EntityFilterContext";

export function ReviewedStockHistories({ holdingId, portfolioType }: { holdingId?: string; portfolioType?: string }) {
  const { matchesId } = useEntityFilter();
  const { data, isLoading, isError } = useQuery<any[]>({
    queryKey: ["reviewed-stock-histories", holdingId || "all"],
    queryFn: async () => (await apiRequest("GET", `/api/reviewed-stock-histories${holdingId ? `?holdingId=${encodeURIComponent(holdingId)}` : ""}`)).json(),
  });
  const histories = (data || []).filter(h => matchesId(h.entityId) && (!portfolioType || h.portfolioType === portfolioType));
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading recorded screenshot history…</p>;
  if (isError) return <p className="text-sm text-destructive">Could not load recorded screenshot history.</p>;
  if (!histories.length) return null;
  return <div className="space-y-3">{histories.map(history => <details key={history.key} className="rounded-lg border bg-card p-4">
    <summary className="cursor-pointer font-medium">Recorded full history — {history.name} · {history.transactions.length} transactions · {history.closingUnits.toLocaleString("en-IN")} shares remaining</summary>
    <p className="mt-2 text-xs text-muted-foreground">{history.source}. Existing saved broker cash is preserved; reported amounts remain available alongside it.</p>
    {history.unmatchedBrokerSale && <p className="mt-2 text-sm text-amber-700">{history.unmatchedBrokerSale}</p>}
    <div className="mt-3 overflow-auto"><table className="w-full text-sm">
      <thead><tr className="border-b text-left"><th className="p-2">Date</th><th>Action</th><th>Shares traded</th><th>Recorded cash (₹)</th><th>Screenshot cash (₹)</th><th>Status</th></tr></thead>
      <tbody>{history.transactions.map((row: any) => <tr key={row.id} className="border-b">
        <td className="p-2 whitespace-nowrap">{row.tradeDate}</td><td>{row.action}</td>
        <td>{row.action === "DIVIDEND" ? "No unit change" : row.quantity.toLocaleString("en-IN")}</td>
        <td>{row.amount == null ? "Unavailable" : row.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
        <td>{row.reportedAmount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td><td>{row.status}</td>
      </tr>)}</tbody>
    </table></div>
  </details>)}</div>;
}
