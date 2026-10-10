import assert from "node:assert/strict";
import test from "node:test";
import { aifDistributionSchema, aifSummary, activeAifRecords, reconciliation, type AifRecord } from "../shared/aif-distributions";
const receipt = (overrides: Record<string, unknown> = {}) => aifDistributionSchema.parse({
  distributionDate: "2026-02-01", receiptDate: "2026-02-01", reference: "test-receipt", currency: "INR",
  status: "FINAL", components: [{kind:"INTEREST",amount:400000},{kind:"RETURN_OF_CAPITAL",amount:600000}],
  withholding:40000,deductions:0,netReceipt:960000,cancelledUnits:0,bankAccountId:"test-bank",bankTreatment:"NEW_CREDIT",
  ...overrides,
});
const row = (id:string,kind:AifRecord["kind"],data:any,extra:Partial<AifRecord> = {}):AifRecord => ({
  id,kind,data,entityId:"test-owner",portfolioId:"test-fund",actorUserId:"test-actor",createdAt:new Date(),
  entryKind:"ORIGINAL",supersedesId:null,...extra,
});
const baseline = row("setup","SETUP",{capitalPaid:2000000,capitalReturned:0,commitment:3000000,units:100});
test("A: gross components reconcile and capital is not income; units do not cancel automatically",()=>{
  const payment=receipt();
  assert.deepEqual(reconciliation(payment),{gross:1000000,expectedNet:960000,difference:0});
  const s=aifSummary([baseline,row("a","DISTRIBUTION",payment)]);
  assert.equal(s.incomePaid,400000);assert.equal(s.capitalReturned,600000);
  assert.equal(s.unreturnedCapital,1400000);assert.equal(s.withholding,40000);
  assert.equal(s.netCashReceived,960000);assert.equal(s.unitsHeld,100);
});
test("B: earlier allocated income clears a receivable without creating current income, across allocation corrections",()=>{
  const allocation=row("tax","TAX",{income:200000,withholding:0,taxYear:"2024-25",alreadyRecorded:true});
  const taxCorrection=row("tax-new","TAX",{...allocation.data,reference:"corrected"} ,{entryKind:"CORRECTION",supersedesId:"tax"});
  const payment=receipt({components:[{kind:"PREVIOUS_INCOME",amount:200000,allocationId:"tax"}],withholding:0,netReceipt:200000});
  const s=aifSummary([baseline,allocation,taxCorrection,row("b","DISTRIBUTION",payment)]);
  assert.equal(s.incomeAllocated,200000);assert.equal(s.incomePaid,0);
  assert.equal(s.previouslyAllocatedPaid,200000);assert.equal(s.allocations[0].unpaid,0);
});
test("C: only known net cash is provisional and unclassified, not invented income or capital",()=>{
  const payment=receipt({status:"PROVISIONAL",components:[],withholding:0,netReceipt:960000,unresolvedReason:"Awaiting distribution advice"});
  const s=aifSummary([baseline,row("c","DISTRIBUTION",payment)]);
  assert.equal(s.incomePaid,0);assert.equal(s.capitalReturned,0);
  assert.equal(s.netCashReceived,960000);assert.equal(s.unclassified.length,1);
  assert.equal(reconciliation(payment).difference,-960000);
});
test("final unreconciled receipts and unsupported characters/prior allocations are rejected",()=>{
  assert.throws(()=>receipt({netReceipt:950000}));
  assert.throws(()=>receipt({components:[{kind:"PREVIOUS_INCOME",amount:1000000}]}));
  assert.throws(()=>receipt({components:[{kind:"CAPITAL_GAIN",amount:1000000}]}));
  assert.throws(()=>receipt({status:"PROVISIONAL",unresolvedReason:""}));
});
test("corrections replace, reversals retire, and original evidence is retained",()=>{
  const original=row("original","DISTRIBUTION",receipt());
  const corrected=row("corrected","DISTRIBUTION",receipt({components:[{kind:"INTEREST",amount:500000},{kind:"RETURN_OF_CAPITAL",amount:500000}]}),{entryKind:"CORRECTION",supersedesId:original.id});
  const reversed=row("reverse","DISTRIBUTION",corrected.data,{entryKind:"REVERSAL",supersedesId:corrected.id});
  const rows=[baseline,original,corrected];
  assert.equal(aifSummary(rows).incomePaid,500000);assert.equal(rows[1].data.components[0].amount,400000);
  assert.equal(activeAifRecords([...rows,reversed]).length,1);assert.equal(aifSummary([...rows,reversed]).netCashReceived,0);
});
