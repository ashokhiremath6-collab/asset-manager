/**
 * Some Wallfort Detailed Portfolio Reports leave the Grand Total gain cell
 * empty even though they print cost and market value to the paise. Accept the
 * implied gain only when the complete PDF and every section total reconcile.
 */
export function extractWallfortGrandTotal(text: string, pageCount: number) {
  if (!text.includes("WALLFORT FUND MANAGEMENT LLP") ||
      !text.includes("Detailed Portfolio Report") ||
      !Number.isInteger(pageCount) || pageCount < 1 || pageCount > 30) return null;

  const pageMarkers = [...text.matchAll(/\bPage:\s*(\d+)\s+of\s+(\d+)\b/g)];
  const seen = new Set<number>();
  for (const match of pageMarkers) {
    if (Number(match[2]) !== pageCount) return null;
    seen.add(Number(match[1]));
  }
  if (seen.size !== pageCount || !Array.from({ length: pageCount }, (_, i) => i + 1).every(i => seen.has(i)))
    return null;

  const money = String.raw`(-?[\d,]+\.\d{2})`;
  const parsePaise = (value: string) => {
    const match = value.replaceAll(",", "").match(/^(-?)(\d+)\.(\d{2})$/);
    if (!match) return null;
    const result = (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 100 + Number(match[3]));
    return Number.isSafeInteger(result) ? result : null;
  };
  const grandRows = [...text.matchAll(new RegExp(`^Grand Total\\s*:\\s*${money}\\s+${money}\\s+100(?:\\.00)?\\s*%\\s*$`, "gm"))];
  if (grandRows.length !== 1) return null;
  const totalCost = parsePaise(grandRows[0][1]);
  const totalValue = parsePaise(grandRows[0][2]);
  if (totalCost == null || totalValue == null || totalCost < 0 || totalValue < 0) return null;

  const sections = [...text.matchAll(new RegExp(`^Total\\s*:\\s*${money}\\s+${money}(?:\\s|$)`, "gm"))];
  if (sections.length < 2) return null;
  let sectionCost = 0;
  let sectionValue = 0;
  for (const section of sections) {
    const cost = parsePaise(section[1]);
    const value = parsePaise(section[2]);
    if (cost == null || value == null) return null;
    sectionCost += cost;
    sectionValue += value;
  }
  if (sectionCost !== totalCost || sectionValue !== totalValue) return null;

  return {
    holdingsCost: totalCost / 100,
    currentValue: totalValue / 100,
    unrealizedGain: (totalValue - totalCost) / 100,
  };
}