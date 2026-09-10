import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createServer } from "node:http";
import { registerLrsAggregateXirrRoute, type AggregateLineage } from "./lrs-aggregate-xirr";

const lineages: AggregateLineage[] = [{
  holdingId: "ordinary",
  entityId: "owner-a",
  advisorId: "advisor-a",
  investmentType: "ORDINARY SHARES",
  isActive: true,
  transactions: [{
    id: "buy", version: 1, metadataVersion: 1, action: "BUY",
    tradeDate: "2024-01-01", quantity: 1, price: 100, fees: 0, amount: 100,
    grossAmount: null, taxWithheld: null, netAmount: null, currency: "USD",
    notes: null, source: "manual",
  }],
  terminal: {
    quantity: 1, valuationQuantity: 1, currentValue: 120,
    valuationDate: "2025-01-01", currency: "USD",
  },
}, {
  holdingId: "unassigned",
  entityId: "owner-a",
  advisorId: null,
  investmentType: null,
  isActive: true,
  transactions: [{
    id: "unassigned-buy", version: 1, metadataVersion: 1, action: "BUY",
    tradeDate: "2024-01-01", quantity: 1, price: 50, fees: 0, amount: 50,
    grossAmount: null, taxWithheld: null, netAmount: null, currency: "USD",
    notes: null, source: "manual",
  }],
  terminal: {
    quantity: 1, valuationQuantity: 1, currentValue: 60,
    valuationDate: "2025-01-01", currency: "USD",
  },
}, {
  holdingId: "eln",
  entityId: "owner-a",
  advisorId: null,
  investmentType: "ELN",
  isActive: true,
  transactions: [],
  terminal: {
    quantity: 1, valuationQuantity: 1, currentValue: 500,
    valuationDate: "2025-01-01", currency: "USD",
  },
}];

test("aggregate LRS route returns INR headline/category XIRR and honors scope", async () => {
  const app = express();
  registerLrsAggregateXirrRoute(app, {
    resolveTenantId: async () => "tenant",
    userId: () => "user",
    withTenant: async () => { throw new Error("injected loader should be used"); },
    loadLineages: async () => lineages,
    getDatedFxRate: async (currency, date) => ({
      status: "available", currency, requestedDate: date, date,
      rateToInr: 80, source: "fixture",
    }),
  });
  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/lrs/aggregate-xirr?entityIds=owner-a&advisorId=advisor-a`,
    );
    assert.equal(response.status, 200);
    const body: any = await response.json();
    assert.equal(body.currency, "INR");
    assert.equal(body.rateUnit, "percentage-points");
    assert.equal(body.headline.status, "calculated");
    assert.ok(body.headline.value > 19 && body.headline.value < 21);
    assert.equal(body.categories["ORDINARY SHARES"].status, "calculated");
    assert.equal(body.categories.ELN, undefined);
    assert.equal(typeof body.diagnostics.requestId, "string");
    assert.equal(body.diagnostics.lineages.length, 1);
    assert.deepEqual(body.diagnostics.lineages[0].counts, {
      stored: 1, current: 1, candidate: 1, selected: 1,
    });
    assert.deepEqual(body.diagnostics.lineages[0].selectedRows[0], {
      id: "buy", action: "BUY", units: 1, price: 100, unitPriceProduct: 100, amount: 100,
      signedCashAmount: null, currency: "USD", tradeDate: "2024-01-01",
      valueDate: null, legKind: null,
    });
    assert.equal(body.diagnostics.lineages[0].terminal.currentValue, 120);
    assert.equal(body.headline.lineageDiagnostics, undefined);

    const unfilteredResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/lrs/aggregate-xirr`,
    );
    const unfiltered: any = await unfilteredResponse.json();
    assert.equal(unfiltered.categories.Unassigned.status, "calculated");
    const excluded = unfiltered.diagnostics.lineages.find((row: any) => row.holdingId === "eln");
    assert.equal(excluded.status, "excluded");
    assert.equal(excluded.stage, "eligibility");
    assert.match(excluded.reason, /explicitly excluded/i);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve()));
  }
});