import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { openai } from "./replit_integrations/image/client";
import { parsePmsStatement } from "./screenshot-parser";

test("Alternative mode retains non-PMS evidence; the default PMS guard remains unchanged", async () => {
  const requests: any[] = [];
  const stub = mock.method(openai.chat.completions, "create", async (...args: any[]) => {
    requests.push(args);
    return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      isPmsDocument: false, fundName: "Emerging India Credit Opportunities Fund I",
      asOfDate: "2026-09-30", currentValue: 18015078.26, holdingsCost: 15484847.73,
      holdingsCostLabel: "Closing capital balance",
    }) } }] };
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
    assert.equal(pms.documentType, "non_pms");
    assert.equal(pms.currentValue, null);
  } finally { stub.mock.restore(); }
});
