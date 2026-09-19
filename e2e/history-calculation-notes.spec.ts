import { expect, test } from "@playwright/test";

test("repeated historical diagnostics stay collapsed and do not hide unavailable calculations", async ({ page }) => {
  const warnings = Array.from({ length: 89 }, (_, index) =>
    `SELL synthetic-${index} exceeds acquired ledger quantity; gains and XIRR are unavailable.`);
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "user", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/trade-transactions/direct-equity-complete-history") return route.fulfill({ json: {
      terminalDate: "2026-09-18", currencies: [{
        currency: "INR", securities: [], consolidated: {
          terminalValue: 1000000, realizedGain: null, unrealizedGain: null, xirrPct: null,
          reconciliation: { status: "DISCREPANCY", warnings },
        },
      }],
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/transactions");
  const notes = page.getByTestId("history-calculation-notes");
  await expect(notes).toBeVisible();
  await expect(notes).not.toHaveAttribute("open", "");
  await expect(page.getByText(warnings[0], { exact: true })).not.toBeVisible();
  await expect(page.getByTestId("card-direct-equity-complete-history").getByText("Unavailable", { exact: true })).toHaveCount(3);
  await notes.locator("summary").first().focus();
  await page.keyboard.press("Enter");
  await expect(notes).toHaveAttribute("open", "");
  await expect(notes).toContainText("(89 records)");
  await expect(notes.getByText("Technical details", { exact: true })).toHaveCount(1);
  await expect(page.getByText(warnings[0], { exact: true })).not.toBeVisible();
  await notes.getByText("Technical details", { exact: true }).click();
  await expect(page.getByText(warnings[0], { exact: true })).toBeVisible();
  await notes.locator("summary").first().click();
  await expect(page.getByText(warnings[0], { exact: true })).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await notes.scrollIntoViewIfNeeded();
  await expect(notes).toBeVisible();
  await page.screenshot({ path: "/tmp/history-notes-mobile.png" });
});

test("no disclosure appears when history has no calculation notes", async ({ page }) => {
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "user", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/trade-transactions/direct-equity-complete-history") return route.fulfill({ json: {
      currencies: [{ currency: "INR", securities: [], consolidated: { reconciliation: { warnings: [] } } }],
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/transactions");
  await expect(page.getByTestId("card-direct-equity-complete-history")).toBeVisible();
  await expect(page.getByTestId("history-calculation-notes")).toHaveCount(0);
});