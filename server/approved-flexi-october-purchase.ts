import { assetDateToIso } from "@shared/asset-date";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

export const flexiOctoberPurchase = {
  id: "approved-hdfc-flexi-october-purchase",
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  portfolioId: "61b73d6f-4111-43d6-a972-0502df49e114",
  snapshotId: "53194ba4-86ef-450d-86d7-283603bc0395",
  holdingId: "645510d8-efa4-47e9-84d5-4d9883792b9e",
  name: "HDFC Flexi Cap Fund - Regular Plan - Growth",
  accountId: "42892646",
  isin: "INF179K01608",
  tradeDate: "2026-10-07",
  quantity: 1.016,
  price: 1967.695,
  amount: 1999.90,
  beforeQuantity: 3.954,
  afterQuantity: 4.970,
  beforeCost: 7999.08509,
  workbookHash: "61f735eab154db43df6f396105567e2375f253055aeecf09f3d23a3add9ad1fe",
} as const;

// Pin only the existing purchases of this folio. Never rewrite their imported
// amounts, infer gross cash, or relink the separate obsolete R031 entry.
export const flexiPriorPurchases = [
  { id: "93660300-6f9e-45e2-b1f5-fdd6f116c7e3", date: "2026-06-08", quantity: 1.046, amount: 2000.4342041015625, mode: "HISTORY_ONLY" },
  { id: "6464e41f-75b0-46cb-9f44-d1a31b162fcd", date: "2026-07-07", quantity: 0.979, amount: 2000.7626953125, mode: "HISTORY_ONLY" },
  { id: "64383d69-5be1-4b22-ba72-0129ac2dcc5a", date: "2026-08-07", quantity: 0.958, amount: 1998.857421875, mode: "HISTORY_ONLY" },
  { id: "80e17163-ec6b-4184-993f-b9c51713919c", date: "2026-09-07", quantity: 0.971, amount: 1999.0850830078125, mode: "APPLIED" },
] as const;

type Trade = Parameters<typeof selectCurrentLedgerVersions>[0][number] & {
  tradeDate: string; amount: number | null; entryMode: string;
};
export function verifyFlexiOctoberHistory(rows: Trade[]) {
  const f = flexiOctoberPurchase;
  const active = selectCurrentLedgerVersions(rows);
  if (rows.length !== 4 || active.length !== 4 || flexiPriorPurchases.some(expected => {
    const row = active.find(r => r.id === expected.id);
    return !row || row.portfolioId !== f.portfolioId || row.entityId !== f.entityId ||
      row.appliedHoldingId !== f.holdingId || row.action !== "BUY" ||
      assetDateToIso(row.tradeDate) !== expected.date || row.currency !== "INR" ||
      Math.fround(Number(row.quantity)) !== Math.fround(expected.quantity) ||
      Math.fround(Number(row.amount)) !== Math.fround(expected.amount) || row.entryMode !== expected.mode ||
      !!row.correctionOfTransactionId || !!row.reversalOfTransactionId;
  })) throw new Error("This folio's reviewed purchase history changed or the October purchase already exists. Nothing was changed.");
}
