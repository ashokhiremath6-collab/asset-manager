import { expect, test } from "@playwright/test";

test("April Excel import previews reviewed positions and saves only a dated historical snapshot", async ({ page }) => {
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  const original = {
    id: "current", asOfDate: "2026-09-15", totalValue: 2000, entityNames: ["Family Owner"],
  };
  const opening = {
    companyName: "Example Ltd", entityName: "Family Owner", isin: "INE123A01016",
    accountId: "DP-1", quantity: 25, marketPrice: 40, currentValue: 1000,
    currency: "INR", purchaseValue: null, purchaseDate: null, needsReview: false,
  };
  let uploadBody = "";
  let confirmation: any = null;
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner", name: "Family Owner" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill(json({ currencies: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([{ id: "stocks", name: "Direct Equity", type: "DIRECT_EQUITY" }])));
  await page.route("**/api/portfolios/stocks/snapshots", route => route.fulfill(json([original])));
  await page.route("**/api/snapshots/current/holdings", route => route.fulfill(json([{
    id: "current-stock", snapshotId: "current", ...opening, quantity: 50, currentValue: 2000,
  }])));
  await page.route("**/api/snapshots/upload", route => {
    uploadBody = route.request().postDataBuffer()?.toString() || "";
    return route.fulfill(json({
      preview: [opening], totalHoldings: 1, asOfDate: "2026-04-01",
      openingReviewReceipt: "signed-review",
    }));
  });
  await page.route("**/api/snapshots/confirm", route => {
    confirmation = route.request().postDataJSON();
    return route.fulfill(json({ snapshot: { id: "april-opening", portfolioId: "stocks" }, holdingsCount: 1 }));
  });

  await page.goto("/direct-stocks-scope-test.html");
  await page.getByTestId("button-asset-entry-menu").click();
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByTestId("button-upload-april-equity-opening").click();
  const chooser = await chooserPromise;
  expect(await chooser.element().getAttribute("accept")).toBe(".xlsx,.xls");
  await chooser.setFiles({ name: "opening.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("mock") });
  await expect(page.getByRole("dialog")).toContainText("1 April 2026 Opening Preview");
  await expect(page.getByRole("dialog")).toContainText("DP-1");
  await expect(page.getByTestId("input-snapshot-as-of-date")).toHaveAttribute("readonly", "");
  expect(uploadBody).toContain('name="openingImport"');
  expect(uploadBody).toContain('name="portfolioId"');
  await page.getByTestId("button-confirm-import").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(confirmation).toMatchObject({
    portfolioId: "stocks", historical: true, openingImport: true,
    asOfDate: "2026-04-01", openingReviewReceipt: "signed-review",
    holdings: [opening],
  });
});