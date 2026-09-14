import { test, expect } from "@playwright/test";

test("stock evidence separates market prices from personal XIRR and shows gaps on mobile", async ({ page }) => {
  await page.route("**/api/portfolio-intelligence?**", route => route.fulfill({ json: {
    responseKind: "conversation", question: "How did our direct stocks perform?",
    answer: "Stock return and personal XIRR are different. [S1]",
    conversationId: "00000000-0000-4000-8000-000000000001", startDate: "", endDate: "", rows: [], notes: [],
    stockCalculations: [{ sourceId: "S1", requestedOpeningDate: "2025-01-01", requestedClosingDate: "2026-01-01",
      rows: [{ name: "Example stock", account: "Stocks 2", owner: "Owner A", symbol: "EXAMPLE.NS", currency: "INR",
        status: "ok", priceReturnPct: 20, adjustedTotalReturnPct: 22, recordedTransactions: 3,
        openingDate: "2025-01-01", closingDate: "2026-01-01",
        personal: { status: "ok", xirr: 15, openingUnits: 10, closingUnits: 6 } },
      { name: "Unlinked stock", account: "Stocks 2", owner: "Owner A", currency: "INR", symbol: null,
        status: "unavailable", reason: "Confirm the exchange identity.", recordedTransactions: 1 }] }],
  } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/portfolio-intelligence-test.html");
  await page.getByRole("textbox").fill("How did our direct stocks perform?");
  await page.getByRole("button", { name: "Ask portfolio" }).click();
  await expect(page.getByText("20.00%")).toBeVisible();
  await expect(page.getByText("15.00%")).toBeVisible();
  await expect(page.getByText("Confirm the exchange identity.")).toBeVisible();
  await expect(page.getByText("3 linked transaction records checked")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/intelligence-stock-mobile.png", fullPage: true });
});

test("scheme history is displayed as NAV return, not a personal XIRR", async ({ page }) => {
  await page.route("**/api/portfolio-intelligence?**", route => route.fulfill({ json: {
    responseKind: "conversation", question: "How did our equity mutual funds perform in the last two years?",
    answer: "Here is the scheme performance, not your personal XIRR. [S1]",
    conversationId: "00000000-0000-4000-8000-000000000001", startDate: "", endDate: "", rows: [], notes: [],
    schemeCalculations: [{ sourceId: "S1", requestedOpeningDate: "2024-09-13", requestedClosingDate: "2026-09-13",
      rows: [{ name: "Example Equity Growth", status: "ok", totalReturnPct: 44, annualizedReturnPct: 20,
        openingDate: "2024-09-13", closingDate: "2026-09-11", closingLagDays: 2 },
      { name: "Unlinked scheme", status: "unavailable", reason: "Confirm the scheme code or ISIN." }] }],
  } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/portfolio-intelligence-test.html");
  await page.getByRole("textbox").fill("How did our equity mutual funds perform in the last two years?");
  await page.getByRole("button", { name: "Ask portfolio" }).click();
  await expect(page.getByText("Scheme NAV performance [S1]")).toBeVisible();
  await expect(page.getByText("44.00%")).toBeVisible();
  await expect(page.getByText("Actual NAV dates: 2024-09-13 to 2026-09-11")).toBeVisible();
  await expect(page.getByText("Confirm the scheme code or ISIN.")).toBeVisible();
  await expect(page.getByText("Annualized period XIRR · recorded cash flows and dated valuations")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/intelligence-scheme-mobile.png", fullPage: true });
});

test("conversation sends only the server session ID, remembers history, resets, and renders sources safely", async ({ page }) => {
  const bodies: any[] = [];
  const conversationId = "00000000-0000-4000-8000-000000000001";
  await page.route("**/api/portfolio-intelligence?**", route => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: {
      conversationId, responseKind: "conversation", question: bodies[bodies.length - 1].question,
      answer: bodies.length === 1 ? "Your saved records end on 2 September. [S1]"
        : "Yes, earlier statements can extend that same fund's history. <script>alert('unsafe')</script> [S2]",
      startDate: "", endDate: "", rows: [], notes: [], calculations: [],
      sources: [{ id: bodies.length === 1 ? "S1" : "S2", label: "Wallfort statement history", href: "/period-performance" }],
    } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/portfolio-intelligence-test.html");
  await page.getByTestId("intelligence-question").fill("When is Wallfort's latest statement?");
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByTestId("intelligence-answer")).toContainText("2 September");
  await expect(page.getByTestId("intelligence-question")).toHaveValue("");
  await page.getByTestId("intelligence-question").fill("Would earlier statements help for that fund?");
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByTestId("intelligence-answer")).toContainText("Yes, earlier statements");
  expect(bodies[1].conversationId).toBe(conversationId);
  expect(Object.keys(bodies[1]).sort()).toEqual(["conversationId", "question"]);
  await expect(page.getByRole("region", { name: "Earlier conversation" })).toContainText("When is Wallfort");
  await expect(page.getByTestId("intelligence-answer").locator("script")).toHaveCount(0);
  await expect(page.getByTestId("intelligence-answer")).not.toContainText("Measured window");
  await expect(page.getByRole("link", { name: "[S2] Wallfort statement history" })).toHaveAttribute("href", "/period-performance");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/portfolio-conversation-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "New conversation" }).click();
  await expect(page.getByTestId("intelligence-answer")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Earlier conversation" })).toHaveCount(0);
  await page.getByTestId("intelligence-question").fill("What is XIRR?");
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByTestId("intelligence-answer")).toBeVisible();
  expect(bodies[2].conversationId).toBeUndefined();
  await page.getByRole("combobox", { name: "Scope" }).selectOption("two");
  await expect(page.getByTestId("intelligence-answer")).toHaveCount(0);
});

test("a statement-help question replaces the previous return with an explanation", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/portfolio-intelligence?**", route => route.fulfill({ json: ++calls === 1 ? {
    question: "Wallfort XIRR", answer: "Calculated from your records.", startDate: "2026-05-31", endDate: "2026-09-02",
    notes: [], rows: [{ name: "Wallfort", currency: "INR", xirr: 127.87, opening: 100, closing: 125,
      invested: 0, withdrawn: 0, status: "ok", reasons: [], href: "/pms/example" }],
  } : {
    question: route.request().postDataJSON().question, responseKind: "coverage",
    answer: "Yes—earlier statements can help calculate the requested XIRR, provided they supply the missing dated values and all intervening cash flows.",
    startDate: "2026-03-13", endDate: "2026-09-13",
    notes: ["Matched “Walfort” to “Wallfort PMS” in your selected scope.", "Closing value is available through 2026-09-02."], rows: [],
  } }));
  await page.goto("/portfolio-intelligence-test.html");
  await page.getByTestId("intelligence-question").fill("Wallfort XIRR");
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByTestId("intelligence-answer")).toContainText("127.87%");
  await page.getByTestId("intelligence-question").fill("If I uploaded earlier statements of Walfort could you tell me XIRR for six months?");
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByTestId("intelligence-answer")).toContainText("Yes—earlier statements can help");
  await expect(page.getByTestId("intelligence-answer")).toContainText("Requested window");
  await expect(page.getByTestId("intelligence-answer")).toContainText("Matched “Walfort”");
  await expect(page.getByTestId("intelligence-answer")).not.toContainText("127.87%");
  await page.screenshot({ path: "/tmp/intelligence-coverage.png", fullPage: true });
});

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
    ? { status: 503, json: { message: "Question service unavailable", requestId: "12345678-1234-1234-1234-123456789abc" } }
    : { json: { question: "Wallfort PMS last 6 months", answer: "Period XIRR unavailable.", startDate: "2026-03-13", endDate: "2026-09-13",
      notes: ["Opening valuation is missing."], rows: [] } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/portfolio-intelligence-test.html");
  await page.getByTestId("intelligence-question").fill("Wallfort PMS last 6 months");
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByRole("alert")).toHaveText("Question service unavailable Reference: 12345678-1234-1234-1234-123456789abc");
  await expect(page.getByTestId("intelligence-question")).toHaveValue("Wallfort PMS last 6 months");
  fail = false;
  await page.getByTestId("intelligence-submit").click();
  await expect(page.getByTestId("intelligence-answer")).toContainText("Opening valuation is missing.");
  await expect(page.getByTestId("intelligence-answer")).not.toContainText("0.00%");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});