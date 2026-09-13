import { Link } from "wouter";
import { ArrowUpRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { IntelligenceResult } from "@shared/portfolio-intelligence";
import { StockIntelligenceEvidence } from "./StockIntelligenceEvidence";

const money = (value: number | null, currency: string) => value == null ? "Unavailable" :
  `${currency} ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function IntelligenceAnswer({ result }: { result: IntelligenceResult }) {
  const conversational = result.responseKind === "conversation";
  return <div className="space-y-4 break-words">
    <Card><CardContent className="space-y-3 pt-6">
      <p className="text-sm text-muted-foreground">{result.question}</p>
      <div className={conversational ? "whitespace-pre-wrap text-base leading-relaxed" : "text-lg font-semibold"}>{result.answer}</div>
      {result.requestedStartDate && (result.requestedStartDate !== result.startDate || result.requestedEndDate !== result.endDate) &&
        <p className="text-sm text-muted-foreground">Requested: {result.requestedStartDate} to {result.requestedEndDate}. Showing the period supported by available statements, not the full requested period.</p>}
      {result.startDate && <p className="text-sm">{result.responseKind === "coverage" ? "Requested window" : "Measured window"}: <strong>{result.startDate}</strong> to <strong>{result.endDate}</strong></p>}
      {!conversational && <Link href="/period-performance" className="inline-flex items-center gap-1 text-sm text-primary underline">Open Period Performance<ArrowUpRight className="size-3.5" /></Link>}
      {!!result.sources?.length && <div className="space-y-1 border-t pt-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Records consulted</h3>
        {result.sources.map(source => <Link key={source.id} href={source.href} className="block text-sm text-primary underline">[{source.id}] {source.label}</Link>)}
      </div>}
    </CardContent></Card>
    <StockIntelligenceEvidence calculations={result.stockCalculations} />
    {result.schemeCalculations?.map((calculation, index) => <Card key={`scheme-${index}`}><CardContent className="space-y-3 pt-5">
      <h3 className="font-semibold">Scheme NAV performance [{calculation.sourceId}]</h3>
      <p className="text-xs text-muted-foreground">Requested: {calculation.requestedOpeningDate} to {calculation.requestedClosingDate}. These are scheme returns, not your personal XIRR or a combined portfolio return.</p>
      {calculation.rows.map((row, i) => <div key={i} className="space-y-1 border-t pt-3 text-sm">
        <p className="font-medium">{row.name}</p>
        {row.status === "ok" && row.totalReturnPct != null ? <>
          <p>Period NAV return: <strong>{row.totalReturnPct.toFixed(2)}%</strong>
            {row.annualizedReturnPct != null && <> · Annualized: {row.annualizedReturnPct.toFixed(2)}%</>}</p>
          <p className="text-xs text-muted-foreground">Actual NAV dates: {row.openingDate} to {row.closingDate}</p>
          {(row.closingLagDays || 0) > 7 && <p className="text-xs text-amber-700">Closing NAV is {row.closingLagDays} days before the requested end; this is a shorter, stale-data window.</p>}
        </> : <p className="text-muted-foreground">{row.reason || "Unavailable"}</p>}
      </div>)}
    </CardContent></Card>)}
    <div className="grid gap-4 md:grid-cols-2">{result.rows.map((row, i) => <Card key={`${row.name}-${row.currency}-${i}`}><CardContent className="space-y-3 pt-5">
      {row.rank && <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{row.rank} · {row.currency}</p>}
      <div className="flex justify-between gap-3"><h3 className="font-semibold">{row.name}</h3>
        <p className="shrink-0 text-lg font-semibold">{row.xirr == null ? "Unavailable" : `${row.xirr.toFixed(2)}%`}</p></div>
      <p className="text-xs text-muted-foreground">Annualized period XIRR · recorded cash flows and dated valuations</p>
      <dl className="grid grid-cols-2 gap-3 text-sm">{[
        ["Opening value", row.opening], ["Closing value", row.closing], ["Invested in period", row.invested], ["Withdrawn in period", row.withdrawn],
      ].map(([name, value]) => <div key={String(name)}><dt className="text-xs text-muted-foreground">{name}</dt><dd>{money(value as number | null, row.currency)}</dd></div>)}</dl>
      {row.reasons.length > 0 && <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">{row.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
      <Link href={row.href} className="text-sm text-primary underline">View source investment</Link>
    </CardContent></Card>)}</div>
    {result.notes.length > 0 && <Card><CardContent className="pt-5">
      <h3 className="mb-2 text-sm font-semibold">Calculation basis & coverage</h3>
      <ul className="list-disc space-y-2 pl-4 text-sm text-muted-foreground">{result.notes.map((note, i) => <li key={i}>{note}</li>)}</ul>
    </CardContent></Card>}
    {!!result.calculations?.length && <div className="space-y-4">
      <h3 className="text-sm font-semibold">Supporting calculations & coverage</h3>
      {result.calculations.map((calculation, i) => <details key={i} className="rounded-lg border p-4" open={result.calculations!.length === 1}>
        <summary className="cursor-pointer text-sm font-medium">{calculation.question} · {calculation.startDate} to {calculation.endDate}</summary>
        <div className="mt-4"><IntelligenceAnswer result={calculation} /></div>
      </details>)}
    </div>}
  </div>;
}