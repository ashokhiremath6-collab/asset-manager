/** Choose the closest saved date; use the earlier observation on a tie. */
export function nearestStatementDate(dates: readonly string[], requested: string): string | null {
  const target = Date.parse(`${requested}T00:00:00Z`);
  if (!Number.isFinite(target)) return null;
  let nearest: string | null = null;
  let distance = Infinity;
  for (const date of dates) {
    const gap = Math.abs(Date.parse(`${date}T00:00:00Z`) - target);
    if (gap < distance || (gap === distance && (nearest === null || date < nearest))) {
      nearest = date;
      distance = gap;
    }
  }
  return nearest;
}

export const statementGapDays = (selected: string, actual: string) =>
  Math.abs(Date.parse(`${actual}T00:00:00Z`) - Date.parse(`${selected}T00:00:00Z`)) / 86_400_000;
