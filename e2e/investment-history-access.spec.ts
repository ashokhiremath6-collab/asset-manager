import { expect, test } from "@playwright/test";

for (const assetClass of ["FIXED_INCOME", "DEBT_FUND", "REAL_ESTATE", "PRIVATE_EQUITY", "PRIVATE_INVESTMENT", "IIFL", "INSURANCE_INVESTMENT"]) {
  test(`${assetClass}: opening and closing history preserves display and sends no writes`, async ({ page }) => {
    if (assetClass === "REAL_ESTATE") await page.setViewportSize({ width: 390, height: 844 });
    const writes: string[] = [];
    const reads: string[] = [];
    await page.route("**/api/**", route => {
      const request = route.request();
      if (request.method() !== "GET") writes.push(request.url());
      reads.push(request.url());
      return route.fulfill({ json: request.url().endsWith("/cash-flows") ? {
        flows: [{ id: "flow", entryKind: "ORIGINAL", type: "INVESTMENT", date: "2023-01-02", amount: 5000 }],
        valuations: [],
      } : [] });
    });
    await page.goto(`/manual-cash-flow-test.html?shared=${assetClass}`);
    await page.getByTestId("row-history-holding-bond-1").click();
    const detail = page.getByTestId("dialog-holding-detail");
    await expect(detail.getByText("Loading transactions…")).toHaveCount(0);
    await expect(detail.getByText("Loading independent performance check…")).toHaveCount(0);
    const before = await detail.innerText();
    await expect(detail.getByTestId("button-detail-reconstruct-history")).toBeInViewport();
    await detail.getByTestId("button-detail-reconstruct-history").click();
    await page.getByRole("button", { name: "Open cash-flow history / record entries" }).click();
    await expect(page.getByText(/02-01-23 · Investment/)).toBeVisible();
    expect(reads.some(url => url.includes(`/manual-assets/${assetClass}/bond-1/cash-flows`))).toBe(true);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    expect(await detail.innerText()).toBe(before);
    expect(writes).toEqual([]);
  });
}