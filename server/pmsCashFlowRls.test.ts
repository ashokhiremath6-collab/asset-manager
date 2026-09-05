import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const rlsSource = readFileSync("scripts/applyRlsPolicies.ts", "utf8");

test("PMS RLS backfills legacy flow ownership before forcing tenant policies", () => {
  const disableAt = rlsSource.indexOf("ALTER TABLE pms_cash_flows DISABLE ROW LEVEL SECURITY");
  const backfillAt = rlsSource.indexOf("UPDATE pms_cash_flows AS flow");
  const enableAt = rlsSource.indexOf("ALTER TABLE pms_cash_flows ENABLE ROW LEVEL SECURITY");
  const forceAt = rlsSource.indexOf("ALTER TABLE pms_cash_flows FORCE ROW LEVEL SECURITY");

  assert.ok(disableAt >= 0);
  assert.ok(backfillAt > disableAt);
  assert.ok(enableAt > backfillAt);
  assert.ok(forceAt > enableAt);
  assert.match(rlsSource, /tenant_id = COALESCE\(flow\.tenant_id, portfolio\.tenant_id\)/);
  assert.match(rlsSource, /source_type = COALESCE\(NULLIF\(flow\.source_type, ''\), 'LEGACY'\)/);
});

test("PMS flow writes require server-derived tenant and actor identity", () => {
  assert.match(
    rlsSource,
    /tenant_id = current_app_tenant_id\(\)[\s\S]*actor_user_id = current_app_user_id\(\)/,
  );
});