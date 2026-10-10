import { expect, test } from "@playwright/test";

test("Fractional units survive staging, single save and recorded history, including mobile", async ({ page }) => {
  const saved: any[] = [];
  await page.route("**/api/portfolios/*/cash-flows", route => route.fulfill({ json: saved }));
  await page.route("**/api/portfolios/*/cash-flows/batch", async route => {
    const entries = route.request().postDataJSON().entries;
    for (const entry of entries) saved.push({
      ...entry, units: undefined, id: `receipt-${saved.length}`,
      evidenceMetadata: entry.units === undefined ? null : { units: entry.units },
    });
    await route.fulfill({ json: { entries: saved } });
  });
  await page.goto("/alternative-cash-flow-test.html");
  await page.getByTestId("button-open-alternative-cash-flow-entry").click();
  const input = page.getByTestId("input-alternative-cash-flow-units");
  await expect(input).toBeVisible();
  await page.getByTestId("input-alternative-cash-flow-date").fill("01-10-21");
  await page.getByTestId("input-alternative-cash-flow-amount").fill("9750000");
  await input.fill("97.500");
  await page.getByTestId("button-stage-alternative-cash-flow").click();
  await page.getByTestId("button-save-alternative-cash-flow-batch").click();
  const record = page.getByTestId("alternative-record-receipt-0");
  await expect(record).toContainText("97.5 units");
  await record.locator("summary").click();
  await expect(record).toContainText("Number of units");
  expect(saved[0].evidenceMetadata.units).toBe(97.5);
  expect(saved[0].amount).toBe(9750000);
  await page.getByTestId("input-alternative-cash-flow-date").fill("26-10-21");
  await page.getByTestId("input-alternative-cash-flow-amount").fill("6810000");
  await input.fill("-1");
  await page.getByTestId("button-save-alternative-transaction").click();
  expect(saved.length).toBe(1);
  await input.fill("68.100");
  await page.getByTestId("button-save-alternative-transaction").click();
  await expect(page.getByTestId("alternative-record-receipt-1")).toContainText("68.1 units");
  expect(saved[1].evidenceMetadata.units).toBe(68.1);
  await expect(input).toHaveValue("");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(input).toBeVisible();
});
