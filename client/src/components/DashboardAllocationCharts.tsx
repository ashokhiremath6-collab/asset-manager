import { buildDashboardAllocation, dashboardAllocationBucket } from "@shared/dashboard-allocation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { formatCurrencyExact } from "@/lib/utils";
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from "recharts";

const COLORS: Record<string, string> = {
  Equity: "#61A9BD", Debt: "#CED14E", Others: "#9267C6", "Real Estate": "#E98E2E",
};

export function DashboardAllocationCharts({ typeBreakdown, totalValue, privacyMode }: {
  typeBreakdown: Record<string, number>;
  totalValue: number;
  privacyMode: boolean;
}) {
  let allocation;
  try {
    allocation = buildDashboardAllocation(typeBreakdown, totalValue);
  } catch (error) {
    return <Card className="min-w-0 lg:col-span-3"><CardHeader><CardTitle>Asset Allocation</CardTitle></CardHeader>
      <CardContent><p role="alert" className="text-sm text-muted-foreground">{(error as Error).message}</p></CardContent></Card>;
  }
  return (
    <Card className="min-w-0 lg:col-span-3" data-testid="card-asset-allocation">
      <CardHeader>
        <CardTitle>Asset Allocation</CardTitle>
        <CardDescription>Equity, debt and other investments</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {[
          { title: "Excluding real estate", rows: allocation.excluded, total: allocation.excludingRealEstateTotal, id: "excluding-real-estate" },
          { title: "Including real estate", rows: allocation.included, total: allocation.total, id: "including-real-estate" },
        ].map(chart => (
          <section key={chart.id} data-testid={`allocation-${chart.id}`} aria-label={chart.title}>
            <h3 className="text-sm font-semibold">{chart.title}</h3>
            <p className="text-xs text-muted-foreground mt-1">Total: <AmountWithTooltip value={chart.total} /></p>
            {chart.total > 0 ? <>
              <div className="h-[190px] w-full" data-private>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart accessibilityLayer>
                    <Pie data={chart.rows.filter(row => row.value > 0)} dataKey="value" nameKey="name"
                      cx="50%" cy="50%" innerRadius={45} outerRadius={75} isAnimationActive={false}>
                      {chart.rows.filter(row => row.value > 0).map(row => <Cell key={row.name} fill={COLORS[row.name]} />)}
                    </Pie>
                    {!privacyMode && <Tooltip formatter={(value: number) => formatCurrencyExact(value)} />}
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="space-y-2">
                {chart.rows.map(row => (
                  <li key={row.name} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" data-testid={`allocation-row-${row.name.replaceAll(" ", "-")}`}>
                    <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: COLORS[row.name] }} />
                    <span className="font-medium">{row.name}</span>
                    <span className="ml-auto"><AmountWithTooltip value={row.value} /></span>
                    <span className="font-mono text-muted-foreground" data-private>{(row.value / chart.total * 100).toFixed(2)}%</span>
                  </li>
                ))}
              </ul>
            </> : <p className="text-sm text-muted-foreground py-6">No investments in this view.</p>}
          </section>
        ))}
        <p className="text-xs text-muted-foreground" data-testid="allocation-others-note">
          <span className="font-medium">Others includes: </span>
          {Object.entries(typeBreakdown)
            .filter(([name, value]) => value !== 0 && dashboardAllocationBucket(name) === "Others")
            .map(([name]) => name)
            .sort()
            .join(", ") || "None in this view"}.
          {" "}Based on recorded asset classes; mixed investments are not split into underlying equity and debt.
        </p>
      </CardContent>
    </Card>
  );
}
