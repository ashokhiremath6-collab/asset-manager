/** Read-only POSTs must not invalidate their own signed review or cause loops. */
export function isWorkspaceWrite(method: string, pathname: string): boolean {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase())) return false;
  if (!pathname.startsWith("/api/")) return false;
  if (/^\/api\/(auth|login|logout|register|forgot-password|reset-password|user|telemetry|analytics)(\/|$)/.test(pathname)) return false;
  if (method.toUpperCase() !== "POST") return true;
  if (/^\/api\/(portfolio-intelligence|mf-decision-engine|forecast)(\/|$)/.test(pathname)) return false;
  // Both endpoints only prepare a review; neither commits a statement.
  if (/^\/api\/snapshots\/(?:upload|recheck)-wealth-register$/.test(pathname)) return false;
  return !/(?:^|[/-])(preview|parse|search|calculate|chat|ask|query|download|export|compare|suggest-peers|summary)(?:\/|$)/.test(pathname);
}

/** Never regenerate a signed review, discard a draft, or replay a mutation. */
export function isWorkspaceDataQuery(key: readonly unknown[]): boolean {
  const root = String(key[0] || "");
  return !!root &&
    !/(?:preview|review|parse-session)/i.test(root) &&
    !/^\/api\/(user|auth|workspace\/revision)(\/|$)/.test(root);
}

export function isWorkspaceSourceQuery(key: readonly unknown[]): boolean {
  const root = String(key[0] || "");
  return ["holdings", "portfolio-snapshots", "equity-line-holdings", "/api/portfolios", "entities", "/api/entities"].includes(root) ||
    /\/(snapshots|holdings)$/.test(root);
}

export function isWorkspaceIndexQuery(key: readonly unknown[]): boolean {
  const root = String(key[0] || "");
  return ["portfolio-snapshots", "/api/portfolios", "entities", "/api/entities"].includes(root) ||
    /\/snapshots$/.test(root);
}