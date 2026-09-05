import { expect, test } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

test.describe("staged manual cash-flow entry", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    if (testInfo.title === "fits a narrow mobile viewport") {
      await page.setViewportSize({ width: 360, height: 640 });
    }
    await page.route("**/api/manual-assets/FIXED_INCOME/bond-1/cash-flows", route => route.fulfill(json({
      flows: [
        { id: "existing-1", entryKind: "ORIGINAL", type: "INVESTMENT", date: "2023-01-02", amount: 5000 },
        { id: "superseded-1", entryKind: "ORIGINAL", type: "DISTRIBUTION", date: "2022-01-02", amount: 300 },
        { id: "correction-1", entryKind: "CORRECTION", supersedesId: "superseded-1", type: "DISTRIBUTION", date: "2022-01-02", amount: 350 },
        { id: "reversal-1", entryKind: "REVERSAL", supersedesId: "correction-1", type: "DISTRIBUTION", date: "2022-02-02", amount: 350 },
      ],
      valuations: [{ id: "existing-valuation", entryKind: "ORIGINAL", valuationDate: "2023-12-31", amount: 5500 }],
    })));
    await page.goto("/manual-cash-flow-test.html");
    await page.getByTestId("button-cash-flows-bond-1").click();
  });

  test("reviews, removes, and saves all remaining entries in one batch", async ({ page }) => {
    let submitted: { entries: Array<Record<string, unknown>> } | undefined;
    await page.route("**/api/manual-assets/FIXED_INCOME/bond-1/cash-flows/batch", async route => {
      submitted = route.request().postDataJSON();
      await route.fulfill(json({ created: 2 }));
    });

    await expect(page.getByText(/02-01-23 · Investment/)).toBeVisible();
    await expect(page.getByText(/31-12-23 · Terminal valuation/)).toBeVisible();
    await expect(page.getByText("Superseded").first()).toBeVisible();
    await expect(page.getByText("Reversal")).toBeVisible();
    await page.getByTestId("input-cash-flow-date").fill("10-01-24");
    await page.getByTestId("input-cash-flow-amount").fill("10000");
    await page.getByTestId("button-stage-cash-flow").click();

    await page.getByTestId("select-cash-flow-type").click();
    await page.getByRole("option", { name: "Dividend" }).click();
    await page.getByTestId("input-cash-flow-date").fill("15-06-24");
    await page.getByTestId("input-cash-flow-amount").fill("1200");
    await page.getByTestId("input-cash-flow-tax").fill("200");
    await page.getByTestId("input-cash-flow-evidence-reference").fill("Dividend advice #42");
    await page.getByTestId("button-stage-cash-flow").click();
    await expect(page.getByText(/Gross ₹1,200 · tax ₹200 · net ₹1,000/)).toBeVisible();

    await page.getByTestId("select-cash-flow-type").click();
    await page.getByRole("option", { name: "Terminal valuation" }).click();
    await page.getByTestId("input-cash-flow-date").fill("31-12-24");
    await page.getByTestId("input-cash-flow-amount").fill("0");
    await page.getByTestId("button-stage-cash-flow").click();
    await page.getByTestId("button-remove-staged-0").click();

    await page.getByTestId("button-recorded-cash-flow-actions-existing-1").click();
    await page.getByTestId("menu-correct-cash-flow-existing-1").click();
    await expect(page.getByText(/Correcting Investment/)).toBeVisible();
    await page.getByTestId("input-cash-flow-amount").fill("6000");
    await page.getByTestId("button-stage-cash-flow").click();
    await page.getByTestId("button-recorded-cash-flow-actions-existing-1").click();
    await expect(page.getByText("Replacement staged")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByTestId("button-recorded-cash-flow-actions-existing-valuation").click();
    await page.getByTestId("menu-reverse-cash-flow-existing-valuation").click();
    await expect(page.getByText(/Lineage: reverses recorded entry existing-valuation/)).toBeVisible();
    await page.getByTestId("button-save-cash-flow-batch").click();

    await expect.poll(() => submitted?.entries).toEqual([
      expect.objectContaining({
        kind: "FLOW", type: "DIVIDEND", date: "2024-06-15",
        amount: 1000, grossAmount: 1200, withholdingTax: 200, evidenceReference: "Dividend advice #42",
      }),
      expect.objectContaining({ kind: "VALUATION", date: "2024-12-31", amount: 0 }),
      expect.objectContaining({
        kind: "FLOW", type: "INVESTMENT", date: "2023-01-02", amount: 6000,
        entryKind: "CORRECTION", supersedesId: "existing-1",
      }),
      expect.objectContaining({
        kind: "VALUATION", date: "2023-12-31", amount: 5500,
        entryKind: "REVERSAL", supersedesId: "existing-valuation",
      }),
    ]);
  });

  test("fits a narrow mobile viewport", async ({ page }) => {
    const dialog = page.getByTestId("dialog-manual-cash-flow");
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await dialog.boundingBox())?.x ?? -1).toBeGreaterThanOrEqual(0);
    await expect.poll(async () => {
      const box = await dialog.boundingBox();
      return box ? box.x + box.width : Number.POSITIVE_INFINITY;
    }).toBeLessThanOrEqual(360);
  });
});