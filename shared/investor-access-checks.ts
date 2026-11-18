export type AccessCheck = {
  id: string;
  label: string;
  status: "pass" | "fail" | "not_tested";
  detail: string;
};
export type AccessCheckReport = { checkedAt: string; checks: AccessCheck[] };

const blockedReads = [
  ["dashboard", "Family-wide dashboard", "/api/dashboard"],
  ["entities", "Other investment owners", "/api/entities"],
  ["portfolios", "Workspace portfolios", "/api/portfolios"],
  ["members", "Workspace membership", "/api/workspace/members"],
  ["access-management", "Investor access management", "/api/investor-access"],
  ["audit", "Workspace audit history", "/api/financial-audit"],
  ["documents", "Property documents", "/api/real-estate/00000000-0000-4000-8000-000000000001/documents/00000000-0000-4000-8000-000000000002"],
  ["reports", "Investment exports", "/api/aif/00000000-0000-4000-8000-000000000001/export"],
] as const;

// Only safe reads. Never send even a deliberately invalid financial write to
// the live application: a broken guard must not turn a test into a real change.
export async function runInvestorAccessChecks(
  fetcher: typeof fetch = fetch,
): Promise<AccessCheckReport> {
  const checks: AccessCheck[] = [];
  const add = (id: string, label: string, passed: boolean, detail: string) =>
    checks.push({ id, label, status: passed ? "pass" : "fail", detail });
  const request = (url: string, credentials: RequestCredentials = "include") =>
    fetcher(url, { method: "GET", credentials, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) });
  const report = () => ({ checkedAt: new Date().toISOString(), checks });
  let own: Record<string, unknown> | undefined;

  try {
    const response = await request("/api/user");
    const user = response.ok ? await response.json() : null;
    const restricted = response.status === 200 && user?.investorOnly === true;
    add("restricted-account", "Restricted account confirmed", restricted,
      restricted ? "This signed-in account is restricted." : "Use a separate restricted account, not the administrator preview.");
    if (!restricted) {
      checks.push({ id: "access-tests", label: "Access requests", status: "not_tested", detail: "No access tests were run with this account." });
      return report();
    }
  } catch {
    add("restricted-account", "Restricted account confirmed", false, "Could not verify the signed-in account. Sign in again and retry.");
    return report();
  }

  try {
    const response = await request("/api/investor-view");
    const data = response.status === 200 ? await response.json() : null;
    const valid = !!data && data.preview === false && data.status === "active" &&
      Array.isArray(data.positions) && Array.isArray(data.categories);
    add("own-view", "Assigned investor view available", valid,
      valid ? "The account can open its active, non-administrator investor view." : "Assigned investments could not be verified. Access may be revoked or unavailable.");
    if (valid) own = data;
    const privateResponse = /(?:^|,)\s*private\b/i.test(response.headers.get("cache-control") || "") &&
      /\bno-store\b/i.test(response.headers.get("cache-control") || "");
    add("private-response", "Investor response is not cacheable", privateResponse,
      privateResponse ? "The server marks this response private and no-store." : "Expected private, no-store response headers were not found.");
  } catch {
    add("own-view", "Assigned investor view available", false, "The investor view request failed. Retry after checking connectivity.");
  }

  for (const [id, label, path] of blockedReads) {
    try {
      const response = await request(path);
      add(id, `${label} denied`, response.status === 403,
        response.status === 403 ? "The restricted-account boundary denied this request." :
          `Expected an explicit access denial (403); received ${response.status}. Do not share access until investigated.`);
      await response.body?.cancel();
    } catch {
      add(id, `${label} denied`, false, "Request failed. A network error is not proof of isolation.");
    }
  }

  // Query parameters must not override the account-bound grant. Empty filters,
  // a different tenant/entity and includeUnassigned must not expand the view.
  if (own) {
    try {
      const forged = "00000000-0000-4000-8000-000000000001";
      const response = await request(`/api/investor-view?tenantId=${forged}&entityId=${forged}&entityIds=&includeUnassigned=1`);
      const data = response.status === 200 ? await response.json() : null;
      // Compare identities as well as amounts. Sorting avoids a false alarm
      // from an unordered database read; any market change requires a recheck.
      const signature = (value: any) => JSON.stringify({
        label: value.label, status: value.status, preview: value.preview,
        categories: [...value.categories].sort(),
        positions: [...value.positions].sort((a: any, b: any) => String(a.id).localeCompare(String(b.id))),
      });
      const unchanged = !!data && Array.isArray(data.positions) && Array.isArray(data.categories) && signature(own) === signature(data);
      add("scope-override", "Changed scope cannot widen access", unchanged,
        unchanged ? "Removing filters and supplying different owner/workspace parameters returned the same assigned view." :
          "The responses differed or could not be compared. Market updates can also change values; rerun, and investigate if it persists.");
    } catch {
      add("scope-override", "Changed scope cannot widen access", false, "Could not compare the two responses. This check has not passed.");
    }
  } else {
    checks.push({ id: "scope-override", label: "Changed scope cannot widen access", status: "not_tested", detail: "Requires an available assigned investor view." });
  }

  try {
    const response = await request("/api/investor-view", "omit");
    add("signed-out", "Signed-out access denied", response.status === 401,
      response.status === 401 ? "The same data endpoint required sign-in when called without session credentials." :
        `Expected sign-in required (401); received ${response.status}.`);
    await response.body?.cancel();
  } catch {
    add("signed-out", "Signed-out access denied", false, "The signed-out request failed. This does not count as a pass.");
  }
  checks.push({
    id: "manual-review", label: "Owner comparison, forwarding and revocation",
    status: "not_tested",
    detail: "The owner must compare holdings, try the link using another account, and revoke access while the recipient remains signed in. Write guards and two-workspace scenarios are covered separately by the automated test suite, not by this live read-only check.",
  });
  return report();
}
