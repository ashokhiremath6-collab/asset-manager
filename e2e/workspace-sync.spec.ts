import { expect, test, type Page } from "@playwright/test";

test("an ambiguous save refreshes committed data and never retries the write", async ({ page }) => {
  let units = 10, writes = 0;
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "shared", revision: String(writes) } });
    if (path === "/api/test-review") return route.fulfill({ json: { token: "unchanged" } });
    if (route.request().method() !== "GET") {
      units = route.request().postDataJSON().units; writes++;
      return route.fulfill({ status: 500, json: { message: "Response could not be confirmed after commit" } });
    }
    return route.fulfill({ json: { units } });
  });
  await page.goto("/workspace-sync-test.html");
  await expect(page.getByTestId("source")).toHaveText("10");
  await page.getByLabel("Draft units").fill("4");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("family")).toHaveText("4");
  await expect(page.getByRole("alert")).toContainText("check the record before submitting it again");
  await page.getByRole("button", { name: "Retry refresh", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(writes).toBe(1);
  await page.getByRole("button", { name: "I've checked the record", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("raw-fetch saves update source, totals and another session without changing its draft or review", async ({ browser }) => {
  let units = 10.52, revision = 0, writes = 0, reviews = 0;
  let failReads = false;
  const first = await browser.newContext(), second = await browser.newContext(), foreign = await browser.newContext();
  const a = await first.newPage(), b = await second.newPage(), other = await foreign.newPage();
  async function route(page: Page, scope: string) {
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/workspace/revision") return route.fulfill({ json: { scope, revision: String(scope === "shared" ? revision : 0) } });
      if (path === "/api/test-review") { reviews++; return route.fulfill({ json: { token: "preserve-review" } }); }
      if (path === "/api/test-failed-save") return route.fulfill({ status: 409, json: { message: "Rejected" } });
      if (route.request().method() !== "GET") {
        writes++;
        units = route.request().method() === "DELETE" ? 0 : route.request().postDataJSON().units;
        revision++;
        return route.fulfill({ json: { saved: true } });
      }
      if (failReads && scope === "shared") return route.fulfill({ status: 503, json: { message: "Temporarily unavailable" } });
      if (path === "/api/test-holdings") await new Promise(resolve => setTimeout(resolve, 60));
      return route.fulfill({ json: { units: scope === "shared" ? units : 700 } });
    });
    await page.goto("/workspace-sync-test.html");
    await expect(page.getByTestId("source")).toHaveText(scope === "shared" ? "10.52" : "700");
  }
  try {
    await route(a, "shared"); await route(b, "shared"); await route(other, "foreign");
    await b.getByLabel("Draft units").fill("unsaved draft");
    await a.getByLabel("Draft units").fill("0.52");
    await a.getByRole("button", { name: "Save", exact: true }).click();
    for (const page of [a, b]) {
      for (const id of ["source", "total", "family", "cached-source"]) await expect(page.getByTestId(id)).toHaveText("0.52");
    }
    await expect(other.getByTestId("total")).toHaveText("700");
    await expect(b.getByLabel("Draft units")).toHaveValue("unsaved draft");
    expect(reviews).toBe(3);
    expect(writes).toBe(1);
    await a.getByRole("button", { name: "Failed save", exact: true }).click();
    await expect(a.getByText("Check before retrying")).toBeVisible();
    expect(writes).toBe(1);
    failReads = true;
    await a.getByLabel("Draft units").fill("2");
    await a.getByRole("button", { name: "Save", exact: true }).click();
    await expect(a.getByRole("alert")).toContainText("Retry the refresh—not the save");
    failReads = false;
    await a.getByRole("button", { name: "Retry refresh", exact: true }).click();
    await expect(a.getByTestId("cached-source")).toHaveText("2");
    expect(writes).toBe(2);
    await a.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(b.getByTestId("total")).toHaveText("0");
    await a.getByLabel("Draft units").fill("5");
    await a.getByRole("button", { name: "Create", exact: true }).click();
    await expect(b.getByTestId("family")).toHaveText("5");
    expect(writes).toBe(4);
    expect(reviews).toBe(3);
  } finally { await first.close(); await second.close(); await foreign.close(); }
});

test("late pre-save reads cannot replace refreshed balances; notification outages have a bounded fallback", async ({ page }) => {
  let units = 10, writes = 0, release: (() => void) | undefined;
  let slowNext = false, started = false;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/workspace/revision") return route.fulfill({ status: 503, json: {} });
    if (path === "/api/test-review") return route.fulfill({ json: { token: "unchanged" } });
    if (route.request().method() !== "GET") {
      units = route.request().postDataJSON().units; writes++;
      return route.fulfill({ json: { saved: true } });
    }
    const captured = units;
    if (path === "/api/test-holdings" && slowNext) {
      slowNext = false; started = true;
      await new Promise<void>(resolve => { release = resolve; });
    }
    await route.fulfill({ json: { units: captured } }).catch(() => {});
  });
  await page.goto("/workspace-sync-test.html");
  await expect(page.getByTestId("source")).toHaveText("10");
  slowNext = true;
  await page.getByRole("button", { name: "Retry refresh", exact: true }).click();
  await expect.poll(() => started).toBe(true);
  await page.getByLabel("Draft units").fill("3");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("cached-source")).toHaveText("3");
  release?.();
  await expect(page.getByTestId("cached-source")).toHaveText("3");
  units = 8; // Another client writes while the notification endpoint is unavailable.
  await expect(page.getByTestId("family")).toHaveText("8", { timeout: 5000 });
  expect(writes).toBe(1);
});