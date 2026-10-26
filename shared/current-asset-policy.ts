/** Current-position inclusion shared by asset sections and wealth aggregators.
 * Historical proceeds and sold records remain in their registers, not net worth.
 */
export const isCurrentPrivateInvestment = (row: { status?: string | null }) =>
  row.status === "Active" || row.status === "Partially Exited";
export const isCurrentPrivateEquity = (row: { status?: string | null }) =>
  row.status === "Active" || row.status === "Partially Realized";
export const isCurrentRealEstate = (row: { status?: string | null }) =>
  String(row.status || "").trim().toLowerCase() !== "sold";

export const currentPrivateInvestmentValue = (row: { status?: string | null; currentValuation?: number | null }) =>
  isCurrentPrivateInvestment(row) ? row.currentValuation ?? 0 : 0;
export const currentPrivateEquityValue = (row: { status?: string | null; nav?: number | null }) =>
  isCurrentPrivateEquity(row) ? row.nav ?? 0 : 0;
export const currentRealEstateValue = (row: { status?: string | null; currentValue?: number | null }) =>
  isCurrentRealEstate(row) ? row.currentValue ?? 0 : 0;

/** Legacy owner text is usable only when it identifies one workspace entity.
 * This is a read projection, not permission to rewrite the saved ownership.
 */
export function resolveRealEstateOwners<T extends { entityId?: string | null; ownership?: string | null }>(
  rows: T[],
  entities: Array<{ id: string; name: string }>,
): T[] {
  const candidates = new Map<string, string[]>();
  for (const entity of entities) {
    const name = entity.name.trim().toLowerCase();
    candidates.set(name, [...candidates.get(name) || [], entity.id]);
  }
  return rows.map(row => {
    if (row.entityId) return row;
    const matches = candidates.get(String(row.ownership || "").trim().toLowerCase());
    return matches?.length === 1 ? { ...row, entityId: matches[0] } : row;
  });
}
