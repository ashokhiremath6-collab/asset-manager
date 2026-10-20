import type { CombinedExposure, PortfolioHealthReport as Report } from "@shared/portfolio-health";

const money = (value: number) => `₹${(value / 1e7).toFixed(2)} Cr`;
const percent = (value: number | null) => value == null ? "—" : `${value.toFixed(2)}%`;

function ExposureTable({ title, rows }: { title: string; rows: CombinedExposure[] }) {
  return <section className="space-y-2">
    <h4 className="font-semibold">{title}</h4>
    {rows.length === 0 ? <p className="text-muted-foreground">No dated, attributable evidence is available. This is not zero exposure.</p>
      : <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead><tr className="border-b"><th className="p-2 text-left">Exposure</th><th className="p-2 text-right">Identified value</th><th className="p-2 text-right">% of Dashboard total</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.identity} className="border-b align-top">
          <td className="p-2"><span className="font-medium">{row.name}</span>
            {row.overlapping && <span className="ml-2 text-muted-foreground">Multiple positions</span>}
            <details className="mt-1"><summary className="cursor-pointer text-primary">Sources ({row.contributions.length})</summary>
              <ul className="mt-2 space-y-2">{row.contributions.map((part, index) => <li key={`${part.accountId}:${part.instrumentId}:${index}`}>
                {part.account} · {part.instrument} · {part.assetClass}<br />
                {money(part.valueInr)} · Holdings: {part.date} · Value: {part.valuationDate}
              </li>)}</ul>
            </details>
          </td>
          <td className="p-2 text-right whitespace-nowrap">{money(row.valueInr)}</td>
          <td className="p-2 text-right whitespace-nowrap">{percent(row.allocationPct)}</td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}

export function PortfolioHealthReport({ report, overlapOnly = false }: { report: Report; overlapOnly?: boolean }) {
  return <div className="space-y-5 text-sm" data-testid="portfolio-health-report">
    {!overlapOnly && <>
      <p className="text-xs text-muted-foreground">Six recorded-data checks. No external research or financial-record changes.</p>
      <div className="grid gap-3 sm:grid-cols-2">{report.checks.map(check => <section key={check.id} className="rounded-md border p-3" data-testid={`health-check-${check.id}`}>
        <h4 className="mb-1 font-semibold">{check.title}</h4><p className="text-xs text-muted-foreground">{check.finding}</p>
      </section>)}</div>
      <section><h4 className="font-semibold">Three material observations</h4>
        <ul className="mt-2 list-disc space-y-1 pl-5">{report.observations.map(text => <li key={text}>{text}</li>)}</ul></section>
      <section><h4 className="font-semibold">Review actions</h4>
        <ul className="mt-2 list-disc space-y-1 pl-5">{report.actions.map(text => <li key={text}>{text}</li>)}</ul></section>
    </>}
    <section className="space-y-4 rounded-md border p-3">
      <h3 className="font-semibold">Combined stock and sector exposure</h3>
      <p className="text-xs text-muted-foreground">
        Identified stock exposure: {money(report.overlap.stockCoveredInr)} ({percent(report.overlap.stockCoveragePct)} of total wealth).
        {" "}Identified sector exposure: {money(report.overlap.sectorCoveredInr)} ({percent(report.overlap.sectorCoveragePct)} of total wealth).
        {" "}This is a covered subset, not a whole-portfolio ranking. Overlap and cross-date weights are disclosed in each source.
        {" "}Fund amounts are estimates using dated reported weights. Wrappers are not counted again.
      </p>
      <ExposureTable title="Five largest identified stock exposures" rows={report.overlap.stocks} />
      <ExposureTable title="Three largest identified sector exposures" rows={report.overlap.sectors} />
    </section>
    <details><summary className="cursor-pointer text-xs font-medium">Evidence gaps</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">{report.gaps.map(text => <li key={text}>{text}</li>)}</ul>
    </details>
  </div>;
}
