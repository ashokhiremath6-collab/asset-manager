import { expect, test } from "@playwright/test";

test("saved Alternatives reviews keep manual entries while rereading and allow password recovery", async ({ page }) => {
  const failures: string[] = [];
  page.on("pageerror", error => failures.push(error.message));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/alternatives/documents", route => route.fulfill({ json: { documents: [{
    id: "source-1", portfolioId: "test-alt", portfolioName: "Example Alternative",
    fileName: "example.pdf", statusLabel: "Awaiting review", draftId: "draft-1",
    sourceUrl: "/api/import-drafts/draft-1/source",
  }] } }));
  const saved = { id: "draft-1", version: 1, status: "NEEDS_REVIEW", fileName: "example.pdf",
    issues: ["Confirm the total NAV against the source."], parsed: { asOfDate: "2026-09-30", currentValue: null } };
  await page.route("**/api/import-drafts/draft-1", route => route.fulfill({ json: saved }));
  let release!: () => void;
  const waitForReading = new Promise<void>(resolve => { release = resolve; });
  let requestBody: any;
  await page.route("**/api/import-drafts/draft-1/read", async route => {
    requestBody = route.request().postDataJSON();
    await waitForReading;
    await route.fulfill({ json: { ...saved, version: 3, parsed: {
      asOfDate: "2026-09-30", currentValue: 18015078.26, invested: null,
    } } });
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("alternatives");
  await page.getByRole("button", { name: "Document history", exact: true }).click();
  await page.getByRole("button", { name: "Resume review", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Resume document review" });
  await expect(dialog.getByLabel("Valuation date")).toHaveValue("30-09-26");
  await dialog.getByLabel("Current value").fill("18015000");
  await dialog.getByLabel("File password").fill("synthetic-test-password");
  await dialog.getByRole("button", { name: "Read source again" }).click();
  await expect(dialog.getByText("Reading can safely finish", { exact: false })).toBeVisible();
  await dialog.getByLabel("Invested / cost").fill("12345678.25");
  release();
  await expect(dialog.getByText("Saved source read.", { exact: false })).toBeVisible();
  await expect(dialog.getByLabel("Current value")).toHaveValue("18015000");
  await expect(dialog.getByLabel("Invested / cost")).toHaveValue("12345678.25");
  await expect(dialog.getByLabel("File password")).toHaveValue("");
  await expect(dialog.getByRole("button", { name: "Save valuation", exact: true })).toBeDisabled();
  expect(requestBody).toEqual({ version: 1, password: "synthetic-test-password" });
  expect(failures).toEqual([]);
});
