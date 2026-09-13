import { test } from "node:test";
import assert from "node:assert/strict";
import { matchIntelligenceName } from "./intelligence-name-match";

test("recognizes missing letters, repeated letters and transpositions in scoped names", () => {
  for (const spelling of ["Walfort", "Walllfort", "Walflort"]) {
    assert.deepEqual(matchIntelligenceName(spelling, ["Wallfort PMS", "Other PMS"]),
      { names: ["Wallfort PMS"], fuzzy: true });
  }
});
test("keeps exact matches first and returns all close alternatives for clarification", () => {
  assert.deepEqual(matchIntelligenceName("Walfort", ["Walfort", "Wallfort"]), { names: ["Walfort"], fuzzy: false });
  assert.deepEqual(matchIntelligenceName("Walfort", ["Wallfort", "Walford"]).names, ["Wallfort", "Walford"]);
});
test("never invents names, corrects account numbers or matches very short fuzzy queries", () => {
  for (const query of ["Stocks 3", "Stocks 20", "Sto", "Nonexistent"]) {
    assert.deepEqual(matchIntelligenceName(query, ["Stocks 2", "Wallfort PMS"]).names, []);
  }
  assert.deepEqual(matchIntelligenceName("Stocks 2", ["Stocks 20"]).names, []);
});