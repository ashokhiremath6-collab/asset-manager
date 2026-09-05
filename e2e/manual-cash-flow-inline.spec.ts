import { expect, test } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

test.describe("inline staged manual cash-flow entry", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/manual-assets/FIXED_INCOME/bond-1/cash-flows", route => route.fulfill(json({
      flows: [{ id: "original-flow", entryKind: "ORIGINAL", type: "INVESTMENT", date: "2023-01-02", amount: 5000, serverOnly: "must-not-send" }],
      valuations: [{ id: "original-value", entryKind: "ORIGINAL", valuationDate: "2023-12-31", amount: 5500, serverOnly: "must-not-send" }],
    })));
    await page.goto("/manual-cash-flow-test.html?inline=1");
  });

  test("auto-selects delayed targets and submits only strict batch fields", async ({ page }) => {
    let submitted: { entries: Array<Record<string, unknown>> } | undefined;
    await page.route("**/api/manual-assets/FIXED_INCOME/bond-1/cash-flows/batch", async route => {
      submitted = route.request().postDataJSON();
      await route.fulfill(json({ created: 3 }));
    });
    const openButton = page.getByTestId("button-open-manual-cash-flow-entry");
    await expect(openButton).toBeEnabled();
    await expect(page.getByTestId("manual-cash-flow-entry-panel")).toBeHidden();
    await openButton.click();
    const panel = page.getByTestId("manual-cash-flow-entry-panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("select-cash-flow-target")).toContainText("Example Bond");

    await page.getByTestId("input-inline-cash-flow-date").fill("10-01-24");
    await page.getByTestId("input-inline-cash-flow-amount").fill("1000");
    await page.getByTestId("button-stage-inline-cash-flow").click();

    await page.getByRole("button", { name: "Actions for Investment / contribution" }).click();
    await page.getByText("Correct entry").click();
    await page.getByTestId("input-inline-cash-flow-amount").fill("6000");
    await page.getByTestId("button-stage-inline-cash-flow").click();
    await page.getByRole("button", { name: "Actions for Terminal valuation" }).click();
    await page.getByText("Record reversal").click();
    await page.getByTestId("button-save-inline-cash-flow-batch").click();

    await expect.poll(() => submitted?.entries).toEqual([
      expect.objectContaining({ kind: "FLOW", type: "INVESTMENT", date: "2024-01-10", amount: 1000 }),
      expect.objectContaining({ kind: "FLOW", type: "INVESTMENT", date: "2023-01-02", amount: 6000, entryKind: "CORRECTION", supersedesId: "original-flow" }),
      expect.objectContaining({ kind: "VALUATION", date: "2023-12-31", amount: 5500, entryKind: "REVERSAL", supersedesId: "original-value" }),
    ]);
    expect(JSON.stringify(submitted)).not.toContain("serverOnly");
  });

  test("remains reachable on a narrow mobile viewport", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const openButton = page.getByTestId("button-open-manual-cash-flow-entry");
    await expect(openButton).toBeEnabled();
    await openButton.click();
    const panel = page.getByTestId("manual-cash-flow-entry-panel");
    await expect(panel).toBeVisible();
    await expect.poll(async () => {
      const box = await panel.boundingBox();
      return box ? box.x + box.width : Number.POSITIVE_INFINITY;
    }).toBeLessThanOrEqual(360);
    await expect(page.getByTestId("input-inline-cash-flow-date")).toBeVisible();
    await page.getByTestId("button-close-manual-cash-flow-entry").click();
    await expect(panel).toBeHidden();
    await expect(openButton).toBeVisible();
  });
});