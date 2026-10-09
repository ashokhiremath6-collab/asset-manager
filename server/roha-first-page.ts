import { assetDateToIso } from "@shared/asset-date";

export type RohaSummary = {
  inceptionDate: string | null;
  netCapital: number | null;
  incomeReceived: number | null;
  reportedTimeWeightedReturn: number | null;
};
const number = (value: unknown): number | null => {
  if (value == null || value === "") return null;
  const n = Number(String(value).replace(/[₹,%\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** First-page account summary only; security trades are never investor flows. */
export function extractRohaFirstPage(text: string): any | null {
  if (!/\bRoha\b/i.test(text) || !/Performance\s+Appraisal/i.test(text) ||
      !/Portfolio\s+Summary/i.test(text)) return null;
  const amount = (label: RegExp) => {
    const match = text.match(label);
    return match ? number(match[1]) : null;
  };
  const period = (label: string) => {
    const line = text.match(new RegExp(`${label}[^\\r\\n]*`, "i"))?.[0];
    return number(line?.match(/[-+]?\d+(?:\.\d+)?\s*%/)?.[0]);
  };
  const flows: any[] = [];
  // Require an explicitly investor-directed payout and its own printed date.
  const payout = /(?:dividend\s+paid\s+out|dividend\s+payout\s+to\s+(?:client|investor))\s*[:\-]?\s*(\d{2}[/-]\d{2}[/-]\d{4})\s+(?:₹|INR)?\s*([\d,]+(?:\.\d+)?)\b/gi;
  for (const match of text.matchAll(payout)) {
    const date = assetDateToIso(match[1]);
    const value = number(match[2]);
    if (date && value != null && value > 0)
      flows.push({ date, type: "DISTRIBUTION", amount: value,
        description: "Explicit investor dividend payout on Roha summary", investorPayout: true });
  }
  const inception = text.match(/Portfolio\s+Inception\s+Date\s*[:\-]?\s*(\d{2}[/-]\d{2}[/-]\d{4})/i)?.[1];
  const date = text.match(/As\s+Of\s*[:\-]?\s*(\d{2}[/-]\d{2}[/-]\d{4})/i)?.[1];
  return scopeRohaSummary({
    isPmsDocument: true,
    fundName: text.match(/\bRoha\s+[A-Za-z &]+?\s+Portfolio\b/i)?.[0] || "Roha PMS",
    statementKind: "account_performance", asOfDate: date ? assetDateToIso(date) : null,
    initialInvestment: null, initialInvestmentLabel: null, holdingsCost: null,
    unrealizedGain: amount(/Unrealized\s+Gain\s*[:\-]?\s*(-?[\d,]+(?:\.\d+)?)/i),
    currentValueLabel: "Portfolio Value",
    currentValue: amount(/Portfolio\s+Value\s+On\s+\d{2}[/-]\d{2}[/-]\d{4}\s*[:\-]?\s*([\d,]+(?:\.\d+)?)/i),
    portfolioInceptionDate: inception ? assetDateToIso(inception) : null,
    netCapital: amount(/Net\s+Capital\s+In\s*\(\+\)\s*\/\s*Out\s*\(-\)\s*[:\-]?\s*(-?[\d,]+(?:\.\d+)?)/i),
    incomeReceived: amount(/Income\s+Received\s*[:\-]?\s*([\d,]+(?:\.\d+)?)/i),
    irrPct: null, r1m: period("1\\s+Month"), r3m: period("3\\s+Months"),
    r1y: period("1\\s+Year"), r3y: period("3\\s+Years"), r5y: period("5\\s+Years"),
    rSI: period("Since\\s+inception"), capitalFlows: flows,
  });
}

/** Also constrains first-page image extraction to the same preview contract. */
export function scopeRohaSummary(raw: any): any {
  if (raw?.isPmsDocument !== true || !/\bRoha\b/i.test(String(raw.fundName || ""))) return raw;
  return {
    ...raw,
    irrPct: null,
    capitalFlows: (Array.isArray(raw.capitalFlows) ? raw.capitalFlows : [])
      .filter((flow: any) => flow.type === "DISTRIBUTION" && flow.investorPayout === true),
    rohaSummary: {
      inceptionDate: typeof raw.portfolioInceptionDate === "string" ? assetDateToIso(raw.portfolioInceptionDate) : null,
      netCapital: number(raw.netCapital), incomeReceived: number(raw.incomeReceived),
      reportedTimeWeightedReturn: number(raw.rSI),
    } satisfies RohaSummary,
  };
}
