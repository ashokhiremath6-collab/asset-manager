import { expect, test } from "@playwright/test";

test("all four sections save dates through the server and restore them after reload", async ({ page }) => {
  const families = ["debt_fund", "fixed_income", "private_investment", "alternatives"];
  const dates: Record<string, string | null> = Object.fromEntries(families.map(f => [f, null]));
  const versions: Record<string, number> = {};
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/date-fixture") return route.fulfill({ json: families.map(id => ({ id, purchaseDate: dates[id] })) });
    const id = path.split("/").at(-1)!;
    const field = id === "private_investment" ? "investmentDate" : "purchaseDate";
    if (route.request().method() !== "GET") {
      const body = route.request().postDataJSON();
      if (path.includes("holding-corrections")) {
        expect(body.expectedVersion).toBe(versions[id] || 0);
        dates[id] = body.changes[field];
        versions[id] = (versions[id] || 0) + 1;
      } else dates[id] = body.purchaseDate;
    }
    return route.fulfill({ json: path.includes("holding-corrections")
      ? { version: versions[id] || 0, editableFields: [field], effectiveValues: { [field]: dates[id] } }
      : { purchaseDate: dates[id] } });
  });
  await page.goto("/purchase-date-test.html");
  for (const id of families) {
    await page.getByTestId(`button-${id}-purchase-date-${id}`).click();
    const input = page.getByTestId(`input-${id}-purchase-date-${id}`);
    await input.fill("15-11-23");
    await input.press("Enter");
    await expect(page.getByTestId(`button-${id}-purchase-date-${id}`)).toHaveText("15-11-23");
  }
  await page.reload();
  for (const id of families) {
    await expect(page.getByTestId(`button-${id}-purchase-date-${id}`)).toHaveText("15-11-23");
    expect(dates[id]).toBe("2023-11-15");
  }
});