import { test, expect } from "@playwright/test";

test("shows the supported statement window separately from the requested six months", async ({ page }) => {
  await page.route("**/api/portfolio-intelligence?**", route => route.fulfill({ json: {
    question: "Wallfort PMS last 6 months", answer: "Here is the period XIRR calculated from your records.",
    requestedStartDate: "2026-03-13", requestedEndDate: "2026-09-13",
    startDate: "2026-05-31", endDate: "2026-09-02",
    notes: ["Cash flows after 2026-09-02 are outside this calculation."],
    rows: [{ name: "Wallfort PMS", currency: "INR", xirr: 45, opening: 100000, closing: 110000,
      invested: 0, withdrawn: 0, status: "ok", reasons: [], href: "/pms/example" }],
  } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/portfolio-intelligence-test.html");
  await page.getByTestId("intelligence-question").fill("Wallfort PMS last 6 months");
  await page.getByTestId("intelligence-submit").click();
  const answer = page.getByTestId("intelligence-answer");
  await expect(answer).toContainText("Requested: 2026-03-13 to 2026-09-13");
  await expect(answer).toContainText("Measured window: 2026-05-31 to 2026-09-02");
  await expect(answer).toContainText("not the full requested period");
  await expect(answer).toContainText("45.00%");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/intelligence-statement-window-mobile.png", fullPage: true });
});

test("asks with the selected scope, shows source values and resets answers on scope change", async ({ page }) => {
  const calls: string[] = [];
  await page.route("**/api/portfolio-intelligence?**", route => {
    calls.push(route.request().url());
    expect(route.request().postDataJSON().question).toContain("Stocks 2");
    return route.fulfill({ json: { question: "Stocks 2 over 18 months", answer: "Calculated from your records.",
      startDate: "2025-01-01", endDate: "2026-01-01", notes: ["Cash-flow based."], rows: [{
        name: "Stocks 2", currency: "INR", xirr: 12.5, opening: 100000, closing: 112500,
        invested: 0, withdrawn: 0, status: "ok", reasons: [], href: "/period-performance",
      }] } });
  });
  await page.goto("/portfolio-intelligence-test.html");
  await page.getByRole("button", { name: "What was Stocks 2's XIRR for the last 18 months?" }).click();
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByTestId("intelligence-answer")).toContainText("12.50%");
  await expect(page.getByTestId("intelligence-answer")).toContainText("INR 1,00,000");
  expect(calls[0]).toContain("entityIds=one");
  await expect(page.getByRole("link", { name: "View source investment" })).toHaveAttribute("href", "/period-performance");
  await page.getByRole("combobox", { name: "Scope" }).selectOption("two");
  await expect(page.getByTestId("intelligence-answer")).toHaveCount(0);
  await expect(page.getByTestId("intelligence-question")).toHaveValue("");
});

test("failure retains the question and missing history never displays a guessed return", async ({ page }) => {
  let fail = true;
  await page.route("**/api/portfolio-intelligence?**", route => route.fulfill(fail
    ? { status: 503, json: { message: "Question service unavailable" } }
    : { json: { question: "Wallfort PMS last 6 months", answer: "Period XIRR unavailable.", startDate: "2026-03-13", endDate: "2026-09-13",
      notes: ["Opening valuation is missing."], rows: [] } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/portfolio-intelligence-test.html");
  await page.getByTestId("intelligence-question").fill("Wallfort PMS last 6 months");
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByRole("alert")).toHaveText("Question service unavailable");
  await expect(page.getByTestId("intelligence-question")).toHaveValue("Wallfort PMS last 6 months");
  fail = false;
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByTestId("intelligence-answer")).toContainText("Opening valuation is missing.");
  await expect(page.getByTestId("intelligence-answer")).not.toContainText("0.00%");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});