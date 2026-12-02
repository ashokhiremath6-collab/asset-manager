import { expect, test } from "@playwright/test";

const base = {
  entityId: "owner", insurer: "Example insurer", purpose: "PROTECTION", category: "CARS",
  premiumAmount: 1000, premiumPaidYears: 1, premiumCurrency: "INR",
  sumAssured: 500000, sumInsuredCurrency: "INR", status: "Active",
  startDate: "2026-01-01", endDate: "2027-06-30", archivedAt: null,
  documentAccessStatus: "missing", description: "Car TN43L3436 Example hatchback",
};
const records = [
  { ...base, id: "car-a", policyNumber: "A", policyName: "Own damage cover", endDate: "2026-12-20" },
  { ...base, id: "car-a-extra", policyNumber: "B", policyName: "Third party cover" },
  { ...base, id: "car-future", policyNumber: "C", policyName: "Future cover", description: "MH01EJ4124 Example sedan", startDate: "2027-01-01" },
  { ...base, id: "old-car", policyNumber: "D", policyName: "Prior vehicle cover", description: "KA01AB1234 Example car", archivedAt: "2026-01-01T00:00:00Z" },
  { ...base, id: "medical", policyNumber: "E", policyName: "Family medical cover", category: "MEDICLAIM", description: "Family health", endDate: null },
  { ...base, id: "travel", policyNumber: "F", policyName: "Travel cover", category: "TRAVEL", description: "Trip", endDate: "2026-12-01" },
  { ...base, id: "home", policyNumber: "G", policyName: "Home cover", category: "HOME", description: "Example home" },
];

for (const width of [1280, 390]) {
  test(`insurance is categorised with per-car validity and preserved archives at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    await page.clock.setFixedTime(new Date("2026-12-02T12:00:00Z"));
    const writes: string[] = [];
    await page.route("**/api/**", async route => {
      const request = route.request();
      if (request.method() !== "GET") writes.push(request.method() + " " + request.url());
      const path = new URL(request.url()).pathname;
      const json = path === "/api/user" ? { id: "test", username: "tester" }
        : path === "/api/workspace/revision" ? { scope: "test", revision: "0" }
        : path === "/api/entities" ? [{ id: "owner", name: "Example Owner" }]
        : path === "/api/insurance-policies" ? records : [];
      return route.fulfill({ json });
    });
    await page.goto("/insurance-policies");
    for (const category of ["Cars", "Medical policies", "Travel policies", "Home insurance policies", "Other protection policies"]) {
      await expect(page.locator("summary").filter({ hasText: category }).first()).toBeVisible();
    }
    const car = page.getByRole("heading", { name: "TN43L3436", exact: true }).locator("xpath=ancestor::section[1]");
    await expect(car.getByText("Recorded cover status: Renewal due soon", { exact: true })).toBeVisible();
    await expect(car.getByText("Renewal due 20-12-26", { exact: true })).toBeVisible();
    const rowPrefix = width >= 1024 ? "row-policy-" : "card-policy-";
    await expect(car.getByTestId(rowPrefix + "car-a")).toBeVisible();
    await expect(car.getByTestId(rowPrefix + "car-a-extra")).toBeVisible();
    await expect(page.getByRole("heading", { name: "TN43L3436", exact: true })).toHaveCount(1);
    const future = page.getByRole("heading", { name: "MH01EJ4124", exact: true }).locator("xpath=ancestor::section[1]");
    await expect(future.getByText("Recorded cover status: Starts later", { exact: true })).toBeVisible();
    const oldCar = page.getByRole("heading", { name: "KA01AB1234", exact: true }).locator("xpath=ancestor::section[1]");
    await expect(oldCar.getByText("Recorded cover status: No current policy recorded", { exact: true })).toBeVisible();
    await expect(page.getByTestId(rowPrefix + "medical").getByText("Check dates", { exact: true })).toBeVisible();
    await expect(page.getByTestId(rowPrefix + "travel").getByText("Expired", { exact: true })).toBeVisible();
    await expect(page.getByTestId("text-total-policies")).toHaveText("6");
    await expect(page.getByTestId("text-total-premium")).toContainText("6,000");
    await expect(page.getByTestId(rowPrefix + "old-car")).not.toBeVisible();
    await page.locator("summary").filter({ hasText: "Archives (1)" }).click();
    await expect(page.getByTestId(rowPrefix + "old-car")).toBeVisible();
    await expect(page.getByTestId(rowPrefix + "old-car").getByRole("button", { name: /^Edit / })).toHaveCount(0);
    expect(writes).toEqual([]);
    if (width === 1280) {
      await page.getByRole("heading", { name: "Protection policies", exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: "test-results/insurance-categories-desktop.png" });
    } else {
      await car.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: "test-results/insurance-categories-mobile.png" });
    }
  });
}
