import { expect, test } from "@playwright/test";

for (const passwordProtected of [true, false]) {
  test(`PE reader retains the file for a reviewed retry without saving (password=${passwordProtected})`, async ({ page }) => {
    const requests: string[] = [];
    const writes: string[] = [];
    await page.route("**/api/**", route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== "GET" && path !== "/api/private-equity/import") writes.push(path);
      if (path === "/api/private-equity/import") {
        const body = request.postData() || "";
        requests.push(body);
        if (passwordProtected && !body.includes("test-password")) return route.fulfill({
          status: 400, json: { code: "PASSWORD_REQUIRED", message: "Provide the correct PDF password." },
        });
        if (!passwordProtected && requests.length === 1) return route.fulfill({
          status: 500, json: { message: "Statement reading exceeded the processing limit." },
        });
        return route.fulfill({ json: {
          funds: [{ fundName: "Sample Fund Scheme I", currency: "INR", committedCapital: 10000000,
            calledCapital: 3365900, distributions: 0, nav: null, irr: null, status: "Active" }],
          count: 1, asOfDate: "2026-09-30",
        } });
      }
      return route.fulfill({ json: path === "/api/entities" ? [{ id: "owner", name: "Owner" }]
        : path === "/api/private-equity/summary" ? {} : [] });
    });
    await page.goto("/asset-entry-menu-test.html");
    await page.getByTestId("fixture-asset").selectOption("privateEquity");
    await page.locator('input[type="file"][accept*=".pdf"]').first().setInputFiles({
      name: "sample-statement.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-test"),
    });
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog).toContainText("Nothing has been imported");
    if (passwordProtected) {
      await dialog.getByLabel("PDF password").fill("incorrect-password");
      await dialog.getByRole("button", { name: "Unlock and read statement" }).click();
      await expect.poll(() => requests.length).toBe(2);
      await expect(dialog.getByRole("alert")).toBeVisible();
      await dialog.getByLabel("PDF password").fill("test-password");
      await dialog.getByRole("button", { name: "Unlock and read statement" }).click();
    } else {
      await dialog.getByRole("button", { name: "Retry reading the same file" }).click();
    }
    await expect(dialog).toContainText("Sample Fund Scheme I");
    expect(requests).toHaveLength(passwordProtected ? 3 : 2);
    expect(requests.every(body => body.includes('filename="sample-statement.pdf"'))).toBe(true);
    expect(writes).toEqual([]);
    await expect(dialog.getByLabel("PDF password")).toHaveCount(0);
  });
}
