import { test, expect } from "@playwright/test";

const rows = [
  { id: "new", date: "2026-10-01", action: "BUY", name: "Sample Fund", assetClass: "Mutual Funds", currency: "INR",
    amount: -100, amountInr: -100, entityId: "owner", entityName: "Owner", kind: "New investment", direction: "investment" },
  { id: "topup", date: "2026-10-05", action: "BUY", name: "Sample Fund", assetClass: "Mutual Funds", currency: "INR",
    amount: -50, amountInr: -50, entityId: "owner", entityName: "Owner", kind: "Additional investment", direction: "investment" },
  { id: "partial", date: "2026-10-06", action: "SELL", name: "Sample Fund", assetClass: "Mutual Funds", currency: "INR",
    amount: 25, amountInr: 25, entityId: "owner", entityName: "Owner", kind: "Partial redemption", direction: "withdrawal" },
  ...[10, 20].map((amount, i) => ({ id: `fill${i}`, date: "2026-10-07", action: "SELL", name: "Sample Stock", assetClass: "Direct Equity", currency: "INR",
    amount, amountInr: amount, entityId: "owner", entityName: "Owner", kind: i ? "Full redemption" : "Partial redemption", direction: "withdrawal",
    contractNoteImportId: i ? null : "note", isCorrection: !!i, portfolioId: "stocks", isin: "INE123456789" })),
  { id: "usd", date: "2026-10-08", action: "INVESTMENT", name: "Sample PE", assetClass: "Private Equity", currency: "USD",
    amount: -200, amountInr: null, entityId: "other", entityName: "Other", kind: "Additional investment", direction: "investment" },
];
const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-19T12:00:00Z") });
});

test("current month groups entities/fills and keeps native currency totals separate", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", r => { if (!["GET", "HEAD"].includes(r.method())) writes.push(r.url()); });
  await page.route("**/api/dashboard/monthly-activity?*", r => {
    expect(new URL(r.request().url()).searchParams.get("month")).toBe("2026-10");
    return r.fulfill(json({ month: "2026-10", startDate: "2026-10-01", endDate: "2026-10-19", items: rows }));
  });
  await page.goto("/dashboard-monthly-activity-test.html");
  const panel = page.getByTestId("monthly-activity-panel");
  await expect(panel.getByTestId("monthly-activity-month")).toHaveValue("2026-10");
  await expect(panel.getByTestId("monthly-activity-entity")).toHaveCount(2);
  const owner = panel.getByTestId("monthly-activity-entity").filter({ has: page.locator("summary", { hasText: "Owner" }) });
  await expect(owner.locator("summary").first()).toContainText("₹150");
  await expect(owner.locator("summary").first()).toContainText("₹55");
  await expect(owner).toContainText("New investment");
  await expect(owner).toContainText("Additional investment");
  await expect(owner).toContainText("Partial redemption");
  await expect(owner).toContainText("Full redemption");
  await expect(panel.getByText("Sample Stock", { exact: true })).toHaveCount(1);
  await expect(owner.locator("summary").first()).toContainText("4 activities");
  await expect(owner.getByText("₹10", { exact: true })).not.toBeVisible();
  await owner.getByText("2 line items").click();
  await expect(owner.getByText("₹10", { exact: true })).toBeVisible();
  await expect(owner.getByText("₹20", { exact: true })).toBeVisible();
  await expect(panel.getByText("USD", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next month", exact: true })).toBeDisabled();
  await page.screenshot({ path: "/tmp/dashboard-monthly-activity-desktop.png", fullPage: true });
  expect(writes).toEqual([]);
});

test("previous-month and entity changes request the correct scope without stale rows", async ({ page }) => {
  await page.route("**/api/dashboard/monthly-activity?*", async r => {
    const query = new URL(r.request().url()).searchParams;
    const items = query.get("month") === "2026-10"
      ? rows.filter(row => !query.get("entityIds") || row.entityId === query.get("entityIds")) : [];
    await r.fulfill(json({ month: query.get("month"), items }));
  });
  await page.goto("/dashboard-monthly-activity-test.html");
  await expect(page.getByText("Sample PE", { exact: true })).toBeVisible();
  const scopedRequest = page.waitForRequest(r => r.url().includes("monthly-activity") && r.url().includes("entityIds=owner"));
  await page.getByLabel("Entity scope").selectOption("owner");
  expect(new URL((await scopedRequest).url()).searchParams.has("includeUnassigned")).toBe(false);
  await expect(page.getByText("Sample PE", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("monthly-activity-entity")).toHaveCount(1);
  await page.getByRole("button", { name: "Previous month", exact: true }).click();
  await expect(page.getByTestId("monthly-activity-month")).toHaveValue("2026-09");
  await expect(page.getByText("No recorded activity for September 2026")).toBeVisible();
  await expect(page.getByText("Sample Fund", { exact: true })).toHaveCount(0);
  await page.getByTestId("monthly-activity-month").fill("2025-04");
  await expect(page.getByText("No recorded activity for April 2025")).toBeVisible();
});

test("loading and failure have explicit states and an explicit read-only retry", async ({ page }) => {
  let release: (() => void) | undefined;
  let requests = 0;
  await page.route("**/api/dashboard/monthly-activity?*", async r => {
    if (++requests === 1) {
      await new Promise<void>(resolve => { release = resolve; });
      await r.fulfill({ status: 500, ...json({ message: "Temporary read failure" }) });
    } else await r.fulfill(json({ month: "2026-10", items: rows }));
  });
  await page.goto("/dashboard-monthly-activity-test.html");
  await expect(page.getByLabel("Loading monthly activity")).toBeVisible();
  await expect.poll(() => !!release).toBe(true);
  release!();
  await expect(page.getByText("Monthly activity could not be loaded")).toBeVisible();
  await expect(page.getByText("Sample Fund", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Sample PE", { exact: true })).toBeVisible();
  expect(requests).toBe(2);
});

test("phone layout retains accessible month selection, summaries and activity", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/dashboard/monthly-activity?*", r => r.fulfill(json({ month: "2026-10", items: rows })));
  await page.goto("/dashboard-monthly-activity-test.html");
  await expect(page.getByTestId("monthly-activity-month")).toBeVisible();
  await expect(page.getByText("Full redemption", { exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
  await page.screenshot({ path: "/tmp/dashboard-monthly-activity-mobile.png", fullPage: true });
});

test("stalled activity stops loading with a retry instead of an endless spinner", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/dashboard/monthly-activity?*", async r => {
    if (++requests === 1) return;
    await r.fulfill(json({ month: "2026-10", items: rows }));
  });
  await page.goto("/dashboard-monthly-activity-test.html");
  await expect(page.getByLabel("Loading monthly activity")).toBeVisible();
  await page.clock.runFor(15_100);
  await expect(page.getByText("Monthly activity took too long to load. Please retry.")).toBeVisible();
  await expect(page.getByLabel("Loading monthly activity")).toHaveCount(0);
  await expect(page.getByText("No recorded activity for October 2026")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Sample PE", { exact: true })).toBeVisible();
  expect(requests).toBe(2);
});

test("background refresh stays quiet, retains rows on failure, and still receives saved changes", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/dashboard/monthly-activity?*", async r => {
    requests++;
    if (requests === 2) return;
    await r.fulfill(json({ month: "2026-10", items: requests >= 3 ? rows.slice(0, 1) : rows }));
  });
  await page.goto("/dashboard-monthly-activity-test.html");
  const panel = page.getByTestId("monthly-activity-panel");
  await expect(page.getByText("Sample PE", { exact: true })).toBeVisible();
  await page.clock.runFor(61_000);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
  });
  await page.clock.runFor(100);
  expect(requests).toBe(1);
  await page.getByRole("button", { name: "Simulate saved activity" }).click();
  await expect.poll(() => requests).toBe(2);
  await expect(panel.getByText("Refreshing", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Sample PE", { exact: true })).toBeVisible();
  await page.clock.runFor(15_100);
  await expect(page.getByText("Monthly activity could not be refreshed")).toBeVisible();
  await expect(page.getByText(/Showing the last loaded activity/)).toBeVisible();
  await expect(page.getByText("Sample PE", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Sample PE", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Monthly activity could not be refreshed")).toHaveCount(0);
  await expect(page.getByText("Sample Fund", { exact: true })).toBeVisible();
  expect(requests).toBe(3);
});
