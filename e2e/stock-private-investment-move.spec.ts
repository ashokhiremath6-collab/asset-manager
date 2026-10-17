import { expect, test } from "@playwright/test";

for (const fail of [false, true]) test(`Jagruti reviewed transfer ${fail ? "keeps review on rejection" : "confirms once from the three-dot menu"}`, async ({ page }) => {
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  const holding = { id: "jagruti", snapshotId: "snapshot", portfolioId: "direct", companyName: "Jagruti Rehab Centre",
    entityId: "owner", entityName: "Test Owner", currency: "INR", quantity: 20, avgCost: 11,
    marketPrice: 22, purchaseValue: 220, currentValue: 440, purchaseDate: "2026-01-01" };
  let moved = false, submissions = 0;
  let release: (() => void) | undefined;
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner", name: "Test Owner" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([{ id: "direct", name: "Direct Equity", type: "DIRECT_EQUITY" }])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history?*", route => route.fulfill(json({ currencies: [] })));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill(json([{
    id: "snapshot", asOfDate: "2026-09-15", sourceName: "Test statement", totalValue: moved ? 0 : 440,
  }])));
  await page.route("**/api/direct-stocks/snapshot-index", route => route.fulfill(json([{
    snapshotId: "snapshot", snapshotDate: "2026-09-15", portfolioId: "direct", portfolioName: "Direct Equity",
    holdings: [holding],
  }])));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill(json(moved ? [] : [holding])));
  await page.route("**/api/holdings/jagruti/private-investment-move-preview", route => route.fulfill(json({
    holdingId: holding.id, reviewToken: "a".repeat(64), name: holding.companyName, entityId: holding.entityId,
    entityName: holding.entityName, currency: "INR", quantity: 20, avgCost: 11, marketPrice: 22,
    purchaseValue: 220, currentValue: 440, purchaseDate: "2026-01-01", valuationDate: "2026-09-15",
    cashFlowCount: 2, valuationCount: 2,
  })));
  await page.route("**/api/holdings/jagruti/move-to-private-investments", async route => {
    submissions++;
    expect(route.request().postDataJSON()).toEqual({ reviewToken: "a".repeat(64) });
    await new Promise<void>(resolve => { release = resolve; });
    if (fail) return route.fulfill({ status: 409, ...json({ message: "The source changed after review. Close and reopen the transfer." }) });
    moved = true;
    return route.fulfill(json({ id: "private-jagruti", sourceHoldingId: holding.id }));
  });
  await page.goto("/direct-stocks-scope-test.html");
  await page.getByTestId("button-de-row-menu-jagruti").click();
  await page.getByRole("menuitem", { name: "Move to Private Investments", exact: true }).click();
  const dialog = page.getByTestId("stock-private-move-dialog");
  await expect(dialog.getByText("Test Owner", { exact: true })).toBeVisible();
  await expect(dialog).toContainText("₹440");
  const confirm = dialog.getByRole("button", { name: "Move to Private Investments", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox", { name: "Confirm reviewed transfer" }).check();
  await confirm.click();
  const pending = dialog.getByRole("button", { name: "Moving…", exact: true });
  await expect(pending).toBeDisabled();
  await expect(pending.locator(".animate-spin")).toBeVisible();
  await expect.poll(() => !!release).toBe(true);
  release!();
  if (fail) {
    await expect(dialog.getByRole("alert")).toContainText("source changed after review");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("checkbox")).toBeChecked();
  } else {
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("button-de-row-menu-jagruti")).toHaveCount(0);
    // This fixture mounts Portfolio without the application's global toaster.
    // Verify the actual committed UI result rather than an unmounted toast.
  }
  expect(submissions).toBe(1);
});
