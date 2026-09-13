export default function PmsCapitalReview({ evidence }: { evidence: any }) {
  if (!evidence) return <p className="text-xs text-muted-foreground">Initial investment is the original contribution, not holdings cost or net capital. Later statements cannot change previously confirmed initial capital.</p>;
  return <div className="rounded border bg-muted/40 p-3 text-xs space-y-1" data-testid="pms-capital-review">
    <p className="font-medium">Recognised report: {String(evidence.statementKind).replace(/_/g, " ")}</p>
    <p>{evidence.initialInvestment != null
      ? `Explicit initial investment: ${Number(evidence.initialInvestment).toLocaleString("en-IN")} (${evidence.initialInvestmentLabel})`
      : "No initial investment in this report. Previously recorded capital will be preserved; if unknown, it stays unavailable."}</p>
    {evidence.holdingsCost != null && <p>Holdings cost: {Number(evidence.holdingsCost).toLocaleString("en-IN")} — not contributed capital.</p>}
    {evidence.unrealizedGain != null && <p>Statement unrealised gain/loss: {Number(evidence.unrealizedGain).toLocaleString("en-IN")}</p>}
    <p>For holdings reports, complete cost + unrealised gain must equal market value. Conflicting initial capital is blocked, not overwritten.</p>
  </div>;
}