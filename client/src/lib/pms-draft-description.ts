import { formatAssetDate } from "../../../shared/asset-date";

type Portfolio = { id: string; name: string; entityId?: string | null; currency?: string | null };
type Entity = { id: string; name: string };

/** Only the application receipt establishes what was saved, not parser output. */
export function pmsDraftDescription(
  draft: { status: string; portfolioId?: string | null; appliedResult?: any; issues?: string[] | null },
  portfolios: Portfolio[],
  entities: Entity[],
): string[] {
  if (draft.status !== "APPLIED") {
    if (draft.status !== "NEEDS_REVIEW") return ["Not applied — no financial changes have been saved from this draft."];
    const reasons = [...new Set((draft.issues || []).filter(issue => typeof issue === "string").map(issue => issue.trim()).filter(Boolean))];
    return [
      "Awaiting review — this draft has not been applied.",
      ...reasons.map(reason => `Review reason: ${reason}`),
      reasons.length
        ? "Select this draft to compare the original statement with the extracted figures, correct anything needed and confirm the review."
        : "Review reason not recorded. Select this draft to inspect its details before applying.",
    ];
  }
  const result = draft.appliedResult || {};
  const portfolio = portfolios.find(p => p.id === (result.portfolioId || draft.portfolioId));
  const entityId = result.entityId ?? portfolio?.entityId;
  const owner = entities.find(e => e.id === entityId)?.name;
  const currency = result.currency || portfolio?.currency;
  const amount = result.currentValue;
  const lines = [
    `Applied to: ${result.portfolioName || portfolio?.name || "Portfolio name unavailable"} · ${owner || (entityId ? "Owner name unavailable" : "Owner not recorded")}`,
    `Statement date: ${result.asOfDate ? formatAssetDate(result.asOfDate) : "Not recorded in this receipt"}`,
    `Saved valuation: ${amount != null && Number.isFinite(Number(amount))
      ? `${currency || "Currency not recorded"} ${Number(amount).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
      : "Not recorded in this receipt"}`,
  ];
  if (Object.prototype.hasOwnProperty.call(result, "irrPct")) {
    lines.push(`Statement-reported XIRR: ${result.irrPct == null ? "Not supplied" : `${Number(result.irrPct).toFixed(2)}%`}`);
  }
  lines.push(typeof result.flowsAdded === "number"
    ? `Cash-flow entries added: ${result.flowsAdded}${typeof result.flowsSkipped === "number" ? ` · Already recorded, not added again: ${result.flowsSkipped}` : ""}`
    : "Cash-flow changes: not recorded in this older receipt; this status alone does not confirm transactions were added.");
  if (result.snapshotId) lines.push(`Saved statement reference: ${result.snapshotId}`);
  return lines;
}
