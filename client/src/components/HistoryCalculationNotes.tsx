/** Quiet audit disclosure: no change to reconciliation or return calculations. */
export function HistoryCalculationNotes({ warnings }: { warnings: string[] }) {
  if (!warnings.length) return null;
  const groups = new Map<string, string[]>();
  for (const warning of warnings) {
    const summary = /^SELL \S+ exceeds acquired ledger quantity; gains and XIRR are unavailable\.$/.test(warning)
      ? "Some historical sale records could not be matched to earlier acquisitions in this calculation."
      : warning;
    groups.set(summary, [...(groups.get(summary) || []), warning]);
  }
  return <details className="rounded-md border px-3 py-2 text-sm text-muted-foreground" data-testid="history-calculation-notes">
    <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      History calculation notes
    </summary>
    <div className="mt-3 space-y-3">
      <p className="text-xs">
        These notes explain limitations in historical calculations; they do not establish that current holdings are incorrect.
        Unavailable gains and XIRR remain unavailable.
      </p>
      <ul className="max-h-64 space-y-3 overflow-y-auto text-xs">
        {[...groups].map(([summary, records]) => <li key={summary}>
          <p>{summary}{records.length > 1 && <span className="ml-1">({records.length} records)</span>}</p>
          <details className="mt-1">
            <summary className="cursor-pointer underline">Technical details</summary>
            <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto break-words font-mono">
              {records.map((record, index) => <li key={index}>{record}</li>)}
            </ul>
          </details>
        </li>)}
      </ul>
    </div>
  </details>;
}