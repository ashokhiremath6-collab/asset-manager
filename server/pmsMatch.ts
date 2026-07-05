// PMS-to-catalog fuzzy matching
// ──────────────────────────────
// Pure, dependency-free helpers that resolve a tenant's PMS portfolio name to
// a scheme in the PMS industry catalog. Token-overlap similarity is measured
// across the strategy name, manager name, and combined name, keeping the best
// match above a confidence threshold. Extracted from scorecard.ts so the
// matching logic can be unit-tested without pulling in DB/network side effects.

export function normName(s: string): string {
  return (s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(pms|portfolio|management|managers|manager|investment|investments|capital|advisors|asset|assets|llp|ltd|limited|pvt|private|services|strategy|fund|scheme|the|and|of)\b/g, " ").replace(/\s+/g, " ").trim();
}

export function tokens(s: string): string[] {
  return Array.from(new Set(normName(s).split(" ").filter((t) => t.length >= 2)));
}

// Token-overlap similarity relative to the smaller token set, so a short
// portfolio name that is a subset of a longer catalog name still scores high.
export function tokenScore(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  let overlap = 0;
  for (const t of a) if (setB.has(t)) overlap++;
  return overlap / Math.min(a.length, b.length);
}

export interface SeedNorm {
  raw: any;
  norm: string;
  stratTokens: string[];
  mgrTokens: string[];
  allTokens: string[];
}

// Confidence threshold: require at least half the tokens of the shorter name
// to overlap before a match is accepted. Unknown names stay unmatched.
export const MATCH_THRESHOLD = 0.5;

// Builds the normalised seed set from raw catalog schemes.
export function buildSeedNorms(seed: any[]): SeedNorm[] {
  return seed.map((s) => ({
    raw: s,
    norm: normName(s.strategyName || ""),
    stratTokens: tokens(s.strategyName || ""),
    mgrTokens: tokens(s.managerName || ""),
    allTokens: tokens(`${s.strategyName || ""} ${s.managerName || ""}`),
  }));
}

// Best catalog scheme for a PMS portfolio name. Tries (in order of strength):
// exact substring on the strategy name, then token overlap against the
// strategy name, the manager name, and the combined name — keeping the highest
// score above a confidence threshold. Returns null when nothing is confident.
export function bestSeedMatch(portName: string, seeds: SeedNorm[]): { raw: any; score: number } | null {
  const pn = normName(portName);
  if (!pn) return null;
  const portTokens = tokens(portName);
  let best: { raw: any; score: number } | null = null;
  for (const s of seeds) {
    if (!s.norm) continue;
    let score: number;
    if (pn.includes(s.norm) || s.norm.includes(pn)) {
      score = 1;
    } else {
      const stratScore = tokenScore(portTokens, s.stratTokens);
      const mgrScore = tokenScore(portTokens, s.mgrTokens) * 0.85;
      const comboScore = tokenScore(portTokens, s.allTokens);
      score = Math.max(stratScore, mgrScore, comboScore);
    }
    if (!best || score > best.score) best = { raw: s.raw, score };
  }
  // Require at least half the tokens of the shorter name to overlap.
  return best && best.score >= MATCH_THRESHOLD ? best : null;
}
