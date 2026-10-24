/**
 * Verified scheme identities, not prices or historical-value assumptions.
 * Metadata checked against mfapi.in/mf/140086 and mfapi.in/mf/119110.
 * The Liquid BeES ETF's legacy statement name omits its current "Direct Plan"
 * label; this is not a Regular-to-Direct mutual-fund conversion.
 */
const identities = [
  { isin: "INF732E01037", code: "140086" },
  { isin: "INF179KB1HT1", code: "119110" },
];
const liquidEtfAliases = new Set([
  "nippon india etf liquid bees",
  "nippon india etf nifty 1d rate liquid bees",
  "nippon india etf nifty 1d rate liquid bees - direct plan",
]);

export function verifiedStfSchemeIdentity(row: {
  name?: string; isin?: string | null; schemeCode?: string | null;
}): { isin: string; code: string } | null {
  const isin = String(row.isin || "").trim().toUpperCase();
  const name = String(row.name || "").trim().toLowerCase().replace(/\s+/g, " ");
  const identity = isin ? identities.find(candidate => candidate.isin === isin)
    : liquidEtfAliases.has(name) ? identities[0] : null;
  if (!identity) return null;
  const code = String(row.schemeCode || "").trim();
  if (code && /^\d+$/.test(code) && code !== identity.code) return null;
  return identity;
}
