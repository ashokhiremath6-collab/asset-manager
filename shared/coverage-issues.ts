export type CoverageIssueCode =
  | "IDENTIFIER_REQUIRED"
  | "AMBIGUOUS_IDENTITY"
  | "NO_PRICE_NEAR_BOUNDARY"
  | "QUANTITY_EVIDENCE_INVALID"
  | "MISSING_END_POSITION"
  | "MISSING_PMS_STATEMENT"
  | "MISSING_INCEPTION_EVIDENCE"
  | "FLOW_AFTER_LAST_STATEMENT"
  | "ENTITY_ATTRIBUTION_AMBIGUOUS"
  | "ENTITY_RETAG"
  | "MISSING_DATED_VALUATION"
  | "UNSUPPORTED_ASSET_CLASS"
  | "CURRENCY_SEPARATED"
  | "OTHER_COVERAGE_GAP";

export type CoverageRemediationAction =
  | "RESOLVE_IDENTITIES"
  | "IMPORT_PMS_STATEMENTS"
  | "ADD_DATED_VALUATIONS"
  | "REVIEW_TRANSACTIONS"
  | "REVIEW_ENTITY_ATTRIBUTION"
  | "REVIEW_COVERAGE";

export interface CoverageIssue {
  code: CoverageIssueCode;
  severity: "info" | "warning" | "error";
  action: CoverageRemediationAction;
  assetClass: string | null;
  boundary: "opening" | "closing" | "period" | null;
  count: number;
  summary: string;
  affectedKeys: string[];
  details: Array<{
    key: string;
    name: string;
    reason: string;
    accountId?: string | null;
    accountName?: string | null;
  }>;
}

type CoverageRow = {
  key: string;
  name: string;
  assetClass: string;
  accountId?: string | null;
  accountName?: string | null;
  status?: string;
  reasons?: string[];
};

type IssueSeed = Omit<CoverageIssue, "count" | "summary" | "affectedKeys" | "details">;

function classify(reason: string, assetClass: string): IssueSeed {
  const text = reason.toLowerCase();
  const boundary = text.includes("opening") || text.includes("period start") || text.includes("near ")
    ? "opening"
    : text.includes("closing") || text.includes("period end") || text.includes("no longer in statements")
      ? "closing"
      : "period";

  if (text.includes("no stable identifier") || text.includes("no exact identifier") || text.includes("identifier") && text.includes("required")) {
    return { code: "IDENTIFIER_REQUIRED", severity: "error", action: "RESOLVE_IDENTITIES", assetClass, boundary };
  }
  if (text.includes("ambiguous") && text.includes("identit")) {
    return { code: "AMBIGUOUS_IDENTITY", severity: "error", action: "RESOLVE_IDENTITIES", assetClass, boundary };
  }
  if (text.includes("no price available") || text.includes("historical price") || text.includes("nav") && text.includes("unavailable")) {
    return { code: "NO_PRICE_NEAR_BOUNDARY", severity: "error", action: "REVIEW_COVERAGE", assetClass, boundary };
  }
  if (text.includes("incomplete or inconsistent quantity evidence") || text.includes("quantity evidence")) {
    return { code: "QUANTITY_EVIDENCE_INVALID", severity: "error", action: "REVIEW_TRANSACTIONS", assetClass, boundary };
  }
  if (text.includes("no recorded sale") || text.includes("missing end position")) {
    return { code: "MISSING_END_POSITION", severity: "error", action: "REVIEW_TRANSACTIONS", assetClass, boundary: "closing" };
  }
  if (assetClass === "PMS" && (text.includes("no pms statement") || text.includes("no statement near"))) {
    return { code: "MISSING_PMS_STATEMENT", severity: "error", action: "IMPORT_PMS_STATEMENTS", assetClass, boundary };
  }
  if (assetClass === "PMS" && (text.includes("cannot tell when this fund began") || text.includes("inception cannot be verified"))) {
    return { code: "MISSING_INCEPTION_EVIDENCE", severity: "error", action: "IMPORT_PMS_STATEMENTS", assetClass, boundary: "opening" };
  }
  if (assetClass === "PMS" && text.includes("cash flow") && text.includes("after its")) {
    return { code: "FLOW_AFTER_LAST_STATEMENT", severity: "error", action: "IMPORT_PMS_STATEMENTS", assetClass, boundary: "closing" };
  }
  if (text.includes("no entity attribution") || text.includes("multiple entities hold")) {
    return { code: "ENTITY_ATTRIBUTION_AMBIGUOUS", severity: "error", action: "REVIEW_ENTITY_ATTRIBUTION", assetClass, boundary: "period" };
  }
  if (text.includes("entity attribution changed")) {
    return { code: "ENTITY_RETAG", severity: "error", action: "REVIEW_ENTITY_ATTRIBUTION", assetClass, boundary: "period" };
  }
  if (text.includes("dated valuation") || text.includes("dated balance")) {
    return { code: "MISSING_DATED_VALUATION", severity: "error", action: "ADD_DATED_VALUATIONS", assetClass, boundary };
  }
  if (text.includes("no dated valuation history") || text.includes("unsupported")) {
    return { code: "UNSUPPORTED_ASSET_CLASS", severity: "error", action: "ADD_DATED_VALUATIONS", assetClass, boundary: "period" };
  }
  return { code: "OTHER_COVERAGE_GAP", severity: "warning", action: "REVIEW_COVERAGE", assetClass, boundary };
}

function issueSummary(seed: IssueSeed, count: number): string {
  const plural = count === 1 ? "" : "s";
  switch (seed.action) {
    case "RESOLVE_IDENTITIES":
      return `Resolve ${count} instrument identit${count === 1 ? "y" : "ies"}`;
    case "IMPORT_PMS_STATEMENTS":
      return `Import evidence for ${count} PMS fund${plural}`;
    case "ADD_DATED_VALUATIONS":
      return `Add dated valuations for ${count} record${plural}`;
    case "REVIEW_TRANSACTIONS":
      return `Review transaction evidence for ${count} holding${plural}`;
    case "REVIEW_ENTITY_ATTRIBUTION":
      return `Review ownership for ${count} holding${plural}`;
    default:
      return `Review ${count} coverage gap${plural}`;
  }
}

export function buildCoverageIssues(
  rows: CoverageRow[],
  excludedAssetClasses: Array<{ assetClass: string; reason: string }> = [],
): CoverageIssue[] {
  const groups = new Map<string, { seed: IssueSeed; details: CoverageIssue["details"] }>();
  const add = (row: CoverageRow, reason: string) => {
    const seed = classify(reason, row.assetClass);
    const groupKey = [seed.code, seed.assetClass || "", seed.boundary || "", seed.action].join("|");
    const group = groups.get(groupKey) || { seed, details: [] };
    if (!group.details.some((detail) => detail.key === row.key)) {
      group.details.push({
        key: row.key,
        name: row.name,
        reason,
        accountId: row.accountId,
        accountName: row.accountName,
      });
    }
    groups.set(groupKey, group);
  };

  for (const row of rows) {
    if (row.status === "ok") continue;
    for (const reason of row.reasons || ["This record could not be valued for the period."]) add(row, reason);
  }
  for (const excluded of excludedAssetClasses) {
    add({
      key: `excluded:${excluded.assetClass}`,
      name: excluded.assetClass,
      assetClass: excluded.assetClass,
      status: "unavailable",
    }, excluded.reason);
  }

  return Array.from(groups.values())
    .map(({ seed, details }) => ({
      ...seed,
      count: details.length,
      summary: issueSummary(seed, details.length),
      affectedKeys: details.map((detail) => detail.key),
      details,
    }))
    .sort((a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1)
      || a.action.localeCompare(b.action)
      || (a.assetClass || "").localeCompare(b.assetClass || ""));
}