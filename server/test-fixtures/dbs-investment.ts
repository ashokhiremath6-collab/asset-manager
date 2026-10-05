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

export function dbsPdf(pages = dbsPages(), fontSize = 9): Buffer {
  return classicPdf(pages, { width: 900, height: 1315, fontSize });
}

/** Synthetic cash-equivalents layout; no source customer/account/position data. */
export function dbsCashEquivalentsPages(): DbsPositionedPage[] {
  const page = (pageNumber: number, rows: Array<Array<[number, string]>>): DbsPositionedPage => ({
    page: pageNumber,
    lines: rows.map((entries, index) => ({
      page: pageNumber, y: 1200 - index * 25,
      items: entries.map(([x, text]) => ({ x, text })),
      line: entries.map(([, text]) => text).join(" "),
    })),
  });
  const header: Array<[number, string]> = [
    [40, "Ccy"], [132, "Quantity/"], [168, "Description"], [386, "Security Code"],
    [450, "Cost Value"], [535, "Market Price"], [591, "Market Value"],
    [656, "Accr. Interest"], [747, "Value"], [769, "% of Total"],
  ];
  return [
    page(1, [
      [[40, "DBS Bank Ltd"]],
      [[40, "Investment Statement SGD equivalent"]],
      [[40, "Cash and Cash Equivalents 140.00"]],
      [[40, "Equities 7,865.00"]],
      [[40, "Fixed Income 0.00"]],
      [[40, "Alternatives 0.00"]],
      [[40, "Total Assets 8,005.00"]],
      [[40, "Total Investments 8,005.00"]],
      [[40, "Statement as of 30-SEP-2026"]],
      [[40, "Customer Name: Synthetic Investor"]],
      [[40, "Portfolio Number: TEST-1"]],
      [[40, "Banking Statement SGD equivalent"]],
      [[40, "Total Assets 999,999.00"]],
      [[40, "Portfolio Details 2"]],
      [[40, "Your Total Asset 2"]],
      [[40, "Transactional Details 4"]],
    ]),
    page(2, [
      [[40, "Portfolio Details"]],
      [[40, "Your Total Cash and Cash Equivalents"]],
      [[40, "Total Assets"], [725, "8,005.00"], [781, "100.00"]],
      [[40, "Total Cash and Cash Equivalents"], [739, "140.00"]],
      [[40, "Cash and Cash Equivalents"], [687, "0.00"], [739, "140.00"]],
      header,
      [[40, "SGD"], [141, "10.00"], [168, "Synthetic SGD Cash"], [687, "0.00"], [744, "10.00"]],
      [[40, "USD"], [141, "100.00"], [168, "Synthetic USD Cash"], [687, "0.00"], [739, "130.00"]],
    ]),
    page(3, [
      [[40, "Portfolio Details"]],
      [[40, "Your Total Equity"]],
      header,
      [[40, "Total Assets"], [725, "8,005.00"]],
      [[40, "Total Equities"], [725, "7,865.00"]],
      [[40, "North America"], [687, "0.00"], [725, "7,865.00"]],
      [[40, "USD"], [151, "200"], [168, "Synthetic Equity"], [400, "TEST UW"],
        [455, "5,000.00"], [555, "30.00"], [603, "6,000.00"], [699, "-"], [735, "7,800.00"]],
      [[168, "Issuer: Synthetic Issuer"], [383, "US0000000001"], [457, "25.00"],
        [535, "30-SEP-2026"], [603, "1,000.00"], [684, "20.00"]],
      [[40, "Portfolio Details"]],
      [[40, "Your Total Equity"]],
      header,
      [[40, "USD"], [151, "2.5"], [168, "Synthetic Fractional Equity"], [400, "OTHER UW"],
        [455, "30.00"], [555, "20.00"], [603, "50.00"], [699, "-"], [735, "65.00"]],
      [[383, "US0000000002"], [457, "12.00"], [535, "30-SEP-2026"],
        [603, "20.00"], [684, "66.67"]],
    ]),
    page(4, [
      [[40, "Your Transactional Details"]],
      [[40, "Cash Transactions:"]],
      [[40, "Account No. MCSA TEST-SGD-1"]],
      [[40, "31-AUG-2026"], [336, "Balance carried forward"], [781, "10.00"]],
      [[40, "30-SEP-2026"], [336, "Balance in your favour"], [781, "10.00"]],
      [[40, "Account No. MCSA TEST-USD-1"]],
      [[40, "31-AUG-2026"], [336, "Balance carried forward"], [781, "120.00"]],
      [[40, "09-SEP-2026"], [112, "10-SEP-2026"], [178, "700000001"], [222, "Buy"],
        [336, "Synthetic Equity"], [627, "30.00"], [781, "90.00"]],
      [[40, "20-SEP-2026"], [112, "21-SEP-2026"], [178, "700000002"], [222, "Dividend Cash"],
        [336, "Synthetic Equity"], [712, "10.00"], [781, "100.00"]],
      [[40, "30-SEP-2026"], [336, "Balance in your favour"], [781, "100.00"]],
      [[40, "Pending settlement transactions:"]],
      [[40, "30-SEP-2026"], [112, "01-OCT-2026"], [178, "700000003"], [222, "Dividend Cash"],
        [336, "Synthetic Equity"], [712, "5.00"], [781, "105.00"]],
      [[40, "Equity Transactions:"]],
      [[40, "09-SEP-2026"], [145, "10-SEP-2026"], [247, "TEST UW"],
        [349, "Synthetic Equity"], [692, "1"], [788, "USD"]],
      [[40, "700000001"], [145, "Buy"], [349, "Issuer: Synthetic Issuer"], [772, "30.00"]],
      [[40, "Additional Information"]],
    ]),
  ];
}

/** Synthetic September table with bonds, Alternatives and a pending purchase. */
export function dbsAlternativesPages(): DbsPositionedPage[] {
  const pages = dbsCashEquivalentsPages();
  for (const row of pages.flatMap(page => page.lines)) {
    row.items = row.items.map(item => ({ ...item, text: item.text
      .replace("8,005.00", "8,228.00")
      .replace("Fixed Income 0.00", "Fixed Income 132.00")
      .replace("Alternatives 0.00", "Alternatives 91.00") }));
    row.line = row.items.map(item => item.text).join(" ");
  }
  const positioned = (page: number, rows: Array<Array<[number, string]>>): DbsPositionedPage => ({
    page, lines: rows.map((entries, i) => ({
      page, y: 1200 - i * 25,
      items: entries.map(([x, text]) => ({ x, text })),
      line: entries.map(([, text]) => text).join(" "),
    })),
  });
  const baseHeader: Array<[number, string]> = [
    [40, "Ccy"], [132, "Quantity/"], [168, "Description"], [386, "Security Code"],
    [450, "Cost Value"], [535, "Market Price"], [591, "Market Value"],
    [656, "Accr. Interest"], [747, "Value"],
  ];
  const bond = positioned(4, [
    [[40, "Portfolio Details"]], [[40, "Your Total Fixed Income"]], baseHeader,
    [[40, "Fixed Income"], [739, "132.00"]],
    [[40, "USD"], [151, "100"], [168, "Synthetic Bond"], [431, "-"], [455, "110.00"],
      [555, "100.00%"], [603, "100.00"], [680, "2.00"], [735, "130.00"]],
    [[383, "US0000000003"], [458, "110.00%"], [535, "30-SEP-2026"], [603, "-10.00"]],
  ]);
  const alternatives = positioned(5, [
    [[40, "Portfolio Details"]], [[40, "Your Total Alternatives"]],
    [[40, "Ccy"], [104, "Quantity/Notional"], [168, "Description"], [386, "Security Code"],
      [450, "Cost Value"], [496, "Net Capital Contribution"], [593, "Market Price"],
      [658, "Market Value"], [747, "Value"]],
    [[40, "Total Alternatives"], [739, "91.00"]],
    [[40, "Precious Metals"], [739, "91.00"]],
    [[40, "USD"], [151, "10"], [168, "Synthetic Precious Metals Fund"], [365, "TEST ID(USD)"],
      [447, "37.00"], [574, "-"], [609, "4.00"], [670, "40.00"], [735, "52.00"]],
    [[370, "IE0000000001USD"], [461, "3.70"], [592, "30-SEP-2026"], [670, "3.00"]],
    [[396, "Average (A)"], [684, "8.11"]],
    [[40, "USD"], [151, "2.5"], [168, "Synthetic Physical Gold Fund"], [379, "GOLD SW(C)"],
      [447, "40.00"], [574, "-"], [605, "12.00"], [670, "30.00"], [735, "39.00"]],
    [[374, "CH0000000002(C)"], [457, "16.00"], [592, "30-SEP-2026"], [671, "-10.00"]],
    [[402, "Not Rated"], [681, "-25.00"]],
  ]);
  const activity = pages.pop()!;
  const rows = activity.lines.map(row => row.items.map(item => [item.x, item.text] as [number, string]));
  rows.splice(rows.findIndex(row => row.some(([, text]) => text === "Equity Transactions:")), 0,
    [[40, "18-SEP-2026"], [112, "01-OCT-2026"], [178, "700000004"], [222, "Buy"],
      [336, "Synthetic Pending Note"], [627, "500.00"], [781, "-395.00"]]);
  rows.splice(rows.length - 1, 0,
    [[40, "Pending settlement transactions:"]],
    [[40, "18-SEP-2026"], [145, "01-OCT-2026"], [247, "XS0000000004"],
      [349, "Synthetic Pending Note"], [692, "500"], [788, "USD"]],
    [[40, "700000004"], [145, "Buy"], [772, "500.00"]]);
  return [...pages, bond, alternatives, positioned(6, rows)];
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