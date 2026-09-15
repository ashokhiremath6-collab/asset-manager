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
    await expect(page.getByTestId("button-stf-trade-buy")).toHaveText("Subscription");
    await expect(page.getByTestId("button-stf-trade-sell")).toHaveText("Redemption");
    await expect(page.getByTestId("button-stf-trade-switch-in")).toHaveText("Switch In");
    await expect(page.getByTestId("button-stf-trade-switch-out")).toHaveText("Switch Out");
    await expect(page.getByTestId("button-stf-trade-dividend")).toHaveText("Dividend Received");
    await page.getByTestId("button-stf-trade-close").click();
    await expect(page.getByTestId("stf-trade-workspace")).toHaveCount(0);
  });

  test("submits a staged subscription and dividend as one atomic batch", async ({ page }) => {
    let submitted: { transactions: Array<Record<string, unknown>> } | undefined;
    await page.route("**/api/short-term-funds/manual-transaction", async (route) => {
      submitted = route.request().postDataJSON();
      await route.fulfill(json({}));
    });

    await page.getByTestId("button-stf-trade-open").click();
    await page.getByTestId("input-stf-trade-name").fill("Overnight Fund");
    await page.getByTestId("input-stf-trade-quantity").fill("12");
    await page.getByTestId("input-stf-trade-price").fill("101.25");
    await page.getByTestId("button-stf-trade-add").click();
    await page.getByTestId("button-stf-trade-dividend-2").click();
    await page.getByTestId("select-stf-trade-holding-2").click();
    await page.getByRole("option", { name: "Liquid Fund A" }).click();
    await page.getByTestId("input-stf-trade-amount-2").fill("87.5");
    await page.getByTestId("button-stf-trade-submit").click();

    await expect.poll(() => submitted?.transactions).toEqual([
      expect.objectContaining({ action: "BUY", name: "Overnight Fund", quantity: 12, price: 101.25 }),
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
    await expect(notice).toContainText("0/1 current live");
    await expect(notice).toContainText("undated");
  });
});