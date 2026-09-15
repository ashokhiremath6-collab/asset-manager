import { expect, test, type Page } from "@playwright/test";
import { clickEntryAction } from "./entry-menu";

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});
const baseStatements = [
  {
    id: "newest",
    entityId: "elena",
    entityName: "Elena Shah",
    statementDate: "2025-08-31",
    fileName: "august.pdf",
    fileSize: 310000,
    createdAt: "2025-09-01",
    source: "MF_RECONCILIATION",
    hasFile: true,
  },
  {
    id: "older",
    entityId: "elena",
    entityName: "Elena Shah",
    statementDate: "2024-12-31",
    fileName: "december.pdf",
    fileSize: 2100000,
    createdAt: "2025-01-01",
    source: "CAS_IMPORT",
    hasFile: true,
  },
  {
    id: "legacy",
    entityId: null,
    entityName: null,
    statementDate: null,
    fileName: null,
    fileSize: null,
    createdAt: null,
    source: "ARCHIVE_UPLOAD",
    hasFile: false,
  },
  {
    id: "arjun",
    entityId: "arjun",
    entityName: "Arjun Shah",
    statementDate: "2025-05-31",
    fileName: "may.pdf",
    fileSize: 500000,
    createdAt: "2025-06-01",
    source: "ARCHIVE_UPLOAD",
    hasFile: true,
  },
];

async function setup(page: Page) {
  const state = {
    statements: [...baseStatements] as any[],
    requests: 0,
    uploads: [] as string[],
    patches: [] as any[],
    deletes: [] as string[],
  };
  await page.route("**/api/user", (route) =>
    route.fulfill(
      json({ id: "u1", username: "fixture", isSystemAdmin: false }),
    ),
  );
  await page.route("**/api/workspace/members", (route) =>
    route.fulfill(
      json({ tenantName: "Fixture workspace", myRole: "analyst", members: [] }),
    ),
  );
  await page.route("**/api/entities", (route) =>
    route.fulfill(
      json([
        { id: "elena", name: "Elena Shah" },
        { id: "arjun", name: "Arjun Shah" },
      ]),
    ),
  );
  await page.route("**/api/family-groups", (route) =>
    route.fulfill(json({ groups: [], members: [] })),
  );
  await page.route("**/api/cas/statements", async (route) => {
    state.requests += 1;
    if (route.request().method() === "POST") {
      state.uploads.push(route.request().postData() || "");
      const replaced = (route.request().postData() || "").match(/name="replaceStatementId"\r\n\r\n([^\r]+)/)?.[1];
      if (replaced) state.statements = state.statements.filter(s => s.id !== replaced);
      state.statements.unshift({
        id: "archived",
        entityId: "arjun",
        entityName: "Arjun Shah",
        statementDate: "2026-01-31",
        fileName: "proof.pdf",
        fileSize: 17,
        createdAt: "2026-02-01",
        source: "ARCHIVE_UPLOAD",
        hasFile: true,
      });
      return route.fulfill(json({ id: "archived" }, 201));
    }
    await route.fulfill(json({ statements: state.statements }));
  });
  await page.route(/\/api\/cas\/statements\/[^/]+$/, async (route) => {
    if (route.request().method() === "DELETE") {
      const id = decodeURIComponent(route.request().url().split("/").pop()!);
      state.deletes.push(id);
      state.statements = state.statements.filter(s => s.id !== id);
      return route.fulfill(json({ removed: true }));
    }
    state.patches.push(route.request().postDataJSON());
    const id = route.request().url().split("/").pop();
    state.statements = state.statements.map((row) =>
      row.id === id
        ? {
            ...row,
            ...route.request().postDataJSON(),
            entityName: "Arjun Shah",
          }
        : row,
    );
    await route.fulfill(json({ id }));
  });
  await page.goto("/cas-statement-vault-test.html");
  await expect(page.getByTestId("cas-statement-vault")).toBeVisible();
  return state;
}

test("groups safely, sorts newest first, and filters by entity and date", async ({
  page,
}) => {
  await setup(page);
  const elena = page
    .locator('[data-testid^="vault-statement-"]')
    .filter({ hasText: "Elena Shah" });
  await expect(page.getByTestId("vault-statement-newest")).toBeVisible();
  await expect(page.getByTestId("vault-statement-legacy")).toContainText(
    "Unknown date",
  );
  const ordered = await page
    .locator('[data-testid^="vault-statement-"]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-testid")));
  expect(ordered.indexOf("vault-statement-newest")).toBeLessThan(
    ordered.indexOf("vault-statement-older"),
  );
  await page.getByText("All visible entities", { exact: true }).click();
  await page.getByRole("option", { name: "Elena Shah", exact: true }).click();
  await expect(page.getByTestId("vault-statement-arjun")).toHaveCount(0);
  await page.getByLabel("From").fill("2025-01-01");
  await expect(page.getByTestId("vault-statement-older")).toHaveCount(0);
  await expect(elena).toHaveCount(0);
  await page.getByTestId("button-vault-clear-filters").click();
  await page.getByText("All visible entities", { exact: true }).click();
  await page
    .getByRole("option", { name: "Unassigned / legacy", exact: true })
    .click();
  await expect(page.getByTestId("vault-statement-legacy")).toBeVisible();
});

test("archives FormData and refreshes the list without reimporting holdings", async ({
  page,
}) => {
  const state = await setup(page);
  await page.getByTestId("button-archive-cas").click();
  await page.getByLabel("Family entity").click();
  await page.getByRole("option", { name: "Arjun Shah", exact: true }).click();
  await page.getByLabel("Statement date").fill("2026-01-31");
  await page.locator("#cas-vault-file").setInputFiles({
    name: "proof.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF"),
  });
  await page.getByRole("button", { name: "Archive PDF", exact: true }).click();
  await expect.poll(() => state.uploads.length).toBe(1);
  expect(state.uploads[0]).toContain('name="entityId"');
  expect(state.uploads[0]).toContain("2026-01-31");
  await expect(page.getByTestId("vault-statement-archived")).toBeVisible();
});

test("edit refreshes filing and missing files have no viewer", async ({
  page,
}) => {
  const state = await setup(page);
  await expect(page.getByTestId("vault-statement-legacy")).toContainText(
    "File unavailable",
  );
  await expect(page.getByTestId("button-vault-view-legacy")).toHaveCount(0);
  await page.getByTestId("button-vault-actions-older").click();
  await page.getByTestId("button-vault-edit-older").click();
  await page.getByLabel("Family entity").click();
  await page.getByRole("option", { name: "Arjun Shah", exact: true }).click();
  await page.getByLabel("Statement date").fill("2025-12-30");
  await page.getByRole("button", { name: "Save filing", exact: true }).click();
  await expect.poll(() => state.patches.length).toBe(1);
  expect(state.patches[0]).toEqual({
    entityId: "arjun",
    statementDate: "2025-12-30",
  });
  await expect(page.getByTestId("vault-statement-older")).toContainText(
    "30 Dec 2025",
  );
});

test("missing-file rows offer confirmed deletion and replacement through their actions menu", async ({ page }) => {
  const state = await setup(page);
  await page.getByTestId("button-vault-actions-legacy").click();
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("menuitem", { name: "Delete from vault" }).click();
  expect(state.deletes).toHaveLength(0);
  await expect(page.getByTestId("vault-statement-legacy")).toBeVisible();
  await page.getByTestId("button-vault-actions-legacy").click();
  await page.getByRole("menuitem", { name: "Upload replacement" }).click();
  await page.getByLabel("Family entity").click();
  await page.getByRole("option", { name: "Arjun Shah", exact: true }).click();
  await page.getByLabel("Statement date").fill("2026-01-31");
  await page.locator("#cas-vault-file").setInputFiles({ name: "proof.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") });
  await page.getByRole("button", { name: "Replace statement", exact: true }).click();
  await expect(page.getByTestId("vault-statement-legacy")).toHaveCount(0);
  await expect(page.getByTestId("vault-statement-archived")).toBeVisible();
  expect(state.uploads[0]).toContain('name="replaceStatementId"');
  await page.getByTestId("button-vault-actions-archived").click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("menuitem", { name: "Delete from vault" }).click();
  await expect(page.getByTestId("vault-statement-archived")).toHaveCount(0);
  expect(state.deletes).toEqual(["archived"]);
});

test("read-only members do not see statement modification menus", async ({ page }) => {
  await setup(page);
  await page.route("**/api/workspace/members", route => route.fulfill(json({ myRole: "viewer" })));
  await page.reload();
  await expect(page.getByTestId("vault-statement-newest")).toBeVisible();
  await expect(page.locator('[data-testid^="button-vault-actions-"]')).toHaveCount(0);
  await expect(page.getByTestId("button-archive-cas")).toHaveCount(0);
});

test("viewer is read-only navigation and remains usable on mobile", async ({
  page,
}) => {
  await setup(page);
  await page.setViewportSize({ width: 390, height: 720 });
  await expect(page.getByTestId("button-vault-view-newest")).toBeVisible();
  const popup = page.waitForEvent("popup");
  await page.getByTestId("button-vault-view-newest").click();
  await expect(await popup).toHaveURL(/\/api\/cas\/statements\/newest\/file$/);
});

test("retry refetches a transient list error", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/user", (route) =>
    route.fulfill(
      json({ id: "u1", username: "fixture", isSystemAdmin: false }),
    ),
  );
  await page.route("**/api/workspace/members", (route) =>
    route.fulfill(
      json({ tenantName: "Fixture workspace", myRole: "analyst", members: [] }),
    ),
  );
  await page.route("**/api/entities", (route) => route.fulfill(json([])));
  await page.route("**/api/family-groups", (route) =>
    route.fulfill(json({ groups: [], members: [] })),
  );
  await page.route("**/api/cas/statements", (route) => {
    attempts += 1;
    return attempts === 1
      ? route.fulfill(json({ message: "temporary" }, 500))
      : route.fulfill(json({ statements: [] }));
  });
  await page.goto("/cas-statement-vault-test.html");
  await expect(page.getByTestId("button-vault-retry")).toBeVisible();
  await page.getByTestId("button-vault-retry").click();
  await expect(
    page.getByText("No archived statements in this view"),
  ).toBeVisible();
  expect(attempts).toBe(2);
});

test("Mutual Funds embeds the full CAS import workflow without leaving the page", async ({
  page,
}) => {
  let importBody: any;
  await page.route("**/api/**", (route) => route.fulfill(json([])));
  await page.route("**/api/user", (route) =>
    route.fulfill(
      json({ id: "u1", username: "fixture", isSystemAdmin: false }),
    ),
  );
  await page.route("**/api/workspace/members", (route) =>
    route.fulfill(
      json({ tenantName: "Fixture workspace", myRole: "analyst", members: [] }),
    ),
  );
  await page.route("**/api/entities", (route) =>
    route.fulfill(json([{ id: "elena", name: "Elena Shah" }])),
  );
  await page.route("**/api/family-groups", (route) =>
    route.fulfill(json({ groups: [], members: [] })),
  );
  await page.route("**/api/cas/statements", (route) =>
    route.fulfill(json({ statements: [] })),
  );
  await page.route("**/api/cas/parse", (route) =>
    route.fulfill(json({ holderName: "Elena Shah", panNumber: "ABCDE1234F", statementDate: "2025-08-31", portfolioValue: 1000, dpAccounts: [], mutualFunds: { folios: [{ isin: "INF00000001", schemeName: "Fixture Fund", folioNo: "F-1", units: 10, currentNav: 100, currentValue: 1000 }], totalValue: 1000 }, fixedIncomeHoldings: [], insurancePolicies: [], errors: [], reconciliationSessionId: "session-fixture" })),
  );
  await page.route("**/api/cas/import", (route) => {
    importBody = route.request().postDataJSON();
    return route.fulfill(json({ totalAccounts: 1, imported: [{ portfolioName: "Fixture Fund", holdingsCount: 1, totalValue: 1000 }] }));
  });
  await page.goto("/mutual-funds-cas-import-test.html");
  await expect(page.getByTestId("text-mf-title")).toBeVisible();
  await clickEntryAction(page, "button-open-cas-import");
  await expect(page.getByTestId("mutual-funds-cas-import")).toBeVisible();
  await expect(page.getByTestId("input-cas-file")).toBeVisible();
  await page.route("**/api/cas/parse", route => route.fulfill({
    ...json({ message: "PDF password is required" }, 400),
    headers: { "X-CAS-Source-Retained": "true" },
  }), { times: 1 });
  await page.getByTestId("select-cas-existing-entity").click();
  await page.getByRole("option", { name: "Elena Shah", exact: true }).click();
  await page.getByTestId("input-cas-file").setInputFiles({ name: "cas.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") });
  await page.getByTestId("input-cas-statement-date").fill("2025-08-31");
  await page.getByTestId("button-parse-cas").click();
  await expect(page.getByTestId("cas-source-retained")).toContainText("Original PDF saved in Statement Vault");
  await expect(page.getByText("PDF password is required", { exact: true })).toBeVisible();
  await page.getByTestId("button-parse-cas").click();
  await expect(page.getByTestId("button-start-mf-reconciliation")).toBeEnabled();
  await page.getByRole("button", { name: "Import all CAS assets", exact: true }).click();
  await expect(page.getByTestId("import-success")).toBeVisible();
  expect(importBody).toMatchObject({ reconciliationSessionId: "session-fixture", entityId: "elena" });
  await expect(page).toHaveURL(/mutual-funds-cas-import-test\.html$/);
  await page.getByTestId("button-go-dashboard").click();
  await expect(page.getByTestId("mutual-funds-cas-import")).toBeVisible();
});
