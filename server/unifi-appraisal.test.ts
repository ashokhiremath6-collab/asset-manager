import { test } from "node:test";
import assert from "node:assert/strict";
import { extractUnifiAppraisal, readUnifiAppraisalForReview } from "./unifi-appraisal";
import { classifyPmsStatement, validatePmsValuation, issuePmsStatementReceipt, verifyPmsStatementReceipt } from "./pms-statement-semantics";

const header = "Security                                Quantity   Unit Cost             Cost      Price     Market Value Gain / Loss (+/-)     % G/L % Assets";
const appraisal = `PORTFOLIO APPRAISAL
Account : TEST BLN
BLENDED- RANGOLI
As of 30/09/2023
${header}
                                                                                           Accrued Income
Equity
TEST STOCK  10 100.00 1,000.00 120.00 1,200.00 200 20.00% 50.00%
${" ".repeat(97)}3,000.00
              1,000.00 4,200.00 200 20.00% 84.00%
Cash and Equivalent
Cash  1,000 1.00 1,000.00 1.00 1,000.00 0 0.00% 20.00%
Cash Rec/Payable  (200) 1.00 -200.00 1.00 -200.00 0 0.00% -4.00%
              800.00 800.00 0 0.00% 16.00%
              1,800.00 5,000.00 200 11.11% 100.00%
\f`;

test("UNIFI accrual reconciles the complete account without inventing capital or cash receipts", () => {
  const parsed = extractUnifiAppraisal(appraisal, 1);
  assert.equal(parsed.asOfDate, "2023-09-30");
  assert.match(parsed.fundName, /UNIFI/);
  assert.equal(parsed.currentValue, 5000);
  assert.equal(parsed.unrealizedGain, 200);
  assert.deepEqual(parsed.capitalFlows, []);
  assert.equal(parsed.irrPct, null);
  const evidence = classifyPmsStatement(parsed);
  assert.equal(evidence.initialInvestment, null);
  assert.match(validatePmsValuation(evidence, 5000)!, /does not equal/);
  evidence.unifiAppraisal = parsed.unifiAppraisal;
  assert.equal(validatePmsValuation(evidence, 5000), null);
  assert.match(validatePmsValuation(evidence, 8000)!, /does not equal/);
  const bytes = Buffer.from("synthetic unifi statement");
  const token = issuePmsStatementReceipt(evidence, bytes, "test-tenant", "test-actor");
  assert.deepEqual(verifyPmsStatementReceipt(token, bytes, "test-tenant", "test-actor").unifiAppraisal,
    { accruedIncome: 3000, pagesReviewed: [1] });
});

test("UNIFI readable numerical discrepancies are retained for explicit review, not parser failures", () => {
  for (const differing of [
    appraisal.replace(`${" ".repeat(97)}3,000.00`, ""),
    appraisal.replace("1,200.00", "1,300.00"),
    appraisal.replace("5,000.00", "5,001.00"),
    appraisal.replace("84.00%", "83.00%"),
  ]) {
    const parsed = extractUnifiAppraisal(differing, 1);
    assert.ok(parsed.reportWarnings.length);
    assert.deepEqual(parsed.capitalFlows, []);
    assert.equal(parsed.initialInvestment, null);
  }
});

test("UNIFI missing essential rows or incomplete pages still fail closed", () => {
  for (const invalid of [
    appraisal.replace("Cash Rec/Payable  (200) 1.00 -200.00 1.00 -200.00 0 0.00% -4.00%", ""),
    appraisal.replace("BLENDED- RANGOLI", "OTHER MANAGER"),
  ]) assert.throws(() => extractUnifiAppraisal(invalid, 1), /layout could not be fully checked/);
  assert.throws(() => extractUnifiAppraisal(appraisal, 2), /layout could not be fully checked/);
});

test("readable UNIFI closing totals survive unsupported detail layouts for signed user review", () => {
  const unfamiliar = appraisal
    .replace("As of 30/09/2023", "As of 31/12/2023")
    .replace("Cash Rec/Payable  (200) 1.00 -200.00 1.00 -200.00 0 0.00% -4.00%", "");
  const parsed = readUnifiAppraisalForReview(unfamiliar, 1);
  assert.equal(parsed.asOfDate, "2023-12-31");
  assert.equal(parsed.currentValue, 5000);
  assert.equal(parsed.holdingsCost, 1800);
  assert.equal(parsed.unrealizedGain, 200);
  assert.equal(parsed.unifiAppraisal, undefined, "Never invent accrued income to balance the total");
  assert.equal(parsed.initialInvestment, null);
  assert.equal(parsed.irrPct, null);
  assert.deepEqual(parsed.capitalFlows, []);
  assert.ok(parsed.reportWarnings.length);
  const evidence = classifyPmsStatement(parsed);
  evidence.reportWarnings = parsed.reportWarnings;
  const bytes = Buffer.from("synthetic December UNIFI report");
  const receipt = issuePmsStatementReceipt(evidence, bytes, "tenant", "editor");
  assert.deepEqual(verifyPmsStatementReceipt(receipt, bytes, "tenant", "editor").reportWarnings, parsed.reportWarnings);
  for (const unsupported of [
    unfamiliar.replace("As of 31/12/2023", "As of 31/02/2023"),
    unfamiliar.replace("1,800.00 5,000.00 200 11.11% 100.00%", ""),
    unfamiliar.replace("BLENDED- RANGOLI", "OTHER MANAGER"),
  ]) assert.equal(readUnifiAppraisalForReview(unsupported, 1), null);
});
