import { Card, CardContent } from "@/components/ui/card";
import type { IntelligenceResult } from "@shared/portfolio-intelligence";

export function StockIntelligenceEvidence({ calculations }: { calculations: IntelligenceResult["stockCalculations"] }) {
  return <>{calculations?.map((calculation, index) => <Card key={index}><CardContent className="space-y-3 pt-5">
    <h3 className="font-semibold">Direct-stock performance [{calculation.sourceId}]</h3>
    <p className="text-xs text-muted-foreground">Requested: {calculation.requestedOpeningDate} to {calculation.requestedClosingDate}. Stock returns and recorded personal XIRR are separate. No combined portfolio return is implied.</p>
    {calculation.rows.map((row, i) => <div key={i} className="space-y-2 border-t pt-3 text-sm">
      <p className="font-medium">{row.name}</p>
      <p className="text-xs text-muted-foreground">{row.account} · {row.owner} · {row.symbol || "Unresolved listing"} · {row.currency}</p>
      {row.status === "ok" && row.priceReturnPct != null ? <>
        <p>Split-adjusted price return: <strong>{row.priceReturnPct.toFixed(2)}%</strong> (excludes dividends)</p>
        {row.adjustedTotalReturnPct != null && <p>Provider-adjusted total-return estimate: {row.adjustedTotalReturnPct.toFixed(2)}%</p>}
        <p className="text-xs text-muted-foreground">Actual price dates: {row.openingDate} to {row.closingDate}</p>
        {(row.closingLagDays || 0) > 7 && <p className="text-amber-700">Latest price is {row.closingLagDays} days before the requested end; this is a shorter, stale-data window.</p>}
      </> : <p>{row.reason || "Stock-price history unavailable"}</p>}
      <p className="text-xs text-muted-foreground">{row.recordedTransactions} linked transaction records checked</p>
      {row.personal && <div className="rounded-md bg-muted/40 p-3">
        {row.personal.status === "ok" && row.personal.xirr != null ? <>
          <p>Recorded personal XIRR: <strong>{row.personal.xirr.toFixed(2)}%</strong></p>
          <p className="text-xs text-muted-foreground">Opening shares: {row.personal.openingUnits} · Closing shares: {row.personal.closingUnits}</p>
          <p className="text-xs text-muted-foreground">Valuation prices: {row.personal.openingPriceDate || "No opening shares"} to {row.personal.closingPriceDate || "No closing shares"}</p>
          <p className="text-xs text-muted-foreground">{row.personal.basis}</p>
        </> : <p>Personal XIRR unavailable: {row.personal.reason}</p>}
      </div>}
    </div>)}
  </CardContent></Card>)}</>;
}