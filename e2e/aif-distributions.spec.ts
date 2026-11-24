import { expect, test } from "@playwright/test";
import { aifDistributionSchema } from "../shared/aif-distributions";
test("typing distribution values and a replacement currency never blanks the form", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/aif/options", r => r.fulfill({ json: {
    writeReady: true, entities: [{ id: "test-owner", name: "Synthetic owner" }],
    portfolios: [{ id: "test-fund", name: "Alteria test fund", entityId: "test-owner", currency: "INR" }],
    bankAccounts: [],
  } }));
  await page.route("**/api/aif/test-fund?*", r => r.fulfill({ json: { records: [], cashFlows: [], nav: null } }));
  await page.goto("/aif-distribution-test.html");
  const reference = page.getByLabel("Statement reference", { exact: true });
  await reference.fill("Alteria statement receipt");
  await page.getByLabel("Receipt date", { exact: true }).fill("2026-10-31");
  await page.getByLabel("Net bank receipt", { exact: true }).fill("37328.54");
  await page.getByRole("button", { name: "Add component", exact: true }).click();
  await page.getByLabel("Component 1 amount", { exact: true }).fill("37328.54");
  const currency = page.getByLabel("Currency", { exact: true });
  await currency.fill("");
  await expect(reference).toHaveValue("Alteria statement receipt");
  await currency.pressSequentially("INR");
  await currency.fill("₹");
  await expect(reference).toHaveValue("Alteria statement receipt");
  await currency.fill("INR");
  await expect(reference).toHaveValue("Alteria statement receipt");
  await expect(page.getByLabel("Net bank receipt", { exact: true })).toHaveValue("37328.54");
  await expect(page.getByLabel("Component 1 amount", { exact: true })).toHaveValue("37328.54");
  await expect(page.getByLabel("Receipt date", { exact: true })).toHaveValue("2026-10-31");
  expect(errors).toEqual([]);
});
test("AIF actual component: examples, net cash, correction audit and post-save refresh",async({page})=>{
  const records:any[]=[{id:"test-setup",kind:"SETUP",entryKind:"ORIGINAL",portfolioId:"test-fund",entityId:"test-owner",data:{baselineDate:"2026-01-01",commitment:3000000,capitalPaid:2000000,capitalReturned:0,units:100,accountingPolicy:"PERSONAL",policyNotes:"Reviewed synthetic fixture",category:"II"},createdAt:"2026-01-01",actorUserId:"test-actor"}];
  let reads=0;
  await page.route("**/api/aif/options",r=>r.fulfill({json:{writeReady:true,entities:[{id:"test-owner",name:"Synthetic owner"}],portfolios:[{id:"test-fund",name:"Synthetic AIF",entityId:"test-owner",currency:"INR"}],bankAccounts:[{id:"test-bank",name:"Synthetic bank",bankName:"Synthetic bank",entityId:"test-owner",currency:"INR"}]}}));
  await page.route("**/api/aif/test-fund?*",r=>{
    reads++;
    return r.fulfill({json:{records,summary:{commitment:3000000,capitalPaid:2000000,capitalReturned:0,unreturnedCapital:2000000,unitsHeld:100,incomePaid:0,incomeAllocated:200000,netCashReceived:0,withholding:0,allocationWithholding:0,allocations:[{id:"test-allocation",income:200000,unpaid:200000,character:"Interest",date:"2025-03-31",reference:"Earlier income"}],unclassified:[]},nav:{date:"2026-09-30",value:1700000},cashFlows:[]}})
  });
  await page.route("**/api/aif/test-fund/records",async r=>{
    const b=r.request().postDataJSON();
    if(b.kind==="DISTRIBUTION"){
      expect(aifDistributionSchema.safeParse(b.data).success).toBe(true);
      expect(b.data.bankTreatment).toBe(b.entryKind === "CORRECTION" ? "ALREADY_IN_BALANCE" : "NO_BANK_LINK");
      expect(b.data.bankEvidence).toBe(b.entryKind === "CORRECTION" ? "Reviewed statement, page 2" : "");
      expect(b.data.existingCashFlowId).toBeNull();
      expect(b.data.cancelledUnits).toBe(0);
      expect(b.data.unitCost).toBeNull();
      expect(b.data.capitalReviewReason).toBe("");
      expect(b.data.netReceipt).toBe(960000);expect(b.data.withholding).toBe(40000);
      expect(b.data.components.map((c:any)=>c.amount)).toEqual([400000,600000]);
    }
    const saved={...b,id:`saved-${records.length}`,portfolioId:"test-fund",createdAt:"2026-10-10",actorUserId:"test-actor"};
    records.push(saved);await r.fulfill({json:saved});
  });
  await page.goto("/aif-distribution-test.html");
  await expect(page.getByRole("region",{name:"AIF distributions & tax allocations"})).toBeVisible();
  const advanced = page.getByTestId("aif-advanced-distribution-options");
  await expect(advanced.locator("input").first()).toBeHidden();
  await page.getByRole("button",{name:"Load example B — draft only"}).click();
  expect(await page.locator("select").evaluateAll(nodes=>nodes.some(n=>(n as HTMLSelectElement).value==="PREVIOUS_INCOME"))).toBe(true);
  await page.getByRole("button",{name:"Load example C — draft only"}).click();
  expect(await page.locator("input,textarea").evaluateAll(nodes=>nodes.some(n=>(n as HTMLInputElement).value.includes("Awaiting advice")))).toBe(true);
  await page.getByRole("button",{name:"Load example A — draft only"}).click();
  // Native form controls are verified without replacing the real component or its hooks.
  await expect(page.locator('input[value="960000"]')).toBeVisible();
  await expect(page.locator('input[value="40000"]')).toBeVisible();
  expect(await page.locator("select").evaluateAll(nodes=>nodes.some(n=>(n as HTMLSelectElement).value==="RETURN_OF_CAPITAL"))).toBe(true);
  const beforeReads=reads;
  const bankTreatment = page.getByRole("combobox", { name: "Bank treatment", exact: true });
  const bankAccount = page.getByRole("combobox", { name: "Bank account (same owner and currency)", exact: true });
  await expect(bankTreatment).toHaveValue("NO_BANK_LINK");
  await expect(bankAccount).toHaveCount(0);
  await expect(advanced).not.toHaveAttribute("open", "");
  const reference = page.getByLabel("Statement reference", { exact: true });
  await reference.fill(" ");
  await page.getByRole("button", { name: "Save distribution", exact: true }).click();
  await expect(page.getByText("Enter the statement or bank transaction reference.", { exact: true })).toBeVisible();
  expect(records).toHaveLength(1);
  await reference.fill("Verified receipt ref");
  await expect(page.getByText("Amount check only — this draft is not saved", { exact: true })).toBeVisible();
  await expect(page.getByText(/Distribution saved to the ledger/)).toHaveCount(0);
  await page.screenshot({path:"/tmp/aif-form-verification.png",fullPage:true});
  await page.getByRole("button",{name:"Save distribution",exact:true}).click();
  await expect(page.getByText("Distribution saved to the ledger. Bank Cash was not changed.", { exact: true })).toBeVisible();
  await expect.poll(()=>records.length).toBe(2);
  await expect.poll(()=>reads).toBeGreaterThan(beforeReads);
  expect(reads).toBeGreaterThan(0);
  await expect(page.getByText("· No bank link", { exact: true })).toBeVisible();
  const audit = page.locator("details").filter({ has: page.getByLabel("Actions for saved-1", { exact: true }) }).first();
  await audit.locator(":scope > summary").click();
  await page.getByLabel("Actions for saved-1", { exact: true }).click();
  await page.getByRole("button", { name: "Append correction", exact: true }).click();
  await bankTreatment.selectOption("ALREADY_IN_BALANCE");
  await bankAccount.selectOption("test-bank");
  await page.getByLabel("Existing bank credit / balance evidence", { exact: true }).fill("Reviewed statement, page 2");
  await page.getByLabel("Reason for correction", { exact: true }).fill("Bank credit now reviewed");
  await expect(page.getByLabel("Net bank receipt", { exact: true })).not.toBeEditable();
  await page.getByRole("button", { name: "Save bank link", exact: true }).click();
  await expect.poll(() => records.length).toBe(3);
  expect(records[2].supersedesId).toBe("saved-1");
  await expect(page.getByText("· No bank link", { exact: true })).toHaveCount(0);
});

test("missing opening setup blocks submission and retains the distribution draft", async ({ page }) => {
  let writes = 0;
  await page.route("**/api/aif/options", r => r.fulfill({ json: {
    writeReady: true, entities: [{ id: "test-owner", name: "Synthetic owner" }],
    portfolios: [{ id: "test-fund", name: "Synthetic AIF", entityId: "test-owner", currency: "INR" }],
    bankAccounts: [],
  } }));
  await page.route("**/api/aif/test-fund?*", r => r.fulfill({ json: { records: [], cashFlows: [], nav: null } }));
  await page.route("**/api/aif/test-fund/records", r => { writes++; return r.fulfill({ status: 400 }); });
  await page.goto("/aif-distribution-test.html");
  const reference = page.getByLabel("Statement reference", { exact: true });
  await reference.fill("Unsaved receipt");
  await expect(page.getByText(/Opening setup is required/)).toBeVisible();
  await page.getByRole("button", { name: "Save distribution", exact: true }).click();
  await expect(page.getByText(/Save the reviewed opening setup/)).toBeVisible();
  expect(writes).toBe(0);
  await page.getByRole("button", { name: "Open setup", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save setup record", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Record distribution", exact: true }).click();
  await expect(reference).toHaveValue("Unsaved receipt");
});
