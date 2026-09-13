export const normalizeIntelligenceName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

function distance(a: string, b: string): number {
  const grid = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => i === 0 ? j : j === 0 ? i : 0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1,
      grid[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
      grid[i][j] = Math.min(grid[i][j], grid[i - 2][j - 2] + 1);
  }
  return grid[a.length][b.length];
}

/** Match only names already present in the scoped report. Never correct account numbers. */
export function matchIntelligenceName(target: string, names: string[]) {
  const unique = Array.from(new Map(names.filter(Boolean).map(n => [normalizeIntelligenceName(n), n])).values());
  const normalized = normalizeIntelligenceName(target);
  if (!normalized) return { names: [] as string[], fuzzy: false };
  const exact = unique.filter(n => normalizeIntelligenceName(n) === normalized);
  if (exact.length) return { names: exact, fuzzy: false };
  const numbers = (s: string) => (s.match(/\d+/g) || []).join("|");
  const partial = unique.filter(n => normalizeIntelligenceName(n).includes(normalized) &&
    numbers(n) === numbers(target));
  if (partial.length) return { names: partial, fuzzy: false };
  const comparable = (s: string) => normalizeIntelligenceName(s.replace(/\bPMS\b/gi, ""));
  const asked = comparable(target);
  if (asked.length < 5) return { names: [] as string[], fuzzy: false };
  const matches = unique.filter(n => {
    const candidate = comparable(n);
    if ((asked.match(/\d+/g) || []).join("|") !== (candidate.match(/\d+/g) || []).join("|")) return false;
    const limit = Math.min(2, Math.floor(Math.min(asked.length, candidate.length) * 0.2));
    return limit > 0 && Math.abs(asked.length - candidate.length) <= limit && distance(asked, candidate) <= limit;
  });
  return { names: matches, fuzzy: matches.length > 0 };
}