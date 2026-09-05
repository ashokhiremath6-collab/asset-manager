import { expect, test } from "@playwright/test";

test.describe("alternative staged cash-flow entry", () => {
  test("waits for targets, stages and removes rows, and saves one normalized batch", async ({ page }) => {
    let batchRequests = 0;
    let submitted: unknown;
    await page.route("**/api/portfolios/*/cash-flows", route => {
      if (route.request().method() === "GET") return route.fulfill({ json: [] });
      return route.continue();
    });
    await page.route("**/api/portfolios/*/cash-flows/batch", async route => {
      batchRequests++;
      submitted = route.request().postDataJSON();
      await route.fulfill({ json: [{ id: "saved-flow" }] });
    });

    await page.goto("/alternative-cash-flow-test.html");
    const open = page.getByTestId("button-open-alternative-cash-flow-entry");
    await expect(open).toBeEnabled();
    await open.click();
    await expect(page.getByTestId("select-alternative-cash-flow-target")).toContainText("Orchard Private Credit Fund");

    await page.getByTestId("input-alternative-cash-flow-date").fill("10-01-24");
    await page.getByTestId("input-alternative-cash-flow-amount").fill("10000");
    await page.getByTestId("button-stage-alternative-cash-flow").click();
    await expect(page.getByTestId("alternative-staged-count")).toHaveText("1");

    await page.getByTestId("select-alternative-cash-flow-type").click();
    await page.getByRole("option", { name: "Interest", exact: true }).click();
    await page.getByTestId("input-alternative-cash-flow-date").fill("15-06-24");
    await page.getByTestId("input-alternative-cash-flow-amount").fill("1200");
    await page.getByTestId("input-alternative-withholding-tax").fill("200");
    await expect(page.getByTestId("alternative-income-gross")).toContainText("1,200");
    await expect(page.getByTestId("alternative-income-tax")).toContainText("200");
    await expect(page.getByTestId("alternative-income-net")).toContainText("1,000");
    await page.getByTestId("button-stage-alternative-cash-flow").click();
    await page.getByLabel("Remove staged Investment").click();
    await expect(page.getByTestId("alternative-staged-count")).toHaveText("1");

    await page.getByTestId("button-save-alternative-cash-flow-batch").click();
    await expect.poll(() => batchRequests).toBe(1);
    expect(submitted).toEqual({
      entries: [{
        type: "INTEREST", date: "2024-06-15", amount: 1000,
        grossAmount: 1200, withholdingTax: 200,
      }],
    });
  });

  test("opens and closes on a mobile viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/portfolios/*/cash-flows", route => route.fulfill({ json: [] }));
    await page.goto("/alternative-cash-flow-test.html");
    await page.getByTestId("button-open-alternative-cash-flow-entry").click();
    await expect(page.getByTestId("alternative-cash-flow-entry-panel")).toBeVisible();
    await page.getByTestId("button-close-alternative-cash-flow-entry").click();
    await expect(page.getByTestId("alternative-cash-flow-entry-panel")).toBeHidden();
  });

  test("a row-level request opens the staged panel with that investment selected", async ({ page }) => {
    await page.route("**/api/portfolios/*/cash-flows", route => route.fulfill({ json: [] }));
    await page.goto("/alternative-cash-flow-test.html");
    await page.getByTestId("fixture-record-selected-cash-flow").click();
    await expect(page.getByTestId("alternative-cash-flow-entry-panel")).toBeVisible();
    await expect(page.getByTestId("select-alternative-cash-flow-target")).toContainText("Northstar Venture Fund");
  });
});