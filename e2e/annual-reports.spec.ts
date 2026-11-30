import { expect, test } from "@playwright/test";

const prepared = {
  id: "reviewed-report", companyName: "Example Industries", ticker: "EXAMPLE",
  fileName: "annual-report.pdf", sourceUrl: "https://issuer.example/annual.pdf", sha256: "a".repeat(64),
  pageCount: 120, preview: [{ page: 1, text: "Example Industries Limited Annual Report 2025" }],
  expiresAt: "2099-01-01T00:00:00.000Z",
};

test.beforeEach(async ({ page }) => {
  await page.route("**/annual-reports/access", route => route.fulfill({ json: { canAnalyze: true } }));
});

test("discovery failure keeps manual source available, then confirmation gates page-cited analysis", async ({ page }) => {
  await page.route("**/annual-reports/discover", route => route.fulfill({ json: { candidates: [], message: "Discovery unavailable. Upload a PDF or paste its link." } }));
  await page.route("**/annual-reports/prepare", route => route.fulfill({ json: prepared }));
  let analyses = 0;
  await page.route("**/annual-reports/reviewed-report/analyze", async route => {
    analyses++;
    expect(route.request().postDataJSON()).toEqual({
      financialYear: "2025", confirmed: true, expectedSha256: "a".repeat(64), url: prepared.sourceUrl,
    });
    await route.fulfill({ json: {
      generatedAt: "2026-11-30T06:00:00.000Z", financialYear: "2025", reportedCompany: "Example Industries Limited",
      reportedPeriod: "2025", documentType: "Annual report", pagesRead: [1, 2], totalPages: 120,
      findings: [{
        section: "cash", fact: "Operating cash flow was INR 80 crore.", implication: "Compare cash conversion with reported earnings.",
        significance: 5, tone: "neutral", citations: [{ page: 2, quote: "operating cash flow was INR 80 crore" }],
      }], limitations: ["Partial coverage: only the cited pages were read."],
    } });
  });
  await page.goto("/annual-report-test.html");
  await page.getByRole("button", { name: "Find report candidates" }).click();
  await expect(page.getByRole("status")).toContainText("Discovery unavailable");
  await page.getByLabel("HTTPS PDF URL").fill(prepared.sourceUrl);
  await page.getByRole("button", { name: "Prepare link" }).click();
  const analyze = page.getByRole("button", { name: "Analyze confirmed report" });
  await expect(analyze).toBeDisabled();
  await page.getByLabel("Financial year", { exact: true }).fill("2025");
  await expect(analyze).toBeDisabled();
  await page.getByRole("checkbox").check();
  await analyze.click();
  await expect(page.getByText("Operating cash flow was INR 80 crore.", { exact: true })).toBeVisible();
  await expect(page.getByText("Reported fact", { exact: true })).toBeVisible();
  await expect(page.getByText("Interpretation", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "PDF page 2" })).toBeVisible();
  await expect(page.getByText("2/120 pages read")).toBeVisible();
  await expect(page.getByText(/Partial coverage:/)).toBeVisible();
  expect(analyses).toBe(1);
  await page.getByLabel("Financial year", { exact: true }).fill("2024");
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Run analysis again" })).toBeDisabled();
});

test("upload reading failure preserves reviewed file/year and never retries automatically", async ({ page }) => {
  let uploads = 0;
  let analyses = 0;
  await page.route("**/annual-reports/prepare", async route => {
    uploads++;
    expect(route.request().headers()["content-type"]).toContain("multipart/form-data");
    await route.fulfill({ json: { ...prepared, sourceUrl: null, fileName: "example-annual.pdf" } });
  });
  await page.route("**/annual-reports/reviewed-report/analyze", async route => {
    analyses++;
    expect(route.request().headers()["content-type"]).toContain("multipart/form-data");
    expect(route.request().postData()).toContain('name="expectedSha256"');
    await route.fulfill({ status: 408, json: { message: "Reading timed out. Your reviewed source is retained." } });
  });
  await page.goto("/annual-report-test.html");
  await page.locator('input[type="file"]').setInputFiles({ name: "example-annual.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 sample") });
  await page.getByRole("button", { name: "Prepare upload" }).click();
  await page.getByLabel("Financial year", { exact: true }).fill("2025");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Analyze confirmed report" }).click();
  await expect(page.getByRole("alert")).toContainText("Reading timed out");
  await expect(page.getByLabel("Financial year", { exact: true })).toHaveValue("2025");
  await expect(page.getByRole("checkbox")).toBeChecked();
  await expect(page.getByRole("button", { name: "Analyze confirmed report" })).toBeEnabled();
  expect(uploads).toBe(1);
  expect(analyses).toBe(1);
});
