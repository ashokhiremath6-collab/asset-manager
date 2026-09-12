import { strict as assert } from "node:assert";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { currentIdentityHoldingsQuery } from "./holding-identity-query";

test("identity scan is one query scoped to tenant and original fund classes", () => {
  const query = currentIdentityHoldingsQuery(drizzle({} as any), "test-tenant").toSQL();
  assert.deepEqual(query.params, ["test-tenant", "MUTUAL_FUND", "EQUITY_MF", "ALTERNATIVES"]);
  assert.match(query.sql, /select distinct on \("snapshots"\."portfolio_id"\)/);
  assert.match(query.sql, /order by "snapshots"\."portfolio_id", "snapshots"\."created_at" desc, "snapshots"\."id" desc/);
  assert.match(query.sql, /"portfolios"\."tenant_id" = \$1/);
  assert.match(query.sql, /"equity_holdings"\."snapshot_id" = "current_identity_snapshots"\."id"/);
});