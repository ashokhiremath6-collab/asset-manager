import assert from "node:assert/strict";
import { test } from "node:test";
import { isWorkspaceDataQuery, isWorkspaceIndexQuery, isWorkspaceSourceQuery, isWorkspaceWrite } from "../shared/workspace-updates";

test("create, edit, deletion, ledger batches and final import applications signal changes", () => {
  for (const [method, url] of [
    ["POST", "/api/bank-cash"], ["PATCH", "/api/holdings/a"],
    ["DELETE", "/api/debt-funds/a"], ["POST", "/api/contract-notes/import"],
    ["POST", "/api/contract-notes/a/apply-holdings"],
    ["POST", "/api/manual-assets/FIXED_INCOME/a/cash-flows/batch"],
    ["POST", "/api/mutual-funds/bulk-confirm"], ["POST", "/api/pms/statement/import-new"],
    ["POST", "/api/snapshots/confirm-wealth-register"],
  ]) assert.equal(isWorkspaceWrite(method, url), true, `${method} ${url}`);
});

test("reads, signed reviews, authentication and analytical POSTs never create refresh loops", () => {
  for (const [method, url] of [
    ["GET", "/api/dashboard"], ["POST", "/api/login"],
    ["POST", "/api/contract-notes/a/holdings-preview"], ["POST", "/api/contract-notes/reconcile-preview"],
    ["POST", "/api/pms/statement/parse"], ["POST", "/api/mf/compare"],
    ["POST", "/api/portfolio-intelligence"], ["POST", "/api/bridge/compare"],
    ["POST", "/api/mf-decision-engine/top-market"], ["POST", "/api/forecast/TICKER/ai-analysis"],
    ["POST", "/api/snapshots/upload-wealth-register"], ["POST", "/api/snapshots/recheck-wealth-register"],
  ]) assert.equal(isWorkspaceWrite(method, url), false, `${method} ${url}`);
});

test("indices refresh before rows and derived totals; review tokens and authentication stay untouched", () => {
  assert.equal(isWorkspaceIndexQuery(["portfolio-snapshots", "portfolio"]), true);
  assert.equal(isWorkspaceIndexQuery(["holdings", "snapshot"]), false);
  assert.equal(isWorkspaceSourceQuery(["holdings", "snapshot"]), true);
  assert.equal(isWorkspaceSourceQuery(["dashboard", "entity"]), false);
  for (const key of [["contract-note-holdings-review", "note"], ["/api/user"], ["holding-history-preview"]]) {
    assert.equal(isWorkspaceDataQuery(key), false);
  }
  for (const key of [["dashboard"], ["/api/family-groups/summary"], ["direct-equity-complete-history"], ["gains-summary"]]) {
    assert.equal(isWorkspaceDataQuery(key), true);
  }
});