import { useMemo, useState } from "react";
import { ChevronDown, Download, RefreshCw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

export type LrsDiagnosticRow = {
  id: string | null;
  action: string | null;
  units: number | null;
  price: number | null;
  unitPriceProduct: number | null;
  amount: number | null;
  signedCashAmount: number | null;
  currency: string | null;
  tradeDate: string | null;
  valueDate: string | null;
  legKind: string | null;
};

export type LrsDiagnosticLineage = {
  holdingId: string;
  name: string;
  investmentType: string | null;
  status: "included" | "unavailable" | "excluded";
  stage: string | null;
  reason: string | null;
  reviewFlags: string[];
  warnings?: string[];
  counts: { stored: number; current: number; candidate: number; selected: number };
  selectedRows: LrsDiagnosticRow[];
  terminal: {
    quantity: number | null;
    valuationQuantity: number | null;
    currentValue: number | null;
    currency: string | null;
    valuationDate: string | null;
    isActive: boolean;
  } | null;
  quantityEvidence: {
    projected: number | null;
    purchased: number | null;
    sold: number | null;
    terminal: number | null;
    valuation: number | null;
  } | null;
};

export type LrsDiagnostics = {
  requestId: string;
  lineages: LrsDiagnosticLineage[];
};

export type LrsHeadlineDiagnostics = {
  totalValueInr: number;
  knownValueInr: number;
  valuationComplete: boolean;
  missingInrValuations: number;
  nativeValueReviewCount: number;
  nativeValueReviewInr: number;
  holdingsCount: number;
  portfolioCount: number;
  portfolioBreakdown: Array<{
    portfolioId: string;
    portfolioName: string;
    currency: string;
    value: number;
    valueInr: number;
    snapshotDate: string | null;
    valuationComplete: boolean;
  }>;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  diagnostics?: LrsDiagnostics;
  headline?: LrsHeadlineDiagnostics;
  headlineLoading?: boolean;
  headlineError?: Error | null;
  loading: boolean;
  error: Error | null;
  refreshing: boolean;
  onRefresh: () => void;
  onEditHistory?: (holdingId: string) => void;
  editableHoldingIds?: Set<string>;
};

const number = (value: number | null | undefined) =>
  value == null || !Number.isFinite(Number(value))
    ? "—"
    : Number(value).toLocaleString(undefined, { maximumFractionDigits: 8 });

function statusClasses(status: LrsDiagnosticLineage["status"]) {
  if (status === "included") return "border-emerald-300 bg-emerald-50 text-emerald-800";
  if (status === "unavailable") return "border-amber-300 bg-amber-50 text-amber-900";
  return "border-slate-300 bg-slate-50 text-slate-700";
}

export function LrsDiagnosticsPanel({
  open,
  onOpenChange,
  diagnostics,
  headline,
  headlineLoading,
  headlineError,
  loading,
  error,
  refreshing,
  onRefresh,
  onEditHistory,
  editableHoldingIds,
}: Props) {
  const [search, setSearch] = useState("");
  const normalizedSearch = search.trim().toLowerCase();
  const lineages = useMemo(() => (diagnostics?.lineages || []).filter(lineage => {
    if (!normalizedSearch) return true;
    return [
      lineage.name,
      lineage.holdingId,
      lineage.investmentType,
      lineage.status,
      lineage.stage,
      lineage.reason,
      ...(lineage.reviewFlags || []),
      ...(lineage.warnings || []),
      ...lineage.selectedRows.flatMap(row => [row.id, row.action, row.currency, row.legKind, row.tradeDate, row.valueDate]),
    ].some(value => String(value || "").toLowerCase().includes(normalizedSearch));
  }), [diagnostics, normalizedSearch]);

  const downloadJson = () => {
    if (!diagnostics) return;
    const blob = new Blob([JSON.stringify({ headline, diagnostics }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `lrs-xirr-diagnostics-${diagnostics.requestId || "request"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-[96vw] overflow-y-auto sm:max-w-5xl" data-testid="lrs-diagnostics-panel">
        <SheetHeader>
          <SheetTitle>LRS XIRR diagnostics</SheetTitle>
          <SheetDescription>
            Inspect exactly which stored historical cash flows and current terminal valuation were selected. Values below are not corrected or estimated.
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input
              aria-label="Search diagnostics"
              className="pl-8"
              placeholder="Search holding, status, reason, or evidence"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>
          <Button variant="outline" onClick={onRefresh} disabled={refreshing} data-testid="button-refresh-lrs-diagnostics">
            <RefreshCw className={`mr-2 size-4 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Refreshing…" : "Refresh"}
          </Button>
          <Button variant="outline" onClick={downloadJson} disabled={!diagnostics} data-testid="button-download-lrs-diagnostics">
            <Download className="mr-2 size-4" /> JSON
          </Button>
        </div>

        {diagnostics?.requestId && (
          <p className="mt-3 break-all text-xs text-muted-foreground" data-testid="lrs-diagnostics-request-id">
            Request ID: <span className="font-mono">{diagnostics.requestId}</span>
          </p>
        )}

        {headlineLoading && !headline ? (
          <div className="mt-4 rounded-md border p-3 text-sm text-muted-foreground" role="status">Loading headline portfolio decomposition…</div>
        ) : headlineError ? (
          <div className="mt-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
            Headline portfolio decomposition could not be loaded: {headlineError.message}
          </div>
        ) : headline && (
          <div className="mt-4 rounded-md border p-3" data-testid="lrs-headline-decomposition">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Headline portfolio decomposition</p>
                <p className="text-xs text-muted-foreground">Same authoritative LRS register source used by Dashboard.</p>
              </div>
              <p className="text-sm font-semibold">INR {number(headline.totalValueInr)}</p>
            </div>
            <div className="mt-2 overflow-x-auto rounded-md border">
              <table className="w-full text-xs [&_td]:whitespace-nowrap [&_td]:p-2 [&_th]:whitespace-nowrap [&_th]:p-2">
                <thead><tr className="border-b bg-muted/50 text-left"><th>Portfolio</th><th>Snapshot date</th><th>Native value</th><th>INR value</th><th>Coverage</th></tr></thead>
                <tbody>
                  {headline.portfolioBreakdown.length === 0 ? (
                    <tr><td colSpan={5} className="text-muted-foreground">No portfolios are in the current scope.</td></tr>
                  ) : headline.portfolioBreakdown.map(portfolio => (
                    <tr key={`${portfolio.portfolioId}:${portfolio.currency}`} className="border-b last:border-0">
                      <td>{portfolio.portfolioName}</td><td>{portfolio.snapshotDate || "—"}</td>
                      <td className="text-right">{portfolio.currency} {number(portfolio.value)}</td>
                      <td className="text-right">INR {number(portfolio.valueInr)}</td>
                      <td>{portfolio.valuationComplete ? "Complete" : "Missing INR valuation"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {headline.holdingsCount} holdings · {headline.portfolioCount} portfolios · {headline.missingInrValuations} missing INR valuations
            </p>
          </div>
        )}

        {loading && !diagnostics ? (
          <div className="mt-4 rounded-md border p-4 text-sm text-muted-foreground" role="status">Loading LRS diagnostics…</div>
        ) : error ? (
          <div className="mt-4 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive" role="alert">
            Diagnostics could not be loaded: {error.message}
          </div>
        ) : !diagnostics ? (
          <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
            This response did not include diagnostics. Refresh after the diagnostics service is available.
          </div>
        ) : diagnostics.lineages.length === 0 ? (
          <div className="mt-4 rounded-md border p-4 text-sm text-muted-foreground">No holding lineages were evaluated for the current filters.</div>
        ) : lineages.length === 0 ? (
          <div className="mt-4 rounded-md border p-4 text-sm text-muted-foreground">No diagnostics match “{search}”.</div>
        ) : (
          <div className="mt-4 space-y-3">
            {lineages.map(lineage => (
              <Lineage
                key={lineage.holdingId}
                lineage={lineage}
                canEdit={!!editableHoldingIds?.has(lineage.holdingId)}
                onEditHistory={onEditHistory}
              />
            ))}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Lineage({
  lineage,
  canEdit,
  onEditHistory,
}: {
  lineage: LrsDiagnosticLineage;
  canEdit: boolean;
  onEditHistory?: (holdingId: string) => void;
}) {
  const buyTotals = lineage.selectedRows.reduce<Record<string, number>>((totals, row) => {
    if (String(row.action).toUpperCase() !== "BUY" || row.amount == null || !Number.isFinite(Number(row.amount))) return totals;
    const currency = row.currency || "Unknown currency";
    totals[currency] = (totals[currency] || 0) + Math.abs(Number(row.amount));
    return totals;
  }, {});
  const terminal = lineage.terminal;
  const counts = lineage.counts || { stored: 0, current: 0, candidate: 0, selected: 0 };

  return (
    <details className="rounded-md border bg-card" data-testid={`lrs-diagnostic-${lineage.holdingId}`}>
      <summary className="flex cursor-pointer list-none items-start gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <ChevronDown className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{lineage.name || "Unnamed holding"}</span>
            <Badge variant="outline" className={statusClasses(lineage.status)}>{lineage.status}</Badge>
            {lineage.investmentType && <Badge variant="outline">{lineage.investmentType}</Badge>}
          </div>
          <p className="mt-1 text-sm">
            <span className="font-medium">Stage: {lineage.stage || "Not reported"}</span>
            {" · "}
            <span className={lineage.status === "included" ? "text-muted-foreground" : "text-amber-900"}>
              {lineage.reason || (lineage.status === "included" ? "Included in aggregate XIRR." : "No reason was reported.")}
            </span>
          </p>
        </div>
      </summary>
      <div className="space-y-4 border-t p-4">
        <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="Stored historical rows" value={counts.stored} />
          <Metric label="Current rows" value={counts.current} />
          <Metric label="Candidate rows" value={counts.candidate} />
          <Metric label="Selected rows" value={counts.selected} />
        </div>

        <div className="rounded-md border p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Current terminal valuation</p>
          {terminal ? (
            <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="Current value" value={`${terminal.currency || "—"} ${number(terminal.currentValue)}`} />
              <Metric label="Valuation date" value={terminal.valuationDate || "—"} />
              <Metric label="Terminal / valuation quantity" value={`${number(terminal.quantity)} / ${number(terminal.valuationQuantity)}`} />
              <Metric label="Position state" value={terminal.isActive ? "Active" : "Exited / inactive"} />
            </div>
          ) : <p className="mt-2 text-sm text-muted-foreground">No terminal valuation was reported.</p>}
        </div>

        {lineage.quantityEvidence && (
          <div className="rounded-md border p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Quantity reconciliation</p>
            <p className="mt-2 text-sm">
              Purchased {number(lineage.quantityEvidence.purchased)} · Sold {number(lineage.quantityEvidence.sold)} · Projected {number(lineage.quantityEvidence.projected)} · Terminal {number(lineage.quantityEvidence.terminal)} · Valuation {number(lineage.quantityEvidence.valuation)}
            </p>
          </div>
        )}

        {[...(lineage.reviewFlags || []), ...(lineage.warnings || [])].length > 0 && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
            <p className="font-semibold">Evidence review warning</p>
            {[...new Set([...(lineage.reviewFlags || []), ...(lineage.warnings || [])])].map(flag => (
              <p key={flag} className="mt-1">
                {flag === "possible_unrecorded_corporate_action_review"
                  ? "Possible unrecorded corporate action: multiple BUY prices on one date differ materially. Review the stored evidence; no split adjustment has been estimated."
                  : flag}
              </p>
            ))}
          </div>
        )}

        <div>
          <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-sm font-semibold">Selected historical evidence ledger</p>
              <p className="text-xs text-muted-foreground">
                Historical trade/value dates are shown separately from the current terminal valuation above.
              </p>
            </div>
            {onEditHistory && (
              <Button
                size="sm"
                variant="outline"
                disabled={!canEdit}
                title={canEdit ? "Open purchase, sale, and dividend history" : "This historical lineage has no editable current holding"}
                onClick={() => onEditHistory(lineage.holdingId)}
              >
                Edit history
              </Button>
            )}
          </div>
          {Object.keys(buyTotals).length > 0 && (
            <p className="mb-2 text-xs">
              <strong>Recorded buy amounts:</strong>{" "}
              {Object.entries(buyTotals).map(([currency, total]) => `${currency} ${number(total)}`).join(" · ")}
            </p>
          )}
          <p className="mb-2 text-xs text-muted-foreground">
            Buy totals are simple sums of stored native amounts by currency. Prices are shown as stored; no split adjustment, inferred cost, or heuristic correction is applied.
          </p>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-xs [&_td]:whitespace-nowrap [&_td]:p-2 [&_th]:whitespace-nowrap [&_th]:p-2">
              <thead><tr className="border-b bg-muted/50 text-left">
                <th>Trade date</th><th>Value date</th><th>Action</th><th>Leg</th><th>Units</th><th>Unit price</th><th>Units × price</th><th>Native amount</th><th>Signed cash</th><th>Currency</th><th>Evidence ID</th>
              </tr></thead>
              <tbody>
                {lineage.selectedRows.length === 0 ? (
                  <tr><td colSpan={11} className="text-muted-foreground">No evidence rows were selected.</td></tr>
                ) : lineage.selectedRows.map(row => (
                  <tr key={row.id} className="border-b last:border-0">
                    <td>{row.tradeDate || "—"}</td><td>{row.valueDate || "—"}</td><td>{row.action || "—"}</td>
                    <td>{row.legKind || "—"}</td><td className="text-right">{number(row.units)}</td>
                    <td className="text-right">{number(row.price)}</td><td className="text-right">{number(row.unitPriceProduct)}</td><td className="text-right">{number(row.amount)}</td>
                    <td className="text-right">{number(row.signedCashAmount)}</td><td>{row.currency || "—"}</td>
                    <td className="font-mono">{row.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </details>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div><p className="text-muted-foreground">{label}</p><p className="font-medium">{value}</p></div>;
}