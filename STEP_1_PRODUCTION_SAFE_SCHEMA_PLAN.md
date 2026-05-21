# Step 1 — Production-Safe Schema Plan

**Date:** 2026-05-21
**Status:** ⏸ Awaiting your approval. No code has been edited.

This document is the precise plan for the **first** of three steps in the safe two-step production migration:

| Step | Action | Touches code? | Touches prod DB? |
|---|---|---|---|
| **1 (this doc)** | Temporarily loosen 13 `tenantId` columns in `shared/schema.ts` to nullable, `db:push` in dev, verify | ✅ schema only | ❌ |
| 2 | Click Publish — Replit applies the dev → prod diff (creates tenant/profiles/audit_logs/SIF tables, adds nullable `tenant_id` to 13 populated tables) | ❌ | ✅ (DDL only, no data loss) |
| 3 (separate doc later) | Run backfill SQL against prod → tighten the 13 `tenantId` columns back to `.notNull()` → `db:push` → Publish again | ✅ schema only | ✅ (backfill + ALTER SET NOT NULL) |

---

## 1. Columns to loosen in `shared/schema.ts`

Exactly **13** column declarations change from
```
tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
```
to
```
tenantId: varchar("tenant_id").references(() => tenants.id),
```

The list below is in file order, every line confirmed against the current `shared/schema.ts`.

| # | Table (Drizzle) | DB table | Line | Prod rows requiring backfill |
|---|---|---|---:|---:|
| 1 | `entities` | `entities` | 68 | 14 |
| 2 | `portfolios` | `portfolios` | 100 | 16 |
| 3 | `peers` | `peers` | 198 | 162 |
| 4 | `themes` | `themes` | 307 | 7 |
| 5 | `privateInvestments` | `private_investments` | 419 | 11 |
| 6 | `privateEquityFunds` | `private_equity_funds` | 453 | 2 |
| 7 | `mfPortfolioSnapshots` | `mf_portfolio_snapshots` | 516 | 2 |
| 8 | `mfPerformanceTrackers` | `mf_performance_trackers` | 566 | 2 |
| 9 | `aiInsights` | `ai_insights` | 796 | 3 |
| 10 | `debtFunds` | `debt_funds` | 847 | 32 |
| 11 | `insurancePolicies` | `insurance_policies` | 881 | 1 |
| 12 | `fixedIncomeHoldings` | `fixed_income_holdings` | 910 | 1 |
| 13 | `manualPortfolios` | `manual_portfolios` | 969 | 1 |

**Total prod rows to backfill in Step 3:** 254.

Only the word `.notNull()` is removed. The column name (`"tenant_id"`), type (`varchar`), and foreign-key (`.references(() => tenants.id)`) are unchanged. No other code is touched.

---

## 2. Why each is being loosened

Every table in §1 already exists in production **with rows but no `tenant_id` column**. Postgres rejects `ADD COLUMN tenant_id ... NOT NULL` against a populated table unless a default or `USING` backfill is supplied — and Replit's Publish diff does neither. Dropping `.notNull()` for the duration of Publish #1 lets the `ADD COLUMN` succeed with `tenant_id` left NULL on existing rows; Step 3 backfills those rows and reinstates the constraint.

Why not loosen any other table?

| Bucket | Tables | Why no change needed |
|---|---|---|
| Existing prod tables with **0 rows** | `notes`, `peers`† , `catalysts`, `triggers`, `decisions`, `watchlist`, `simulation_portfolios`, `goals`, `rebalance_targets`, `audit_events`, `researched_equities` | `ADD COLUMN tenant_id ... NOT NULL` against an empty table succeeds cleanly — no constraint violation possible. Keeping `.notNull()` is the stricter, safer choice. |
| **New** tables created by this publish | `tenants`, `tenant_members`, `tenant_invitations`, `tenant_settings`, `profiles`, `audit_logs`, all 5 `sif_*` | They're being created from scratch — no existing rows. Their column constraints are honoured at creation. |
| Already nullable in dev | `mutual_fund_data` (44 prod rows), `audit_logs` | Per §4 of `PRODUCTION_MIGRATION_SAFETY_AUDIT.md` — already nullable, no change required, no assumption changes. |
| Tables without `tenant_id` | global/reference data (companies, equity_holdings, etc.) and the 5 new SIF tables | Out of scope by design. |

† `peers` is in the loosen list (§1), not here — listed under "existing prod tables with rows".

What is **not** being changed:
- ❌ Route handlers, `resolveActiveTenantId`, `checkTenantRole`, `requireSystemAdmin`, RLS scripts.
- ❌ SIF Phase 2 schema or behaviour (all 5 SIF tables remain global, no `tenant_id`, no RLS).
- ❌ `mutual_fund_data.tenant_id` (already nullable, documented in audit §4).
- ❌ `audit_logs.tenant_id` (already nullable by design — system actions can have no tenant).
- ❌ Drizzle-generated insert/select schemas — removing `.notNull()` from a column simply makes that field optional in the inferred Zod schema; existing server code always supplies `tenant_id` via `resolveActiveTenantId`, so writes continue to populate it. (Verified: all 13 tables are written exclusively from server-side `storage.*` methods that pass `tenantId`.)
- ❌ Any client code.
- ❌ Any RLS policy in `scripts/applyRlsPolicies.ts`.

---

## 3. Diff plan (what the edit will look like)

13 single-line replacements in `shared/schema.ts`. Every edit is the same shape:

```diff
- tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
+ tenantId: varchar("tenant_id").references(() => tenants.id),
```

By line number (after edit, line numbers stay the same — same number of characters span the same number of lines):

```
line 68    entities.tenantId
line 100   portfolios.tenantId
line 198   peers.tenantId
line 307   themes.tenantId
line 419   privateInvestments.tenantId
line 453   privateEquityFunds.tenantId
line 516   mfPortfolioSnapshots.tenantId
line 566   mfPerformanceTrackers.tenantId
line 796   aiInsights.tenantId
line 847   debtFunds.tenantId
line 881   insurancePolicies.tenantId
line 910   fixedIncomeHoldings.tenantId
line 969   manualPortfolios.tenantId
```

After the edit:
- `npm run db:push` against **dev** — applies `ALTER TABLE ... ALTER COLUMN tenant_id DROP NOT NULL` to the 13 dev tables. Dev rows already have `tenant_id` populated, so existing data is untouched.
- `npm run db:rls` — re-applies RLS policies in dev (idempotent). No prod impact.
- Sanity check via `psql` that dev still has data and the constraint was dropped.

After dev verification, **you** (not the agent) click Publish. Replit's diff then applies to prod:
- CREATE: `tenants`, `tenant_members`, `tenant_invitations`, `tenant_settings`, `profiles`, `audit_logs`, `sif_master`, `sif_nav_history`, `sif_holdings_disclosure`, `sif_disclosure_event`, `sif_manager_history`.
- ALTER `users`: ADD COLUMN `is_system_admin BOOLEAN NOT NULL DEFAULT false`.
- ALTER 24 existing tables: ADD COLUMN `tenant_id VARCHAR REFERENCES tenants(id)`. **All nullable**, because the 13 loosened ones say so, and the other 11 (the 0-row tables + `mutual_fund_data` nullable + `audit_logs` nullable) are either still nullable in dev or empty. Wait — see correction below.

> ⚠️ **Clarification.** The 10 zero-row tables would still ship with `NOT NULL` because their dev schema retains `.notNull()`. That is intentional and safe — `ADD COLUMN tenant_id ... NOT NULL` against an empty prod table succeeds. So Publish #1's net effect on `tenant_id` columns is:
>
> - 13 tables (the §1 list): added as **nullable**
> - 10 zero-row tables: added as **NOT NULL** (succeeds because there are no rows)
> - `mutual_fund_data`: added as nullable (already nullable in dev)
> - `audit_logs`: created with nullable `tenant_id` (already nullable in dev)
> - 5 SIF tables: no `tenant_id` at all

---

## 4. Prod row counts requiring backfill (from §4 of audit)

Re-stating only the 13 tables that get loosened, for traceability. These are the rows Step 3 will UPDATE to set `tenant_id = <Default Workspace id>`:

```
entities                  14
portfolios                16
peers                     162
themes                    7
private_investments       11
private_equity_funds      2
mf_portfolio_snapshots    2
mf_performance_trackers   2
ai_insights               3
debt_funds                32
insurance_policies        1
fixed_income_holdings     1
manual_portfolios         1
                         ----
TOTAL                     254
```

`mutual_fund_data` (44 prod rows) is intentionally **not** in the backfill — it stays nullable per the existing dev schema. Confirm in Step 3 whether you want those rows assigned to Default Workspace or left as shared/global with NULL.

---

## 5. What will be restored to `NOT NULL` in Step 3

After Step 2's publish completes and the backfill is verified to leave **zero** NULL `tenant_id` rows in the 13 tables, Step 3 will:

1. Revert `shared/schema.ts` so all 13 lines listed in §1 are exactly as they are today (with `.notNull()` reinstated).
2. `npm run db:push` against dev (`ALTER COLUMN ... SET NOT NULL` — safe because dev rows have values).
3. Publish again. Replit's diff sends the same `SET NOT NULL` ALTERs to prod, which now succeed because every row has a value.

Step 3 will be written as its own document (`STEP_3_TIGHTEN_TENANT_ID_PLAN.md`) once Steps 1–2 are approved and applied. No `.notNull()` is removed beyond the 13 in §1, so the diff in Step 3 is exactly the inverse of Step 1's diff.

---

## 6. Rollback plan

### If you reject this plan
Do nothing. The file is unchanged.

### Between the edit and `db:push` in dev
`git checkout -- shared/schema.ts` reverts the change. Dev DB has not yet been touched.

### After `db:push` in dev, before Publish
Two options:
- **Forward**: re-add `.notNull()` to the 13 lines, `db:push` again — dev rows have values, so `SET NOT NULL` succeeds. Then proceed normally.
- **Backward (Replit checkpoint rollback)**: roll back to the checkpoint created right before this edit. Both code and dev DB schema revert together. (See `.local/skills/diagnostics`.)

### After Publish #1, before backfill
- The only schema change in prod is **additive** (new tables, new nullable columns, `users.is_system_admin DEFAULT false`). No existing prod data has been modified.
- If you decide to abort, leave prod as-is. The app continues to function for read paths; tenant-aware writes will fail (because the tenant tables exist but no rows do). To fully back out, restore from the on-demand backup taken before Publish #1 (see `PRODUCTION_MIGRATION_SAFETY_AUDIT.md` §6 Step 0).

### After backfill, before Publish #2
- Backfill is wrapped in `BEGIN; ... COMMIT;` — `ROLLBACK;` undoes it pre-commit.
- Post-commit, the on-demand backup is still the canonical restore path.

### After Publish #2
- Standard Replit production snapshot rollback restores to the pre-Publish-#2 state (which still has the new tenant tables and nullable `tenant_id` columns from Publish #1). From there, you can re-loosen and try again.

---

## 7. Pre-flight checklist before I start editing (when you approve)

- [ ] You have read this document and approve Step 1
- [ ] You confirm no other agent / no other branch is modifying `shared/schema.ts` right now
- [ ] You agree that **after** this edit I will:
  1. Run `npm run db:push` against dev only
  2. Run `npm run db:rls` (idempotent)
  3. Verify the 13 columns are now nullable in dev via `psql`
  4. Verify dev row counts on the 13 tables are unchanged
  5. Report back with results
- [ ] You retain control of clicking Publish — I will **not** trigger the publish.

When you reply with explicit approval (e.g. "approved, proceed with Step 1 edits"), I will execute exactly the 13 edits listed in §3 and the dev-only verification in this checklist. Nothing else.
