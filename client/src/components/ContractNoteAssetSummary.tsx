import { useState } from "react";
import { summarizeContractNoteTrades, type SummaryTrade } from "@shared/contract-note-summary";
import { Button } from "@/components/ui/button";

const amount = (value: number | null) => value == null ? "Unavailable"
  : `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const number = (value: number | null, digits = 6) => value == null ? "Unavailable"
  : value.toLocaleString("en-IN", { maximumFractionDigits: digits });

export function ContractNoteAssetSummary({ trades, selectedRowIds }: { trades: SummaryTrade[]; selectedRowIds: string[] }) {
  const [scope, setScope] = useState<"all" | "selected">("all");
  const selected = new Set(selectedRowIds);
  const included = scope === "all" ? trades : trades.filter(trade => selected.has(trade.rowId));
  const groups = summarizeContractNoteTrades(included);
  const sideTotal = (side: "BUY" | "SELL") => {
    const rows = groups.filter(group => group.action === side);
    return rows.some(row => row.netAmount == null) ? null : rows.reduce((total, row) => total + row.netAmount!, 0);
  };
  const buys = sideTotal("BUY"), sells = sideTotal("SELL");
  const cash = buys == null || sells == null ? null : buys - sells;
  return <section className="rounded-md border p-3 space-y-3" aria-label="Asset-wise contract note summary" data-testid="cn-asset-summary">
    <div className="flex flex-wrap justify-between gap-2">
      <div><h3 className="font-semibold text-sm">Asset-wise reconciliation summary</h3>
        <p className="text-xs text-muted-foreground">{included.length} fills · {groups.length} asset/side groups · INR</p></div>
      <div className="flex gap-1" aria-label="Summary scope">
        <Button type="button" size="sm" variant={scope === "all" ? "default" : "outline"} aria-pressed={scope === "all"} onClick={() => setScope("all")}>All parsed trades</Button>
        <Button type="button" size="sm" variant={scope === "selected" ? "default" : "outline"} aria-pressed={scope === "selected"} onClick={() => setScope("selected")}>Selected for approval</Button>
      </div>
    </div>
    <p className="text-xs text-muted-foreground">Compare with the contract note before approving. Buys and sells are separate. Average price is quantity-weighted; gross value is quantity × trade price. Net amounts and charges are sums of parsed fill values, not independently verified settlement totals. Missing charges are not assumed to be zero.</p>
    {!groups.length ? <p className="text-sm">No trades selected. Select individual fills below to include them.</p> : <>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="border-b text-left">
            {["Stock / asset", "Side", "Fills", "Quantity", "Avg. trade price", "Gross value", "Parsed charges", "Net amount"].map((heading, index) =>
              <th key={heading} className={`p-2 whitespace-nowrap ${index > 1 ? "text-right" : ""}`}>{heading}</th>)}
          </tr></thead>
          <tbody>{groups.map(group => <tr key={group.key} className="border-b align-top">
            <td className="p-2 min-w-48"><strong>{group.name}</strong><div className="text-muted-foreground">{group.identity}</div>
              {group.identityIncomplete && <div className="text-amber-700">Identity incomplete: fill kept separate.</div>}
              {!!group.reviewCount && <div className="text-amber-700">{group.reviewCount} fills need review</div>}
              <div className="text-muted-foreground">{group.rowIds.filter(id => selected.has(id)).length} of {group.rowIds.length} fills selected</div>
            </td>
            <td className="p-2 font-semibold">{group.action}</td>
            <td className="p-2 text-right tabular-nums">{group.rowIds.length}</td>
            <td className="p-2 text-right tabular-nums">{number(group.quantity)}</td>
            <td className="p-2 text-right tabular-nums whitespace-nowrap">{group.averagePrice == null ? "Unavailable" : `₹${number(group.averagePrice, 4)}`}</td>
            <td className="p-2 text-right tabular-nums whitespace-nowrap">{amount(group.grossAmount)}</td>
            <td className="p-2 text-right tabular-nums whitespace-nowrap">{amount(group.charges)}</td>
            <td className="p-2 text-right tabular-nums whitespace-nowrap">{amount(group.netAmount)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium">
        <span>Buy net total: {amount(buys)}</span><span>Sell net total: {amount(sells)}</span>
        <span>{cash == null ? "Net cash" : cash >= 0 ? "Net payable" : "Net receivable"}: {amount(cash == null ? null : Math.abs(cash))}</span>
      </div>
    </>}
    <p className="text-xs text-muted-foreground">Summary only: original fills, review flags and approval selections remain unchanged. Different exchanges/series and unidentified fills are not merged.</p>
  </section>;
}