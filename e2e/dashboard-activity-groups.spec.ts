import { expect, test } from "@playwright/test";

test("contract-note fills collapse without writes, remain expandable, and retain cash and correction evidence", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", request => { if (!["GET", "HEAD"].includes(request.method())) writes.push(request.url()); });
  await page.goto("/dashboard-activity-test.html");
  const group = page.getByTestId("activity-trade-group");
  await expect(group).toHaveCount(1);
  await expect(group.locator("summary")).toContainText("89 fills");
  await expect(group.locator("summary")).toContainText("+₹5,696");
  await expect(group.getByTestId("activity-fills")).toBeHidden();
  await expect(page.getByTestId("activity-single")).toHaveCount(3);
  await expect(page.getByTestId("activity-single").filter({ hasText: "Correction" })).toHaveCount(1);
  await expect(page.getByTestId("activity-single").filter({ hasText: "Reversal" })).toContainText("₹-64");
  const foreign = page.getByTestId("activity-single").filter({ hasText: "Foreign security" });
  await expect(foreign).toContainText("INR unavailable"); await expect(foreign).toContainText("+$100");
  await group.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(group.getByTestId("activity-fills")).toBeVisible();
  await expect(group.getByTestId("activity-fill")).toHaveCount(89);
  await expect(group.getByTestId("activity-fill").first()).toContainText("+₹64");
  await group.locator("summary").click();
  await expect(group.getByTestId("activity-fills")).toBeHidden();
  expect(writes).toEqual([]);
});
