import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Pool, type PoolClient } from "pg";
import test from "node:test";
import { boundedPoolQuery } from "./bounded-pool-query";

function fixture(query: (config: any) => Promise<any>) {
  const releases: (Error | undefined)[] = [];
  const client = Object.assign(new EventEmitter(), {
    query,
    release: (error?: Error) => releases.push(error),
  }) as unknown as PoolClient;
  const pool = { connect: async () => client } as Pick<Pool, "connect">;
  return { client, pool, releases };
}

test("successful cache query preserves parameters and releases once", async () => {
  const f = fixture(async config => {
    assert.equal(config.text, "SELECT $1");
    assert.deepEqual(config.values, ["private"]);
    return { rows: [{ ok: true }] };
  });
  assert.deepEqual((await boundedPoolQuery(f.pool, "SELECT $1", ["private"], 100)).rows, [{ ok: true }]);
  assert.deepEqual(f.releases, [undefined]);
  assert.equal(f.client.listenerCount("error"), 0);
});

test("late acquisition never executes a queued write and returns the unused client", async () => {
  let acquire!: (client: PoolClient) => void;
  let queries = 0;
  const f = fixture(async () => { queries++; return { rows: [] }; });
  f.pool.connect = (() => new Promise(resolve => { acquire = resolve; })) as Pool["connect"];
  await assert.rejects(boundedPoolQuery(f.pool, "UPDATE cache", [], 10), /deadline exceeded/);
  assert.deepEqual(f.releases, []);
  acquire(f.client);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queries, 0);
  assert.deepEqual(f.releases, [undefined]);
});

test("execution deadline destroys a busy client and does not replay the write", async () => {
  let finish!: (result: any) => void;
  let queries = 0;
  const f = fixture(() => { queries++; return new Promise(resolve => { finish = resolve; }); });
  await assert.rejects(boundedPoolQuery(f.pool, "UPDATE cache", [], 10), /deadline exceeded/);
  assert.equal(f.releases.length, 1);
  assert.match(f.releases[0]!.message, /deadline exceeded/);
  finish({ rows: [] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.releases.length, 1);
  assert.equal(queries, 1);
  assert.equal(f.client.listenerCount("error"), 0);
});

test("database errors discard the client without changing the original error", async () => {
  const error = Object.assign(new Error("disconnected"), { code: "57P01" });
  const f = fixture(async () => { throw error; });
  await assert.rejects(boundedPoolQuery(f.pool, "SELECT 1", [], 100), error);
  assert.deepEqual(f.releases, [error]);
});

test("checked-out error events remain handled and the failed client is discarded", async () => {
  const error = new Error("connection terminated");
  const f = fixture(async () => {
    f.client.emit("error", error);
    return { rows: [] };
  });
  await assert.rejects(boundedPoolQuery(f.pool, "SELECT 1", [], 100), error);
  assert.deepEqual(f.releases, [error]);
});

test("acquisition failures preserve the error without attempting SQL", async () => {
  const error = new Error("connection unavailable");
  const pool = { connect: async () => { throw error; } } as Pick<Pool, "connect">;
  await assert.rejects(boundedPoolQuery(pool, "SELECT 1", [], 100), error);
});

test("real PostgreSQL execution timeout discards the connection and the pool recovers",
  { skip: !process.env.DATABASE_URL }, async () => {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 1, connectionTimeoutMillis: 2_000,
    });
    try {
      await pool.query("SELECT 1"); // Warm acquisition; exercise execution timeout.
      await assert.rejects(
        boundedPoolQuery(pool, "SELECT pg_sleep(1)", [], 50),
        /deadline exceeded/,
      );
      assert.equal(pool.totalCount, 0, "timed-out backend connection must be removed");
      assert.equal((await pool.query("SELECT 1 AS ok")).rows[0].ok, 1);
    } finally {
      await pool.end();
    }
  });
