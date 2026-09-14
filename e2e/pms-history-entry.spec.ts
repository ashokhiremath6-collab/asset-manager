import { test, expect } from "@playwright/test";

test("one-time entry reconciles full amounts, retains failed saves and sends dated events", async ({ page }) => {
  let attempts = 0;
  let body: any;
  await page.route("**/api/portfolios/fixture/cash-flows/history", route => {
    attempts++; body = route.request().postDataJSON();
    return route.fulfill({ status: attempts === 1 ? 400 : 200,
      json: attempts === 1 ? { message: "Review dates against the statement" } : { saved: 3, skipped: 0 } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pms-history-entry-test.html");
  await page.getByRole("button", { name: "Complete / review history" }).click();
  await page.getByLabel("Statement subsequent contributions (INR)").fill("50.11");
  await page.getByLabel("Statement withdrawals (INR)").fill("20.77");
  await expect(page.getByText(/remaining 50.11/)).toBeVisible();
  await page.getByRole("button", { name: "Add historical event" }).click();
  await page.getByLabel("Event 2 date").fill("2022-04-01");
  await page.getByLabel("Event 2 amount (INR)").fill("50.11");
  await page.getByRole("button", { name: "Add historical event" }).click();
  await page.getByLabel("Event 3 date").fill("2024-08-01");
  await page.getByLabel("Event 3 type").selectOption("WITHDRAWAL");
  await page.getByLabel("Event 3 amount (INR)").fill("20.77");
  await expect(page.getByText(/Amounts tally/)).toBeVisible();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Save history once" }).click();
  await expect(page.getByRole("status")).toContainText("Your entries are retained");
  await expect(page.getByLabel("Event 2 amount (INR)")).toHaveValue("50.11");
  await page.screenshot({ path: "/tmp/pms-history-entry-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Save history once" }).click();
  await expect(page.getByRole("status")).toContainText("Saved 3 events");
  expect(body.entries).toEqual([
    { date: "2020-10-07", amount: 100, type: "INVESTMENT", description: "Initial investment" },
    { date: "2022-04-01", amount: 50.11, type: "INVESTMENT", description: "" },
    { date: "2024-08-01", amount: 20.77, type: "WITHDRAWAL", description: "" },
  ]);
});