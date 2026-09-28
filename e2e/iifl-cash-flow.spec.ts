import { expect, test } from "@playwright/test";

test("IIFL distribution entry saves, reloads and preserves failed-save drafts", async ({ page }) => {
  let entries: any[] = [];
  let rejectSave = true;
  let attempts = 0;
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/iifl-investments", route => route.fulfill({ json: [
    { id: "iifl-fund", name: "IIFL Test Fund", entityName: "Test Owner", bucket: "IIFL", quantity: 10, purchaseValue: 100000, currentValue: 110000 },
  ] }));
  await page.route("**/api/manual-assets/IIFL/iifl-fund/cash-flows", route => route.fulfill({ json: { history: entries } }));
  await page.route("**/api/manual-assets/IIFL/iifl-fund/cash-flows/batch", route => {
    attempts++;
    if (rejectSave) return route.fulfill({ status: 503, json: { message: "Try again" } });
    const body = route.request().postDataJSON();
    expect(body.entries).toEqual([{ kind: "FLOW", type: "DISTRIBUTION", date: "2026-08-01", amount: 5000 }]);
    entries = body.entries.map((entry: any, index: number) => ({ ...entry, id: `entry-${index}` }));
    return route.fulfill({ json: { entries } });
  });
  const open = async () => {
    await page.getByTestId("fixture-asset").selectOption("iifl");
    await page.getByTestId("button-asset-entry-menu").click();
    await page.getByRole("button", { name: "Record IIFL cash flow / valuation", exact: true }).click();
  };
  await page.goto("/asset-entry-menu-test.html");
  await open();
  await expect(page.getByTestId("select-cash-flow-target")).toContainText("IIFL Test Fund — Test Owner");
  await page.getByTestId("select-inline-cash-flow-type").click();
  await page.getByRole("option", { name: "Distribution", exact: true }).click();
  await page.getByTestId("input-inline-cash-flow-date").fill("01-08-26");
  await page.getByTestId("input-inline-cash-flow-amount").fill("5000");
  await page.getByTestId("button-stage-inline-cash-flow").click();
  await page.getByTestId("button-save-inline-cash-flow-batch").click();
  await expect.poll(() => attempts).toBe(1);
  await expect(page.getByTestId("manual-cash-flow-entry-panel")).toContainText("Distribution");
  rejectSave = false;
  await page.getByTestId("button-save-inline-cash-flow-batch").click();
  await expect(page.getByTestId("manual-cash-flow-entry-panel")).toContainText("Active");
  await page.reload();
  await open();
  await expect(page.getByTestId("manual-cash-flow-entry-panel")).toContainText("Distribution");
  await expect(page.getByTestId("manual-cash-flow-entry-panel")).toContainText("5,000");
  await expect(page.getByTestId("manual-cash-flow-entry-panel")).toContainText("Active");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("select-cash-flow-target")).toBeVisible();
});