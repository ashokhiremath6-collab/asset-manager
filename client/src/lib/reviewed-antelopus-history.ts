// Explicitly reviewed three-purchase replacement. It only prepares a draft;
// the normal authorised, atomic confirmation records the user's decision.
export const antelopusPurchases = [
  { tradeDate: "2026-07-27", quantity: "2500", price: "840.74", settlement: "2101849.91" },
  { tradeDate: "2026-07-29", quantity: "3050", price: "813.79", settlement: "2482049.20" },
  { tradeDate: "2026-07-31", quantity: "3050", price: "821.85", settlement: "2506646.05" },
];
export const antelopusClosingCost = "7090545.16";
export function canPrepareReviewedAntelopus(holding: any) {
  return holding?.id === "5ce904ac-9aa8-41a0-ad7c-b3fa65264184"
    && holding?.entityId === "385d6231-c13c-476c-85b1-5e5035137e62"
    && holding?.isin === "INE818A01017" && holding?.currency === "INR"
    && Number(holding.quantity) === 11650
    && Math.abs(Number(holding.purchaseValue) - 9575076.30) < 0.01;
}
