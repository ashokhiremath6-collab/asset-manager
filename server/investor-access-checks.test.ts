import assert from "node:assert/strict";
import test from "node:test";
import { runInvestorAccessChecks } from "@shared/investor-access-checks";

const view = {
  label: "Synthetic owner", status: "active", preview: false,
  categories: ["Private Investments"], positions: [{ id: "own", name: "Synthetic holding", currentValue: 10 }],
};
const fixture = (override?: (url: string, options: RequestInit) => Response | undefined) => {
  const requests: { url: string; options: RequestInit }[] = [];
  const fetcher = (async (url: string, options: RequestInit) => {
    requests.push({ url, options });
    const changed = override?.(url, options);
    if (changed) return changed;
    if (url === "/api/user") return Response.json({ investorOnly: true });
    if (url.startsWith("/api/investor-view")) {
      return options.credentials === "omit" ? Response.json({}, { status: 401 }) :
        Response.json(view, { headers: { "Cache-Control": "private, no-store" } });
    }
    return Response.json({}, { status: 403 });
  }) as typeof fetch;
  return { requests, fetcher };
};

test("live checks are read-only, uncached, bounded and retain explicit manual checks", async () => {
  const { requests, fetcher } = fixture();
  const result = await runInvestorAccessChecks(fetcher);
  assert.equal(result.checks.filter(c => c.status === "fail").length, 0);
  assert.ok(result.checks.some(c => c.status === "not_tested"));
  assert.ok(requests.every(r => r.options.method === "GET" && r.options.cache === "no-store" && !!r.options.signal));
  assert.ok(requests.some(r => r.options.credentials === "omit"));
});
test("administrator login stops checks instead of passing an owner preview", async () => {
  const { requests, fetcher } = fixture(url => url === "/api/user" ? Response.json({ investorOnly: false }) : undefined);
  const result = await runInvestorAccessChecks(fetcher);
  assert.equal(result.checks[0].status, "fail");
  assert.equal(requests.length, 1);
});
test("404, 500 and successful forbidden reads are failures, never evidence of denial", async () => {
  for (const status of [200, 404, 500]) {
    const { fetcher } = fixture(url => url === "/api/dashboard" ? Response.json({}, { status }) : undefined);
    const result = await runInvestorAccessChecks(fetcher);
    assert.equal(result.checks.find(c => c.id === "dashboard")?.status, "fail");
  }
});
test("scope expansion and missing private cache headers are reported without exposing response contents", async () => {
  const { fetcher } = fixture((url, options) => {
    if (url.includes("?")) return Response.json({ ...view, positions: [...view.positions, { id: "other", name: "DO_NOT_EXPOSE" }] });
    if (url === "/api/investor-view" && options.credentials !== "omit") return Response.json(view);
  });
  const result = await runInvestorAccessChecks(fetcher);
  assert.equal(result.checks.find(c => c.id === "scope-override")?.status, "fail");
  assert.equal(result.checks.find(c => c.id === "private-response")?.status, "fail");
  assert.ok(!JSON.stringify(result).includes("DO_NOT_EXPOSE"));
});
test("expired/revoked access is reported as a failure and scope comparison is not tested", async () => {
  const { fetcher } = fixture((url, options) => url.startsWith("/api/investor-view") && options.credentials !== "omit"
    ? Response.json({}, { status: 404, headers: { "Cache-Control": "private, no-store" } }) : undefined);
  const result = await runInvestorAccessChecks(fetcher);
  assert.equal(result.checks.find(c => c.id === "own-view")?.status, "fail");
  assert.equal(result.checks.find(c => c.id === "scope-override")?.status, "not_tested");
});
