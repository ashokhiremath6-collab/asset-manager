import { Component, type ReactNode } from "react";
import type { LastVerifiedDashboard, DashboardEvidenceRegression } from "@shared/dashboard-valuation-reading";
import { Button } from "@/components/ui/button";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";

export function DashboardLoadError({ error, retry, checking = false }: {
  error: Error;
  retry: () => void;
  checking?: boolean;
}) {
  const saved = (error as Error & { lastVerifiedDashboard?: LastVerifiedDashboard }).lastVerifiedDashboard;
  const regressions = (error as Error & { evidenceRegressions?: DashboardEvidenceRegression[] }).evidenceRegressions || [];
  return (
    <section className="space-y-4 rounded-lg border p-5" role="alert">
      <h2 className="font-semibold">Dashboard could not load current values</h2>
      <p className="text-sm text-muted-foreground">{error.message}</p>
      {regressions.length > 0 && (
        <div className="space-y-2 text-sm" data-testid="dashboard-evidence-regressions">
          <h3 className="font-semibold">Evidence that prevented the update</h3>
          <p>These inputs became older or lost their dates. This is not a request to re-enter your investments or upload statements again.</p>
          <ul className="space-y-3">
            {regressions.map((item, index) => (
              <li key={index} className="rounded border p-3" data-private>
                <div className="font-medium break-words">{item.name} — {item.assetClass}</div>
                {item.previousPriceDate && (!item.receivedPriceDate || item.receivedPriceDate < item.previousPriceDate) && (
                  <div>Price / NAV date: {item.previousPriceDate} → {item.receivedPriceDate || "missing date"}</div>
                )}
                {item.previousFxDate && (!item.receivedFxDate || item.receivedFxDate < item.previousFxDate) && (
                  <div>Exchange-rate date: {item.previousFxDate} → {item.receivedFxDate || "missing date"}</div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {saved && (
        <div className="space-y-3" data-testid="dashboard-last-verified">
          <h3 className="font-semibold">Last verified Dashboard — not current values</h3>
          <p className="text-sm text-muted-foreground">Saved {new Date(saved.calculatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST.
            {" "}The rejected calculation has not replaced this reading. This is an earlier reading for the same entity selection.</p>
          <div className="text-2xl font-semibold" data-private><AmountWithTooltip value={saved.totalValue} /></div>
          <dl className="space-y-2">
            {Object.entries(saved.classes).map(([name, value]) => (
              <div key={name} className="flex flex-wrap justify-between gap-3 border-b pb-1">
                <dt>{name}</dt><dd data-private><AmountWithTooltip value={value} /></dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <Button onClick={retry} disabled={checking}>{checking ? "Checking…" : "Retry dashboard"}</Button>
    </section>
  );
}

export class DashboardErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) return <DashboardLoadError
      error={new Error("The Dashboard encountered a display error. Reload to try again. This has not changed your saved investments.")}
      retry={() => window.location.reload()}
    />;
    return this.props.children;
  }
}
