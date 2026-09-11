import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { calculateAlternativeXirrPct } from "./alternative-xirr";

test("alternative XIRR includes interest, dividends, principal repayments, and remaining value", () => {
  const result = calculateAlternativeXirrPct({
    fallbackInvestment: { date: "2025-01-01", amount: 100 },
    flows: [
      { date: "2025-04-01", amount: 5, type: "INTEREST" },
      { date: "2025-07-01", amount: 3, type: "DIVIDEND" },
      { date: "2025-10-01", amount: 20, type: "PRINCIPAL_REPAYMENT" },
    ],
    currentValue: 85,
    currentValueDate: "2026-01-01",
  });
  assert.equal(result.paymentCount, 3);
  assert.ok(result.xirrPct != null);
  assert.ok(result.xirrPct > 10 && result.xirrPct < 20);
});

test("payments after the latest valuation wait for a newer statement before entering XIRR", () => {
  const before = calculateAlternativeXirrPct({
    fallbackInvestment: { date: "2025-01-01", amount: 100 },
    flows: [],
    currentValue: 110,
    currentValueDate: "2026-01-01",
  });
  const after = calculateAlternativeXirrPct({
    fallbackInvestment: { date: "2025-01-01", amount: 100 },
    flows: [{ date: "2026-02-01", amount: 20, type: "PRINCIPAL_REPAYMENT" }],
    currentValue: 110,
    currentValueDate: "2026-01-01",
  });
  assert.equal(after.paymentCount, 1);
  assert.equal(after.xirrPct, before.xirrPct);
});

test("explicit investment ledger entries replace the inferred opening investment", () => {
  const result = calculateAlternativeXirrPct({
    fallbackInvestment: { date: "2020-01-01", amount: 10_000 },
    flows: [{ date: "2025-01-01", amount: 100, type: "INVESTMENT" }],
    currentValue: 110,
    currentValueDate: "2026-01-01",
  });
  assert.ok(result.xirrPct != null);
  assert.ok(result.xirrPct > 9 && result.xirrPct < 11);
});

test("single and batch payment APIs share parent-derived ownership validation", () => {
  const source = readFileSync("server/routes.ts", "utf8");
  const builder = source.match(/async function buildPmsCashFlowInsert[\s\S]*?\n  }\n\n  app\.get/)?.[0] || "";
  for (const type of ["INTEREST", "DIVIDEND", "PRINCIPAL_REPAYMENT"]) assert.match(source, new RegExp(type));
  assert.match(builder, /tenantId,/);
  assert.match(builder, /entityId: portfolio\.entityId/);
  assert.match(builder, /currency: portfolio\.currency/);
  assert.match(builder, /actorUserId,/);
  assert.match(builder, /snapshotDateToIso\(date\)/);
  assert.match(source, /buildPmsCashFlowInsert\(portfolio, req\.body \|\| \{\}, tenantId, getUserId\(req\)\)/);
  assert.match(source, /buildPmsCashFlowInsert\(portfolio, entry, tenantId, getUserId\(req\)\)/);
});

test("batch cash-flow route is strict, capped, validates before its sole transaction, and returns rows", () => {
  const source = readFileSync("server/routes.ts", "utf8");
  const route = source.match(/app\.post\("\/api\/portfolios\/:id\/cash-flows\/batch"[\s\S]*?\n  \}\);/)?.[0] || "";
  assert.match(route, /cashFlowBatchBodySchema\.safeParse\(req\.body\)/);
  assert.match(source, /\.max\(500,/);
  assert.match(source, /\}\)\.strict\(\)/);
  assert.doesNotMatch(route, /\.passthrough\(\)/);
  assert.match(route, /const entries = await Promise\.all/);
  assert.match(route, /const created = await withTenantDbContext/);
  assert.ok(route.indexOf("const entries = await Promise.all") < route.indexOf("const created = await withTenantDbContext"));
  assert.equal((route.match(/withTenantDbContext/g) || []).length, 1);
  assert.match(route, /storage\.createPmsCashFlow\(entry, tx\)/);
  assert.match(route, /res\.json\(created\)/);
});

test("cash-flow and real-IRR grouping stays within the requested PMS or alternative type", () => {
  const source = readFileSync("server/routes.ts", "utf8");
  const ledgerRoute = source.match(/app\.get\("\/api\/portfolios\/:id\/cash-flows"[\s\S]*?\n  \}\);/)?.[0] || "";
  const irrRoute = source.match(/app\.get\("\/api\/portfolios\/:id\/real-irr"[\s\S]*?\n  \}\);/)?.[0] || "";
  for (const route of [ledgerRoute, irrRoute]) {
    assert.match(route, /CASH_FLOW_PORTFOLIO_TYPES\.has\(portfolio\.type\)/);
    assert.match(route, /candidate\.type === portfolio\.type/);
    assert.match(route, /candidate\.name\.trim\(\)\.toUpperCase\(\) === portfolio\.name\.trim\(\)\.toUpperCase\(\)/);
    assert.match(route, /\(candidate\.entityId \|\| ""\) === \(portfolio\.entityId \|\| ""\)/);
    assert.match(route, /String\(candidate\.currency \|\| "INR"\)\.toUpperCase\(\) === String\(portfolio\.currency \|\| "INR"\)\.toUpperCase\(\)/);
  }
});

test("Alternatives exposes all payment choices and a headline XIRR card", () => {
  const source = readFileSync("client/src/pages/Alternatives.tsx", "utf8");
  assert.match(source, />Combined XIRR \(net\)</);
  assert.match(source, /groupXirr=\{groupXirr\}/);
  assert.doesNotMatch(source, /calculateBlendedPmsXirr/);
  assert.match(source, /value="INTEREST"/);
  assert.match(source, /value="DIVIDEND"/);
  assert.match(source, /value="PRINCIPAL_REPAYMENT"/);
  assert.match(source, /queryKey: \["alternatives-list"\]/);
  assert.match(source, /onClick: \(\) => setCashFlowTargetId\(alt\.id\)/);
  assert.match(source, /requestedTargetId=\{cashFlowTargetId\}/);
});

test("Private Equity exposes a NAV-weighted headline XIRR card", () => {
  const source = readFileSync("client/src/pages/PrivateEquity.tsx", "utf8");
  assert.match(source, /calculateBlendedPmsXirr/);
  assert.match(source, />Blended XIRR</);
  assert.match(source, /data-testid="text-pe-blended-xirr"/);
  assert.match(source, /NAV-weighted across/);
});

test("fund-detail XIRR uses valuation dates and excludes later payments", () => {
  const source = readFileSync("server/routes.ts", "utf8");
  const route = source.match(/app\.get\("\/api\/portfolios\/:id\/real-irr"[\s\S]*?\n  \}\);/)?.[0] || "";
  assert.match(route, /orderedSnapshots = \[\.\.\.snaps\]\.sort/);
  assert.match(route, /parseSnapshotDateMs\(b\.asOfDate\) - parseSnapshotDateMs\(a\.asOfDate\)/);
  assert.match(route, /calculatePmsXirrComparison/);
  assert.match(route, /reportedXirrPct/);
});