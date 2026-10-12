import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pool, navCachePool } from "../server/db";

// Exercise the exact repair on transaction-local synthetic tables/functions.
// Rollback removes all fixtures; no real portfolio or ledger is touched.
const client = await pool.connect();
client.on("error", () => {});
try {
  await client.query("BEGIN");
  await client.query(`
    CREATE TEMP TABLE entities (id text PRIMARY KEY, tenant_id text NOT NULL);
    CREATE TEMP TABLE portfolios (id text PRIMARY KEY, tenant_id text NOT NULL, entity_id text);
    CREATE TEMP TABLE pms_cash_flows (
      id text PRIMARY KEY, portfolio_id text NOT NULL, tenant_id text NOT NULL,
      entity_id text, supersedes_id text
    );
    INSERT INTO entities VALUES ('a','tenant-a'),('b','tenant-b');
    INSERT INTO portfolios VALUES
      ('unassigned','tenant-a',NULL),('assigned','tenant-a','a'),
      ('other','tenant-b','b'),('bad-owner','tenant-a','b');
    CREATE FUNCTION pg_temp.reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'append-only' USING ERRCODE='55000'; END $$;
    CREATE TRIGGER pms_cash_flows_immutable
      BEFORE UPDATE OR DELETE ON pg_temp.pms_cash_flows
      FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_mutation();
  `);
  const source = readFileSync("scripts/repair-alternatives-cash-flow-guard.sql", "utf8");
  const repair = source.replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, "")
    .replaceAll("public.", "pg_temp.");
  await client.query(repair);
  // Idempotent reapplication must preserve evidence and immutable protection.
  await client.query(`
    INSERT INTO pg_temp.pms_cash_flows VALUES ('null-flow','unassigned','tenant-a',NULL,NULL);
    INSERT INTO pg_temp.pms_cash_flows VALUES ('assigned-flow','assigned','tenant-a','a',NULL);
    INSERT INTO pg_temp.pms_cash_flows VALUES ('null-correction','unassigned','tenant-a',NULL,'null-flow');
  `);
  await client.query(repair);

  let rejected = 0;
  async function reject(values: (string | null)[], code = "23514") {
    await client.query("SAVEPOINT expected_rejection");
    let error: any;
    try {
      await client.query("INSERT INTO pg_temp.pms_cash_flows VALUES ($1,$2,$3,$4,$5)", values);
    } catch (caught) { error = caught; }
    await client.query("ROLLBACK TO SAVEPOINT expected_rejection");
    assert.equal(error?.code, code, `Unsafe fixture must be rejected: ${values[0]}`);
    rejected++;
  }
  await reject(["wrong-tenant", "unassigned", "tenant-b", null, null]);
  await reject(["missing-parent", "absent", "tenant-a", null, null]);
  await reject(["null-child-assigned-parent", "assigned", "tenant-a", null, null]);
  await reject(["assigned-child-null-parent", "unassigned", "tenant-a", "a", null]);
  await reject(["foreign-owner", "bad-owner", "tenant-a", "b", null]);
  await reject(["wrong-correction", "unassigned", "tenant-a", null, "assigned-flow"]);
  await reject(["missing-correction", "unassigned", "tenant-a", null, "absent"]);
  for (const operation of ["UPDATE pg_temp.pms_cash_flows SET id=id", "DELETE FROM pg_temp.pms_cash_flows"]) {
    await client.query("SAVEPOINT expected_rejection");
    let error: any;
    try { await client.query(operation); } catch (caught) { error = caught; }
    await client.query("ROLLBACK TO SAVEPOINT expected_rejection");
    assert.equal(error?.code, "55000", "Append-only protection must remain intact");
  }
  assert.equal((await client.query("SELECT count(*)::int AS n FROM pg_temp.pms_cash_flows")).rows[0].n, 3);
  console.log(`PASS: 3 valid unassigned/assigned/correction inserts, ${rejected} unsafe inserts rejected, update/delete blocked, idempotent reapplication; no real records changed.`);
} finally {
  await client.query("ROLLBACK");
  client.release();
  await Promise.all([pool.end(), navCachePool.end()]);
}
