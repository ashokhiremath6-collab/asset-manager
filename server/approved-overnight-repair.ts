import { createHash } from "node:crypto";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

/** Individually approved source-of-truth replacement; never a generic fund matcher. */
export const overnightRepair = Object.freeze({
  id: "hdfc-overnight-reviewed-workbook-2026-10-08",
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "428bb4b2-6b7a-452f-96a8-8c97e8408888",
  removedHoldingId: "1c8ab4e9-fd55-4dab-b321-83298c9e3b18",
  sourcePortfolioId: "263a2df0-ccc7-42ab-9f4d-1cf3228da0c8",
  sourceSnapshotId: "ff7b0bb7-33fe-4f1b-b534-9fe573ece8b7",
  zeroHoldingId: "dcb084a3-8d1f-4102-9b3c-1ae957e1a434",
  isin: "INF179KB1HT1",
  accountId: "42021379",
  name: "HDFC Overnight Fund - Direct Plan - Growth",
  purchaseDate: "2026-04-15",
  purchaseUnits: 8996.704,
  cashPaid: 36000024,
  allocation: 35998200.09,
  quantity: 38.759,
  historyHash: "ee76f7af69ebe994e092cf297b724602b8696c02fed9f1705d23f665b1426bd8",
  workbookHash: "4f150368513a4d385d9ee9ceb20985cf2af60f24f843a50aa8832c3acb280887",
});

// Exact workbook installments, not units × an approximate price.
export const overnightSwitches: ReadonlyArray<readonly [string, number, number]> = [
  ["2026-04-19", 224.810, 4003.3765], ["2026-04-20", 224.780, 4003.9111],
  ["2026-04-21", 224.750, 4004.4509], ["2026-04-22", 224.719, 4004.9946],
  ["2026-04-23", 224.689, 4005.5388], ["2026-04-26", 224.599, 4007.1348],
  ["2026-04-27", 224.570, 4007.6642], ["2026-04-28", 224.540, 4008.1999],
  ["2026-04-29", 224.510, 4008.7329], ["2026-05-03", 224.385, 4010.9693],
  ["2026-05-04", 224.354, 4011.5140], ["2026-05-05", 224.324, 4012.0549],
  ["2026-05-06", 224.294, 4012.5976], ["2026-05-07", 224.264, 4013.1350],
  ["2026-05-10", 224.172, 4014.7736], ["2026-05-11", 224.141, 4015.3289],
  ["2026-05-12", 224.110, 4015.8816], ["2026-05-13", 224.079, 4016.4350],
  ["2026-05-14", 224.049, 4016.9798], ["2026-05-17", 223.957, 4018.6243],
  ["2026-05-18", 223.926, 4019.1785], ["2026-05-19", 223.896, 4019.7270],
  ["2026-05-20", 223.865, 4020.2786], ["2026-05-21", 223.834, 4020.8393],
  ["2026-05-24", 223.739, 4022.5488], ["2026-05-25", 223.707, 4023.1140],
  ["2026-05-26", 223.676, 4023.6719], ["2026-05-28", 223.614, 4024.7970],
  ["2026-05-31", 223.517, 4026.5310], ["2026-06-01", 223.486, 4027.0895],
  ["2026-06-02", 223.455, 4027.6504], ["2026-06-03", 223.425, 4028.2058],
  ["2026-06-04", 223.394, 4028.7605], ["2026-06-07", 223.300, 4030.4486],
  ["2026-06-08", 223.269, 4031.0111], ["2026-06-09", 223.238, 4031.5724],
  ["2026-06-10", 223.207, 4032.1350], ["2026-06-11", 223.176, 4032.6888],
  ["2026-06-14", 223.078, 4034.4578], ["2026-06-15", 223.047, 4035.0260],
];
const fingerprintFields = ["id", "tenantId", "portfolioId", "entityId", "action", "tradeDate",
  "quantity", "price", "amount", "currency", "appliedHoldingId", "appliedSnapshotId",
  "entryMode", "correctionOfTransactionId", "reversalOfTransactionId", "isin", "accountId",
  "ticker", "contractNoteImportId", "charges", "grossAmount", "withholdingTax",
  "signedCashAmount", "nativeDebit", "nativeCredit", "switchPairId", "switchLinkState",
  "name", "portfolioType", "assetType", "avgCostAtSale", "realizedGain"];
const realFields = new Set(["quantity", "price", "amount", "charges", "grossAmount",
  "withholdingTax", "signedCashAmount", "nativeDebit", "nativeCredit", "avgCostAtSale", "realizedGain"]);

export function overnightHistoryHash(rows: any[]) {
  return createHash("sha256").update(JSON.stringify([...rows].sort((a, b) => a.id.localeCompare(b.id))
    .map(r => fingerprintFields.map(k => r[k] == null ? null :
      realFields.has(k) ? Math.fround(Number(r[k])) : r[k])))).digest("hex");
}
export function approvedOvernightPlan(rows: any[]) {
  if (rows.length !== 51 || new Set(rows.map(r => r.id)).size !== 51 ||
    overnightHistoryHash(rows) !== overnightRepair.historyHash)
    throw new Error("The reviewed HDFC Overnight history changed. Nothing was changed.");
  const active = selectCurrentLedgerVersions(rows) as any[];
  const buys = active.filter(r => r.action === "BUY");
  // Ordering supplies audit parents for the already approved whole-history replacement.
  // It is NOT a fuzzy holding identity matcher or permission to include other records.
  const outs = active.filter(r => ["SELL", "SWITCH_OUT"].includes(r.action))
    .sort((a, b) => Number(b.quantity) - Number(a.quantity));
  if (active.length !== 41 || buys.length !== 1 || outs.length !== 40 ||
    Math.abs(overnightRepair.purchaseUnits - overnightSwitches.reduce((sum, s) => sum + s[1], 0)
      - overnightRepair.quantity) > 1e-8)
    throw new Error("The approved workbook does not reconcile. Nothing was changed.");
  return [
    { original: buys[0], action: "BUY", tradeDate: overnightRepair.purchaseDate,
      quantity: overnightRepair.purchaseUnits, price: 4001.2655, amount: overnightRepair.cashPaid,
      allocation: overnightRepair.allocation, installment: null as number | null },
    ...overnightSwitches.map(([tradeDate, quantity, price], i) => ({
      original: outs[i], action: "SWITCH_OUT", tradeDate, quantity, price, amount: 900000,
      allocation: null as number | null, installment: i + 1,
    })),
  ];
}
