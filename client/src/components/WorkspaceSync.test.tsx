import React from "react";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceSyncNotice } from "./WorkspaceSync";
import type { SyncStatus } from "../lib/workspace-sync";

const renderNotice = (status: SyncStatus) => renderToStaticMarkup(
  <WorkspaceSyncNotice status={status} onAcknowledgeSave={() => {}} />,
);

test("read refresh failure does not display a popup or retry button", () => {
  assert.equal(renderNotice({
    state: "error",
    message: "Displayed data could not be fully refreshed. Retry the refresh—not the save.",
  }), "");
});

test("uncertain saves still show their safety warning without a refresh retry", () => {
  const html = renderNotice({
    state: "error", uncertainSave: true,
    message: "Check the record before submitting it again.",
  });
  assert.match(html, /role="alert"/);
  assert.match(html, /Check the record before submitting it again/);
  assert.match(html, /I&#x27;ve checked the record/);
  assert.doesNotMatch(html, /Retry refresh/);
});

test("save refresh progress is preserved and idle status stays hidden", () => {
  assert.match(renderNotice({ state: "refreshing" }), /Refreshing saved data/);
  assert.equal(renderNotice({ state: "idle" }), "");
});
