import { test, expect } from "@playwright/test";

test("filtered main holdings disappear when an existing grant is revoked", async ({ page }) => {
  await page.clock.install();
  let revoked = false;
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "test-recipient", investorOnly: true } });
    if (path.startsWith("/api/investor-view")) {
      if (revoked) return route.fulfill({ status: 404, json: { message: "No active investor access." } });
      return route.fulfill({ json: {
        label: "Synthetic investor", preview: false, status: "active",
        categories: ["Direct Stocks"], notice: "Assigned investments only.",
        positions: [{
          id: "own", name: "Only permitted stock", category: "Direct Stocks", section: "Stocks",
          currency: "INR", quantity: 10, purchaseValue: 100, currentValue: 200,
          purchaseDate: "2020-01-01", valuationDate: "2026-11-17", reportedXirr: null,
          valuationBasis: "Cached dated market close",
        }],
      } });
    }
    return route.fulfill({ status: 403, json: { message: "Restricted" } });
  });
  await page.goto("/investor/00000000-0000-4000-8000-000000000001");
  await page.getByRole("navigation").getByRole("button", { name: "Direct Stocks", exact: true }).filter({ visible: true }).click();
  await expect(page.getByText("Only permitted stock", { exact: true })).toBeVisible();
  revoked = true;
  await page.clock.fastForward(31000);
  await expect(page.getByRole("alert")).toContainText("No active investor access.");
  await expect(page.getByText("Only permitted stock", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("investor-category-view")).toHaveCount(0);
});
