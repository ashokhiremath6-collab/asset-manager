import { expect, test } from "@playwright/test";

test("existing holding correction reviews linked costs and retains a failed correction for retry", async ({ page }) => {
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner", name: "Owner A" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([{ id: "direct", name: "Direct Stocks", type: "DIRECT_EQUITY" }])));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill(json([{ id: "snapshot", asOfDate: "2026-08-02", totalValue: 10000 }])));
  await page.route("**/api/direct-stocks/snapshot-index", route => route.fulfill(json([{
    portfolioId: "direct", portfolioName: "Direct Stocks", snapshotId: "snapshot", snapshotDate: "2026-08-02",
    holdings: [{ id: "child", entityId: "owner", entityName: "Owner A" }],
  }])));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill(json([{
    id: "child", snapshotId: "snapshot", companyName: "Allotted shares", entityId: "owner",
    quantity: 200, currentValue: 10000, purchaseValue: 3000, avgCost: 15, currency: "INR", purchaseDate: "2025-01-15",
  }])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill(json({ currencies: [] })));
  await page.route("**/api/holding-corrections/equity_holding/child", route => route.fulfill(json({
    version: 1, sourceKind: "TRANSACTION_DERIVED", editableIdentityFields: ["isin", "accountId", "description"],
  })));
  const base = {
    currency: "INR", originalCost: 10000, allocationPercent: 30,
    retainedCost: 7000, carriedCost: 3000, fractionalCost: 0, expectedVersion: "a".repeat(64),
    source: { name: "Original shares", quantity: 200, beforeCost: 7000, afterCost: 7000 },
    target: { name: "Allotted shares", quantity: 200, beforeCost: 3000, afterCost: 3000, avgCost: 15 },
  };
  const bodies: any[] = [];
  await page.route("**/api/holding-corrections/equity_holding/child/demerger-cost*", async route => {
    if (route.request().method() === "POST") {
      bodies.push(route.request().postDataJSON());
      if (bodies.length === 1) return route.fulfill({ ...json({ message: "Temporary save failure" }), status: 409 });
      return route.fulfill(json(base));
    }
    const value = new URL(route.request().url()).searchParams.get("purchaseValue");
    return route.fulfill(json(value ? { ...base, allocationPercent: 40, retainedCost: 6000, carriedCost: 4000,
      source: { ...base.source, afterCost: 6000 }, target: { ...base.target, afterCost: 4000, avgCost: 20 },
    } : base));
  });
  await page.goto("/direct-stocks-scope-test.html");
  await page.getByRole("button", { name: "Allotted shares actions" }).click();
  await page.getByRole("menuitem", { name: "Edit entry", exact: true }).click();
  await page.getByRole("button", { name: "Correct demerger purchase / average cost" }).click();
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Correct linked demerger cost" }) });
  await dialog.getByLabel("Enter cost as").selectOption("AVERAGE");
  await dialog.getByLabel("Revised demerger cost").fill("20");
  await dialog.getByLabel("Demerger cost correction reason").fill("Reviewed published allocation");
  await dialog.getByRole("button", { name: "Review both costs" }).click();
  await expect(dialog).toContainText("7,000 → INR 6,000");
  await expect(dialog).toContainText("3,000 → INR 4,000");
  expect(bodies).toHaveLength(0);
  await dialog.getByRole("button", { name: "Confirm linked cost correction" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Temporary save failure");
  await dialog.getByRole("button", { name: "Confirm linked cost correction" }).click();
  await expect(dialog).toHaveCount(0);
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[0].purchaseValue).toBe(4000);
  expect(bodies[0].reason).toBe("Reviewed published allocation");
});
