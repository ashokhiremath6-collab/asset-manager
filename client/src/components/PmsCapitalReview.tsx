export default function PmsCapitalReview({ evidence }: { evidence: any }) {
  if (!evidence) return <p className="text-xs text-muted-foreground">Initial investment is the original contribution, not holdings cost or net capital. Later statements cannot change previously confirmed initial capital.</p>;
  const isHoldingsSnapshot = evidence.statementKind === "holdings";
  const extractedFlows = evidence.cashFlowEvidence?.flows?.length || 0;
  return <div className="rounded border bg-muted/40 p-3 text-xs space-y-1" data-testid="pms-capital-review">
    <p className="font-medium">{isHoldingsSnapshot ? "Holdings snapshot ready to save" : `Recognised report: ${String(evidence.statementKind).replace(/_/g, " ")}`}</p>
    {isHoldingsSnapshot
      ? <p>The statement date and closing value will be saved as a dated portfolio snapshot. Previously recorded capital and manually entered investment history will be preserved.</p>
      : <p>{evidence.initialInvestment != null
        ? `Explicit initial investment: ${Number(evidence.initialInvestment).toLocaleString("en-IN")} (${evidence.initialInvestmentLabel})`
        : "No initial investment in this report. Previously recorded capital will be preserved; if unknown, it stays unavailable."}</p>}
    {evidence.holdingsCost != null && <p>Holdings cost: {Number(evidence.holdingsCost).toLocaleString("en-IN")} — not contributed capital.</p>}
    {evidence.unrealizedGain != null && <p>Statement unrealised gain/loss: {Number(evidence.unrealizedGain).toLocaleString("en-IN")}</p>}
    {isHoldingsSnapshot && <p className="text-muted-foreground">No investment-history action is required for this snapshot.</p>}
    {evidence.cashFlowEvidence?.status && extractedFlows > 0 && <div className="border-t pt-2 mt-2 space-y-1" data-testid="pms-history-coverage">
      <p>Dated cash-flow extraction: {evidence.cashFlowEvidence.flows?.length || 0} rows from {evidence.cashFlowEvidence.pagesReviewed?.length || 0} of {evidence.cashFlowEvidence.pageCount || 0} supplied pages.</p>
      <p>{evidence.cashFlowEvidence.status === "extracted"
        ? "All supplied pages reviewed. These rows will be combined with retained earlier history; repeated rows are skipped."
        : "Extraction needs review. This does not mean cash-flow history is absent from the manager's statement. Existing statement returns and saved history are preserved."}</p>
      {evidence.cashFlowEvidence.issues?.map((issue: string, i: number) => <p key={i} className="text-amber-700 dark:text-amber-400">{issue}</p>)}
    </div>}
  </div>;
}