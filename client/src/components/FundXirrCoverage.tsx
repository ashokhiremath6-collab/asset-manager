type PositionXirrResult = {
  id: string;
  companyName: string;
  entityName: string;
  closed: boolean;
  included: boolean;
  status: "calculated" | "unavailable";
  value: number | null;
  reason: string | null;
};

export function FundXirrCoverage({ positions }: { positions: PositionXirrResult[] }) {
  if (!positions.length) return null;

  const excludedCount = positions.filter(position => !position.included).length;

  return (
    <section className="rounded-md border border-border/60 bg-muted/20 px-3 py-2" aria-label="Position XIRR coverage">
      <p className="text-xs text-muted-foreground" data-testid="text-mf-xirr-coverage">
        {excludedCount > 0
          ? `${excludedCount} of ${positions.length} positions excluded from XIRR; eligible-position coverage is partial. Holdings and value totals are unchanged.`
          : `XIRR coverage: ${positions.length} of ${positions.length} positions eligible.`}
      </p>
      <details className="mt-1.5" data-testid="mf-position-xirr-details">
        <summary className="w-fit cursor-pointer text-xs font-medium text-primary hover:underline">
          View position-level XIRR results ({positions.length})
        </summary>
        <div className="mt-2 overflow-x-auto rounded border bg-background">
          <div className="min-w-[620px] divide-y">
            {positions.map(position => (
              <div
                key={position.id}
                className="grid grid-cols-[minmax(180px,1fr)_minmax(100px,0.7fr)_90px_90px_minmax(160px,1fr)] items-start gap-3 px-3 py-2 text-xs"
                data-testid={`row-mf-position-xirr-${position.id}`}
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{position.companyName || "Unnamed fund"}</p>
                  <p className="truncate text-muted-foreground">{position.entityName || "Unassigned"}</p>
                </div>
                <span className="text-muted-foreground">{position.closed ? (position.included ? "Exited" : "Unverified history") : "Current"}</span>
                <span className={`font-mono tabular-nums ${position.value == null ? "text-muted-foreground" : position.value >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                  {position.status === "calculated" && position.value != null ? `${position.value.toFixed(2)}%` : "Unavailable"}
                </span>
                <span className={position.included ? "text-emerald-700 dark:text-emerald-400" : "font-medium text-amber-800 dark:text-amber-300"}>
                  {position.included ? "Included" : "Excluded"}
                </span>
                <span className="text-muted-foreground">{position.reason || (position.included ? "Eligible for combined XIRR." : "Not included in XIRR.")}</span>
              </div>
            ))}
          </div>
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">Excluded positions remain in holdings and value totals. No return is inferred for an unavailable position.</p>
      </details>
    </section>
  );
}
