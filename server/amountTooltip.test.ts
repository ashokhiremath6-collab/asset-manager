import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  formatCurrencyExact,
  isAbbreviatedCurrency,
} from "../client/src/lib/utils";

test("exact currency tooltips retain the full absolute amount", () => {
  assert.equal(formatCurrencyExact(442300000, "INR"), "₹44,23,00,000");
  assert.equal(formatCurrencyExact(1234567.89, "USD"), "$1,234,567.89");
  assert.equal(formatCurrencyExact(-123456.5, "INR"), "₹-1,23,456.5");
  assert.equal(formatCurrencyExact(1234567.89, "JPY"), "JPY 1,234,567.89");
});

test("tooltips are only needed for abbreviated currency output", () => {
  assert.equal(isAbbreviatedCurrency(99999, "INR"), false);
  assert.equal(isAbbreviatedCurrency(100000, "INR"), true);
  assert.equal(isAbbreviatedCurrency(999, "USD"), false);
  assert.equal(isAbbreviatedCurrency(1000, "USD"), true);
  assert.equal(isAbbreviatedCurrency(null, "INR"), false);
});

test("core wealth views adopt the shared precise-amount display", () => {
  for (const path of [
    "client/src/pages/Dashboard.tsx",
    "client/src/pages/FamilySummary.tsx",
    "client/src/pages/MutualFunds.tsx",
    "client/src/components/ChevronHoldingsTable.tsx",
  ]) {
    assert.match(readFileSync(path, "utf8"), /AmountWithTooltip/, `${path} should expose exact abbreviated values`);
  }
  const component = readFileSync("client/src/components/AmountWithTooltip.tsx", "utf8");
  assert.match(component, /privacyMode \|\| !visiblyAbbreviated/);
  assert.match(component, /typeof display === "string"/);
  const familySummary = readFileSync("client/src/pages/FamilySummary.tsx", "utf8");
  assert.doesNotMatch(familySummary, /title=\{`\$\{a\.label\}: \$\{formatCurrencyExact/);
  assert.match(familySummary, /title=\{a\.label\}/);
});