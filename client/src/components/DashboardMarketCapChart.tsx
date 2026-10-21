import type { DashboardMarketCap } from "@shared/dashboard-market-cap";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { formatCurrencyExact } from "@/lib/utils";
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from "recharts";

const colors: Record<string, string> = {
  "Large Cap": "#61A9BD", "Mid Cap": "#CED14E", "Small Cap": "#9267C6", "Unresolved stocks": "#979797",
};
export function DashboardMarketCapChart({ data, privacyMode }: { data?: DashboardMarketCap | null; privacyMode: boolean }) {
  const rows = Object.entries(data?.buckets || {}).map(([name, value]) => ({ name, value }));
  return <Card data-testid="card-mcap-distribution" className="min-w-0">
    <CardHeader><CardTitle>Market Cap Distribution</CardTitle>
      <CardDescription>Equity exposure only · public data and approved assumptions</CardDescription></CardHeader>
    <CardContent>
      {!data ? <p className="text-sm text-muted-foreground">Market-cap allocation could not be verified for this Dashboard reading.</p>
        : data.totalEquity <= 0 ? <p className="text-sm text-muted-foreground">No equity investments in this view.</p> : <>
          <p className="text-sm">Equity total: <AmountWithTooltip value={data.totalEquity} /></p>
          <div className="h-[220px] w-full" data-private>
            <ResponsiveContainer width="100%" height="100%"><PieChart accessibilityLayer>
              <Pie data={rows.filter(row => row.value > 0)} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} isAnimationActive={false}>
                {rows.filter(row => row.value > 0).map(row => <Cell key={row.name} fill={colors[row.name]} />)}
              </Pie>
              {!privacyMode && <Tooltip formatter={(value: number) => formatCurrencyExact(value)} />}
            </PieChart></ResponsiveContainer>
          </div>
          <ul className="space-y-2">
            {rows.filter(row => row.value !== 0).map(row => <li key={row.name} className="flex flex-wrap items-center gap-2 text-xs" data-testid={`market-cap-${row.name.replaceAll(" ", "-")}`}>
              <span className="size-2.5 rounded-full" style={{ backgroundColor: colors[row.name] }} />
              <span>{row.name}</span><span className="ml-auto"><AmountWithTooltip value={row.value} /></span>
              <span data-private>{(row.value / data.totalEquity * 100).toFixed(2)}%</span>
            </li>)}
          </ul>
          <p className="mt-4 text-xs text-muted-foreground">
            Public-data allocation: <AmountWithTooltip value={data.publicValue} /> ·
            Assumed allocation: <AmountWithTooltip value={data.assumedValue} />.
            {" "}Real estate, debt, cash outside LRS, ELNs and other non-equity assets are excluded.
          </p>
          <details className="mt-3 text-xs" data-testid="market-cap-basis">
            <summary className="cursor-pointer font-medium">Classification basis and assumptions</summary>
            <p className="mt-2 text-muted-foreground">PMS: 10% large / 25% mid / 65% small. Domestic equity funds: 70% large / 20% mid / 10% small.
              IIFL: mid cap. Equity ETFs: large cap. Private Investments, Promoter Investments and Private Equity: small cap.
              LRS equity funds: published allocation where available; otherwise assumed large cap.</p>
            <ul className="mt-3 space-y-2">
              {data.evidence.map((row, index) => <li key={index} className="border-t pt-2">
                <span className="font-medium">{row.name}</span> · {row.assetClass} · <AmountWithTooltip value={row.valueInr} />
                <p className="text-muted-foreground">{row.basis === "assumed" ? "Assumed — " : row.basis === "unresolved" ? "Unresolved — " : "Public data — "}{row.explanation}</p>
              </li>)}
            </ul>
          </details>
        </>}
    </CardContent>
  </Card>;
}
