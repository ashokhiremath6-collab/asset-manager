import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calculateBlendedMfXirr } from "../shared/mf-xirr";

test("IIFL headline XIRR is current-value weighted", () => {
  const result = calculateBlendedMfXirr([
    { irr: 10, currentValue: 100 },
    { irr: 20, currentValue: 300 },
  ]);
  assert.equal(result.xirr, 17.5);
  assert.equal(result.includedHoldings, 2);
});

test("IIFL headline card uses the filtered holding set", () => {
  const page = readFileSync("client/src/pages/EquityHoldingsPage.tsx", "utf8");
  assert.match(page, /const holdings = allLineHoldings\.filter/);
  assert.match(page, /calculateBlendedMfXirr\(\s*holdings\.map/);
  assert.match(page, /isIifl &&/);
  assert.match(page, /data-testid="text-iifl-blended-xirr"/);
  assert.match(page, /Current-value weighted across/);
});