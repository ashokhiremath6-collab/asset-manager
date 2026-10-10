import test from "node:test";
import assert from "node:assert/strict";
import { reviewedVarunPurchaseCost, reviewedVarunCostLock } from "./reviewed-varun-purchase-cost";
const holding = {
  id: "48f7064d-3c07-4cfb-8fdd-713ed43c5b3b",
  positionId: "6c855b0b-dd72-4786-870e-8a98d11d4880",
  entityId: "d084b7a2-da10-4648-9469-df199d14ebf9",
  quantity: 64650, purchaseDate: "2022-04-01", avgCost: 5373.5,
  purchaseValue: 347396775, currentValue: 333690975,
};
test("approved cost matches saved purchase, preserves units/value/source and is idempotent",()=>{
  const original=structuredClone(holding);
  const result=reviewedVarunPurchaseCost(holding);
  assert.equal(result.avgCost,800);
  assert.equal(result.purchaseValue,51720000);
  assert.equal(result.gainValue,281970975);
  assert.equal(result.gainPct,281970975/51720000*100);
  assert.equal(result.quantity,holding.quantity);
  assert.equal(result.currentValue,holding.currentValue);
  assert.deepEqual(holding,original);
  assert.equal(reviewedVarunPurchaseCost(result),result);
});
test("other owners, other positions and subsequent cost corrections are untouched",()=>{
  for(const changes of [{entityId:"other"},{positionId:"other"},{quantity:37352},{avgCost:900,purchaseValue:58185000}]){
    const row={...holding,...changes};assert.equal(reviewedVarunPurchaseCost(row),row);
  }
});
test("protected baseline follows this exact saved purchase without rewriting its transactions",()=>{
  const lock={
    tenantId:"e873be72-912d-4be9-adb8-79667d3b0c55",
    portfolioId:"c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",entityId:holding.entityId,
    positionId:holding.positionId,currency:"INR",baseline:{quantity:64650,purchaseValue:347396775},
    transactions:[{id:"bf73ad0f-c855-44db-85bf-ff4702d4b142",action:"BUY",quantity:64650,price:800,amount:51720000,tradeDate:"2022-04-01"}]
  };
  const result=reviewedVarunCostLock(lock);
  assert.equal(result.baseline.purchaseValue,51720000);
  assert.equal(result.transactions,lock.transactions);
  assert.equal(lock.baseline.purchaseValue,347396775);
  assert.equal(reviewedVarunCostLock({...lock,tenantId:"other"}).baseline.purchaseValue,347396775);
  assert.equal(reviewedVarunCostLock({...lock,transactions:[]}).baseline.purchaseValue,347396775);
});
