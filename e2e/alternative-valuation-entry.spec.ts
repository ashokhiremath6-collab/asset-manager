import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route(/\/api\/portfolios\/alternatives-list(?:\?view=fund-statement)?$/, route => route.fulfill({ json: [{
    id: "test-alt", name: "Test Yield Fund", type: "ALTERNATIVES", entityName: "Test Owner",
    currency: "INR", latestValue: 110000, purchaseValue: 100000, holdingsCount: 1,
  }] }));
  await page.route("**/api/portfolios/test-alt", route => route.fulfill({ json: {
    id: "test-alt", name: "Test Yield Fund", type: "ALTERNATIVES", currency: "INR",
  } }));
  await page.goto("/asset-entry-menu-test.html");
});

test("manual valuation is accessible from the menu and failed saves retain the draft", async ({ page }) => {
  let body = "";
  let fail = true;
  await page.route("**/api/pms/test-alt/statement", route => {
    body = route.request().postData() || "";
    return route.fulfill({ status: fail ? 503 : 200, json: fail ? { message: "Please retry" } : { id: "statement" } });
  });
  await page.getByTestId("fixture-asset").selectOption("alternatives");
  await page.getByTestId("button-asset-entry-menu").click();
  await page.getByTestId("button-alternative-valuation").click();
  await page.getByRole("button", { name: "Test Yield Fund — Test Owner", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("no upload is required");
  await page.getByTestId("input-alt-stmt-asofdate").fill("12-09-26");
  await page.getByTestId("input-alt-stmt-invested").fill("100000");
  await page.getByTestId("input-alt-stmt-current").fill("125000");
  await page.getByTestId("button-save-alt-stmt").click();
  await expect.poll(() => body).toContain("125000");
  expect(body).toContain("2026-09-12");
  expect(body).not.toContain('name="file"');
  await expect(page.getByTestId("input-alt-stmt-current")).toHaveValue("125000");
  fail = false;
  await page.getByTestId("button-save-alt-stmt").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Alternatives detail keeps its navigation and offers upload with review", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/pms/test-alt/statement/parse", route => route.fulfill({ json: {
    asOfDate: "2026-08-31", invested: 100000, currentValue: 120000, irrPct: 8,
  } }));
  await page.getByTestId("fixture-asset").selectOption("alternativeDetail");
  await expect(page.getByRole("link", { name: "Back to Alternatives" })).toHaveAttribute("href", "/alternatives");
  await expect(page.getByText("Alternatives Cash Flow Ledger & XIRR", { exact: true })).toBeVisible();
  await page.getByTestId("button-asset-entry-menu").click();
  await page.getByRole("button", { name: "Upload statement / enter valuation", exact: true }).click();
  await page.getByTestId("input-alternative-statement-file").setInputFiles({
    name: "valuation.png", mimeType: "image/png", buffer: Buffer.from("mock statement"),
  });
  await expect(page.getByTestId("input-alt-stmt-current")).toHaveValue("120000");
  await expect(page.getByTestId("input-alt-stmt-invested")).toHaveValue("100000");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("button-save-alt-stmt")).toBeVisible();
  expect(errors).toEqual([]);
});

test("Neo-scale review preserves exact rupees and keeps annualized yield out of XIRR", async ({ page }) => {
  let saved = "";
  await page.route("**/api/pms/test-alt/statement/parse", route => route.fulfill({ json: {
    asOfDate: "2026-08-31", invested: 19999000, currentValue: 21101718, irrPct: null, rSI: 34,
    capitalFlows: [], errors: [],
  } }));
  await page.route("**/api/pms/test-alt/statement", route => {
    saved = route.request().postData() || "";
    return route.fulfill({ json: { id: "reviewed-statement" } });
  });
  await page.getByTestId("fixture-asset").selectOption("alternativeDetail");
  await page.getByTestId("button-asset-entry-menu").click();
  await page.getByRole("button", { name: "Upload statement / enter valuation", exact: true }).click();
  await page.getByTestId("input-alternative-statement-file").setInputFiles({
    name: "valuation.png", mimeType: "image/png", buffer: Buffer.from("synthetic review"),
  });
  await expect(page.getByTestId("input-alt-stmt-invested")).toHaveValue("19999000");
  await expect(page.getByTestId("input-alt-stmt-current")).toHaveValue("21101718");
  await expect(page.getByTestId("alt-stmt-invested-formatted")).toHaveText("₹1,99,99,000");
  await expect(page.getByTestId("alt-stmt-current-formatted")).toHaveText("₹2,11,01,718");
  await expect(page.getByTestId("input-alt-stmt-irr")).toHaveValue("");
  await expect(page.getByTestId("input-alt-stmt-reported-return")).toHaveValue("34");
  expect(saved).toBe("");
  await page.getByTestId("button-save-alt-stmt").click();
  await expect.poll(() => saved).toContain("21101718");
  expect(saved).toContain("19999000");
  expect(saved).toMatch(/name="rSI"\r?\n\r?\n34/);
  expect(saved).not.toContain('name="irrPct"');
  expect(saved).not.toContain('name="capitalFlows"');
});