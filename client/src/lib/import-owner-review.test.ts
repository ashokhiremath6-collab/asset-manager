import test from "node:test";
import assert from "node:assert/strict";
import { fetchWithImportOwnerReview } from "./import-owner-review";

test("reviewed retry requires explicit in-app owner selection", async () => {
  const previous = globalThis.window;
  let confirmations = 0;
  (globalThis as any).window = {
    location: { origin: "https://example.test" },
  };
  const requests: any[] = [];
  const send = (async (_url: any, init: any) => {
    requests.push(JSON.parse(init.body));
    return requests.length === 1 ? Response.json({
      code: "IMPORT_OWNER_REVIEW_REQUIRED",
      issues: [{ name: "Expanded Name", candidates: [{ id: "owner", name: "Saved Name" }] }],
    }, { status: 409 }) : Response.json({ saved: true });
  }) as typeof fetch;
  try {
    const response = await fetchWithImportOwnerReview(send, "/api/debt-funds/import-confirm", {
      method: "POST", body: JSON.stringify({ funds: [{ entityName: "Expanded Name", currentValue: 123 }] }),
    }, async issues => {
      confirmations++;
      assert.equal(issues[0].source, "Expanded Name");
      return { "Expanded Name": "owner" };
    });
    assert.equal(response.status, 200);
    assert.equal(confirmations, 1);
    assert.deepEqual(requests[1], { funds: [{ entityName: "Expanded Name", currentValue: 123 }],
      _importOwnerReview: { "Expanded Name": "owner" } });
  } finally { (globalThis as any).window = previous; }
});

test("cancel, changed review, ordinary conflicts and uncertain writes never automatically retry", async () => {
  const previous = globalThis.window;
  (globalThis as any).window = { location: { origin: "https://example.test" }, prompt: () => null, confirm: () => false };
  try {
    for (const payload of [
      { code: "IMPORT_OWNER_REVIEW_REQUIRED", issues: [{ name: "X", candidates: [] }] },
      { code: "PROTECTED_HISTORY", message: "Review history" },
    ]) {
      let calls = 0;
      const send = (async () => { calls++; return Response.json(payload, { status: 409 }); }) as typeof fetch;
      assert.equal((await fetchWithImportOwnerReview(send, "/api/private-equity/bulk-create", {
        method: "POST", body: "{}",
      }, async () => null)).status, 409);
      assert.equal(calls, 1);
    }
    let calls = 0;
    await assert.rejects(fetchWithImportOwnerReview((async () => {
      calls++; throw new Error("Network result uncertain");
    }) as typeof fetch, "/api/real-estate/import", { method: "POST", body: "{}" }));
    assert.equal(calls, 1);
  } finally { (globalThis as any).window = previous; }
});
