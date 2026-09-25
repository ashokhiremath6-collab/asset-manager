import type { DbsPositionedPage } from "../dbs-consolidated-statement-parser";
import { classicPdf } from "./kotak-classic";

/** Entirely synthetic, three-page ICICI-shaped transaction list. No customer statement bytes. */
export function iciciPages(): DbsPositionedPage[] {
  const rows: Array<Array<[number, Array<[number, string]>]>> = [
    [
      [1200, [[370, "DETAILED STATEMENT"]]],
      [1093, [[220, "Transactions List - -TEST OWNER (INR) - 123456789012"]]],
      [1072, [[8, "No."], [106, "Value Date"], [695, "Cr/Dr"], [745, "Transaction"], [842, "Available"]]],
      [1009, [[40, "S12345678 03-04-2025"], [417, "TEST CREDIT"], [836, "150.00"]]],
      [1002, [[15, "1"], [704, "CR"], [766, "50.00"]]],
    ],
    [
      [1009, [[108, "28-04-2025"], [417, "TEST DEBIT"], [836, "120.00"]]],
      [1002, [[15, "2"], [43, "S87654321"], [704, "DR"], [766, "30.00"]]],
    ],
    [
      [1009, [[40, "S11223344 31-03-2026"], [417, "TEST CREDIT"], [836, "140.00"]]],
      [1002, [[15, "3"], [704, "CR"], [766, "20.00"]]],
    ],
  ];
  return rows.map((pageRows, i) => ({
    page: i + 1,
    lines: pageRows.map(([y, entries]) => ({
      page: i + 1, y,
      items: entries.map(([x, text]) => ({ x, text })),
      line: entries.map(([, text]) => text).join(" "),
    })),
  }));
}

export function iciciPdf(pages = iciciPages()): Buffer {
  return classicPdf(pages, { width: 900, height: 1315 });
}