import { expect, test } from "@playwright/test";
const endpoint = "**/api/portfolio-integrity/hdfc-balanced-advantage-repair";
const url = "/approved-fund-restoration-test.html?fund=hdfc-balanced-advantage";

test("approved HDFC history repair saves once on explicit click and refreshes to Applied", async ({ page }) => {
  let writes = 0, applied = false;
  await page.route(endpoint, route => {
    if (route.request().method() === "POST") { writes++; applied = true; }
    return route.fulfill({ json: { applicable: true, applied, canApply: true } });
  });
  await page.goto(url);
  const card = page.getByTestId("approved-fund-restoration");
  await expect(card).toContainText("64,360.13");
  await expect(card).toContainText("3,57,46,889.39");
  await expect(card).toContainText("four rejected");
  await expect(card).toContainText("15 purchase");
  expect(writes).toBe(0);
  await page.getByTestId("apply-approved-fund-repair").click();
  await expect(card).toContainText("Applied:");
  await expect(page.getByTestId("apply-approved-fund-repair")).toHaveCount(0);
  expect(writes).toBe(1);
});

test("conflict never replays a save and viewers cannot apply the repair", async ({ page }) => {
  let writes = 0;
  await page.route(endpoint, route => {
    if (route.request().method() === "POST") {
      writes++;
      return route.fulfill({ status: 409, json: { message: "Reviewed evidence changed. Nothing was changed." } });
    }
    return route.fulfill({ json: { applicable: true, applied: false, canApply: true } });
  });
  await page.goto(url);
  await page.getByTestId("apply-approved-fund-repair").click();
  await expect(page.getByRole("alert")).toContainText("Nothing was changed");
  expect(writes).toBe(1);
  await page.route(endpoint, route => route.fulfill({ json: { applicable: true, canApply: false } }));
  await page.reload();
  await expect(page.getByTestId("apply-approved-fund-repair")).toHaveCount(0);
  await page.route(endpoint, route => route.fulfill({ json: { applicable: false } }));
  await page.reload();
  await expect(page.getByTestId("approved-fund-restoration")).toHaveCount(0);
});
