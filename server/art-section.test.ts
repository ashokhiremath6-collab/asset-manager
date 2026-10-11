import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { selectAlternativeSection } from "../shared/art-section";

test("Art and Alternatives lists partition the same source records without duplication", () => {
  const items = [
    { id: "art-1", category: "Art", latestValue: 1200 },
    { id: "art-2", category: " ART ", latestValue: 800 },
    { id: "fund", category: "Other", latestValue: 500 },
    { id: "uncategorized", category: null, latestValue: 50 },
  ];
  const before = structuredClone(items);
  const art = selectAlternativeSection(items, "art");
  const alternatives = selectAlternativeSection(items, "alternatives");
  assert.deepEqual(art.map(item => item.id), ["art-1", "art-2"]);
  assert.deepEqual(alternatives.map(item => item.id), ["fund", "uncategorized"]);
  assert.equal(art.reduce((sum, item) => sum + item.latestValue, 0), 2000);
  assert.equal(art.length + alternatives.length, items.length);
  assert.deepEqual(items, before);
});

test("Art has a sidebar route and creates records in the existing register", () => {
  const router = readFileSync("client/src/App.tsx", "utf8");
  const sidebar = readFileSync("client/src/components/layout/SidebarLayout.tsx", "utf8");
  const page = readFileSync("client/src/pages/Alternatives.tsx", "utf8");
  assert.match(router, /<Route path="\/art" component=\{Art\}/);
  assert.match(sidebar, /label: "Art".*href: "\/art"/);
  assert.match(page, /select: rows => selectAlternativeSection\(rows, section\)/);
  assert.match(page, /isArt \? \{ category: "Art" \} : \{\}/);
  assert.match(page, /type: "ALTERNATIVES"/);
});
