// Scripted check: the Dashboard grand total for a family-group selection must
// match that group's bucket on the Family Summary page.
//
// The sidebar master filter (client/src/contexts/EntityFilterContext.tsx)
// resolves a family group to entityIds by NAME (family_group_members stores
// entityName strings) and gives the primary (non-Supriya/Varun) group the
// unassigned bucket via includeUnassigned=1. The Family Summary route applies
// the same name-matching + primary-group fallback server-side. A regression
// on either side silently shows different totals for the same group on the
// Dashboard vs the Family Summary. This script exercises both real routes
// in-process (same DB, stubbed auth) and asserts, for every family group:
//
//   /api/dashboard?entityIds=<group members>[&includeUnassigned=1] .totalValue
//     ≈ /api/family-groups/summary → groups[<group>].totalCurrent
//
// If the environment has no matching data (fresh dev DB), it seeds a small
// deterministic fixture — member-tagged portfolios plus an UNTAGGED one that
// must land in the primary group's bucket on both sides — and cleans it up.
//
// Run with: npx tsx scripts/verifyFamilyGroupTotals.ts
// Exits non-zero on mismatch.

import express from "express";
import { createServer } from "http";
import { db, pool } from "../server/db";
import { users, tenantMembers, entities, portfolios, snapshots, equityLineHoldings } from "../shared/schema";
import { eq, inArray } from "drizzle-orm";
import { registerRoutes } from "../server/routes";

// Totals may drift slightly between the two routes because the Dashboard
// re-prices listed equities with live quotes while the Family Summary uses
// holding/snapshot values refreshed on its own cadence. Allow a small
// relative tolerance; a bucketing regression is orders of magnitude larger.
const REL_TOLERANCE = 0.005; // 0.5%

const norm = (s: string) => s.trim().toLowerCase();
const FIXTURE_TAG = "[totals-parity-fixture]";

async function main() {
  // ── Act as the tenant owner (falls back to any tenant member/user) ──
  const allUsers = await db.select().from(users);
  if (allUsers.length === 0) throw new Error("No users in database");
  const memberships = await db.select().from(tenantMembers);
  const ownerMembership =
    memberships.find((m) => m.role === "owner") ?? memberships[0];
  const owner =
    (ownerMembership && allUsers.find((u) => u.id === ownerMembership.userId)) ??
    allUsers[0];
  console.log(`[check] Acting as user: ${owner.username}`);
  const tenantId = ownerMembership?.tenantId ?? null;

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = owner;
    req.isAuthenticated = () => true;
    next();
  });
  const httpServer = createServer(app);
  await registerRoutes(httpServer, app);

  const port = await new Promise<number>((resolve) => {
    httpServer.listen(0, "127.0.0.1", () => {
      resolve((httpServer.address() as any).port);
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const getJson = async (path: string) => {
    const r = await fetch(base + path);
    if (!r.ok) throw new Error(`${path} → HTTP ${r.status}: ${await r.text()}`);
    return r.json();
  };

  // ── Fixture: seed member-tagged + untagged portfolios when the DB is empty ──
  const fixtureIds = { entities: [] as string[], portfolios: [] as string[], snapshots: [] as string[], equityLines: [] as string[] };
  const seedFixture = async (memberNames: string[]) => {
    console.log(`[fixture] Seeding parity fixture (members: ${memberNames.join(", ")})`);
    const mk = async (name: string | null, value: number) => {
      let entityId: string | null = null;
      if (name) {
        const [ent] = await db.insert(entities).values({ name, userId: owner.id, tenantId }).returning();
        fixtureIds.entities.push(ent.id);
        entityId = ent.id;
      }
      const [p] = await db.insert(portfolios).values({
        name: `${FIXTURE_TAG} ${name ?? "Untagged"} PMS`,
        type: "PMS", currency: "INR", entityId, userId: owner.id, tenantId,
      }).returning();
      fixtureIds.portfolios.push(p.id);
      const [s] = await db.insert(snapshots).values({
        portfolioId: p.id, asOfDate: "2026-08-01", totalValue: value, sourceName: FIXTURE_TAG,
      }).returning();
      fixtureIds.snapshots.push(s.id);
    };
    let v = 1_000_000;
    for (const name of memberNames) await mk(name, (v += 500_000));
    // Untagged portfolio: must land in the primary group's bucket on BOTH the
    // Family Summary and a Dashboard filter with includeUnassigned=1.
    await mk(null, 750_000);
    // Misspelled free-text equity-line row (the "Astec Crop Care" vs
    // "Astec Crop Care Pvt Ltd" case): entityName matches NO known entity, so
    // it must fall back to the primary group's bucket on BOTH surfaces.
    const misspelled = `${memberNames[0]} (misspeled)`;
    const [el] = await db.insert(equityLineHoldings).values({
      bucket: "CASH", name: `${FIXTURE_TAG} Bank Cash`, entityName: misspelled,
      currentValue: 840_000, userId: owner.id, tenantId,
    }).returning();
    fixtureIds.equityLines.push(el.id);
  };
  const cleanupFixture = async () => {
    if (fixtureIds.equityLines.length) await db.delete(equityLineHoldings).where(inArray(equityLineHoldings.id, fixtureIds.equityLines));
    if (fixtureIds.snapshots.length) await db.delete(snapshots).where(inArray(snapshots.id, fixtureIds.snapshots));
    if (fixtureIds.portfolios.length) await db.delete(portfolios).where(inArray(portfolios.id, fixtureIds.portfolios));
    if (fixtureIds.entities.length) await db.delete(entities).where(inArray(entities.id, fixtureIds.entities));
    if (fixtureIds.portfolios.length) console.log("[fixture] Cleaned up parity fixture");
  };

  let failures = 0;
  let checked = 0;
  try {
    // ── Resolve members exactly like the client master filter ──
    const fg = await getJson("/api/family-groups");
    const members: any[] = fg.members || [];
    let allEntities: any[] = await getJson("/api/entities");

    // If no member entity resolves by name (fresh DB), seed a fixture for the
    // primary + one branch group so the check is not vacuous.
    const anyResolvable = allEntities.some((e) =>
      members.some((m) => norm(m.entityName) === norm(e.name))
    );
    if (!anyResolvable) {
      const primaryMembers = members
        .filter((m) => (fg.groups || []).some((g: any) => g.id === m.groupId && !g.isConsolidated))
        .slice(0, 3)
        .map((m) => m.entityName);
      if (primaryMembers.length === 0) throw new Error("No family-group members to build a fixture from");
      await seedFixture(primaryMembers);
      allEntities = await getJson("/api/entities");
    }

    const summary = await getJson("/api/family-groups/summary");
    const groups: any[] = summary.groups || [];
    if (groups.length === 0) throw new Error("No family groups in summary");

    for (const group of groups) {
      const memberNames = new Set(
        members.filter((m) => m.groupId === group.id).map((m) => norm(m.entityName))
      );
      const entityIds = allEntities
        .filter((e) => memberNames.has(norm(e.name)))
        .map((e) => e.id);
      // Primary (non-Supriya/Varun) branch owns the unassigned bucket —
      // mirrors EntityFilterContext.
      const includeUnassigned = !["supriya", "varun"].some((k) =>
        group.name.toLowerCase().includes(k)
      );
      if (entityIds.length === 0) {
        // No resolvable members ⇒ the sidebar filter sends no entityIds for
        // this group; the summary bucket should then be 0 too (unless it is
        // the primary group holding only unassigned rows — not comparable).
        console.log(`[skip] ${group.name}: no member entities resolved by name`);
        continue;
      }

      const qs = `entityIds=${entityIds.join(",")}${includeUnassigned ? "&includeUnassigned=1" : ""}`;
      const dash = await getJson(`/api/dashboard?${qs}`);

      const dashTotal = Number(dash.totalValue) || 0;
      const summaryTotal = Number(group.totalCurrent) || 0;
      const diff = Math.abs(dashTotal - summaryTotal);
      const rel = summaryTotal > 0 ? diff / summaryTotal : (dashTotal > 0 ? 1 : 0);
      const ok = rel <= REL_TOLERANCE;
      checked++;
      console.log(
        `[${ok ? "PASS" : "FAIL"}] ${group.name}${includeUnassigned ? " (+unassigned)" : ""}: ` +
        `dashboard=₹${dashTotal.toLocaleString("en-IN")} summary=₹${summaryTotal.toLocaleString("en-IN")} ` +
        `diff=₹${diff.toLocaleString("en-IN")} (${(rel * 100).toFixed(3)}%)`
      );
      if (!ok) failures++;
    }
  } finally {
    await cleanupFixture();
    httpServer.close();
  }

  if (failures > 0) {
    console.error(`\n${failures} group(s) mismatched beyond ${REL_TOLERANCE * 100}% tolerance`);
    process.exit(1);
  }
  if (checked === 0) {
    console.error("\nNo group could be checked — check is vacuous, treating as failure");
    process.exit(1);
  }
  console.log(`\nAll ${checked} family-group total(s) match the Family Summary buckets ✔`);
  await pool.end();
  process.exit(0);
}

main().catch((e) => {
  console.error("[check] Error:", e);
  process.exit(1);
});
