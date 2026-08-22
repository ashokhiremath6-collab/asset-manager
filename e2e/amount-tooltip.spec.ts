import { expect, test } from "@playwright/test";

const exactAmount = "₹44,23,00,000";

test.beforeEach(async ({ page }) => {
  await page.goto("/amount-tooltip-test.html");
});

test("an abbreviated amount reveals its exact value on hover and keyboard focus", async ({ page }) => {
  const amount = page.getByTestId("abbreviated-amount");
  const tooltip = page.getByRole("tooltip");

  await amount.hover();
  await expect(tooltip).toHaveText(exactAmount);

  await page.reload();

  await page.getByTestId("privacy-toggle").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("abbreviated-amount")).toBeFocused();
  await expect(tooltip).toHaveText(exactAmount);
});

test("privacy mode closes an exact-value tooltip and cannot recreate it", async ({ page }) => {
  const amount = page.getByTestId("abbreviated-amount");
  const tooltip = page.getByRole("tooltip");

  await amount.hover();
  await expect(tooltip).toHaveText(exactAmount);

  await page.getByTestId("privacy-toggle").click();
  await expect(page.getByTestId("privacy-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(tooltip).toHaveCount(0);
  await expect(amount).not.toHaveAttribute("tabindex");
  await expect(amount).not.toHaveAttribute("aria-label");

  await amount.hover();
  await amount.dispatchEvent("focus");
  await expect(tooltip).toHaveCount(0);

  await expect(page.getByTestId("privacy-toggle")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(amount).not.toBeFocused();
  await expect(tooltip).toHaveCount(0);
});

test("null and already-full amounts are never interactive", async ({ page }) => {
  const tooltip = page.getByRole("tooltip");

  for (const testId of ["full-amount", "null-amount"]) {
    const amount = page.getByTestId(testId);
    await expect(amount).not.toHaveAttribute("tabindex");
    await expect(amount).not.toHaveAttribute("aria-label");
    await amount.hover();
    await amount.dispatchEvent("focus");
    await expect(tooltip).toHaveCount(0);
  }
});