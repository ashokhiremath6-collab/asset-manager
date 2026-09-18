import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const routes = readFileSync("server/routes.ts", "utf8");
const contractPanel = readFileSync("client/src/components/ContractNotePanel.tsx", "utf8");
const transactionsPage = readFileSync("client/src/pages/Transactions.tsx", "utf8");
const portfolioWriteLock = readFileSync("server/portfolio-write-lock.ts", "utf8");
const rlsScript = readFileSync("scripts/applyRlsPolicies.ts", "utf8");

test("contract-note HTTP boundaries reject balance-changing review sessions", () => {
  assert.match(routes, /req\.body\?\.entryMode && req\.body\.entryMode !== "HISTORY_ONLY"/);
  assert.match(routes, /session\.entryMode !== "HISTORY_ONLY"/);
  assert.match(routes, /code: "HISTORY_ONLY_REQUIRED"/);
  assert.doesNotMatch(contractPanel, /Apply to current balance/);
  assert.match(contractPanel, /const entryMode = "HISTORY_ONLY" as const/);
  assert.match(contractPanel, /Record history, then review holdings/);
});

test("historical statements cannot become the current direct-stock snapshot", () => {
  assert.match(routes, /evidenceKind: isHistorical \? "HISTORY_ONLY" : null/);
  assert.match(portfolioWriteLock, /snapshots\.evidenceKind} is distinct from 'HISTORY_ONLY'/);
  assert.match(portfolioWriteLock, /snapshot\.evidenceKind !== "HISTORY_ONLY"/);
  assert.match(routes, /currentStateSnapshots\(allPortfolioSnapshots\)/);
  assert.match(routes, /Historical statement holdings are evidence only and cannot be changed/);
  assert.match(routes, /Historical statement holdings are evidence only and cannot be corrected/);
});

test("reconciliation preview and complete-history reporting remain visible", () => {
  assert.match(routes, /\/api\/contract-notes\/reconcile-preview/);
  assert.match(contractPanel, /Matches manual history/);
  assert.match(transactionsPage, /Complete Direct Stock History/);
  assert.match(transactionsPage, /Year-end quantity bridges/);
  assert.match(routes, /missingAuthoritativeCurrentPortfolioIds: currentPortfolioEvidence/);
  assert.match(routes, /requireAuthoritativeCurrentForPortfolioIds: data\.missingAuthoritativeCurrentPortfolioIds/);
});

test("trade and contract-note evidence tables keep forced RLS", () => {
  assert.match(rlsScript, /ALTER TABLE trade_transactions FORCE ROW LEVEL SECURITY/);
  assert.match(rlsScript, /ALTER TABLE contract_note_imports FORCE ROW LEVEL SECURITY/);
  const recentRoute = routes.match(/app\.get\("\/api\/contract-notes\/recent"[\s\S]*?\n  \}\);/)?.[0] || "";
  assert.match(recentRoute, /withTenantDbContext\(getUserId\(req\), tenantId/);
});