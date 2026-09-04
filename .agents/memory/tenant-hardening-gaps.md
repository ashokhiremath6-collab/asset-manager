---
name: Multi-tenant hardening gaps
description: Known gaps in tenant isolation the user wants kept in mind for all future work (fix deferred)
---

User decision (reaffirmed 04-Sep-2026): foundation gaps acknowledged and
remediation parked for now — but ALL future work must bear them in mind and
must not widen them. The deferred review also covers canonical entity/asset
classification, date-correct historical snapshots, and atomic evidence-backed
imports; tenant isolation remains the first dependency when work resumes.

Known gaps:
- RLS covers only 7 tables (goals, watchlist, notes, decisions, triggers,
  catalysts, rebalance_targets). Holdings, snapshots, and most other
  tenant-owned tables rely solely on app-level checks (ownership resolved
  via parent portfolio).
- Some legacy routes still filter by user_id instead of tenant_id
  (older reporting/dashboard paths); safe today only because everyone is
  in one shared tenant.
- Registration creates no tenant membership (invite-only single shared
  workspace); multi-tenant paths are not battle-tested with unrelated
  tenants.

**How to apply:** For any new feature, follow replit.md multi-tenant rules
strictly (tenant_id server-side, resolveActiveTenantId, role checks,
assertRecordBelongsToTenant). Never add new user_id-only filtering for
tenant-owned data. When touching legacy user-filtered routes anyway,
prefer migrating them to tenant filtering. Do not enable new RLS unless
asked, but design schemas/queries so RLS can be added later (tenant_id
directly on new tables, not only via parent).
