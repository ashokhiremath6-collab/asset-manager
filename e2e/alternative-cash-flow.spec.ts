import { expect, test } from "@playwright/test";

test.describe("alternative staged cash-flow entry", () => {
  test("saves a single historical transaction without staging and refreshes history", async ({ page }) => {
    const entries: any[] = [];
    await page.route("**/api/portfolios/*/cash-flows", route => route.fulfill({ json: entries }));
    await page.route("**/api/portfolios/*/cash-flows/batch", async route => {
      const body = route.request().postDataJSON();
      expect(body.entries).toEqual([{
        type: "INVESTMENT", date: "2024-04-01", amount: 25000, description: "Initial capital",
      }]);
      entries.push({ ...body.entries[0], id: "manual-history-1", currency: "INR" });
      await route.fulfill({ json: { entries: entries.slice() } });
    });
    await page.goto("/alternative-cash-flow-test.html");
    await page.getByRole("button", { name: "Enter transaction history" }).click();
    await page.getByTestId("input-alternative-cash-flow-date").fill("01-04-24");
    await page.getByTestId("input-alternative-cash-flow-amount").fill("25,000");
    await page.getByTestId("input-alternative-cash-flow-description").fill("Initial capital");
    await page.getByTestId("button-save-alternative-transaction").click();
    await expect(page.getByTestId("input-alternative-cash-flow-amount")).toHaveValue("");
    await expect(page.getByTestId("alternative-staged-count")).toHaveText("0");
    await page.getByTestId("alternative-record-manual-history-1").locator("summary").click();
    await expect(page.getByTestId("alternative-cash-flow-entry-panel").getByText("Initial capital").first()).toBeVisible();
  });

  test("failed single-transaction saves preserve the entered history for retry", async ({ page }) => {
    await page.route("**/api/portfolios/*/cash-flows", route => route.fulfill({ json: [] }));
    await page.route("**/api/portfolios/*/cash-flows/batch", route => route.fulfill({ status: 400, json: { message: "Review the transaction date" } }));
    await page.goto("/alternative-cash-flow-test.html");
    await page.getByTestId("button-open-alternative-cash-flow-entry").click();
    await page.getByTestId("input-alternative-cash-flow-date").fill("01-04-24");
    await page.getByTestId("input-alternative-cash-flow-amount").fill("25000");
    await page.getByTestId("button-save-alternative-transaction").click();
    await expect(page.getByText("Nothing was saved", { exact: true })).toBeVisible();
    await expect(page.getByTestId("input-alternative-cash-flow-amount")).toHaveValue("25000");
    await expect(page.getByTestId("button-save-alternative-transaction")).toBeEnabled();
  });

  test("saved entries expand to full read-only details on desktop and mobile", async ({ page }) => {
    let writes = 0;
    await page.route("**/api/portfolios/*/cash-flows**", route => {
      if (route.request().method() !== "GET") writes++;
      const otherInvestment = route.request().url().includes("alt-venture-1");
      return route.fulfill({ json: otherInvestment ? [] : [{
        id: "receipt-1", type: "INTEREST", date: "2026-08-31", currency: "USD",
        amount: 999.72, grossAmount: 1200, withholdingTax: 200.28,
        taxJurisdiction: "Singapore", financialYear: "2026-27", sourceType: "MANUAL",
        description: "Quarterly income received.\nBank reference: FULL-ENTRY-123456789.",
      }, { id: "receipt-2", type: "DISTRIBUTION", date: "2026-08-30", amount: 3129999.72, currency: "INR" }] });
    });
    await page.goto("/alternative-cash-flow-test.html");
    await page.getByTestId("button-open-alternative-cash-flow-entry").click();
    const record = page.getByTestId("alternative-record-receipt-1");
    await record.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(record).toHaveAttribute("open", "");
    await expect(record).toContainText("Saved entry · read-only");
    await expect(record).toContainText("Orchard Private Credit Fund");
    await expect(record).toContainText("Kapoor Family Trust");
    await expect(record).toContainText("USD");
    await expect(record.locator("dd").filter({ hasText: "$1,200.00" })).toBeVisible();
    await expect(record.locator("dd").filter({ hasText: "$200.28" })).toBeVisible();
    await expect(record.locator("dd").filter({ hasText: "$999.72" })).toBeVisible();
    await expect(record).toContainText("FULL-ENTRY-123456789.");
    await expect(record.locator("input,textarea")).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(record.getByText("Bank reference:", { exact: false })).toBeVisible();
    const distribution = page.getByTestId("alternative-record-receipt-2");
    await distribution.locator("summary").click();
    await expect(distribution).toContainText("₹31,29,999.72");
    await expect(distribution.getByText("No description entered.")).toBeVisible();
    await expect(distribution.getByText("Gross income", { exact: true })).toHaveCount(0);
    await record.locator("summary").click();
    await expect(record).not.toHaveAttribute("open");
    await page.getByTestId("select-alternative-cash-flow-target").click();
    await page.getByRole("option", { name: /Northstar Venture Fund/ }).click();
    await expect(record).toHaveCount(0);
    await expect(page.getByText("No ledger entries for this investment.")).toBeVisible();
    expect(writes).toBe(0);
  });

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