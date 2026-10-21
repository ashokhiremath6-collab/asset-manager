import type { DashboardValuationComparison } from "@shared/dashboard-valuation-reading";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";

const dateTime = (value: string) => new Date(value).toLocaleString("en-IN", {
  timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit",
});

export function DashboardValuationChanges({ reading }: { reading?: DashboardValuationComparison }) {
  if (!reading) return null;
  const changed = reading.classes.filter(row => row.delta !== 0 || row.changes.length > 0);
  return (
    <section className="rounded-lg border bg-card px-4 py-3 text-sm" data-testid="dashboard-valuation-reading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Dashboard valuation record</p>
        <p className="text-xs text-muted-foreground">Calculated {dateTime(reading.calculatedAt)} IST</p>
      </div>
      {reading.status === "unavailable" ? (
        <p className="mt-1 text-amber-700 dark:text-amber-400" role="status">
          This reading could not be saved. Changes from the previous total cannot be verified.
        </p>
      ) : reading.status === "baseline" ? (
        <p className="mt-1 text-xs text-muted-foreground">
          First saved reading for this entity selection. Future changes will be compared with this record.
          Earlier unsaved dashboard totals cannot be reconstructed from it.
        </p>
      ) : (
        <details className="mt-2" data-testid="dashboard-what-changed">
          <summary className="cursor-pointer">
            <span className="font-medium">What changed</span>{" · "}
            <span data-private><AmountWithTooltip value={reading.delta ?? 0} /></span>
            <span className="ml-2 text-xs text-muted-foreground">
              since {dateTime(reading.previousAt!)} IST
            </span>
            {reading.unexplainedChange && <span className="ml-2 text-amber-700 dark:text-amber-400">Includes unexplained changes</span>}
          </summary>
          <div className="mt-3 space-y-3" data-private>
            <p className="text-xs text-muted-foreground">
              Exact saved readings for the same entity selection—not an estimated historical bridge.
              Older statement values are not labelled as today’s prices.
            </p>
            <div className="flex flex-wrap gap-5 border-b pb-2">
              <span>Previous <AmountWithTooltip value={reading.previousTotal!} /></span>
              <span>Current <AmountWithTooltip value={reading.currentTotal} /></span>
              <span>Difference <AmountWithTooltip value={reading.delta!} /></span>
            </div>
            {changed.length === 0 && <p>No value changes between these readings.</p>}
            {changed.map(row => (
              <details key={row.assetClass} className="rounded border px-3 py-2">
                <summary className="cursor-pointer">
                  <span className="font-medium">{row.assetClass}</span>{" · "}
                  <AmountWithTooltip value={row.before} />{" → "}<AmountWithTooltip value={row.after} />
                  {" · Difference "}<AmountWithTooltip value={row.delta} />
                </summary>
                <div className="mt-2 divide-y">
                  {row.changes.map(change => (
                    <div key={change.key} className="py-2 text-xs">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-medium">{change.name}{change.owner ? ` · ${change.owner}` : ""}</span>
                        <span><AmountWithTooltip value={change.before} />{" → "}<AmountWithTooltip value={change.after} />
                          {" · "}<AmountWithTooltip value={change.delta} /></span>
                      </div>
                      <p className={change.explained ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"}>{change.reason}</p>
                      {(change.beforeDate || change.afterDate) && <p className="text-muted-foreground">
                        Valuation dates: {change.beforeDate || "unavailable"} → {change.afterDate || "unavailable"}
                      </p>}
                    </div>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
