// User-confirmed purchase basis. This is a scoped read-time correction, not
// a replacement transaction or permission to alter the imported evidence.
export function reviewedCrowdstrikePurchase(
  tenantId: string,
  holding: { id?: string; entityId?: string | null; accountId?: string | null; isin?: string | null; rawRowJson?: any },
) {
  if (tenantId !== "e873be72-912d-4be9-adb8-79667d3b0c55"
    || holding.id !== "6d93156a-4d98-49b4-baf3-2311cfd1e338"
    || holding.entityId !== "385d6231-c13c-476c-85b1-5e5035137e62"
    || holding.accountId !== "S-392549-0"
    || (holding.isin || holding.rawRowJson?.ISIN) !== "US22788C1053"
    || holding.rawRowJson?.investmentCurrency !== "USD") return null;
  return { purchaseDate: "2023-02-22", nativeAvgCost: 243 };
}
