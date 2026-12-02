import { expect, test } from "@playwright/test";

const schedule = {
  id: "schedule", entityId: "owner", ownerName: "Example Owner",
  schemeName: "Example Regular Growth", isin: "INF000000001", folio: "TEST123",
  plan: "REGULAR", option: "GROWTH", amount: 2000, dayOfMonth: 5,
  startDate: "2026-10-01", endDate: null, graceDays: 7, status: "ACTIVE", version: 1,
  instalments: [{ month: "2026-10", dueDate: "2026-10-05", amount: 2000, status: "REVIEW",
    reason: "Recorded amount differs.", transactions: [
      { id: "trade", date: "2026-10-05", amount: 1999.9, units: 20, fingerprint: "reviewed-trade" },
    ] }],
};
test("SIP form saves real mandate details and keeps a failed save available", async ({ page }) => {
  let saved: any;
  await page.route("**/api/sip-schedules", async route => {
    if (route.request().method() === "POST") {
      saved = route.request().postDataJSON();
      return route.fulfill({ status: 400, json: { message: "Review the selected investor." } });
    }
    return route.fulfill({ json: { canEdit: true, entities: [{ id: "owner", name: "Example Owner" }], schedules: [] } });
  });
  await page.goto("/sip-test.html");
  await page.getByRole("button", { name: /Add schedule/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Scheduled day (1–31)")).toHaveValue("");
  await expect(dialog.getByLabel("First tracked date")).toHaveValue("");
  await dialog.getByLabel("Owner", { exact: true }).click();
  await page.getByRole("option", { name: "Example Owner" }).click();
  await dialog.getByLabel("Scheme name", { exact: true }).fill("Example Direct Growth");
  await dialog.getByLabel("Folio").fill("TEST123");
  await dialog.getByLabel("Expected amount (₹)").fill("2000");
  await dialog.getByLabel("Scheduled day (1–31)").fill("5");
  await dialog.getByLabel("First tracked date").fill("2026-10-01");
  await dialog.getByRole("button", { name: "Add schedule", exact: true }).click();
  await expect(dialog.getByText("Review the selected investor.")).toBeVisible();
  expect(saved.amount).toBe(2000);
  expect(saved.startDate).toBe("2026-10-01");
  await expect(dialog.getByLabel("Folio")).toHaveValue("TEST123");
});
test("a reviewed purchase needs explicit confirmation; viewers cannot mutate", async ({ page }) => {
  let reviews = 0;
  let viewer = false;
  await page.route("**/api/sip-schedules", route => route.fulfill({
    json: { canEdit: !viewer, entities: [{ id: "owner", name: "Example Owner" }], schedules: [schedule] },
  }));
  await page.route("**/api/sip-schedules/schedule/matches", async route => {
    reviews++;
    expect(route.request().postDataJSON()).toMatchObject({
      version: 1, month: "2026-10", tradeId: "trade", fingerprint: "reviewed-trade", verified: true,
    });
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/sip-test.html");
  await page.getByRole("button", { name: /Example Regular Growth/ }).click();
  const confirm = page.getByRole("button", { name: "Confirm existing purchase" });
  await expect(confirm).toBeDisabled();
  await page.getByRole("checkbox").check();
  await confirm.click();
  await expect.poll(() => reviews).toBe(1);
  viewer = true;
  await page.reload();
  await expect(page.getByRole("button", { name: /Add schedule/i })).toHaveCount(0);
  await page.getByRole("button", { name: /Example Regular Growth/ }).click();
  await expect(page.getByRole("button", { name: "Confirm existing purchase" })).toHaveCount(0);
});
