import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/mf-reconciliations", route => route.fulfill({ json: { runs: [], openExceptions: [], entityCoverage: [] } }));
  await page.route("**/api/lrs/headline*", route => route.fulfill({ json: { portfolioBreakdown: [], totalValueInr: 0, holdingsCount: 0, portfolioCount: 0, missingInrValuations: 0 } }));
  await page.route("**/api/portfolios/mf-consolidated", route => route.fulfill({ json: { holdings: [], totalValue: 0, entityBreakdown: {}, portfolioCount: 0 } }));
  await page.route("**/api/portfolios/debt-fund-consolidated", route => route.fulfill({ json: { holdings: [] } }));
  await page.route("**/api/debt-funds", route => route.fulfill({ json: [{
    id: "fund-a", fundName: "Test Debt Fund", investedAmount: 100, currentValue: 110, currency: "INR",
    units: 10, nav: 11, purchaseDate: "2025-01-01", category: "Debt", return1y: 10, ytm: 8,
  }] }));
  await page.goto("/asset-entry-menu-test.html");
});

test("all 17 asset views expose one consistent entry menu without saving records", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() !== "GET" && /\/api\/(debt-funds|trade-transactions|portfolios|bank-accounts|insurance-policies|real-estate)/.test(request.url())) writes.push(request.url());
  });
  for (const asset of ["debt", "stocks", "funds", "etfs", "promoter", "iifl", "shortTerm", "fixed", "alternatives", "privateEquity", "privateInvestments", "lrs", "insurance", "property", "bank", "pms", "manual"]) {
    await page.getByTestId("fixture-asset").selectOption(asset);
    await expect(page.getByTestId("button-asset-entry-menu"), asset).toHaveCount(1);
    await page.getByTestId("button-asset-entry-menu").click();
    await expect(page.getByTestId("asset-entry-menu")).toHaveAttribute("open", "");
    await expect(page.getByText("Choose an entry action")).toBeVisible();
    await page.getByTestId("button-asset-entry-menu").press("Escape");
    await expect(page.getByTestId("asset-entry-menu")).not.toHaveAttribute("open", "");
  }
  expect(errors).toEqual([]);
  expect(writes).toEqual([]);
});

test("existing dialog stays mounted, retains its draft, and import reaches the original picker", async ({ page }) => {
  await page.getByTestId("button-asset-entry-menu").click();
  await page.getByTestId("button-add-debt-fund").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const name = page.getByRole("dialog").locator('input[type="text"]').first();
  await name.fill("Draft fund");
  await expect(name).toHaveValue("Draft fund");
  await page.getByRole("dialog").press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  if (!await page.getByTestId("asset-entry-menu").getAttribute("open").then(value => value !== null)) {
    await page.getByTestId("button-asset-entry-menu").click();
  }
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByTestId("button-import-debt-excel").click();
  const chooser = await chooserPromise;
  expect(await chooser.element().getAttribute("data-testid")).toBe("input-debt-excel-upload");
});

test("cash-flow action belongs to the menu and opens its existing editor on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const summary = page.getByTestId("button-asset-entry-menu");
  await summary.focus();
  await summary.press("Enter");
  const action = page.getByTestId("asset-entry-menu").getByTestId("button-open-manual-cash-flow-entry");
  await expect(action).toBeVisible();
  const box = await action.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await action.click();
  await expect(page.getByTestId("manual-cash-flow-entry-panel")).toBeVisible();
  await expect(page.getByTestId("asset-entry-menu")).not.toHaveAttribute("open", "");
  await page.getByTestId("button-close-manual-cash-flow-entry").click();
  await summary.click();
  await expect(action).toBeVisible();
  await page.getByTestId("fixture-asset").selectOption("bank");
  await page.getByTestId("button-asset-entry-menu").click();
  await expect(page.getByTestId("button-open-manual-cash-flow-entry")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add account", exact: true })).toBeVisible();
});

test("mutual fund create and transaction actions share the same menu", async ({ page }) => {
  await page.getByTestId("fixture-asset").selectOption("funds");
  await page.getByTestId("button-asset-entry-menu").click();
  const menu = page.getByTestId("asset-entry-menu");
  await expect(menu.getByTestId("button-open-cas-import")).toBeVisible();
  await expect(menu.getByTestId("button-import-mf-excel")).toBeVisible();
  await menu.getByTestId("button-add-mf").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByTestId("input-mf-name").fill("Draft mutual fund");
  await expect(page.getByTestId("input-mf-name")).toHaveValue("Draft mutual fund");
});