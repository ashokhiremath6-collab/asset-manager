/**
 * Phase 2 backfill — create Default Workspace and link all existing users.
 *
 * Safe to run multiple times (fully idempotent).
 *
 * Run:
 *   npx tsx scripts/backfillDefaultTenant.ts
 */

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, and } from "drizzle-orm";
import * as schema from "../shared/schema";

// ── The hardcoded admin UUID used in routes.ts ──────────────────────────────
// If a user with this ID exists, they become the tenant "owner".
// If not found, all users are assigned "admin" and a warning is printed.
const ROUTES_ADMIN_UUID = "c06e9493-9ccd-4578-aa88-276bed0fa12c";

const DEFAULT_TENANT = {
  name: "Default Workspace",
  slug: "default-workspace",
  status: "active" as const,
  plan: "internal",
};

const DEFAULT_SETTINGS = {
  currency: "INR",
  defaultForecastYears: 3,
  createdByMigration: true,
};

// ── Counters ────────────────────────────────────────────────────────────────
let tenantsCreated = 0;
let profilesCreated = 0;
let membershipsCreated = 0;
let settingsCreated = 0;

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL environment variable is not set");
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool, { schema });

  try {
    // ── 1. Create or retrieve the default tenant ──────────────────────────
    let tenant = await db.query.tenants.findFirst({
      where: eq(schema.tenants.slug, DEFAULT_TENANT.slug),
    });

    if (!tenant) {
      [tenant] = await db
        .insert(schema.tenants)
        .values(DEFAULT_TENANT)
        .returning();
      tenantsCreated++;
      console.log(`[tenants]  Created "Default Workspace" (id: ${tenant.id})`);
    } else {
      console.log(`[tenants]  Already exists (id: ${tenant.id}) — skipped`);
    }

    const tenantId = tenant.id;

    // ── 2. Fetch all existing users ───────────────────────────────────────
    const allUsers = await db.query.users.findMany();
    console.log(`[users]    Found ${allUsers.length} user(s)`);

    const adminUser = allUsers.find((u) => u.id === ROUTES_ADMIN_UUID);
    if (!adminUser) {
      console.warn(
        `[WARN]     No user found with ROUTES_ADMIN_UUID (${ROUTES_ADMIN_UUID}).` +
          ` All users will be assigned role "admin". Update manually once an owner is designated.`
      );
    }

    for (const user of allUsers) {
      // ── 3. Create profile if missing ────────────────────────────────────
      const existingProfile = await db.query.profiles.findFirst({
        where: eq(schema.profiles.userId, user.id),
      });

      if (!existingProfile) {
        await db.insert(schema.profiles).values({
          userId: user.id,
          email: (user as any).email ?? null,
          fullName: (user as any).fullName ?? null,
        });
        profilesCreated++;
        console.log(`[profiles] Created profile for user "${user.username}" (${user.id})`);
      } else {
        console.log(`[profiles] Profile already exists for "${user.username}" — skipped`);
      }

      // ── 4. Create tenant membership if missing ──────────────────────────
      const existingMembership = await db.query.tenantMembers.findFirst({
        where: and(
          eq(schema.tenantMembers.tenantId, tenantId),
          eq(schema.tenantMembers.userId, user.id)
        ),
      });

      if (!existingMembership) {
        const role = user.id === ROUTES_ADMIN_UUID ? "owner" : "admin";
        await db.insert(schema.tenantMembers).values({
          tenantId,
          userId: user.id,
          role,
          status: "active",
        });
        membershipsCreated++;
        console.log(
          `[members]  Created membership for "${user.username}" as ${role}`
        );
      } else {
        console.log(
          `[members]  Membership already exists for "${user.username}" (role: ${existingMembership.role}) — skipped`
        );
      }
    }

    // ── 5. Create default tenant settings if missing ──────────────────────
    const existingSettings = await db.query.tenantSettings.findFirst({
      where: eq(schema.tenantSettings.tenantId, tenantId),
    });

    if (!existingSettings) {
      await db.insert(schema.tenantSettings).values({
        tenantId,
        settingsJson: DEFAULT_SETTINGS,
      });
      settingsCreated++;
      console.log(`[settings] Created default tenant settings`);
    } else {
      console.log(`[settings] Settings already exist — skipped`);
    }

    // ── Summary ────────────────────────────────────────────────────────────
    console.log("\n── Phase 2 backfill complete ──────────────────────────────");
    console.log(`  Tenants created:     ${tenantsCreated}`);
    console.log(`  Profiles created:    ${profilesCreated}`);
    console.log(`  Memberships created: ${membershipsCreated}`);
    console.log(`  Settings created:    ${settingsCreated}`);
    const totalCreated = tenantsCreated + profilesCreated + membershipsCreated + settingsCreated;
    if (totalCreated === 0) {
      console.log("  (All rows already existed — nothing written)");
    }
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
