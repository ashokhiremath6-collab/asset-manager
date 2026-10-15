import { statementGapDays } from "@shared/statement-date";

export function StatementDatePolicy({ approximateCombined = true }: { approximateCombined?: boolean }) {
  return <p className="text-xs text-muted-foreground">
    Statement-based evidence: each investment uses its nearest saved valuation (earlier on a tie).
    It may be before or after your selected date. XIRR uses the actual valuation dates and recorded cash
    flows after the actual opening through the actual closing, not an exact return between your selected dates.
    Missing evidence remains unavailable. {approximateCombined
      ? "Combined XIRR permits differing statement windows as an estimate. Partial estimates exclude unavailable investments; source dates and exclusions are disclosed. Long date gaps can materially affect the estimate."
      : "Combined XIRR requires complete evidence and a common actual window."}
  </p>;
}

export function StatementDateBasis({ from, to, opening, closing }: {
  from: string; to: string; opening: string | null; closing: string | null;
}) {
  return <p className="mt-2 text-xs text-muted-foreground" data-testid="statement-date-basis">
    Actual opening: {opening || "Unavailable"}{opening && ` (${statementGapDays(from, opening)} days from selection)`}.
    {" "}Actual closing: {closing || "Unavailable"}{closing && ` (${statementGapDays(to, closing)} days from selection)`}.
  </p>;
}
