import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareShortTermContractNote } from "./stf-contract-note";
import type { ContractNoteParseResult } from "./contract-note-parser";
import { contractNoteImportRequestSchema } from "@shared/contract-note-review-request";

const result = (trades: any[] = [{ action: "SELL", quantity: 5320, price: 1126.57,
  netAmount: 5993292.28, charges: 60.12, isin: "INF174KA1LV5", exchange: "NSE" }]) =>
  ({ trades, warnings: [], parserVersion: "test",
    sourceMetadata: { verificationMethod: "KOTAK_PHYSICAL_FILLS_AND_SUMMARY" } }) as ContractNoteParseResult;

test("liquid ETF uses definitive settlement and preserves pre-levy evidence", () => {
  const parsed = result();
  prepareShortTermContractNote(parsed, "Due to you\n-59,93,057.27");
  assert.equal(parsed.trades[0].netAmount, 5993057.27);
  assert.equal(parsed.trades[0].rawIdentifiers?.preLevyNetAmount, 5993292.28);
  assert.equal(parsed.trades[0].rawIdentifiers?.allocatedSettlementLevies, 235.01);
  assert.equal(parsed.trades[0].price, 1126.57);
  assert.equal(parsed.trades[0].quantity, 5320);
});

test("mixed fund fills allocate levies once and sum exactly to the signed bill", () => {
  const parsed = result([
    { action: "BUY", netAmount: 100, isin: "INF174KA1LV5", exchange: "NSE" },
    { action: "SELL", netAmount: 80, isin: "INF732E01037", exchange: "NSE" },
    { action: "BUY", netAmount: 50, isin: "INF174KA1LV5", exchange: "NSE" },
  ]);
  prepareShortTermContractNote(parsed, "Due to us 70.07");
  const sum = parsed.trades.reduce((sum, t) =>
    sum + Math.round(t.netAmount * 100) * (t.action === "BUY" ? 1 : -1), 0);
  assert.equal(sum, 7007);
});

test("unsupported layouts, mixed stocks, missing bill and contradictory settlement fail closed", () => {
  const unverified = result(); unverified.sourceMetadata = {};
  assert.throws(() => prepareShortTermContractNote(unverified, ""), /layout has not been verified/);
  const stock = result(); stock.trades[0].isin = "INE075B01012";
  assert.throws(() => prepareShortTermContractNote(stock, ""), /only exchange-traded fund/);
  assert.throws(() => prepareShortTermContractNote(result(), ""), /uniquely verified/);
  assert.throws(() => prepareShortTermContractNote(result(), "Due to you 60,00,000.00"), /does not reconcile/);
  assert.throws(() => prepareShortTermContractNote(result(), "Due to you 1.00"), /does not reconcile/);
});

test("server request accepts STF with exact review-session and row identifiers", () => {
  assert.ok(contractNoteImportRequestSchema.safeParse({
    bucket: "STF", parseSessionId: "11111111-1111-4111-8111-111111111111",
    selectedRowIds: ["a".repeat(64)],
  }).success);
  assert.equal(contractNoteImportRequestSchema.safeParse({
    bucket: "CASH", parseSessionId: "11111111-1111-4111-8111-111111111111",
    selectedRowIds: ["a".repeat(64)],
  }).success, false);
});
