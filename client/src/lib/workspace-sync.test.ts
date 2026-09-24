import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueryClient } from "@tanstack/react-query";
import { startWorkspaceSync } from "./workspace-sync";

test("review requests do not refresh; committed statements acknowledge before a single deferred refresh", async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const calls: string[] = [];
  const fakeWindow = {
    location: { href: "https://app.example.test/", origin: "https://app.example.test" },
    fetch: async (input: RequestInfo | URL) => {
      if (String(input) === "/api/workspace/revision") return Response.json({ scope: "test", revision: "1" });
      return Response.json({ saved: true });
    },
    setInterval, clearInterval, setTimeout, clearTimeout,
    addEventListener: () => {}, removeEventListener: () => {},
  };
  const fakeDocument = { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} };
  Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
  Object.defineProperty(globalThis, "document", { configurable: true, value: fakeDocument });
  const client = {
    getQueryCache: () => ({ getAll: () => [] }),
    cancelQueries: async () => { calls.push("cancel"); },
    invalidateQueries: async () => { calls.push("invalidate"); },
  } as unknown as QueryClient;
  let sync: ReturnType<typeof startWorkspaceSync> | undefined;
  try {
    sync = startWorkspaceSync(client, { intervalMs: 60_000 });
    await fakeWindow.fetch("/api/snapshots/upload-wealth-register");
    await window.fetch("/api/snapshots/upload-wealth-register", { method: "POST" });
    await window.fetch("/api/snapshots/recheck-wealth-register", { method: "POST" });
    assert.deepEqual(calls, []);
    await window.fetch("/api/snapshots/confirm-wealth-register", { method: "POST" });
    await window.fetch("/api/cas/import", { method: "POST" });
    assert.deepEqual(calls, [], "the save response must not synchronously refetch the page");
    await new Promise(resolve => setTimeout(resolve, 210));
    assert.deepEqual(calls, ["cancel", "invalidate", "invalidate", "invalidate"]);
  } finally {
    sync?.stop();
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
  }
});

test("a stalled read ends the refresh with an error instead of leaving it running forever", async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const states: string[] = [];
  const fakeWindow = {
    location: { href: "https://app.example.test/", origin: "https://app.example.test" },
    fetch: async () => Response.json({ scope: "test", revision: "1" }),
    setInterval, clearInterval, setTimeout, clearTimeout,
    addEventListener: () => {}, removeEventListener: () => {},
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {},
  } });
  const client = {
    getQueryCache: () => ({ getAll: () => [] }),
    cancelQueries: async () => {},
    invalidateQueries: () => new Promise(() => {}),
  } as unknown as QueryClient;
  let sync: ReturnType<typeof startWorkspaceSync> | undefined;
  try {
    sync = startWorkspaceSync(client, {
      intervalMs: 60_000, refreshTimeoutMs: 15,
      onStatus: status => states.push(status.state),
    });
    await sync.refresh();
    assert.deepEqual(states.slice(-2), ["refreshing", "error"]);
  } finally {
    sync?.stop();
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
  }
});