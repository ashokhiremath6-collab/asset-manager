import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { openai } from "./replit_integrations/image/client";
import { parsePmsStatement } from "./screenshot-parser";
import { pmsStatementReviewIssues } from "./pms-statement-semantics";

test("Alternative and PMS modes retain readable evidence without silently accepting the document type", async () => {
  const requests: any[] = [];
  let includeEvidence = true;
  const stub = mock.method(openai.chat.completions, "create", async (...args: any[]) => {
    requests.push(args);
    return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify(includeEvidence ? {
      isPmsDocument: false, fundName: "Emerging India Credit Opportunities Fund I",
      asOfDate: "2026-09-30", currentValue: 18015078.26, holdingsCost: 15484847.73,
      holdingsCostLabel: "Closing capital balance",
    } : { isPmsDocument: false }) } }] };
  });
  try {
    const result = await parsePmsStatement(Buffer.from("synthetic image"), "image/png", "statement.png",
      "Investec Emerging India Credit Opportunities Fund I Class A1", "ALTERNATIVES");
    assert.equal(result.currentValue, 18015078.26);
    assert.equal(result.asOfDate, "2026-09-30");
    assert.equal(result.invested, null);
    assert.deepEqual(result.capitalFlows, []);
    assert.equal(requests.length, 1, "Valuation reading must not launch PMS history calls");
    assert.match(requests[0][0].messages[0].content[0].text, /not a PMS import/);
    assert.equal(requests[0][1].maxRetries, 0);
    const pms = await parsePmsStatement(Buffer.from("synthetic image"), "image/png", "statement.png");
    assert.equal(pms.documentType, "pms_review_required");
    assert.equal(pms.currentValue, 18015078.26);
    assert.deepEqual(pms.capitalFlows, []);
    includeEvidence = false;
    const unreadable = await parsePmsStatement(Buffer.from("synthetic image"), "image/png", "statement.png");
    assert.equal(unreadable.documentType, "non_pms");
    assert.equal(unreadable.currentValue, null);
  } finally { stub.mock.restore(); }
});

test("uncertain PMS type with independently readable account figures requires signed user review, not a blank form", async () => {
  const stub = mock.method(openai.chat.completions, "create", async () => ({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      isPmsDocument: false, fundName: "Example Investment Mandate", statementKind: "account_performance",
      asOfDate: "2026-10-31", currentValue: 1200000, currentValueLabel: "Portfolio market value",
      initialInvestment: 1000000, initialInvestmentLabel: "Initial capital",
      capitalFlows: [{ date: "2025-01-01", amount: 1000000, type: "INVESTMENT" }],
    }) } }],
  }));
  try {
    const result = await parsePmsStatement(Buffer.from("synthetic image"), "image/png", "statement.png");
    assert.equal(result.documentType, "pms_review_required");
    assert.equal(result.currentValue, 1200000);
    assert.equal(result.asOfDate, "2026-10-31");
    assert.equal(result.invested, null);
    assert.equal(result.capitalEvidence?.initialInvestment, null);
    assert.deepEqual(result.capitalFlows, []);
    assert.ok(pmsStatementReviewIssues(result.capitalEvidence!, result.currentValue!)
      .some(issue => /document type could not be confirmed/.test(issue.message)));
  } finally { stub.mock.restore(); }
});
