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

test("automatic refresh waits for an active stock page's first load", async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const calls: string[] = [];
  const listeners = new Map<string, () => void>();
  const initialRead = {
    queryKey: ["direct-equity-consolidated-holdings"],
    state: { data: undefined as unknown, fetchStatus: "fetching" },
    getObserversCount: () => 1,
  };
  const fakeWindow = {
    location: { href: "https://app.example.test/", origin: "https://app.example.test" },
    fetch: async () => Response.json({ scope: "test", revision: "1" }),
    setInterval, clearInterval, setTimeout, clearTimeout,
    addEventListener: (event: string, callback: () => void) => { listeners.set(event, callback); },
    removeEventListener: (event: string) => { listeners.delete(event); },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {},
  } });
  const client = {
    getQueryCache: () => ({ getAll: () => [initialRead] }),
    cancelQueries: async () => { calls.push("cancel"); },
    invalidateQueries: async () => { calls.push("invalidate"); },
  } as unknown as QueryClient;
  let sync: ReturnType<typeof startWorkspaceSync> | undefined;
  try {
    sync = startWorkspaceSync(client, { intervalMs: 60_000, fallbackMs: 0 });
    await new Promise(resolve => setTimeout(resolve, 20));
    listeners.get("focus")?.();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(calls, [], "focus and fallback must not restart an unfinished initial read");
    initialRead.state.data = [];
    initialRead.state.fetchStatus = "idle";
    listeners.get("focus")?.();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(calls, ["cancel", "invalidate", "invalidate", "invalidate"]);
  } finally {
    sync?.stop();
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
  }
});

test("focus checks revisions without an unnecessary refresh; unchanged fallback is quiet", async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  let revision = "1";
  const calls: string[] = [];
  const states: string[] = [];
  const listeners = new Map<string, () => void>();
  const fakeWindow = {
    location: { href: "https://app.example.test/", origin: "https://app.example.test" },
    fetch: async () => Response.json({ scope: "test", revision }),
    setInterval, clearInterval, setTimeout, clearTimeout,
    addEventListener: (event: string, callback: () => void) => { listeners.set(event, callback); },
    removeEventListener: (event: string) => { listeners.delete(event); },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {},
  } });
  const client = {
    getQueryCache: () => ({ getAll: () => [] }),
    cancelQueries: async () => { calls.push("cancel"); },
    invalidateQueries: async () => { calls.push("invalidate"); },
  } as unknown as QueryClient;
  let sync: ReturnType<typeof startWorkspaceSync> | undefined;
  try {
    sync = startWorkspaceSync(client, {
      intervalMs: 60_000, fallbackMs: 100,
      onStatus: status => states.push(status.state),
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    listeners.get("focus")?.();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(calls, [], "returning to the tab must not refetch unchanged data");

    await new Promise(resolve => setTimeout(resolve, 100));
    listeners.get("focus")?.();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(calls, ["cancel", "invalidate", "invalidate", "invalidate"]);
    assert.deepEqual(states, ["idle"], "routine fallback checks must not show a refreshing banner");

    revision = "2";
    listeners.get("focus")?.();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(calls.slice(-4), ["cancel", "invalidate", "invalidate", "invalidate"]);
    assert.deepEqual(states.slice(-2), ["refreshing", "idle"], "a real revision change remains visible");
  } finally {
    sync?.stop();
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
  }
});