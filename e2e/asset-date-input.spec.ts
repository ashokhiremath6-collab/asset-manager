import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/asset-date-input-test.html");
});

test("replaces the day with 27 without cursor jumps and applies the date", async ({ page }) => {
  const input = page.getByLabel("Bridge start date");
  await input.focus();
  await input.press("Home");
  await input.press("Shift+ArrowRight");
  await input.press("Shift+ArrowRight");
  await input.pressSequentially("27");
  await expect(input).toHaveValue("27-08-26");
  await page.getByRole("button", { name: "Reconcile" }).click();
  await expect(page.getByTestId("applied-date")).toHaveText("2026-08-27");
});

test("supports whole-field typing and paste, then normalizes only on blur", async ({ page }) => {
  const input = page.getByLabel("Bridge start date");
  await input.fill("7-8-26");
  await expect(input).toHaveValue("7-8-26");
  await input.blur();
  await expect(input).toHaveValue("07-08-26");

  await input.fill("27-08-26");
  await expect(input).toHaveValue("27-08-26");
  await page.getByRole("button", { name: "Reconcile" }).click();
  await expect(page.getByTestId("applied-date")).toHaveText("2026-08-27");
});