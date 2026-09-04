import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync("scripts/applyRlsPolicies.ts", "utf8");

test("installs both identity guards with one tenant lock namespace", () => {
  assert.match(source, /guard_debt_fund_investment_identity/);
  assert.match(source, /guard_mf_holding_investment_identity/);
  assert.equal((source.match(/investment-identity-write:/g) ?? []).length, 2);
  assert.match(source, /INVESTMENT_IDENTITY_CONFLICT/);
});

test("MF guard excludes history and permits same-portfolio snapshot history", () => {
  assert.match(source, /evidence_kind IS DISTINCT FROM 'HISTORY_ONLY'/);
  assert.match(source, /p\.id <> new_portfolio/);
  assert.match(source, /eh\.snapshot_id = NEW\.snapshot_id/);
  assert.match(source, /eh\.id IS DISTINCT FROM NEW\.id/);
});

test("both guards compare normalized ISIN and folio", () => {
  assert.match(source, /upper\(trim\(mf_effective_holding_isin\(eh\.isin, eh\.raw_row_json, eh\.raw_holding_text\)\)\) = upper\(trim\(NEW\.source_isin\)\)/);
  assert.match(source, /upper\(trim\(df\.source_isin\)\) = upper\(trim\(new_effective_isin\)\)/);
  assert.match(source, /upper\(trim\(coalesce\(NEW\.source_folio, ''\)\)\)/);
  assert.match(source, /upper\(trim\(coalesce\(NEW\.account_id, ''\)\)\)/);
});

test("canonical effective MF ISIN preserves legacy extraction priority", () => {
  const start = source.indexOf("CREATE OR REPLACE FUNCTION mf_effective_holding_isin");
  const end = source.indexOf("CREATE OR REPLACE FUNCTION guard_debt_fund_investment_identity");
  const helper = source.slice(start, end);
  const priority = [
    "nullif(trim(top_level_isin), '')",
    "raw_row->>'isin'",
    "raw_row->>'ISIN'",
    "raw_row->>'ISIN / CUSIP / Symbol'",
    "substring(raw_text",
  ];
  let previous = -1;
  for (const expression of priority) {
    const position = helper.indexOf(expression);
    assert.ok(position > previous, `${expression} must follow the prior source`);
    previous = position;
  }
  assert.match(source, /new_effective_isin := mf_effective_holding_isin\(NEW\.isin, NEW\.raw_row_json, NEW\.raw_holding_text\)/);
  assert.doesNotMatch(source, /NEW\.isin IS NULL OR trim\(NEW\.isin\) = ''/);
  assert.equal((source.match(/mf_effective_holding_isin\(eh\.isin, eh\.raw_row_json, eh\.raw_holding_text\)/g) ?? []).length, 3);
  assert.match(source, /UPDATE OF snapshot_id, isin, account_id, raw_row_json, raw_holding_text ON equity_holdings/);
});