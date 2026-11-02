import { useState } from "react";
import { Link } from "wouter";
import { reviewPmsXirr, type PmsReviewRow } from "@shared/pms-xirr-review";
import { pmsHistoryNotices } from "@shared/pms-history-notices";

const money = (value: number, currency: string) => `${currency} ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function PmsXirrReview({ rows, exclusionNote }: { rows: PmsReviewRow[]; exclusionNote?: string | null }) {
  const [requested, setRequested] = useState("");
  const initial = reviewPmsXirr(rows);
  const review = reviewPmsXirr(rows, initial.dates.includes(requested) ? requested : undefined);
  return <details className="rounded-lg border bg-card p-4" data-testid="pms-xirr-review">
    <summary className="cursor-pointer font-semibold">Combined XIRR — month-end assumptions and working</summary>
    <div className="mt-4 space-y-4 text-sm">
      {exclusionNote && <p role="note" className="text-amber-700 dark:text-amber-400">{exclusionNote}</p>}
      <p>Scope: {rows.length} portfolios in the sidebar family scope, matching the headline. Contributions are negative; cash received is positive. Closing values are added once. Internal stock trades and retained dividends are not external cash flows.</p>
      <p>Approved reporting basis: mid-month PMS reports represent the preceding month-end; existing month-end dates stay unchanged. Clearview’s 26 August 2026 value is assumed unchanged at 31 August. Original statement dates and actual cash-flow dates are retained. Later cash movements wait for a later valuation.</p>
      <label className="flex flex-wrap items-center gap-2">Valuation basis
        <select className="rounded border bg-background p-2" value={review.date || ""} onChange={e => setRequested(e.target.value)}>
          <option value="">Latest month-end statement for each portfolio</option>
          {review.dates.map(date => <option key={date} value={date}>{date}{review.commonDates.includes(date) ? " — all portfolios have a valuation on the reporting basis" : ""}</option>)}
        </select>
      </label>
      {!review.date && <p className="text-muted-foreground">Each portfolio uses its own latest month-end valuation. No values are estimated or carried forward to a common date; actual cash-flow dates are unchanged.</p>}
      <p className="font-semibold">{review.xirr == null ? `Combined XIRR unavailable: ${review.reason || "The recorded cash flows do not support a solvable XIRR."}` : `Combined calculated XIRR: ${review.xirr.toFixed(2)}%`}</p>
      <p>{review.includedPortfolios} of {rows.length} portfolios have calculable cash flows on this valuation basis. No partial subset is presented as the whole portfolio.</p>
      {review.positions.map(p => <div key={p.id} className="rounded border p-3 space-y-2">
        <div className="flex flex-wrap justify-between gap-2"><strong>{p.name} · {p.entityName || "Unassigned"}</strong><Link className="underline" href={`/pms/${p.id}`}>Review portfolio</Link></div>
        {p.gaps.length ? <ul className="list-disc pl-5 text-amber-700">{p.gaps.map(g => <li key={g}>{g}</li>)}</ul> : <p>Ready at this date in {p.evidence?.calculationCurrency}.</p>}
        {(p.gaps.length > 0 || !!p.evidence?.calculationWarnings?.length) && <Link className="inline-block text-sm underline" href={`/pms/${p.id}#resolve-discrepancy`}>{p.gaps.length > 0 || pmsHistoryNotices(p.evidence?.calculationWarnings).needsReview ? "Review history" : "View matching details — no action needed"}</Link>}
        <p className="text-muted-foreground">Calculation valuation dates: {p.xirrReview?.map(e => e.date).join(", ") || "none"}</p>
        {p.evidence && <>
          {p.evidence.calculationWarnings?.map(warning => <p key={warning} role="note" className="text-amber-700">{warning}</p>)}
          {p.evidence.valuationDateAssumption && <p className="text-amber-700">{p.evidence.valuationDateAssumption}</p>}
          {p.evidence.sourceStatementDate && <p>Original statement date: {p.evidence.sourceStatementDate} · Calculation date: {p.evidence.date}</p>}
          <p>{p.evidence.includedFlowCount} recorded cash movements included; {p.evidence.afterValuationFlowCount} later movements excluded. Closing value: {p.evidence.currentValue == null ? "unavailable" : money(p.evidence.currentValue, p.evidence.calculationCurrency)}.</p>
          {!!p.evidence.xirrCashFlows.length && <details><summary className="cursor-pointer underline">Show dated calculation inputs</summary>
            <div className="overflow-x-auto"><table className="w-full mt-2"><thead><tr><th className="text-left">Date</th><th className="text-right">Signed amount ({p.evidence.calculationCurrency})</th></tr></thead><tbody>
              {p.evidence.xirrCashFlows.map((flow, i) => <tr key={i}><td>{flow.date}</td><td className="text-right tabular-nums">{flow.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td></tr>)}
            </tbody></table></div>
          </details>}
        </>}
      </div>)}
      <p className="text-muted-foreground">Working: solve Σ amount ÷ (1 + XIRR)^((date − first date)/365) = 0 using the signed inputs above. This uses recorded cash flows after recorded taxes; it does not certify that unrecorded activity is absent. Statement-reported returns are not used in this calculation.</p>
    </div>
  </details>;
}