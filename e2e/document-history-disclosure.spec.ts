import { expect, test } from "@playwright/test";

test("Alternatives document history starts closed and preserves its document actions", async ({ page }) => {
  let reads = 0;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/alternatives/documents", route => {
    reads++;
    return route.fulfill({ json: { documents: [{
      id: "file-1", portfolioId: "test-alt", portfolioName: "Example Alternative",
      fileName: "example-statement.pdf", statusLabel: "Awaiting review",
      sourceUrl: "/api/import-drafts/draft-1/source", draftId: "draft-1",
    }] } });
  });
  await page.route("**/api/import-drafts/draft-1", route => route.fulfill({ json: {
    id: "draft-1", version: 1, status: "UPLOADED", fileName: "example-statement.pdf",
  } }));
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("alternatives");
  const toggle = page.getByRole("button", { name: "Document history", exact: true });
  const download = page.getByRole("link", { name: "Download example-statement.pdf" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(download).toHaveCount(0);
  expect(reads).toBe(0);
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(download).toHaveAttribute("href", "/api/import-drafts/draft-1/source");
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect.poll(() => reads).toBe(2);
  await page.getByRole("button", { name: "Resume review", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Resume document review" });
  await expect(dialog.getByText("example-statement.pdf", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(download).toHaveCount(0);
  await page.getByTestId("fixture-asset").selectOption("pms");
  await page.getByTestId("fixture-asset").selectOption("alternatives");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(download).toHaveCount(0);
});

test("PMS and Alternatives detail import history opens on demand", async ({ page }) => {
  const reads: string[] = [];
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route(/\/api\/portfolios\/test-(pms|alt)$/, route => {
    const id = route.request().url().split("/").at(-1);
    return route.fulfill({ json: { id, name: "Example Investment", type: id === "test-pms" ? "PMS" : "ALTERNATIVES", currency: "INR" } });
  });
  await page.route(/\/api\/pms\/test-(pms|alt)\/statements$/, route => {
    const fund = route.request().url().split("/").at(-2)!;
    reads.push(fund);
    return route.fulfill({ json: [{ snapshotId: "snapshot-1", hasAttachment: true, asOfDate: "2026-10-31", currentValue: 200000 }] });
  });
  await page.goto("/asset-entry-menu-test.html");
  const assets = page.getByTestId("fixture-asset");
  const toggle = page.getByRole("button", { name: "Import history", exact: true });
  const table = page.getByTestId("table-statement-history");
  for (const [index, asset] of ["pmsDetail", "alternativeDetail"].entries()) {
    await assets.selectOption(asset);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(table).toHaveCount(0);
    expect(reads).toHaveLength(index);
    await toggle.click();
    await expect(table.getByTestId("button-download-statement-snapshot-1")).toHaveAttribute("href", "/api/snapshots/snapshot-1/attachment");
    await toggle.click();
    await expect(table).toHaveCount(0);
  }
  expect(reads).toEqual(["test-pms", "test-alt"]);
});
