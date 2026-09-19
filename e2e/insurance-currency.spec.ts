import { test, expect } from "@playwright/test";

test("insurance supports separate premium and cover currencies through add, edit and renewal", async ({ page }) => {
  let policies: any[] = [{
    id: "travel", policyNumber: "T-1", policyName: "Travel cover", insurer: "Example insurer",
    description: "Overseas travel", purpose: "PROTECTION", category: "TRAVEL",
    premiumAmount: 1200.25, sumAssured: 500000,
    startDate: "2026-01-01", endDate: "2026-12-31",
  }];
  const submitted: any[] = [];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "test", username: "tester" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "test", revision: "0" } });
    if (path.startsWith("/api/insurance-policies")) {
      if (request.method() === "GET") return route.fulfill({ json: policies });
      let payload: any;
      if (request.method() === "PUT") {
        payload = request.postDataJSON();
        policies[0] = { ...policies[0], ...payload };
      } else {
        const text = request.postDataBuffer()!.toString();
        payload = JSON.parse(text.match(/name="policy"\r\n\r\n([\s\S]*?)\r\n--/)![1]);
        expect(text).toContain("%PDF-");
        if (path.endsWith("/renew")) policies[0].archivedAt = "2026-12-31T00:00:00Z";
        policies.push({ ...payload, id: `new-${policies.length}` });
      }
      submitted.push(payload);
      return route.fulfill({ json: payload });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/insurance-policies");
  await page.getByTestId("button-edit-travel").click();
  await expect(page.getByLabel("Premium currency", { exact: true })).toHaveValue("INR");
  await expect(page.getByLabel("Sum insured currency")).toHaveValue("INR");
  await page.getByLabel("Sum insured currency").selectOption("USD");
  await page.getByTestId("button-save-policy").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(submitted[0]).toMatchObject({ premiumCurrency: "INR", sumInsuredCurrency: "USD", sumAssured: 500000 });
  await expect(page.getByTestId("text-total-cover")).toContainText("USD 500,000.00");
  await expect(page.getByTestId("text-total-premium")).toContainText("₹1,200.25");
  await page.reload();
  await page.getByTestId("button-edit-travel").click();
  await expect(page.getByLabel("Sum insured currency")).toHaveValue("USD");
  await page.keyboard.press("Escape");
  await page.getByTestId("button-renew-travel").click();
  await expect(page.getByLabel("Sum insured currency")).toHaveValue("USD");
  await page.keyboard.press("Escape");
  await page.getByTestId("button-asset-entry-menu").click();
  await page.getByTestId("button-add-policy").click();
  await page.getByTestId("input-policy-name").fill("Dollar premium");
  await page.getByTestId("input-policy-number").fill("T-2");
  await page.getByTestId("input-insurer").fill("Example insurer");
  await page.getByTestId("input-policy-description").fill("Travel policy");
  await page.getByLabel("Premium currency", { exact: true }).selectOption("USD");
  await page.getByTestId("input-premium").fill("25.50");
  await page.getByTestId("input-sum-insured").fill("10000");
  await page.getByTestId("input-start-date").fill("01-01-26");
  await page.getByTestId("input-end-date").fill("31-12-26");
  await page.getByTestId("input-policy-document").setInputFiles({
    name: "policy.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nfixture"),
  });
  await page.getByTestId("button-save-policy").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(submitted[1]).toMatchObject({ premiumCurrency: "USD", sumInsuredCurrency: "INR", premiumAmount: 25.5 });
  await expect(page.getByTestId("text-total-premium")).toContainText("₹1,200.25 · USD 25.50");
  await expect(page.getByTestId("text-total-cover")).toContainText("₹10,000.00 · USD 500,000.00");
  await expect(page.getByTestId("text-investment-value")).toContainText("₹0");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText("USD 500,000.00", { exact: true }).filter({ visible: true })).toBeVisible();
});