import { expect, test } from "@playwright/test";
import { aifDistributionSchema } from "../shared/aif-distributions";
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
      expect(b.data.bankTreatment).toBe("NEW_CREDIT");
      expect(b.data.bankEvidence).toBe("");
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
  await page.locator('select').filter({has:page.locator('option[value="test-bank"]')}).selectOption("test-bank");
  await expect(advanced).not.toHaveAttribute("open", "");
  await page.screenshot({path:"/tmp/aif-form-verification.png",fullPage:true});
  await page.getByRole("button",{name:"Save distribution",exact:true}).click();
  await expect.poll(()=>records.length).toBe(2);
  await expect.poll(()=>reads).toBeGreaterThan(beforeReads);
  expect(reads).toBeGreaterThan(0);
});
