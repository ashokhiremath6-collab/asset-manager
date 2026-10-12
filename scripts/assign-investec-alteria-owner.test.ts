import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pool, navCachePool } from "../server/db";

const client = await pool.connect();
client.on("error", () => {});
const tenant = "e873be72-912d-4be9-adb8-79667d3b0c55";
const owner = "385d6231-c13c-476c-85b1-5e5035137e62";
const fund = "1797329a-e295-42a7-8e85-89d0afe91d98";
const otherFund = "d3da08b9-80bf-4fdf-92f0-cf9a728f9fb6";
const repair = readFileSync("scripts/assign-investec-alteria-owner.sql", "utf8")
  .replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, "").replaceAll("public.", "pg_temp.");
try {
  await client.query("BEGIN");
  await client.query(`
    CREATE TEMP TABLE entities (id varchar, tenant_id varchar, name text);
    CREATE TEMP TABLE portfolios (id varchar, tenant_id varchar, entity_id varchar, type text, name text, value numeric);
    CREATE TEMP TABLE pms_cash_flows (portfolio_id varchar, tenant_id varchar, entity_id varchar, amount numeric);
    CREATE TEMP TABLE aif_records (portfolio_id varchar, tenant_id varchar, entity_id varchar);
    CREATE TEMP TABLE aif_attachments (portfolio_id varchar, tenant_id varchar, entity_id varchar);
  `);
  await client.query("INSERT INTO pg_temp.entities VALUES ($1,$2,'Reviewed owner')", [owner, tenant]);
  for (const id of [fund, otherFund])
    await client.query("INSERT INTO pg_temp.portfolios VALUES ($1,$2,NULL,'ALTERNATIVES','Reviewed fund',123.45)", [id, tenant]);
  await client.query("INSERT INTO pg_temp.portfolios VALUES (gen_random_uuid(),$1,NULL,'ALTERNATIVES','Unrelated fund',999)", [tenant]);
  await client.query("SAVEPOINT original_state");
  await client.query(repair);
  await client.query(repair);
  const result = await client.query("SELECT entity_id,value FROM pg_temp.portfolios WHERE id=ANY($1::text[])", [[fund, otherFund]]);
  assert.equal(result.rows.length, 2);
  assert.ok(result.rows.every(row => row.entity_id === owner && Number(row.value) === 123.45));
  assert.equal((await client.query("SELECT entity_id FROM pg_temp.portfolios WHERE name='Unrelated fund'")).rows[0].entity_id, null);
  await client.query("ROLLBACK TO SAVEPOINT original_state");

  for (const conflict of ["owner", "workspace", "history"]) {
    await client.query("SAVEPOINT conflict_fixture");
    if (conflict === "owner") await client.query("UPDATE pg_temp.portfolios SET entity_id=gen_random_uuid() WHERE id=$1", [fund]);
    if (conflict === "workspace") await client.query("UPDATE pg_temp.portfolios SET tenant_id=gen_random_uuid() WHERE id=$1", [fund]);
    if (conflict === "history") await client.query("INSERT INTO pg_temp.pms_cash_flows VALUES ($1,$2,NULL,456.78)", [fund, tenant]);
    await client.query("SAVEPOINT repair_attempt");
    let failed = false;
    try { await client.query(repair); } catch { failed = true; }
    await client.query("ROLLBACK TO SAVEPOINT repair_attempt");
    assert.ok(failed, `${conflict} conflict must stop the repair`);
    assert.equal((await client.query("SELECT entity_id FROM pg_temp.portfolios WHERE id=$1", [otherFund])).rows[0].entity_id, null);
    if (conflict === "history")
      assert.equal(Number((await client.query("SELECT amount FROM pg_temp.pms_cash_flows")).rows[0].amount), 456.78);
    await client.query("ROLLBACK TO SAVEPOINT conflict_fixture");
  }
  console.log("PASS: two exact owner assignments, unchanged valuations/unrelated holding, idempotent rerun, ownership/workspace/history conflicts stop atomically; real data untouched.");
} finally {
  await client.query("ROLLBACK");
  client.release();
  await Promise.all([pool.end(), navCachePool.end()]);
}
