import { expect, test } from "@playwright/test";

test("promoter values show dated quotes and the shared warning exposes stale or missing feed data", async ({ page }) => {
  let stale = false;
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/user", route => route.fulfill({ json: { id: "fixture", username: "fixture", isSystemAdmin: false } }));
  await page.route("**/api/workspace/members", route => route.fulfill({ json: { myRole: "owner", members: [] } }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/market-data/freshness", route => route.fulfill({ json: {
    status: stale ? "stale" : "current", expected: 2, current: stale ? 0 : 2, stale: stale ? 1 : 0,
    missing: stale ? 1 : 0, lastAttemptAt: "2026-09-15T10:45:00Z",
    description: "Shared stock and FX feed coverage. Check each holding’s date.",
  } }));
  await page.route("**/api/promoter-investments", route => route.fulfill({ json: [{
    id: "astec", bucket: "PROMOTER", name: "Astec Lifesciences Ltd.", entityName: "Owner",
    quantity: 290802, marketPrice: stale ? 552.35 : 674, currentValue: stale ? 160624484.7 : 196000548,
    purchaseValue: 39701900, purchaseDate: "2015-07-31", irrPct: null,
    asOfDate: stale ? "2026-09-07" : "2026-09-15",
    priceStatus: stale ? "stale" : "current",
    priceMessage: stale ? "Older market price · 2026-09-07 · yahoo" : "Market price · 2026-09-15 · screener",
  }] }));
  await page.goto("/promoter-investments");
  const row = page.locator("tr").filter({ hasText: "Astec Lifesciences Ltd." });
  await expect(row).toContainText("674");
  await expect(row).toContainText("Market price · 2026-09-15");
  await expect(page.getByText("₹19,60,00,548", { exact: true })).toBeVisible();
  await expect(page.getByTestId("market-data-freshness")).toContainText("2 quotes meet the dated-close check");
  stale = true;
  await page.reload();
  await expect(row).toContainText("Older market price · 2026-09-07");
  const warning = page.getByTestId("market-data-freshness");
  await expect(warning).toContainText("1 older quotes · 1 missing or undated");
  await warning.locator("summary").click();
  await expect(warning).toContainText("15-minute minimum interval");
  await page.screenshot({ path: "/tmp/market-freshness-promoter.png" });
  await page.route("**/api/market-data/freshness", route => route.fulfill({ status: 503, json: { message: "unavailable" } }));
  await page.reload();
  await expect(warning).toContainText("could not be checked", { timeout: 10000 });
});