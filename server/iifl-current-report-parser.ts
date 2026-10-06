import { parseIiflHistoricalReport, type IiflHistoricalReport } from "./iifl-historical-report-parser";
import type { IiflStatementParseResult } from "./screenshot-parser";

/** Known client reports must pass the same financial checks in either entry path. */
export async function parseKnownIiflCurrentReport(
  buffer: Buffer,
  text: string,
  parseReport: (buffer: Buffer) => Promise<IiflHistoricalReport> = parseIiflHistoricalReport,
): Promise<IiflStatementParseResult | null> {
  if (!/PORTFOLIO ANALYSIS\s+REPORT/i.test(text) ||
      !/Report\s+As\s+On\s+Date/i.test(text)) return null;
  try {
    const report = await parseReport(buffer);
    const sourceOwnerName = /CLIENT\s+LEVEL/i.test(text) && /\bCode\s*:\s*CRN\d+\b/i.test(text)
      ? text.match(/PORTFOLIO\s+((?:Mr\.|Ms\.|Mrs\.|M\/s)\s+[^\n,]+),\s*\n/i)?.[1].replace(/\s+/g, " ").trim() ?? null
      : null;
    const total = report.holdings.reduce((sum, holding) => sum + holding.marketValue, 0);
    if (!report.holdings.length || report.portfolioTotal == null ||
        !Number.isFinite(total) || Math.abs(total - report.portfolioTotal) > 0.01) {
      return {
        holdings: [], asOfDate: report.reportDate,
        errors: ["The detailed positions do not cover the complete printed portfolio total. No current holdings were accepted. Use Historical statements for an archival-only review."],
      };
    }
    return {
      asOfDate: report.reportDate,
      errors: [],
      holdings: report.holdings.map((holding) => ({
        name: holding.category === "BANK" && holding.identifier
          ? `${holding.name} [${holding.identifier}]` : holding.name,
        // A report title is not confirmed workspace ownership.
        entityName: null,
        sourceOwnerName,
        quantity: holding.quantity,
        avgCost: holding.quantity != null && holding.quantity > 0 && holding.holdingCost != null
          ? holding.holdingCost / holding.quantity : null,
        marketPrice: holding.quantity != null && holding.quantity > 0
          ? holding.marketValue / holding.quantity : null,
        purchaseValue: holding.holdingCost,
        currentValue: holding.marketValue,
        irrPct: null,
        asOfDate: holding.priceDate ?? report.reportDate,
      })),
    };
  } catch (error) {
    const prefix = "Unsupported or malformed IIFL historical report: ";
    const detail = error instanceof Error && error.message.startsWith(prefix)
      ? error.message.slice(prefix.length)
      : "the PDF could not be read reliably";
    return {
      holdings: [], asOfDate: null,
      errors: [`The 360 ONE report could not be reconciled: ${detail}. No current holdings were accepted.`],
    };
  }
}
