import { expect, test } from "@playwright/test";

test("distribution correction retains the draft on failure and refreshes the active ledger on success", async ({ page }) => {
  let fail = true;
  let flow = { id: "original", date: "2026-08-01", amount: 156007.5, type: "INVESTMENT", portfolioId: "test-alt" };
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/test-alt", route => route.fulfill({ json: {
    id: "test-alt", name: "Test Yield Fund", type: "ALTERNATIVES", currency: "INR",
  } }));
  await page.route("**/api/portfolios/test-alt/cash-flows", route => route.fulfill({ json: [flow] }));
  await page.route("**/api/cash-flows/original", route => {
    const body = route.request().postDataJSON();
    expect(body.type).toBe("DISTRIBUTION");
    expect(body.amount).toBe(156007.5);
    expect(body.date).toBe("2026-08-01");
    if (fail) return route.fulfill({ status: 503, json: { message: "Temporary failure" } });
    flow = { ...flow, ...body, id: "correction" };
    return route.fulfill({ json: flow });
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("alternativeDetail");
  await page.getByTestId("button-edit-flow-original").click();
  await expect(page.getByRole("dialog")).toContainText("original entry remains unchanged");
  await page.getByTestId("select-edit-flow-type").click();
  await page.getByRole("option", { name: "Distribution received", exact: true }).click();
  await page.getByTestId("button-update-cash-flow").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByTestId("select-edit-flow-type")).toContainText("Distribution received");
  fail = false;
  await page.getByTestId("button-update-cash-flow").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("button-edit-flow-correction")).toBeVisible();
  await expect(page.getByTestId("button-edit-flow-original")).toHaveCount(0);
});