// Heuristic classifier used during mutual-fund imports to catch rows that are
// actually direct equity stocks (or other non-fund instruments) so they don't
// silently inflate a mutual fund portfolio total.
//
// Rule: a row is flagged as "likely stock" only when it has a strong corporate
// suffix signal (Ltd, Inc, Corp, ...) AND has no mutual-fund keyword. Genuine
// fund scheme names virtually always contain a fund keyword (Fund, Plan, Growth,
// ETF, etc.), so this keeps false positives extremely low.

const STOCK_SUFFIX = /\b(ltd|ltd\.|limited|llc|inc|inc\.|incorporated|corp|corp\.|corporation|plc|p\.l\.c|company|co\.|nv|n\.v|ag|s\.a|sa|spa|gmbh|ab|asa|bhd|berhad|sdn|tbk|oyj|aps|kgaa)\b/i;

// Deliberately limited to unambiguous mutual-fund STRUCTURAL tokens. Generic
// English / sector words (value, income, technology, pharma, ...) are excluded
// on purpose: a genuine fund name virtually always carries one of these
// structural tokens, while including generic words would let a real stock with
// a corporate suffix slip through unflagged (false negative).
const FUND_KEYWORD = new RegExp(
  [
    "fund", "scheme", "growth", "\\bidcw\\b", "dividend", "\\betf\\b",
    "\\bfof\\b", "gilt", "liquid", "bluechip", "blue chip", "flexi",
    "multi cap", "multicap", "large cap", "largecap", "mid cap", "midcap",
    "small cap", "smallcap", "large & mid", "large and mid", "\\(g\\)", "\\(d\\)",
    "direct plan", "regular plan", "direct growth", "growth plan", "\\bidcw\\b",
    "advantage", "opportunit", "savings", "arbitrage", "hybrid", "nifty",
    "sensex", "\\bclass\\b", "pre ipo", "pre-ipo", "\\baif\\b", "elss",
    "tax saver", "overnight", "ultra short", "short term", "corporate bond",
    "credit risk", "banking & psu", "money market", "low duration", "floater",
    "\\bmf\\b", "\\bsip\\b", "balanced advantage",
  ].join("|"),
  "i",
);

export interface AssetClassification {
  likelyStock: boolean;
  flagReason: string | null;
}

export function classifyImportedHolding(name: string | null | undefined): AssetClassification {
  const raw = (name || "").trim();
  if (!raw) return { likelyStock: false, flagReason: null };

  // Cash / non-holding rows are never stocks
  if (/^cash\b/i.test(raw)) return { likelyStock: false, flagReason: null };

  const hasStockSuffix = STOCK_SUFFIX.test(raw);
  const hasFundKeyword = FUND_KEYWORD.test(raw);

  if (hasStockSuffix && !hasFundKeyword) {
    return {
      likelyStock: true,
      flagReason: "Looks like a direct equity stock, not a mutual fund (company suffix, no fund keyword). Excluded by default — include it only if you really want it in this fund portfolio.",
    };
  }

  return { likelyStock: false, flagReason: null };
}

// Annotates an array of parsed holdings in place and returns how many were flagged.
export function annotateHoldings(holdings: Array<{ companyName?: string | null; [k: string]: any }>): number {
  let flagged = 0;
  for (const h of holdings) {
    const c = classifyImportedHolding(h.companyName);
    h.likelyStock = c.likelyStock;
    h.flagReason = c.flagReason;
    if (c.likelyStock) flagged++;
  }
  return flagged;
}
