import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import test from "node:test";
import { createMeasuredPoolQuery, type PoolQueryDiagnostic } from "./measured-pool-query";

function fixture(options: { acquireError?: Error; queryError?: Error; clientError?: Error; acquireMs?: number; queryMs?: number } = {}) {
  let clock = 0;
  const events: PoolQueryDiagnostic[] = [];
  const releases: (Error | undefined)[] = [];
  const client = Object.assign(new EventEmitter(), {
    query: async () => {
      clock += options.queryMs ?? 1;
      if (options.clientError) client.emit("error", options.clientError);
      if (options.queryError) throw options.queryError;
      return { rows: [{ ok: true }] };
    },
    release: (error?: Error) => { releases.push(error); },
  });
  const pool = {
    totalCount: 2, idleCount: 0, waitingCount: 3,
    connect: async () => {
      clock += options.acquireMs ?? 1;
      if (options.acquireError) throw options.acquireError;
      return client;
    },
  } as unknown as Pool;
  return { client, pool, events, releases, run: createMeasuredPoolQuery(pool, event => events.push(event), () => clock) };
}

test("fast cache queries release clients without noisy diagnostics", async () => {
  const f = fixture();
  assert.deepEqual((await f.run("sensitive SQL", ["private parameter"])).rows, [{ ok: true }]);
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.releases, [undefined]);
  assert.equal(f.client.listenerCount("error"), 0);
});

test("slow cache diagnostics distinguish acquisition from execution without private inputs", async () => {
  const f = fixture({ acquireMs: 1200, queryMs: 30 });
  await f.run("sensitive SQL", ["private parameter"], "nav-snapshot-read");
  assert.equal(f.events[0].acquireMs, 1200);
  assert.equal(f.events[0].queryMs, 30);
  assert.equal(f.events[0].stage, "acquire");
  assert.equal(f.events[0].waiting, 3);
  assert.equal(f.events[0].outcome, "slow");
  assert.doesNotMatch(JSON.stringify(f.events), /sensitive|private parameter/);
});

test("connection failure reports acquisition pressure and never retries", async () => {
  const error = Object.assign(new Error("sensitive upstream message"), { code: "ETIMEDOUT" });
  const f = fixture({ acquireError: error, acquireMs: 10000 });
  await assert.rejects(f.run("private SQL", [], "nav-snapshot-read"), error);
  assert.equal(f.events[0].stage, "acquire");
  assert.equal(f.events[0].errorCode, "ETIMEDOUT");
  assert.deepEqual(f.releases, []);
  assert.doesNotMatch(JSON.stringify(f.events), /sensitive upstream|private SQL/);
});

test("query timeout discards the checked-out client instead of recycling a busy connection", async () => {
  const error = new Error("Query read timeout");
  const f = fixture({ queryError: error, queryMs: 15000 });
  await assert.rejects(f.run("SELECT", []), error);
  assert.equal(f.events[0].stage, "query");
  assert.deepEqual(f.releases, [error]);
  assert.equal(f.client.listenerCount("error"), 0);
});

test("checked-out client error events are handled and discard the connection", async () => {
  const error = new Error("connection terminated");
  const f = fixture({ clientError: error });
  await assert.rejects(f.run("SELECT", []), error);
  assert.deepEqual(f.releases, [error]);
  assert.equal(f.client.listenerCount("error"), 0);
});

test("a failing diagnostic reporter does not replace the original query failure", async () => {
  const error = new Error("original failure");
  const f = fixture({ queryError: error });
  const run = createMeasuredPoolQuery(f.pool, () => { throw new Error("logger failure"); });
  await assert.rejects(run("SELECT", []), error);
  assert.deepEqual(f.releases, [error]);
});
