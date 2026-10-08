import { expect, test } from "@playwright/test";
const endpoint = "**/api/portfolio-integrity/hdfc-flexi-october-purchase";
const url = "/approved-fund-restoration-test.html?fund=hdfc-flexi-october";

test("October SIP applies on one explicit click and refreshes to Applied", async ({ page }) => {
  let writes = 0, applied = false;
  await page.route(endpoint, route => {
    if (route.request().method() === "POST") { writes++; applied = true; }
    return route.fulfill({ json: { applicable: true, applied, canApply: true } });
  });
  await page.goto(url);
  const card = page.getByTestId("approved-fund-restoration");
  await expect(card).toContainText("42892646");
  await expect(card).toContainText("1.016");
  await expect(card).toContainText("1,999.90");
  expect(writes).toBe(0);
  await page.getByTestId("apply-approved-fund-repair").click();
  await expect(card).toContainText("Applied:");
  await expect(card).toContainText("4.970");
  await expect(page.getByTestId("apply-approved-fund-repair")).toHaveCount(0);
  expect(writes).toBe(1);
});

test("conflict never automatically repeats the purchase; viewers and other workspaces cannot apply", async ({ page }) => {
  let writes = 0;
  await page.route(endpoint, route => {
    if (route.request().method() === "POST") {
      writes++;
      return route.fulfill({ status: 409, json: { message: "History changed. Nothing was changed." } });
    }
    return route.fulfill({ json: { applicable: true, applied: false, canApply: true } });
  });
  await page.goto(url);
  await page.getByTestId("apply-approved-fund-repair").click();
  await expect(page.getByRole("alert")).toContainText("Nothing was changed");
  expect(writes).toBe(1);
  await page.route(endpoint, route => route.fulfill({ json: { applicable: true, canApply: false } }));
  await page.reload();
  await expect(page.getByTestId("approved-fund-restoration")).toBeVisible();
  await expect(page.getByTestId("apply-approved-fund-repair")).toHaveCount(0);
  await page.route(endpoint, route => route.fulfill({ json: { applicable: false, canApply: true } }));
  await page.reload();
  await expect(page.getByTestId("approved-fund-restoration")).toHaveCount(0);
});
