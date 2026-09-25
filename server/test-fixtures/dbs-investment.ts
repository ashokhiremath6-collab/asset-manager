import type { DbsPositionedPage } from "../dbs-consolidated-statement-parser";
import { classicPdf } from "./kotak-classic";

/** Entirely synthetic, single-holding DBS-shaped statement. */
export function dbsPages(): DbsPositionedPage[] {
  const rows: Array<[number, Array<[number, string]>]> = [
    [1200, [[40, "DBS Bank Ltd"]]],
    [1180, [[40, "Investment Statement"]]],
    [1160, [[40, "Investment Statement SGD equivalent"]]],
    [1140, [[40, "Total Asset 120.00"]]],
    [1120, [[40, "Equity 120.00"]]],
    [1100, [[40, "Total Investment 120.00"]]],
    [1080, [[40, "Statement as of: 31-Aug-2026"]]],
    [1060, [[40, "Portfolio Number: TEST-1"]]],
    [1040, [[40, "Customer Name: TEST OWNER"]]],
    [1020, [[40, "Portfolio Details"]]],
    [1000, [[40, "Your Total Asset"], [740, "120.00"]]],
    [980, [[40, "Your Total Equity"], [740, "120.00"]]],
    [960, [[40, "Equity"], [740, "120.00"]]],
    [940, [[35, "SGD"], [100, "1"], [160, "Synthetic Security"], [345, "US0000000001"],
      [480, "120.00"], [570, "120.00"], [740, "120.00"]]],
    [800, [[40, "Transactional Details"]]],
    [795, [[40, "Account No. MCSA TEST-SGD-1"]]],
    [790, [[40, "Balance carried forward 0.00"]]],
    [785, [[40, "Balance in your favour 0.00"]]],
    [780, [[40, "Additional Information"]]],
  ];
  return [{ page: 1, lines: rows.map(([y, entries]) => ({
    page: 1, y,
    items: entries.map(([x, text]) => ({ x, text })),
    line: entries.map(([, text]) => text).join(" "),
  })) }];
}

export function dbsPdf(pages = dbsPages()): Buffer {
  return classicPdf(pages, { width: 900, height: 1315 });
}