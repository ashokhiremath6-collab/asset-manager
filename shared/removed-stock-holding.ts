/** A zero-value owner marker prevents an older snapshot from resurfacing. */
export function isRemovedStockHolding(row: { rawRowJson?: unknown }): boolean {
  return !!row.rawRowJson && typeof row.rawRowJson === "object" &&
    (row.rawRowJson as Record<string, unknown>).__removedDirectStock === true;
}