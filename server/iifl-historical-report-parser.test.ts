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
} = {}): Buffer {
  const reportDate = options.reportDate ?? "31 Mar 2026";
  const holdingsDate = options.holdingsDate ?? reportDate;
  const shift = options.shiftedLedgerColumns ?? 0;
  const pages = Array.from({ length: 8 }, () => [] as Array<{ text: string; x: number; y: number }>);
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
  put(8, "Date", 35, 409);
  put(8, "Ledger Name", 111, 409);
  put(8, "Portfolio Name", 241, 409);
  put(8, "Narration", 441, 409);
  put(8, "Inflow*", 820, 409);
  put(8, "Outflow*", 949, 409);
  put(8, "Cumulative", 1068, 395);
  put(8, "Amount*", 1080, 409);
  if (options.cashFlowAmount !== null) {
    put(8, "10-Apr-25", 35, 438);
    put(8, "Corpus Cash", 111, 438);
    put(8, "Account Alpha", 241, 438);
    put(8, options.cashFlowAmount ?? "-10.00", 931 + shift, 438);
    put(8, "-10.00", 1068 + shift, 438);
  }
  put(8, "Total Portfolio Value", 868, 700);
  put(8, "450.00", 913, 725);
  put(8, "Corporate Action Statement From 01 Apr 25 to 31 Mar 26", 80, 760);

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