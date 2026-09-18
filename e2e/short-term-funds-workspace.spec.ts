import { expect, test } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

test.describe("short term funds transaction workspace", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/short-term-funds", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill(json([{ id: "liquid-a", name: "Liquid Fund A", quantity: 40, currentValue: 4000 }]));
      }
    });
    await page.route("**/api/entities", (route) => route.fulfill(json([])));
    await page.route("**/api/family-groups", (route) => route.fulfill(json({ groups: [], members: [] })));
    await page.goto("/short-term-funds-test.html");
  });

  test("opens inline, exposes each staged action, and closes", async ({ page }) => {
    await expect(page.getByTestId("stf-trade-workspace")).toHaveCount(0);
    await page.getByTestId("button-stf-trade-open").click();
    await expect(page.getByTestId("stf-trade-workspace")).toBeVisible();
    await expect(page.getByLabel("Type 1").locator("option")).toHaveText([
      "Purchase / SIP", "Redemption", "Dividend received", "Switch",
    ]);
    await page.getByTestId("button-stf-trade-close").click();
    await expect(page.getByTestId("stf-trade-workspace")).toHaveCount(0);
  });

  test("submits a subscription and dividend for the selected fund as one atomic batch", async ({ page }) => {
    let submitted: { transactions: Array<Record<string, unknown>> } | undefined;
    await page.route("**/api/short-term-funds/manual-transaction", async (route) => {
      submitted = route.request().postDataJSON();
      await route.fulfill(json({}));
    });

    await page.getByTestId("button-stf-trade-open").click();
    await page.getByLabel("Fund / folio").selectOption("liquid-a");
    await page.getByLabel("Amount 1", { exact: true }).fill("1215");
    await page.getByLabel("NAV 1", { exact: true }).fill("101.25");
    await expect(page.getByLabel("Units 1", { exact: true })).toHaveValue("12");
    await page.getByTestId("button-stf-trade-add").click();
    await page.getByLabel("Type 2").selectOption("DIVIDEND");
    await page.getByLabel("Amount 2", { exact: true }).fill("87.5");
    await page.getByTestId("button-stf-trade-submit").click();

    await expect.poll(() => submitted?.transactions).toEqual([
      expect.objectContaining({ action: "BUY", holdingId: "liquid-a", quantity: 12, price: 101.25 }),
      expect.objectContaining({ action: "DIVIDEND", holdingId: "liquid-a", amount: 87.5 }),
    ]);
  });

  test("keeps the inline workspace usable on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.getByTestId("button-stf-trade-open").click();
    await expect(page.getByTestId("stf-trade-workspace")).toBeVisible();
    await page.getByTestId("button-stf-trade-add").click();
    await page.getByTestId("button-stf-trade-submit").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("button-stf-trade-submit")).toBeVisible();
    await page.getByTestId("button-stf-trade-close").click();
    await expect(page.getByTestId("stf-trade-workspace")).toHaveCount(0);
  });

  test("shows coverage for an array-backed response with undated evidence", async ({ page }) => {
    const notice = page.getByTestId("valuation-coverage-notice");
    await expect(notice).toBeVisible();
    await expect(notice).toHaveAttribute("data-valuation-current-live", "0");
    await expect(notice).toContainText("1 valuations need dates");
    await expect(notice).not.toContainText("market/NAV values up to date");
  });
});