import { test, expect, type Page } from "@playwright/test";

const oldPolicy = {
  id: "old-policy", entityId: "owner-1", policyName: "Synthetic car cover",
  policyNumber: "OLD-1", insurer: "Synthetic insurer", description: "Car XYZ123",
  purpose: "PROTECTION", category: "CARS",
  premiumAmount: 10000, premiumPaidYears: 1, premiumCurrency: "INR",
  sumAssured: 500000, sumInsuredCurrency: "INR",
  startDate: "2025-10-21", endDate: "2026-10-20",
  archivedAt: null, renewedFromPolicyId: null, createdAt: "2025-10-15T10:00:00Z",
  documentAccessStatus: "available", documentMetadata: { fileName: "earlier.pdf" },
};
const extracted = {
  documentKind: "renewal_policy", previousPolicyNumber: "OLD-1", insuredName: "Synthetic insured",
  fields: {
    policyNumber: "NEW-2", insurer: "Synthetic insurer", description: "Car XYZ123",
    startDate: "2026-10-21", endDate: "2027-10-20",
    premiumAmount: 12001.25, premiumCurrency: "INR", sumAssured: 600000, sumInsuredCurrency: "USD",
  }, warnings: ["Check insured person and covered vehicle before confirming."],
};
const renewalFile = { name: "renewal.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nsynthetic renewal") };

async function mockRegister(page: Page) {
  const state = { rows: [oldPolicy] as any[], previews: 0, saves: 0 };
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "test", username: "tester" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "test", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner-1", name: "Synthetic insured" }] });
    if (path === "/api/insurance-policies") return route.fulfill({ json: state.rows });
    if (path.endsWith("/renewal-preview")) {
      state.previews++;
      return route.fulfill({ json: extracted });
    }
    if (path.endsWith("/renew")) {
      state.saves++;
      const body = request.postDataBuffer()!.toString();
      expect(body).toContain('name="renewalConfirmed"\r\n\r\ntrue');
      expect(body).toContain('"entityId":"owner-1"');
      expect(body).toContain('"startDate":"2026-10-21"');
      expect(body).toContain('"endDate":"2027-10-20"');
      expect(body).toContain('"policyNumber":"NEW-2"');
      expect(body).toContain('"premiumAmount":12001.25');
      expect(body).toContain('"sumInsuredCurrency":"USD"');
      expect(body).toContain("%PDF-1.7");
      const current = {
        ...oldPolicy, ...extracted.fields, id: "new-policy", renewedFromPolicyId: "old-policy",
        createdAt: "2026-10-28T04:00:00Z", documentMetadata: { fileName: "renewal.pdf" },
      };
      state.rows = [{ ...oldPolicy, archivedAt: "2026-10-28T04:00:00Z" }, current];
      return route.fulfill({ status: 201, json: current });
    }
    return route.fulfill({ json: [] });
  });
  return state;
}

for (const width of [1100, 390]) {
  test(`renewal upload is reviewed before save and keeps linked document history at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await mockRegister(page);
    await page.goto("/insurance-policies");
    await page.getByRole("button", { name: "Renew Synthetic car cover", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Renew policy", exact: true });
    await expect(dialog.getByText("Current cover:", { exact: false })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "View policy document for Synthetic car cover", exact: true })).toBeVisible();
    const save = dialog.getByTestId("button-save-policy");
    await expect(save).toBeDisabled();
    await dialog.getByTestId("input-policy-document").setInputFiles(renewalFile);
    await dialog.getByRole("button", { name: "Read renewal document", exact: true }).click();
    await expect(dialog.getByTestId("renewal-preview")).toBeVisible();
    expect(state.previews).toBe(1);
    expect(state.saves).toBe(0);
    await expect(dialog.getByTestId("input-policy-number")).toHaveValue("NEW-2");
    await expect(dialog.getByTestId("input-start-date")).toHaveValue("21-10-26");
    await expect(dialog.getByTestId("input-end-date")).toHaveValue("20-10-27");
    await expect(dialog.getByTestId("input-premium")).toHaveValue("12001.25");
    await expect(save).toBeDisabled();
    await dialog.getByRole("checkbox").check();
    await save.click();
    await expect(dialog).not.toBeVisible();
    expect(state.saves).toBe(1);
    const policy = page.getByTestId(width >= 1024 ? "row-policy-new-policy" : "card-policy-new-policy");
    await expect(policy.getByText("Renewal effective", { exact: false })).toBeVisible();
    await policy.getByRole("button", { name: "Reconstruct history", exact: true }).click();
    const history = page.getByTestId("renewal-history-new-policy");
    await expect(history.getByText("2 versions", { exact: true })).toBeVisible();
    await expect(history.getByText("OLD-1", { exact: true })).toBeVisible();
    await expect(history.getByText("NEW-2", { exact: true })).toBeVisible();
    await expect(history.getByRole("button", { name: "View policy document for Synthetic car cover", exact: true })).toHaveCount(2);
    await expect(history.getByText("Recorded", { exact: false })).toHaveCount(2);
  });
}

test("reading failure retains the chosen file, permits explicit retry and never saves", async ({ page }) => {
  const state = await mockRegister(page);
  let reads = 0;
  await page.route("**/api/insurance-policies/old-policy/renewal-preview", async route => {
    reads++;
    return reads === 1
      ? route.fulfill({ status: 504, json: { message: "Renewal reading exceeded the processing limit. Nothing was saved." } })
      : route.fulfill({ json: extracted });
  });
  await page.goto("/insurance-policies");
  await page.getByRole("button", { name: "Renew Synthetic car cover", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Renew policy", exact: true });
  await dialog.getByTestId("input-policy-document").setInputFiles(renewalFile);
  await dialog.getByRole("button", { name: "Read renewal document", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Nothing was saved");
  await expect(dialog.getByText("renewal.pdf selected", { exact: false })).toBeVisible();
  expect(reads).toBe(1);
  expect(state.saves).toBe(0);
  await dialog.getByRole("button", { name: "Retry document read", exact: true }).click();
  await expect(dialog.getByTestId("renewal-preview")).toBeVisible();
  expect(reads).toBe(2);
  await dialog.getByRole("checkbox").check();
  await expect(dialog.getByTestId("button-save-policy")).toBeEnabled();
  await dialog.getByTestId("input-policy-document").setInputFiles({ ...renewalFile, name: "different.pdf" });
  await expect(dialog.getByTestId("renewal-preview")).toHaveCount(0);
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await expect(dialog.getByTestId("button-save-policy")).toBeDisabled();
  expect(state.saves).toBe(0);
});

test("manual renewal entry stays available without an automatic document read", async ({ page }) => {
  const state = await mockRegister(page);
  await page.goto("/insurance-policies");
  await page.getByRole("button", { name: "Renew Synthetic car cover", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Renew policy", exact: true });
  await dialog.getByTestId("input-policy-document").setInputFiles(renewalFile);
  await dialog.getByTestId("input-policy-number").fill("NEW-2");
  await dialog.getByTestId("input-premium").fill("12001.25");
  await dialog.getByLabel("Sum insured currency").selectOption("USD");
  await dialog.getByTestId("input-start-date").fill("21-10-26");
  await dialog.getByTestId("input-end-date").fill("20-10-27");
  await dialog.getByRole("checkbox").check();
  await dialog.getByTestId("button-save-policy").click();
  await expect(dialog).not.toBeVisible();
  expect(state.previews).toBe(0);
  expect(state.saves).toBe(1);
});
