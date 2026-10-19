import { extractDbsPositionedPages } from "./dbs-consolidated-statement-parser";

/** PE statements contain commitments and drawdowns, not stock-holding tables. */
export async function readPrivateEquityPdfText(data: Buffer, password?: string): Promise<string> {
  // Reuse only the generic positioned-text extractor, not DBS financial parsing.
  // PDF content-stream order can put due dates after their transaction dates.
  const pages = await extractDbsPositionedPages(new Uint8Array(data), password);
  const text = pages.map(page => page.lines.map(line =>
    line.items.map(item => item.text).join("\t")).join("\n")).join("\n\n").trim();
  if (!text) throw new Error("This PDF has no readable text. Upload a text-based PDF or statement images.");
  return text;
}
