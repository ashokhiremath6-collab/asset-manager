import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryModeControls, HistoryWorkspace } from "../client/src/components/HistoryModeControls";

(globalThis as any).React = React;
const labels = ["Position on a date", "Movement bridge", "Period XIRR"];
const callback = () => {};

test("all history views use the approved labels and order, with one active button", () => {
  for (const mode of ["position", "bridge", "period"] as const) {
    const html = renderToStaticMarkup(React.createElement(HistoryModeControls, {
      mode, onPosition: callback, onBridge: callback, onPeriod: callback,
    }));
    assert.ok(html.indexOf(labels[0]) < html.indexOf(labels[1]));
    assert.ok(html.indexOf(labels[1]) < html.indexOf(labels[2]));
    assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
    assert.doesNotMatch(html, / disabled=""/);
    assert.doesNotMatch(html, /Not yet available/);
  }
});

test("unsupported tools are disabled with an explicit explanation, not fake calculations", () => {
  const html = renderToStaticMarkup(React.createElement(HistoryModeControls, {
    mode: "period", onPeriod: callback,
  }));
  assert.equal((html.match(/disabled=""/g) || []).length, 2);
  assert.match(html, /Not yet available in this section: Position on a date, Movement bridge/);
});

test("shared disclosure keeps existing tool contents mounted and shows the first supported view", () => {
  const html = renderToStaticMarkup(React.createElement(HistoryWorkspace, {
    label: "LRS", scope: "Selected owners",
    bridge: React.createElement("span", null, "Existing bridge"),
    period: React.createElement("span", null, "Existing period dates"),
  }));
  assert.match(html, /LRS period XIRR, historical positions &amp; bridge/);
  assert.match(html, /Scope: Selected owners/);
  assert.match(html, /<div>.*Existing bridge/);
  assert.match(html, /<div hidden="">.*Existing period dates/);
});

test("sections without supported tools explicitly mark all three as unavailable", () => {
  const html = renderToStaticMarkup(React.createElement(HistoryWorkspace, { label: "Alternatives" }));
  assert.equal((html.match(/disabled=""/g) || []).length, 3);
  assert.match(html, /Not yet available in this section/);
});
