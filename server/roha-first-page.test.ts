import { test } from "node:test";
import assert from "node:assert/strict";
import { extractRohaFirstPage, scopeRohaSummary } from "./roha-first-page";
import { parsePmsStatement } from "./screenshot-parser";
import { openai } from "./replit_integrations/image/client";

const summary = `PERFORMANCE APPRAISAL
As Of 30/09/2026
Roha Emerging Champions Portfolio
Portfolio Summary
Portfolio Inception Date 27/05/2021
Net Capital In (+) / Out (-) 1,000.00
Unrealized Gain 100.00
Income Received 100.00
Portfolio Value On 30/09/2026 2,200.00
1 Month -1.66 % -5.57 %
3 Months -0.20 % -5.93 %
1 Year 0.90 % -2.33 %
3 Years 9.46 % 9.20 %
5 Years 10.58 % 8.91 %
Since inception date 27/05/2021 15.20 % 11.38 %
Time weighted - Daily valuation method.
Dividend and interest are assumed as reinvested for the rate of return calculation.`;

/** Anonymous synthetic PDF, not a retained personal statement. */
function pdf(firstPage: string, pages = 37) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let i = 0; i < pages; i++) {
    const lines = (i === 0 ? firstPage : "Internal security purchase 01/09/2026 999999").split("\n");
    const escaped = lines.map(line => line.replace(/([\\()])/g, "\\$1"));
    const content = `BT /F1 10 Tf 12 TL 40 780 Td ${escaped.map(line => `(${line}) Tj T*`).join("\n")} ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
  }
  let text = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(text));
    text += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(text);
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  text += offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(text);
}

test("Roha summary keeps net capital, retained income and time-weighted returns separate", () => {
  const result = extractRohaFirstPage(summary);
  assert.equal(result.currentValue, 2200);
  assert.equal(result.asOfDate, "2026-09-30");
  assert.equal(result.initialInvestment, null);
  assert.equal(result.irrPct, null);
  assert.equal(result.rSI, 15.20);
  assert.equal(result.r1m, -1.66);
  assert.equal(result.rohaSummary.netCapital, 1000);
  assert.equal(result.rohaSummary.incomeReceived, 100);
  assert.deepEqual(result.capitalFlows, []);
  assert.equal(extractRohaFirstPage(summary.replace("Roha", "Other")), null);
});

test("only explicitly dated investor payouts become dividend distributions", () => {
  const result = extractRohaFirstPage(summary +
    "\nDividend Paid Out 20/09/2026 50.25\nDividend received 21/09/2026 90.00");
  assert.equal(result.capitalFlows.length, 1);
  assert.equal(result.capitalFlows[0].type, "DISTRIBUTION");
  assert.equal(result.capitalFlows[0].date, "2026-09-20");
  assert.equal(result.capitalFlows[0].amount, 50.25);
});

test("image extraction cannot promote internal trades or portfolio income to client payouts", () => {
  const result = scopeRohaSummary({ isPmsDocument: true, fundName: "Roha Emerging Champions Portfolio",
    irrPct: 15.20, rSI: 15.20, capitalFlows: [
      { type: "INVESTMENT", amount: 500 },
      { type: "DISTRIBUTION", amount: 100 },
      { type: "DISTRIBUTION", amount: 50, investorPayout: true },
    ] });
  assert.equal(result.irrPct, null);
  assert.equal(result.capitalFlows.length, 1);
  assert.equal(result.capitalFlows[0].amount, 50);
});

test("37-page Roha PDF accepts only page one without AI or complete-history review", async () => {
  const result = await parsePmsStatement(pdf(summary), "application/pdf", "synthetic-roha.pdf");
  assert.equal(result.currentValue, 2200);
  assert.equal(result.asOfDate, "2026-09-30");
  assert.equal(result.invested, null);
  assert.equal(result.irrPct, null);
  assert.equal(result.rSI, 15.20);
  assert.deepEqual(result.capitalFlows, []);
  assert.equal(result.capitalEvidence?.cashFlowEvidence?.status, "summary_only");
  assert.deepEqual(result.capitalEvidence?.cashFlowEvidence?.pagesReviewed, [1]);
  assert.equal(result.errors.some(error => /too long|complete cash-flow page review/i.test(error)), false);
});

test("other 37-page PDFs reach document validation instead of a page-count rejection", async () => {
  const original = openai.chat.completions.create;
  let calls = 0;
  (openai.chat.completions as any).create = async () => {
    calls++;
    return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      isPmsDocument: false, documentType: "non_pms_document",
    }) } }] };
  };
  try {
    const result = await parsePmsStatement(pdf(summary.replace("Roha", "Other")), "application/pdf", "other.pdf");
    assert.equal(calls, 1, "A long document reaches the normal reader");
    assert.equal(result.currentValue, null);
    assert.equal(result.errors.some(error => /30 pages|too long/i.test(error)), false);
    assert.ok(result.errors.length > 0, "Removing the limit does not bypass document validation");
  } finally {
    (openai.chat.completions as any).create = original;
  }
});
