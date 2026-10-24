import { Component, type ReactNode } from "react";
import type { LastVerifiedDashboard } from "@shared/dashboard-valuation-reading";
import { Button } from "@/components/ui/button";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";

export function DashboardLoadError({ error, retry, checking = false }: {
  error: Error;
  retry: () => void;
  checking?: boolean;
}) {
  const saved = (error as Error & { lastVerifiedDashboard?: LastVerifiedDashboard }).lastVerifiedDashboard;
  return (
    <section className="space-y-4 rounded-lg border p-5" role="alert">
      <h2 className="font-semibold">Dashboard could not load current values</h2>
      <p className="text-sm text-muted-foreground">{error.message}</p>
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
