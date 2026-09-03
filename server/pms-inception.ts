export function selectPmsInceptionDate(
  portfolioDate: string | null | undefined,
  holdingDatesNewestFirst: Array<string | null | undefined>,
): string | null {
  const canonical = String(portfolioDate || "").trim();
  if (canonical) return canonical;
  for (const candidate of holdingDatesNewestFirst) {
    const value = String(candidate || "").trim();
    if (value) return value;
  }
  return null;
}