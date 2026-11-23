import { expect, test, type Page } from "@playwright/test";

// The real signed-in workspace component and shared query client, with
// deterministic HTTP responses. Backend authorization is tested separately.
async function workspace(page: Page, options: { stale?: boolean; failApply?: boolean; applied?: boolean; needsReview?: boolean } = {}) {
  let draft: any = {
    id: "draft-fixture", kind: "PMS", portfolioId: "pms-fixture",
    fileName: "changed-layout.pdf", status: "UPLOADED", version: 1,
    updatedAt: "2026-10-22T10:00:00Z", issues: [], parsed: null, review: null,
  };
  if (options.needsReview) draft = { ...draft, status: "NEEDS_REVIEW", issues: [
    "No explicitly labelled initial investment found. Existing capital will be preserved; an unknown opening amount stays unavailable.",
    "1 cash-flow rows need extraction review. The saved history must not be treated as complete.",
  ] };
  if (options.applied) draft = { ...draft, status: "APPLIED", appliedResult: {
    portfolioId: "pms-fixture", portfolioName: "Synthetic PMS", currency: "INR",
    snapshotId: "saved-statement", asOfDate: "2026-09-30", currentValue: 123456,
    irrPct: 12.34, flowsAdded: 0, flowsSkipped: 1,
  } };
  const calls = { read: 0, patch: 0, prepare: 0, apply: 0, detail: 0, source: 0, body: "" };
  await page.route("**/api/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/api/portfolios") return route.fulfill({ json: [{ id: "pms-fixture", type: "PMS", name: "Synthetic PMS" }] });
    if (path === "/api/entities") return route.fulfill({ json: [] });
    if (path === "/api/import-drafts") return route.fulfill({ json: req.method() === "POST" ? draft : { drafts: [draft] } });
    if (path.endsWith("/read")) {
      calls.read++;
      expect(req.postDataJSON().version).toBe(draft.version);
      draft = { ...draft, version: draft.version + 1, status: "NEEDS_REVIEW",
        issues: ["Changed report layout: check the date and closing value against the original."] };
      return route.fulfill({ json: draft });
    }
    if (path.endsWith("/source")) {
      calls.source++;
      return route.fulfill({ contentType: "application/pdf", headers: { "Cache-Control": "private, no-store" }, body: "original source bytes" });
    }
    if (path.endsWith("/prepare")) {
      calls.prepare++;
      await new Promise(resolve => setTimeout(resolve, 400));
      return route.fulfill({ json: { draft, statementReceipt: "signed-fixture-receipt" } });
    }
    if (path === "/api/pms/pms-fixture/statement") {
      calls.apply++;
      calls.body = req.postData() || "";
      if (options.failApply) return route.fulfill({ status: 500, json: { message: "Save could not be confirmed. Refresh the saved draft." } });
      draft = { ...draft, status: "APPLIED", version: draft.version + 1, appliedResult: { portfolioId: "pms-fixture" } };
      return route.fulfill({ json: { success: true } });
    }
    if (path === "/api/import-drafts/draft-fixture") {
      if (req.method() === "PATCH") {
        calls.patch++;
        const body = req.postDataJSON();
        if (options.stale) {
          options.stale = false;
          draft = { ...draft, version: draft.version + 1, review: { asOfDate: "2026-09-30", currentValue: 125 } };
          return route.fulfill({ status: 409, json: { message: "This draft changed. Refresh and review the latest version." } });
        }
        expect(body.version).toBe(draft.version);
        draft = { ...draft, review: body.review, version: draft.version + 1,
          status: body.acknowledgeWarnings ? "REVIEWED" : "NEEDS_REVIEW" };
        return route.fulfill({ json: draft });
      }
      calls.detail++;
      return route.fulfill({ json: draft });
    }
    return route.fulfill({ status: 404, json: { message: "Unexpected fixture request" } });
  });
  await page.goto("/import-drafts-test.html");
  await expect(page.getByTestId("import-draft-details")).toHaveCount(0);
  await expect(page.getByTestId("import-drafts-layout")).toHaveClass(/grid-cols-1/);
  const disclosure = page.getByRole("button", { name: "Saved drafts", exact: true });
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: /changed-layout.pdf/ })).toHaveCount(0);
  await disclosure.press("Enter");
  if (options.needsReview) {
    const card = page.getByRole("button", { name: /changed-layout.pdf/ });
    await expect(card).toContainText("Existing capital will be preserved");
    await expect(card).toContainText("1 cash-flow rows need extraction review");
    await expect(card).toContainText("Select this draft to compare the original statement");
  }
  await page.getByRole("button", { name: /changed-layout.pdf/ }).click();
  await expect(page.getByLabel(options.applied ? "Applied statement details" : "Current value (INR)")).toBeVisible();
  return calls;
}

test("review reasons are visible on the draft card before opening without any financial writes", async ({ page }) => {
  const calls = await workspace(page, { needsReview: true });
  expect(calls.read).toBe(0);
  expect(calls.patch).toBe(0);
  expect(calls.prepare).toBe(0);
  expect(calls.apply).toBe(0);
});

test("applied drafts show readable saved figures in the list and detail without another write", async ({ page }) => {
  const calls = await workspace(page, { applied: true });
  const card = page.getByRole("button", { name: /changed-layout.pdf/ });
  await expect(card).toContainText("Applied to: Synthetic PMS");
  await expect(card).toContainText("Saved valuation: INR 1,23,456");
  await expect(card).toContainText("Cash-flow entries added: 0");
  const detail = page.getByLabel("Applied statement details");
  await expect(detail).toContainText("Statement date:");
  await expect(detail).toContainText("Statement-reported XIRR: 12.34%");
  await expect(detail).toContainText("Already recorded, not added again: 1");
  await expect(detail).toContainText("Saved statement reference: saved-statement");
  expect(calls.apply).toBe(0);
  expect(calls.patch).toBe(0);
  expect(calls.read).toBe(0);
  await page.getByRole("button", { name: "Saved drafts", exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(detail).toBeVisible();
  await page.getByRole("button", { name: "Back to saved drafts", exact: true }).click();
  await expect(page.getByTestId("import-draft-details")).toHaveCount(0);
  await expect(page.getByTestId("import-drafts-layout")).toHaveClass(/grid-cols-1/);
  await card.click();
  await expect(detail).toBeVisible();
});

async function review(page: Page, amount = "0") {
  await page.getByLabel("Statement date").fill("2026-09-30");
  await page.getByLabel("Current value (INR)").fill(amount);
}

test("failed read survives reload; zero review, source and repeated submit keep one application", async ({ page }) => {
  const calls = await workspace(page);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "Read saved source" }).click();
  await expect(page.getByText(/Changed report layout:/)).toBeVisible();
  await review(page);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save draft", exact: true })).toBeEnabled();
  await page.reload();
  await page.getByRole("button", { name: "Saved drafts", exact: true }).click();
  await page.getByRole("button", { name: /changed-layout.pdf/ }).click();
  await expect(page.getByLabel("Current value (INR)")).toHaveValue("0");
  await expect(page.getByLabel("Statement date")).toHaveValue("2026-09-30");
  await expect(page.getByLabel("Reported return (%) — optional")).toHaveValue("");
  expect(calls.read).toBe(1);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Original source" }).click();
  expect((await download).suggestedFilename()).toBe("changed-layout.pdf");
  await page.getByRole("checkbox").check();
  const submit = page.getByRole("button", { name: "Approve and submit statement" });
  await submit.click();
  await expect.poll(() => calls.prepare).toBe(1);
  await expect(page.getByRole("button", { name: "Submitting…" })).toBeDisabled();
  // Try a click while receipt preparation is delayed. The in-flight operation
  // must keep the button disabled across PATCH, prepare, source and apply.
  await page.getByRole("button", { name: "Submitting…" }).dispatchEvent("click");
  await expect(page.getByText("This draft has been applied", { exact: false })).toBeVisible();
  expect(calls.apply).toBe(1);
  expect(calls.patch).toBe(2); // one partial save, one explicit approval
  expect(calls.body).toContain("signed-fixture-receipt");
  expect(calls.body).toContain('name="capitalFlows"\r\n\r\n[]');
  expect(calls.body).toContain('name="currentValue"\r\n\r\n0');
  expect(calls.body).toContain("original source bytes");
  await page.reload();
  await page.getByRole("button", { name: "Saved drafts", exact: true }).click();
  await page.getByRole("button", { name: /changed-layout.pdf/ }).click();
  await expect(page.getByRole("button", { name: "Approve and submit statement" })).toHaveCount(0);
  expect(calls.apply).toBe(1);
  expect(errors).toEqual([]);
});

test("stale review refreshes saved figures without preparing or replaying a write", async ({ page }) => {
  const calls = await workspace(page, { stale: true });
  await review(page, "10");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("This draft changed");
  await expect(page.getByLabel("Current value (INR)")).toHaveValue("125");
  expect(calls.patch).toBe(1);
  expect(calls.detail).toBeGreaterThanOrEqual(2);
  expect(calls.prepare).toBe(0);
  expect(calls.apply).toBe(0);
});

test("uncertain save keeps the review and never retries the financial request automatically", async ({ page }) => {
  const calls = await workspace(page, { failApply: true });
  await review(page, "250");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Approve and submit statement" }).click();
  await expect(page.getByRole("alert")).toContainText("Save could not be confirmed");
  await expect(page.getByLabel("Current value (INR)")).toHaveValue("250");
  expect(calls.apply).toBe(1);
  await page.reload();
  await page.getByRole("button", { name: "Saved drafts", exact: true }).click();
  await page.getByRole("button", { name: /changed-layout.pdf/ }).click();
  await expect(page.getByLabel("Current value (INR)")).toHaveValue("250");
  expect(calls.apply).toBe(1);
  expect(calls.read).toBe(0);
});
