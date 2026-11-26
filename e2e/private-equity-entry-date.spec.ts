import { expect, test } from "@playwright/test";

test("latest entry date saves only audited metadata and survives a reload", async ({ page }) => {
  const fund = { id: "fund", fundName: "Test fund", entityId: "owner", strategy: "Growth",
    status: "Active", currency: "INR", calledCapital: 100, nav: 120, irr: 10,
    lastStatementDate: "2026-08-31", latestEntryDate: null as string | null };
  const writes: any[] = [];
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      writes.push({ path, body });
      fund.latestEntryDate = body.changes.latestEntryDate;
      return route.fulfill({ status: 201, json: { effectiveValues: fund } });
    }
    return route.fulfill({ json: path === "/api/private-equity" ? [fund]
      : path === "/api/holding-corrections/private_equity/fund" ? { version: 3 }
      : path === "/api/entities" ? [{ id: "owner", name: "Owner" }]
      : path === "/api/private-equity/summary" ? {} : [] });
  });
  const open = async () => {
    await page.goto("/asset-entry-menu-test.html");
    await page.getByTestId("fixture-asset").selectOption("privateEquity");
    await page.getByRole("button", { name: "Sections", exact: true }).click();
  };
  await open();
  const input = page.getByTestId("input-pe-entry-date-fund");
  await expect(input).toHaveValue("2026-08-31");
  await input.fill("2026-09-30");
  await page.getByRole("columnheader", { name: "Latest Entry Date", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ path: "/api/holding-corrections/private_equity/fund",
    body: { expectedVersion: 3, reason: "User updated the latest entry date",
      changes: { latestEntryDate: "2026-09-30" } } });
  expect(fund.lastStatementDate).toBe("2026-08-31");
  expect(fund.nav).toBe(120);
  await open();
  await expect(input).toHaveValue("2026-09-30");
});
