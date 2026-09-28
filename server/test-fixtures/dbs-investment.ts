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

/** Synthetic positioned tables for actual upload/confirm regression tests. */
export function dbsSettlementPages(kind: "pending" | "pending-continuation" | "unpriced" | "unclear"): DbsPositionedPage[] {
  const pages = dbsPages();
  const lines = pages[0].lines;
  const add = (y: number, items: Array<[number, string]>) => lines.push({
    page: 1, y, items: items.map(([x, text]) => ({ x, text })),
    line: items.map(([, text]) => text).join(" "),
  });
  lines.splice(lines.findIndex(row => row.line.includes("Additional Information")), 1);
  if (kind === "pending" || kind === "pending-continuation") {
    for (const row of lines) {
      if (row.line.includes("Total Asset 120.00")) {
        row.line = row.line.replace("120.00", "130.00");
        row.items[0].text = row.items[0].text.replace("120.00", "130.00");
      }
      if (row.line.includes("Your Total Asset")) row.items[1].text = "130.00";
    }
    add(900, [[40, "Your Total Cash"]]);
    add(880, [[40, "Cash"], [740, "10.00"]]);
    add(860, [[35, "SGD"], [100, "10.00"], [160, "Synthetic Cash"], [570, "10.00"], [740, "10.00"]]);
    // Keep the rows well apart: the real PDF extractor must not merge them.
    add(780, [[40, "Cash Transaction"]]);
    lines.find(row => row.line.includes("Account No."))!.y = 760;
    lines.find(row => row.line.includes("Balance carried"))!.y = 740;
    lines.find(row => row.line.includes("Balance in your"))!.y = 700;
    lines.find(row => row.line.includes("Balance carried"))!.items[0].text = "Balance carried forward 10.00";
    lines.find(row => row.line.includes("Balance in your"))!.items[0].text = "Balance in your favour 10.00";
    add(680, [[40, "Pending settlement transactions"]]);
    add(650, [[40, "20-AUG-2026"], [112, "22-AUG-2026"], [205, "652009999"], [270, "Redemption"], [380, "Synthetic Note"], [690, "50.00"]]);
  } else {
    add(760, [[40, "Equity Transaction"]]);
    add(730, [[40, "20-AUG-2026"], [144, "22-AUG-2026"], [246, "US0000000001"], [349, "Synthetic Security"], [642, "1"], [770, "SGD"]]);
    add(710, [[40, "652008888"], [144, kind === "unclear" ? "Note Event" : "Redemption"],
      ...(kind === "unclear" ? [[770, "75.00"] as [number, string]] : [])]);
  }
  if (kind === "pending-continuation") {
    const activity = lines.splice(lines.findIndex(row => row.items.some(item => item.text === "652009999")), 1)[0];
    lines.sort((a, b) => b.y - a.y);
    return [pages[0], { page: 2, lines: [
      { page: 2, y: 1200, items: [{ x: 40, text: "Your Transactional Details" }], line: "Your Transactional Details" },
      { page: 2, y: 1180, items: [{ x: 40, text: "Cash Transaction" }], line: "Cash Transaction" },
      { page: 2, y: 1160, items: [{ x: 40, text: "Account No. MCSA TEST-SGD-1" }], line: "Account No. MCSA TEST-SGD-1" },
      { ...activity, page: 2, y: 1120 },
      { page: 2, y: 1000, items: [{ x: 40, text: "Additional Information" }], line: "Additional Information" },
    ] }];
  }
  add(600, [[40, "Additional Information"]]);
  lines.sort((a, b) => b.y - a.y);
  return pages;
}