import type { Page } from "@playwright/test";

export async function clickEntryAction(page: Page, testId: string) {
  const action = page.getByTestId(testId);
  if (!await action.isVisible()) await page.getByTestId("button-asset-entry-menu").click();
  await action.click();
}