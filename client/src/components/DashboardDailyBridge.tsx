import type { DashboardDailyBridge as DailyBridge } from "@shared/dashboard-valuation-reading";
import { formatAssetDate } from "@shared/asset-date";
import { AmountWithTooltip } from "./AmountWithTooltip";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";

export function DashboardDailyBridge({ bridge }: { bridge?: DailyBridge }) {
  const comparison = bridge?.comparison;
  const amount = (value: number) => <AmountWithTooltip value={value} />;
  const change = (value: number) => <span className={value > 0 ? "text-emerald-700 dark:text-emerald-400" : value < 0 ? "text-red-600 dark:text-red-400" : ""}>
    {value > 0 ? "+" : ""}{amount(value)}
  </span>;
  return <Card data-testid="dashboard-daily-bridge">
    <CardHeader className="pb-3">
      <CardTitle className="text-base">Daily net-worth bridge</CardTitle>
      <p className="text-xs text-muted-foreground">
        Yesterday to today{bridge ? ` · ${formatAssetDate(bridge.openingDate)} → ${formatAssetDate(bridge.closingDate)} IST` : ""} · INR · Selected family scope
      </p>
    </CardHeader>
    <CardContent>
      {!comparison ? <p role="status" className="text-sm text-muted-foreground">
        {bridge ? `No saved dashboard reading for ${formatAssetDate(bridge.openingDate)} in this exact entity selection. Yesterday’s total and daily change are unavailable—not zero.`
          : "Daily bridge unavailable: a verified saved dashboard reading is required."}
      </p> : <>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-private>
            <thead><tr className="border-b text-muted-foreground">
              <th className="py-2 text-left font-medium">Asset class</th>
              <th className="px-3 py-2 text-right font-medium">Yesterday</th>
              <th className="px-3 py-2 text-right font-medium">Today</th>
              <th className="py-2 text-right font-medium">Change</th>
            </tr></thead>
            <tbody>
              <tr className="border-b bg-muted/40 font-semibold" data-testid="daily-bridge-total">
                <td className="py-3">Total investments</td>
                <td className="px-3 py-3 text-right whitespace-nowrap">{amount(comparison.previousTotal!)}</td>
                <td className="px-3 py-3 text-right whitespace-nowrap">{amount(comparison.currentTotal)}</td>
                <td className="py-3 text-right whitespace-nowrap">{change(comparison.delta!)}</td>
              </tr>
              {comparison.classes.map(row => <tr key={row.assetClass} className="border-b last:border-0" data-testid="daily-bridge-class">
                <td className="py-2">{row.assetClass}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">{amount(row.before)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">{amount(row.after)}</td>
                <td className="py-2 text-right whitespace-nowrap">{change(row.delta)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Last saved reading yesterday compared with this dashboard’s current reading, using India calendar dates.
          Changes can include prices, NAVs, currency rates, transactions and corrections—not just investment gains.
          Values retain their recorded valuation dates.
        </p>
        {comparison.unexplainedChange && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
          Includes changes requiring review; these are not being labelled as market gains.
        </p>}
      </>}
    </CardContent>
  </Card>;
}
