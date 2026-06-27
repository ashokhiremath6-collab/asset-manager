---
name: Workspace sharing / tenant model
description: How data sharing between app users actually works (single shared workspace, invite-only membership).
---

# Workspace sharing model

The app is effectively a **single shared workspace**: there is one tenant ("Default Workspace"), and all existing users are members of it (one owner, the rest admins). Users who appear to "share data" do so because they are all members of this one tenant.

**New registrants get NO tenant membership** — `/api/register` creates only a user row, no `tenant_members` row. A user with zero memberships hits `resolveActiveTenantId` → 403, so the app renders blank for them. This is the intended safe default: the public registration URL means auto-adding registrants would expose private financials to any stranger who signs up.

**To share with someone = add them to the tenant** via `tenant_members` with a role. Role→capability mapping (hierarchy viewer < analyst < admin < owner):
- viewer = read-only
- analyst = view + **edit** (every write endpoint app-wide gates on `analyst`)
- admin = edit + manage access (add/remove members)

**Why:** Investigated when asked to let owner share portfolios + research pages with another user "view and edit". The right grant for view+edit is the `analyst` role, surfaced through the `/api/workspace/members` endpoints + Sharing & Access page.

**How to apply:** Forecasting & Forensics need no membership — they serve public computed data to any logged-in user (free-type ticker). Only tenant-owned data (portfolios, notes, watchlists, etc.) is gated behind membership. The deployed app uses a SEPARATE production database, so app accounts created against the published URL (e.g. an invited user) won't appear in the dev DB.
