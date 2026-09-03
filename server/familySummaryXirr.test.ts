import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("Family Summary labels portfolio performance as XIRR and populates every displayed row", () => {
  const client = fs.readFileSync("client/src/pages/FamilySummary.tsx", "utf8");
  assert.match(client, />XIRR<\/th>/);
  assert.doesNotMatch(client, />Return %<\/th>/);
  assert.match(client, /const value = xirr \?\? 0/);
});

test("Family Summary resolves alternative and cash-like XIRR values", () => {
  const routes = fs.readFileSync("server/routes.ts", "utf8");
  assert.match(routes, /"MANUAL_PORTFOLIO", "ALTERNATIVES"/);
  assert.match(routes, /"BANK_CASH", "Bank & Cash", "Bank & Cash", \(\) => 0/);
  assert.match(routes, /"Insurance Investments",\s+"Insurance Investments",\s+\(\) => 0/);
});