import type { PmsStatementParseResult } from "./screenshot-parser";

/** Known Alteria SOA summary. Only labelled remaining units and NET NAV own value. */
export function extractAlteriaValuation(text: string): PmsStatementParseResult | null {
  const summary = text.split(/Drawdown Summary/i)[0];
  if (!/Alteria Capital Fund/i.test(summary) || !/Investment Summary/i.test(summary)) return null;
  const number = (label: string) => {
    const value = summary.match(new RegExp(`(?:^|\\n)\\s*${label}\\s*:\\s*([\\d,]+(?:\\.\\d+)?)`, "i"))?.[1];
    return value == null ? null : Number(value.replaceAll(",", ""));
  };
  const date = summary.match(/Account Statement as of\s*:\s*(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})\b/i);
  const month = date ? ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(date[2].toLowerCase()) + 1 : 0;
  const asOfDate = date && month ? `${date[3].length === 2 ? "20" : ""}${date[3]}-${String(month).padStart(2,"0")}-${date[1].padStart(2,"0")}` : null;
  const validDate = asOfDate && Number.isFinite(Date.parse(`${asOfDate}T00:00:00Z`)) &&
    new Date(`${asOfDate}T00:00:00Z`).toISOString().slice(0,10) === asOfDate;
  const units = number("Unit Balance");
  const netNav = number("Net NAV");
  const currentValue = units != null && netNav != null && Number.isFinite(units * netNav)
    ? Math.round(units * netNav * 100) / 100 : null;
  return {
    fundName: summary.match(/Alteria Capital Fund[^\r\n]*/i)?.[0]?.trim() || null,
    asOfDate: validDate ? asOfDate : null,
    invested: null,
    currentValue,
    irrPct: number("Net XIRR"),
    r1m: null, r3m: null, r1y: null, r3y: null, r5y: null, rSI: null,
    documentType: "alternative_account_statement",
    capitalFlows: [],
    errors: [
      ...(currentValue == null ? ["The remaining unit balance or net NAV could not be read. Enter the statement value before saving."]
        : [`Valuation calculated from ${units!.toLocaleString("en-IN", { maximumFractionDigits: 6 })} remaining units × net NAV ${netNav}. Gross NAV and cumulative contributions are not used. Review this calculated value before saving.`]),
      ...(!validDate ? ["Enter the statement's valuation date before saving."] : []),
    ],
  };
}

export async function parseAlternativeStatement(buffer: Buffer, mimeType: string, originalName?: string, expectedFundName?: string) {
  if (mimeType === "application/pdf" || /\.pdf$/i.test(originalName || "")) {
    const { PDFParse } = await import("pdf-parse");
    const pdf = new PDFParse({ data: buffer });
    let text = "";
    try { text = (await pdf.getText({ partial: [1] })).text || ""; }
    catch { /* Existing reader handles scans and other supported layouts. */ }
    finally { await pdf.destroy(); }
    const result = extractAlteriaValuation(text);
    if (result) return result;
  }
  const { parsePmsStatement } = await import("./screenshot-parser");
  const { alternativeStatementReview } = await import("./alternative-statement-review");
  return alternativeStatementReview(await parsePmsStatement(buffer, mimeType, originalName, expectedFundName, "ALTERNATIVES"));
}
