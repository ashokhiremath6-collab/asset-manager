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

test("payment APIs derive ownership and currency from the tenant-scoped parent", () => {
  const source = readFileSync("server/routes.ts", "utf8");
  const route = source.match(/app\.post\("\/api\/portfolios\/:id\/cash-flows"[\s\S]*?\n  \}\);/)?.[0] || "";
  for (const type of ["INTEREST", "DIVIDEND", "PRINCIPAL_REPAYMENT"]) assert.match(route, new RegExp(type));
  assert.match(route, /tenantId,/);
  assert.match(route, /entityId: portfolio\.entityId/);
  assert.match(route, /currency: portfolio\.currency/);
  assert.match(route, /actorUserId: getUserId\(req\)/);
  assert.match(route, /snapshotDateToIso\(date\)/);
  assert.match(route, /withTenantDbContext\(getUserId\(req\), tenantId/);
});

test("Alternatives exposes all payment choices and a headline XIRR card", () => {
  const source = readFileSync("client/src/pages/Alternatives.tsx", "utf8");
  assert.match(source, />Blended XIRR</);
  assert.match(source, /value="INTEREST"/);
  assert.match(source, /value="DIVIDEND"/);
  assert.match(source, /value="PRINCIPAL_REPAYMENT"/);
  assert.match(source, /queryKey: \["alternatives-list"\]/);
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
  assert.match(route, /\[\.\.\.snaps\]\.sort/);
  assert.match(route, /parseSnapshotDateMs\(b\.asOfDate\) - parseSnapshotDateMs\(a\.asOfDate\)/);
  assert.match(route, /flowDateMs > terminalDateMs/);
  assert.match(route, /f\.type === "INVESTMENT" \|\| f\.type === "CONTRIBUTION"/);
});