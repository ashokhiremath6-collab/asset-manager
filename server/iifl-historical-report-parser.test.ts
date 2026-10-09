import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parseIiflHistoricalReport } from "./iifl-historical-report-parser";

const samplePath = process.env.IIFL_HISTORICAL_REPORT_SAMPLE;

const PAGE_WIDTH = 1400;
const PAGE_HEIGHT = 850;

function pdfEscape(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function makePdf(pageLines: Array<Array<{ text: string; x: number; y: number }>>): Buffer {
  const objects: string[] = [];
  const pageRefs: number[] = [];
  const pageTreeId = 2;
  const fontId = 3;
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[pageTreeId] = "";
  objects[fontId] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

  for (let index = 0; index < pageLines.length; index++) {
    const pageId = 4 + index * 2;
    const contentId = pageId + 1;
    pageRefs.push(pageId);
    const commands = pageLines[index].map(({ text, x, y }) =>
      `BT /F1 8 Tf 1 0 0 1 ${x} ${PAGE_HEIGHT - y} Tm (${pdfEscape(text)}) Tj ET`).join("\n");
    const contentLength = Buffer.byteLength(commands, "ascii");
    objects[pageId] =
      `<< /Type /Page /Parent ${pageTreeId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] =
      `<< /Length ${contentLength} >>\nstream\n${commands}\nendstream`;
  }
  objects[pageTreeId] = `<< /Type /Pages /Kids [${pageRefs.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageRefs.length} >>`;

  const chunks = [Buffer.from("%PDF-1.4\n", "ascii")];
  const offsets = [0];
  let length = chunks[0].length;
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = length;
    const object = Buffer.from(`${id} 0 obj\n${objects[id]}\nendobj\n`, "ascii");
    chunks.push(object);
    length += object.length;
  }
  const xrefOffset = length;
  const xref = [
    `xref\n0 ${objects.length}\n`,
    "0000000000 65535 f \n",
    ...offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  ].join("");
  chunks.push(Buffer.from(xref, "ascii"));
  return Buffer.concat(chunks);
}

function syntheticReport(options: {
  reportDate?: string;
  holdingsDate?: string;
  holdingMarketValue?: string;
  subtotalMarketValue?: string;
  transactionAmount?: string | null;
  cashFlowAmount?: string | null;
  shiftedLedgerColumns?: number;
  wrappedSubtotalDigit?: string;
  cashFlowHeadingOnPreviousPage?: boolean;
  unexpectedCashFlowBody?: boolean;
  cashFlowHeaders?: boolean;
  cashFlowNoticeBeforePageBreak?: boolean;
  cashFlowTotalContinuation?: boolean;
} = {}): Buffer {
  const reportDate = options.reportDate ?? "31 Mar 2026";
  const holdingsDate = options.holdingsDate ?? reportDate;
  const shift = options.shiftedLedgerColumns ?? 0;
  const pages = Array.from({ length: options.cashFlowTotalContinuation ? 9 : 8 }, () => [] as Array<{ text: string; x: number; y: number }>);
  const put = (page: number, text: string, x: number, y: number) => pages[page - 1].push({ text, x, y });

  put(1, "Report As On Date", 341, 139);
  put(1, reportDate, 367, 160);

  const putHoldingHeader = (page: number, continued = false) => {
    if (!continued) {
      put(page, `Detailed Holding Statement as on ${holdingsDate}`, 82, 157);
      put(page, "MANAGED ACCOUNTS EQUITY", 847, 235);
    }
    put(page, "Instrument Name", 35, 299);
    put(page, "Portfolio Manager", 215, 299);
    put(page, "Quantity", 341, 299);
    put(page, "Holding Cost *", 406, 299);
    put(page, "Net Asset", 519, 285);
    put(page, "Value * Holding %", 532, 299);
    put(page, "Gain/Loss :", 661, 268);
    put(page, "Unrealized *", 657, 282);
    put(page, "Distributed", 737, 285);
  };
  const putHolding = (
    page: number,
    y: number,
    name: string,
    quantity: string,
    holdingCost: string,
    marketValue: string,
  ) => {
    put(page, name, 35, y);
    put(page, "Portfolio Manager Ltd", 215, y);
    put(page, quantity, 315, y);
    put(page, holdingCost, 402, y);
    put(page, marketValue, 492, y);
    put(page, "50.00 %", 581, y);
  };

  putHoldingHeader(6);
  putHolding(
    6,
    323,
    "Fund Alpha [ALPHA1]",
    "10",
    "100.00",
    options.holdingMarketValue ?? "150.00",
  );
  putHoldingHeader(7, true);
  putHolding(7, 323, "Fund Beta [BETA2]", "20", "200.00", "300.00");
  put(7, "Total", 30, 445);
  put(7, "30", 317, 445);
  put(7, "300.00", 402, 445);
  put(7, options.subtotalMarketValue ?? "450.00", 492, 445);
  if (options.wrappedSubtotalDigit) {
    put(7, options.wrappedSubtotalDigit, 552, 463);
  }
  if (options.cashFlowHeadingOnPreviousPage) {
    put(7, "Cash Flow Statement From 01 Apr 25 to 31 Mar 26", 80, 760);
    if (options.cashFlowNoticeBeforePageBreak) {
      put(7, "No data available to generate Cash Flow Report", 80, 775);
    }
    put(7, "PORTFOLIO ANALYSIS REPORT - CLIENT", 30, 809);
    put(7, "Relationship Manager : Example adviser", 640, 813);
    put(7, "7 of 8", 1088, 813);
    if (options.unexpectedCashFlowBody) {
      put(7, "10-Apr-25", 35, 782);
      put(7, "10.00", 820, 782);
    }
  }

  const putTransactionTable = (page: number) => {
    put(page, "Scrip/Portfolio Name", 35 + shift, 222);
    put(page, "Folio", 452 + shift, 215);
    put(page, "Number", 438 + shift, 229);
    put(page, "Transaction", 504 + shift, 215);
    put(page, "Date", 540 + shift, 229);
    put(page, "Transaction", 568 + shift, 215);
    put(page, "Type", 568 + shift, 229);
    put(page, "Quantity", 714 + shift, 222);
    put(page, "Accrued", 911 + shift, 215);
    put(page, "Interest*", 909 + shift, 229);
    put(page, "Transaction", 1005 + shift, 215);
    put(page, "Value*", 1031 + shift, 229);
    put(page, "STT", 1102 + shift, 222);
  };
  put(8, "Transaction Statement Report From 01 Apr 25 to 31 Mar 26", 80, 167);
  putTransactionTable(8);
  put(8, ">", 35 + shift, 257);
  put(8, "Fund Alpha [ALPHA1]", 48 + shift, 251);
  put(8, "10-Apr-25", 501 + shift, 277);
  put(8, "Sell", 568 + shift, 277);
  if (options.transactionAmount !== null) {
    put(8, options.transactionAmount ?? "-10.00", 1002 + shift, 277);
  }

  put(8, "Cash Flow Statement From 01 Apr 25 to 31 Mar 26", 80, 344);
  if (options.cashFlowAmount === null) {
    put(8, "No data available to generate Cash Flow Report", 80, 375);
  }
  if (options.cashFlowHeaders !== false) {
    put(8, "Date", 35, 409);
    put(8, "Ledger Name", 111, 409);
    put(8, "Portfolio Name", 241, 409);
    put(8, "Narration", 441, 409);
    put(8, "Inflow*", 820, 409);
    put(8, "Outflow*", 949, 409);
    put(8, "Cumulative", 1068, 395);
    put(8, "Amount*", 1080, 409);
  }
  if (options.cashFlowAmount !== null) {
    put(8, "10-Apr-25", 35, 438);
    put(8, "Corpus Cash", 111, 438);
    put(8, "Account Alpha", 241, 438);
    put(8, options.cashFlowAmount ?? "-10.00", 931 + shift, 438);
    put(8, "-10.00", 1068 + shift, 438);
  }
  const totalY = options.cashFlowHeaders === false ? 300 : 700;
  put(8, "Total Portfolio Value", 868, totalY);
  put(8, "450.00", 913, totalY + 25);
  if (options.cashFlowTotalContinuation) {
    put(9, "Cash Flow Statement From 01 Apr 25 to 31 Mar 26", 80, 150);
    put(9, "Total", 80, 200);
    put(9, "0.00", 820, 200);
    put(9, "-10.00", 949, 200);
    put(9, "Corporate Action Statement From 01 Apr 25 to 31 Mar 26", 80, 260);
  } else {
    put(8, "Corporate Action Statement From 01 Apr 25 to 31 Mar 26", 80, 760);
  }

  return makePdf(pages);
}

test("annual holdings retain a subtotal's wrapped final digit beside a combined percentage heading", async () => {
  const report = await parseIiflHistoricalReport(syntheticReport({
    holdingMarketValue: "150.18",
    subtotalMarketValue: "450.1",
    wrappedSubtotalDigit: "8",
  }));
  assert.equal(report.holdings.length, 2);
  assert.equal(report.holdings.reduce((sum, holding) => sum + holding.marketValue, 0), 450.18);
});

test("annual wrapped subtotals still reject a genuine holdings mismatch", async () => {
  await assert.rejects(parseIiflHistoricalReport(syntheticReport({
    subtotalMarketValue: "450.1",
    wrappedSubtotalDigit: "8",
  })), /individual holding market values do not reconcile/);
});

test("annual cash-flow title can precede its table on the previous page without inventing empty coverage", async () => {
  const report = await parseIiflHistoricalReport(syntheticReport({
    cashFlowHeadingOnPreviousPage: true,
  }));
  assert.equal(report.transactions.length, 1);
  assert.equal(report.cashFlows.length, 1);
  assert.equal(report.cashFlows[0].amount, -10);
  assert.equal(report.cashFlowCoverage, "rows_present");
});

test("annual cash-flow continuation rejects financial rows without a readable table header", async () => {
  await assert.rejects(parseIiflHistoricalReport(syntheticReport({
    cashFlowHeadingOnPreviousPage: true,
    unexpectedCashFlowBody: true,
  })), /cash-flow table headings could not be located/);
});

test("an explicitly empty cash-flow section does not require absent table headers", async () => {
  const report = await parseIiflHistoricalReport(syntheticReport({
    cashFlowAmount: null, cashFlowHeaders: false,
  }));
  assert.deepEqual(report.cashFlows, []);
  assert.equal(report.cashFlowCoverage, "printed_no_data");
  assert.equal(report.holdings.length, 2);
});

test("a no-data notice before a page break never hides later dated cash flows", async () => {
  const report = await parseIiflHistoricalReport(syntheticReport({
    cashFlowHeadingOnPreviousPage: true, cashFlowNoticeBeforePageBreak: true,
  }));
  assert.equal(report.cashFlowCoverage, "rows_present");
  assert.equal(report.cashFlows.length, 1);
  assert.equal(report.cashFlows[0].amount, -10);
});

test("a repeated cash-flow title preserves the table layout on a totals-only continuation", async () => {
  const report = await parseIiflHistoricalReport(syntheticReport({
    cashFlowTotalContinuation: true,
  }));
  assert.equal(report.cashFlows.length, 1);
  assert.equal(report.cashFlowCoverage, "rows_present");
  assert.equal(report.cashFlows[0].amount, -10);
});

test("a no-data notice never excuses dated cash rows with missing headers", async () => {
  await assert.rejects(parseIiflHistoricalReport(syntheticReport({
    cashFlowHeadingOnPreviousPage: true, cashFlowNoticeBeforePageBreak: true,
    unexpectedCashFlowBody: true,
  })), /cash-flow table headings could not be located/);
  await assert.rejects(parseIiflHistoricalReport(syntheticReport({
    cashFlowHeaders: false,
  })), /cash-flow table headings could not be located/);
});

function monthlySyntheticReport(
  kind: "trust" | "personal",
  options: {
    includeBrokerLabel?: boolean;
    bankLabel?: string;
    wrapUnlistedCost?: boolean;
    unlistedHoldingCost?: string;
    unlistedMarketValue?: string;
    unlistedSubtotalCost?: string;
    unlistedSubtotalMarketValue?: string;
    unlistedSubtotalQuantity?: string;
    directEquityFirst?: boolean;
    providedCashFlow?: boolean;
    providedCashFlowRow?: boolean;
    bankOnlyCash?: boolean;
    bankAmount?: string;
    cashSubtotal?: string;
    bankOnlyBalance?: number;
    additionalBankLabel?: string;
  } = {},
): Buffer {
  const pages = Array.from({ length: 8 }, () => [] as Array<{ text: string; x: number; y: number }>);
  const put = (page: number, text: string, x: number, y: number) => pages[page - 1].push({ text, x, y });
  put(1, "Report As On Date", 341, 139);
  put(1, "30 Jun 2026", 367, 160);
  put(5, "Cash and Cash Equivalents", 44, 746);
  const bankOnlyBalance = options.bankOnlyBalance ?? 2_250_169;
  put(5, options.bankOnlyCash ? bankOnlyBalance.toFixed(2) : kind === "trust" ? "-6,195.00" : "2,245,449.00", 280, 746);

  put(6, "Detailed Holding Statement as on 30 Jun 2026", 82, 157);
  put(6, "MANAGED ACCOUNTS EQUITY", 847, 235);
  const putManagedHeader = (page: number, headerY = 299) => {
    put(page, "Instrument Name", 35, headerY);
    put(page, "Portfolio Manager", 215, headerY);
    put(page, "Quantity", 341, headerY);
    put(page, "Holding Cost *", 406, headerY);
    put(page, "Net Asset", 519, headerY - 14);
    put(page, "Value * Holding %", 532, headerY);
    put(page, "Price As on", 1068, headerY - 27);
  };
  putManagedHeader(6);
  const putManagedRow = (
    page: number,
    y: number,
    name: string,
    quantity: string,
    cost: string,
    marketValue: string,
    priceDate: string,
  ) => {
    put(page, name, 35, y);
    put(page, "Manager Ltd", 215, y);
    put(page, quantity, 315, y);
    put(page, cost, 402, y);
    put(page, marketValue, 492, y);
    put(page, "100.00 %", 581, y);
    put(page, priceDate, 1070, y);
  };

  if (kind === "trust") {
    putManagedRow(6, 323, "Managed Equity Position", "100", "1,000.00", "120,150,287.07", "29-Jun-26");
    put(6, "Total", 30, 393);
    put(6, "100", 317, 393);
    put(6, "1,000.00", 402, 393);
    put(6, "120,150,287.07", 492, 393);

    put(6, "UNLISTED EQUITY", 957, 490);
    put(6, "Instrument Name", 35, 557);
    put(6, "Quantity", 259, 557);
    put(6, "Avg. Cost Unit", 335, 557);
    put(6, "Cost*", 383, 538);
    put(6, "Market Value*", 450, 538);
    put(6, "PriceUnit", 470, 557);
    put(6, "Holding %", 542, 557);
    put(6, "Price As On", 1065, 529);
    put(6, "NATIONAL STOCK EXCHANGE OF", 35, 612);
    put(6, "INDIA LIMITED", 35, 628);
    put(6, "39,000.00", 247, 612);
    const unlistedHoldingCost = options.unlistedHoldingCost ?? "24,180,000.00";
    if (options.wrapUnlistedCost) {
      put(6, unlistedHoldingCost.slice(0, -7), 335, 612);
      put(6, unlistedHoldingCost.slice(-7), 335, 628);
    } else {
      put(6, unlistedHoldingCost, 335, 612);
    }
    put(6, options.unlistedMarketValue ?? "81,900,000.00", 444, 612);
    put(6, "2,100.00", 474, 628);
    put(6, "30-Jun-26", 1068, 612);
    put(6, "Total", 35, 655);
    if (options.unlistedSubtotalQuantity) put(6, options.unlistedSubtotalQuantity, 247, 655);
    put(6, options.unlistedSubtotalCost ?? "24,180,000.00", 321, 655);
    put(6, options.unlistedSubtotalMarketValue ?? "81,900,000.00", 431, 655);

    put(7, "Detailed Holding Statement as on 30 Jun 2026", 82, 157);
    put(7, "MANAGED ACCOUNTS DEBT", 867, 206);
    putManagedHeader(7, 249);
    putManagedRow(7, 296, "Commercial Yield Position", "100", "4,000,000.00", "5,705,725.45", "29-Jun-26");
    put(7, "Total", 30, 350);
    put(7, "100", 317, 350);
    put(7, "4,000,000.00", 402, 350);
    put(7, "5,705,725.45", 492, 350);
  } else {
    putManagedRow(6, 323, "Equity Position Alpha", "10", "12,000,000.00", "50,202,523.96", "25-Jun-26");
    putManagedRow(6, 374, "Equity Position Beta", "20", "49,000,000.00", "67,548,447.87", "25-Jun-26");
    put(6, "Total", 30, 445);
    put(6, "30", 317, 445);
    put(6, "61,000,000.00", 402, 445);
    put(6, "117,750,971.83", 492, 445);
  }

  const cashPage = 7;
  const brokerY = kind === "trust" ? 500 : 290;
  const bankY = kind === "trust" ? 530 : 321;
  const totalY = kind === "trust" ? 560 : 349;
  if (options.bankOnlyCash) put(cashPage, "CASH AND CASH EQUIVALENT", 850, 230);
  if (options.bankOnlyCash) {
    put(cashPage, "Particulars", 30, 260);
    put(cashPage, "Amount *", 1040, 260);
  } else {
    if (options.includeBrokerLabel !== false) put(cashPage, "360 ONE WEALTH BROKER", 30, brokerY);
    put(cashPage, kind === "trust" ? "-6,195.00" : "-4,720.00", 1040, brokerY);
  }
  if (kind === "personal") {
    put(cashPage, options.bankLabel ?? "00000000000000", 30, bankY);
    put(cashPage, options.bankAmount ?? (options.bankOnlyCash ? bankOnlyBalance.toFixed(2) : "2,250,169.00"), 1040, bankY);
    if (options.additionalBankLabel) {
      put(cashPage, options.additionalBankLabel, 30, bankY + 14);
      put(cashPage, "0.00", 1040, bankY + 14);
    }
  }
  put(cashPage, "Total", 30, totalY);
  put(cashPage, options.cashSubtotal ?? (options.bankOnlyCash ? bankOnlyBalance.toFixed(2) : kind === "trust" ? "-6,195.00" : "2,245,449.00"), 1040, totalY);

  put(8, "Transaction Statement Report From 01 Jun 26 to 30 Jun 26", 80, 167);
  put(8, "No data available to generate Transaction Statement", 80, 200);
  put(8, "Total Portfolio Value", 868, 200);
  put(8, options.bankOnlyCash ? (117_750_971.83 + bankOnlyBalance).toFixed(2) : kind === "trust" ? "207,749,817.52" : "119,996,420.83", 913, 225);
  put(8, "Corporate Action Statement From 01 Jun 26 to 30 Jun 26", 80, 760);
  if (options.directEquityFirst) {
    for (const item of pages[5]) {
      if (item.y >= 490 && item.y <= 655) {
        item.y -= 300;
        if (item.text === "UNLISTED EQUITY") item.text = "DIRECT EQUITY";
        if (item.text === "Quantity") {
          item.text = "Gross Qty";
          item.y -= 29;
        }
      } else if (item.y >= 235 && item.y <= 393) {
        item.y += 250;
      }
    }
  }
  if (options.providedCashFlow) {
    put(8, "Cash Flow Statement From 01 Jun 26 to 30 Jun 26", 80, 470);
    for (const [text, x] of [
      ["Date", 35], ["Ledger Name", 111], ["Portfolio Name", 241],
      ["Narration", 441], ["Inflow*", 820], ["Outflow*", 949], ["Cumulative", 1068],
    ] as Array<[string, number]>) put(8, text, x, 520);
    put(8, "No data available to generate Cash Flow Report", 35, 560);
    if (options.providedCashFlowRow) {
      put(8, "19-Jun-26", 35, 590);
      put(8, "Corpus Cash", 111, 590);
      put(8, "Reviewed Portfolio", 241, 590);
      put(8, "-10.00", 949, 590);
      put(8, "-10.00", 1068, 590);
    }
  }
  return makePdf(pages);
}

test("reads dated 360 ONE holdings and signed history without deriving flows", { skip: !samplePath }, async () => {
  const report = await parseIiflHistoricalReport(await readFile(samplePath!) as Buffer);

  assert.equal(report.reportDate, "2026-03-31");
  assert.equal(report.periodFrom, "2025-04-01");
  assert.equal(report.periodTo, "2026-03-31");
  assert.equal(report.portfolioTotal, 117_537_450.85);

  assert.equal(report.holdings.length, 2);
  assert.deepEqual(report.holdings.map((holding) => holding.identifier), ["DISTAIF786", "DISTAIF886"]);
  assert.deepEqual(report.holdings.map((holding) => holding.quantity), [1_649_505.139, 4_541_672.966]);
  assert.deepEqual(report.holdings.map((holding) => holding.holdingCost), [12_821_052, 49_398_395.01]);
  assert.deepEqual(report.holdings.map((holding) => holding.marketValue), [50_202_523.96, 67_328_030.89]);
  assert.ok(report.holdings.every((holding) => holding.category.startsWith("MANAGED ACCOUNTS EQUITY")));
  assert.ok(report.holdings.every((holding) => !/^total$/i.test(holding.name)));

  assert.equal(report.transactions.length, 4);
  assert.deepEqual(report.transactions.map((transaction) => transaction.date), [
    "2025-04-01", "2025-04-17", "2025-04-01", "2025-04-24",
  ]);
  assert.deepEqual(report.transactions.map((transaction) => transaction.type), [
    "Opening Balance", "Sell", "Opening Balance", "Sell",
  ]);
  assert.deepEqual(report.transactions.map((transaction) => transaction.amount), [
    12_871_409, -50_357, 49_647_279.01, -248_884,
  ]);
  assert.deepEqual(report.transactions.map((transaction) => transaction.holdingName), [
    report.holdings[0].name,
    report.holdings[0].name,
    report.holdings[1].name,
    report.holdings[1].name,
  ]);
  assert.equal(report.cashFlows.length, 5);
  assert.equal(report.cashFlowCoverage, "rows_present");
  assert.deepEqual(report.cashFlows.map((flow) => flow.date), [
    "2025-04-17", "2025-04-24", "2025-05-29", "2026-03-31", "2026-03-31",
  ]);
  assert.deepEqual(report.cashFlows.map((flow) => flow.amount), [
    -50_357, -248_884, -1_180, -623_531, -91_912,
  ]);
  assert.ok(report.cashFlows.every((flow) => flow.ledgerName === "Corpus Cash"));
  assert.ok(report.cashFlows.every((flow) => flow.narration === null));
  assert.ok(report.warnings.some((warning) => warning.includes("not treated as external cash flows")));
  assert.ok(report.warnings.some((warning) => warning.includes("does not infer TDS")));
  assert.ok(report.warnings.some((warning) => warning.includes("XIRR")));
});

test("reads multi-page holdings and shifted statement columns; reconciles the detailed subtotal", async () => {
  const report = await parseIiflHistoricalReport(syntheticReport({ shiftedLedgerColumns: 80 }));
  assert.deepEqual(report.holdings.map((holding) => holding.name), ["Fund Alpha", "Fund Beta"]);
  assert.deepEqual(report.holdings.map((holding) => holding.marketValue), [150, 300]);
  assert.equal(report.transactions.length, 1);
  assert.equal(report.cashFlows.length, 1);
  assert.equal(report.cashFlowCoverage, "rows_present");
});

test("retains a printed cash-flow no-data notice as distinct from an absent section", async () => {
  const report = await parseIiflHistoricalReport(syntheticReport({ cashFlowAmount: null }));
  assert.equal(report.cashFlowCoverage, "printed_no_data");
  assert.deepEqual(report.cashFlows, []);
});

test("reads the narrowly supported June monthly trust layout without inferring transactions or cash flows", async () => {
  const report = await parseIiflHistoricalReport(monthlySyntheticReport("trust", { wrapUnlistedCost: true }));
  assert.equal(report.reportDate, "2026-06-30");
  assert.equal(report.periodFrom, "2026-06-01");
  assert.equal(report.periodTo, "2026-06-30");
  assert.equal(report.portfolioTotal, 207_749_817.52);
  assert.deepEqual(report.holdings.map((holding) => holding.category), [
    "MANAGED ACCOUNTS EQUITY",
    "UNLISTED EQUITY",
    "MANAGED ACCOUNTS DEBT",
    "BROKER CASH",
  ]);
  assert.deepEqual(report.holdings.map((holding) => holding.marketValue), [
    120_150_287.07,
    81_900_000,
    5_705_725.45,
    -6_195,
  ]);
  assert.match(report.holdings[1].name, /National Stock Exchange/i);
  assert.deepEqual(report.holdings.map((holding) => holding.priceDate), [
    "2026-06-29",
    "2026-06-30",
    "2026-06-29",
    null,
  ]);
  assert.equal(report.transactions.length, 0);
  assert.equal(report.cashFlows.length, 0);
  assert.equal(report.cashFlowCoverage, "not_provided");
  assert.ok(report.warnings.some((warning) => /does not establish zero flows or complete cash-flow coverage/.test(warning)));
});

test("monthly direct equity precedes managed equity on the same page and retains printed cash-flow coverage", async () => {
  const report = await parseIiflHistoricalReport(monthlySyntheticReport("trust", {
    directEquityFirst: true,
    providedCashFlow: true,
  }));
  assert.deepEqual(report.holdings.map((holding) => holding.category), [
    "MANAGED ACCOUNTS EQUITY", "DIRECT EQUITY", "MANAGED ACCOUNTS DEBT", "BROKER CASH",
  ]);
  assert.equal(report.holdings[1].quantity, 39_000);
  assert.equal(report.holdings[1].holdingCost, 24_180_000);
  assert.equal(report.holdings[1].marketValue, 81_900_000);
  assert.ok(Math.abs(report.holdings.reduce((sum, holding) => sum + holding.marketValue, 0) - report.portfolioTotal!) < 0.01);
  assert.equal(report.cashFlowCoverage, "printed_no_data");
  assert.deepEqual(report.cashFlows, []);
  assert.deepEqual(report.transactions, []);
});

test("monthly direct equity still rejects incorrect row cost, value, and subtotal quantity", async () => {
  for (const options of [
    { unlistedHoldingCost: "24,181,000.00" },
    { unlistedMarketValue: "81,901,000.00" },
    { unlistedSubtotalQuantity: "40,000.00" },
  ]) {
    await assert.rejects(parseIiflHistoricalReport(monthlySyntheticReport("trust", {
      directEquityFirst: true, providedCashFlow: true, ...options,
    })), /do not reconcile to the printed subtotal/);
  }
});

test("monthly cash-flow rows take precedence over a template no-data notice", async () => {
  const report = await parseIiflHistoricalReport(monthlySyntheticReport("trust", {
    directEquityFirst: true, providedCashFlow: true, providedCashFlowRow: true,
  }));
  assert.equal(report.cashFlowCoverage, "rows_present");
  assert.equal(report.cashFlows.length, 1);
  assert.equal(report.cashFlows[0].date, "2026-06-19");
  assert.equal(report.cashFlows[0].amount, -10);
});

test("monthly direct equity reconciles to the full portfolio, not only its own subtotal", async () => {
  await assert.rejects(parseIiflHistoricalReport(monthlySyntheticReport("trust", {
    directEquityFirst: true,
    unlistedMarketValue: "81,901,000.00",
    unlistedSubtotalMarketValue: "81,901,000.00",
  })), /do not reconcile to the printed portfolio total/);
});

test("retains personal broker cash and the separate bank row in the monthly portfolio total", async () => {
  const report = await parseIiflHistoricalReport(monthlySyntheticReport("personal"));
  assert.equal(report.portfolioTotal, 119_996_420.83);
  assert.deepEqual(report.holdings.map((holding) => holding.marketValue), [
    50_202_523.96,
    67_548_447.87,
    -4_720,
    2_250_169,
  ]);
  assert.deepEqual(report.holdings.map((holding) => holding.category), [
    "MANAGED ACCOUNTS EQUITY",
    "MANAGED ACCOUNTS EQUITY",
    "BROKER CASH",
    "BANK",
  ]);
  assert.equal(report.holdings[3].identifier, "00000000000000");
  assert.deepEqual(report.holdings.slice(0, 2).map((holding) => holding.priceDate), [
    "2026-06-25",
    "2026-06-25",
  ]);
  assert.equal(report.cashFlowCoverage, "not_provided");
  assert.deepEqual(report.cashFlows, []);
  assert.deepEqual(report.transactions, []);
});

test("retains an explicit bank-only monthly cash section without inventing broker cash", async () => {
  const report = await parseIiflHistoricalReport(monthlySyntheticReport("personal", { bankOnlyCash: true }));
  assert.equal(report.holdings.length, 3);
  assert.equal(report.holdings[2].category, "BANK");
  assert.equal(report.holdings[2].identifier, "00000000000000");
  assert.equal(report.holdings[2].marketValue, 2_250_169);
  assert.ok(!report.holdings.some((holding) => holding.category === "BROKER CASH"));
  assert.ok(Math.abs(report.holdings.reduce((sum, holding) => sum + holding.marketValue, 0) - report.portfolioTotal!) < 0.01);
});

test("rejects unidentified bank-only rows and balances that fail subtotal or summary reconciliation", async () => {
  for (const options of [
    { bankLabel: "Unsettled trades" },
    { bankAmount: "unreadable" },
    { cashSubtotal: "2,250,170.00" },
    { bankAmount: "2,250,170.00", cashSubtotal: "2,250,170.00" },
    { cashSubtotal: "unreadable" },
    { additionalBankLabel: "00000000000000" },
  ]) {
    await assert.rejects(parseIiflHistoricalReport(monthlySyntheticReport("personal", {
      bankOnlyCash: true, ...options,
    })), /bank-only cash|do not reconcile to the printed cash total/);
  }
});

test("bank-only cash retains explicit zero and negative balances, and distinct accounts", async () => {
  for (const balance of [0, -4_720]) {
    const report = await parseIiflHistoricalReport(monthlySyntheticReport("personal", {
      bankOnlyCash: true, bankOnlyBalance: balance, additionalBankLabel: "11111111111111",
    }));
    assert.deepEqual(report.holdings.filter((holding) => holding.category === "BANK").map((holding) => holding.marketValue), [balance, 0]);
    assert.ok(!report.holdings.some((holding) => holding.category === "BROKER CASH"));
    assert.ok(Math.abs(report.holdings.reduce((sum, holding) => sum + holding.marketValue, 0) - report.portfolioTotal!) < 0.01);
  }
});

test("reconciles full wrapped unlisted-equity row spans to printed subtotals", async () => {
  await assert.rejects(
    parseIiflHistoricalReport(monthlySyntheticReport("trust", {
      wrapUnlistedCost: true,
      unlistedHoldingCost: "24,181,000.00",
    })),
    /unlisted-equity holding costs do not reconcile to the printed subtotal/,
  );
  await assert.rejects(
    parseIiflHistoricalReport(monthlySyntheticReport("trust", {
      unlistedMarketValue: "81,901,000.00",
    })),
    /unlisted-equity market values do not reconcile to the printed subtotal/,
  );
  await assert.rejects(
    parseIiflHistoricalReport(monthlySyntheticReport("trust", {
      unlistedSubtotalQuantity: "40,000.00",
    })),
    /unlisted-equity quantities do not reconcile to the printed subtotal/,
  );
});

test("fails closed when monthly cash does not identify broker and bank rows", async () => {
  await assert.rejects(
    parseIiflHistoricalReport(monthlySyntheticReport("trust", { includeBrokerLabel: false })),
    /no separately identifiable broker-cash account row/,
  );
  await assert.rejects(
    parseIiflHistoricalReport(monthlySyntheticReport("personal", { bankLabel: "Unsettled trades" })),
    /no identifiable numeric bank-account label/,
  );
});

test("rejects a detailed-holdings as-on date that differs from the cover date", async () => {
  await assert.rejects(
    parseIiflHistoricalReport(syntheticReport({ holdingsDate: "30 Mar 2026" })),
    /as-on date does not match the cover report date/,
  );
});

test("rejects holdings that do not reconcile to the printed subtotal", async () => {
  await assert.rejects(
    parseIiflHistoricalReport(syntheticReport({ subtotalMarketValue: "451.00" })),
    /do not reconcile to the printed detailed-holdings subtotal/,
  );
});

test("rejects a detected holding row with an unreadable market value", async () => {
  await assert.rejects(
    parseIiflHistoricalReport(syntheticReport({ holdingMarketValue: "unreadable" })),
    /missing a valid quantity, holding cost, or market value/,
  );
});

test("rejects dated transaction and cash-flow rows with unreadable financial fields", async () => {
  await assert.rejects(
    parseIiflHistoricalReport(syntheticReport({ transactionAmount: null })),
    /missing its type or signed transaction value/,
  );
  await assert.rejects(
    parseIiflHistoricalReport(syntheticReport({ transactionAmount: "unreadable" })),
    /missing its type or signed transaction value/,
  );
  await assert.rejects(
    parseIiflHistoricalReport(syntheticReport({ cashFlowAmount: "unreadable" })),
    /unreadable or missing signed inflow\/outflow value/,
  );
});

test("rejects non-PDF input instead of returning partial history", async () => {
  await assert.rejects(
    parseIiflHistoricalReport(Buffer.from("not a PDF")),
    /not a PDF/,
  );
});