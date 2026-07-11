/**
 * Idempotent seed: creates the Hiremath family groups for the production tenant
 * and sets family_group_id overrides on LRS and Varun's direct equity portfolios.
 * Run: npx tsx scripts/seedFamilyGroups.ts
 */
import { db } from "../server/db";
import { familyGroups, familyGroupMembers, portfolios, tenants } from "../shared/schema";
import { eq, and, isNull } from "drizzle-orm";

async function resolveTenantId(): Promise<string> {
  const rows = await db.select().from(tenants).limit(1);
  if (!rows.length) throw new Error("No tenants found in database");
  return rows[0].id;
}

const GROUPS = [
  {
    name: "Ashok Hiremath Family",
    color: "#10b981",
    displayOrder: 0,
    isConsolidated: false,
    members: [
      "Ashok Hiremath",
      "Chitra Hiremath",
      "Cellular Family Trust",
      "Cosmos Family Trust",
      "Cabernet Trading and Advisors LLP",
      "Astec Crop Care Pvt Ltd",
    ],
  },
  {
    name: "Supriya Hiremath",
    color: "#8b5cf6",
    displayOrder: 1,
    isConsolidated: false,
    members: ["Supriya Sahil Vora"],
  },
  {
    name: "Varun Hiremath",
    color: "#3b82f6",
    displayOrder: 2,
    isConsolidated: false,
    members: ["Varun Hiremath"],
  },
  {
    name: "Hiremath Family Consolidated",
    color: "#f59e0b",
    displayOrder: 99,
    isConsolidated: true,
    members: [],
  },
];

async function seed() {
  const TENANT_ID = await resolveTenantId();
  console.log("Seeding family groups for tenant:", TENANT_ID);

  const groupIdByName = new Map<string, string>();

  for (const g of GROUPS) {
    const existing = await db
      .select()
      .from(familyGroups)
      .where(and(eq(familyGroups.tenantId, TENANT_ID), eq(familyGroups.name, g.name)));

    let groupId: string;
    if (existing.length > 0) {
      groupId = existing[0].id;
      console.log(`  Group already exists: "${g.name}" (${groupId})`);
    } else {
      const [inserted] = await db
        .insert(familyGroups)
        .values({ tenantId: TENANT_ID, name: g.name, color: g.color, displayOrder: g.displayOrder, isConsolidated: g.isConsolidated })
        .returning();
      groupId = inserted.id;
      console.log(`  Created group: "${g.name}" (${groupId})`);
    }
    groupIdByName.set(g.name, groupId);

    for (const entityName of g.members) {
      const existingMember = await db
        .select()
        .from(familyGroupMembers)
        .where(and(eq(familyGroupMembers.groupId, groupId), eq(familyGroupMembers.entityName, entityName)));
      if (existingMember.length === 0) {
        await db.insert(familyGroupMembers).values({ groupId, tenantId: TENANT_ID, entityName });
        console.log(`    + ${entityName}`);
      } else {
        // Ensure tenantId is set on any legacy rows that were seeded before the column existed
        if (!existingMember[0].tenantId) {
          await db.update(familyGroupMembers)
            .set({ tenantId: TENANT_ID })
            .where(eq(familyGroupMembers.id, existingMember[0].id));
          console.log(`    . ${entityName} (backfilled tenantId)`);
        } else {
          console.log(`    . ${entityName} (already exists)`);
        }
      }
    }
  }

  // ── Portfolio overrides ─────────────────────────────────────────────────────
  // 1. All LRS (FOREIGN_STOCKS) portfolios → Ashok Hiremath Family
  const ashokGroupId = groupIdByName.get("Ashok Hiremath Family");
  if (ashokGroupId) {
    const lrsPortfolios = await db
      .select()
      .from(portfolios)
      .where(and(eq(portfolios.tenantId, TENANT_ID), eq(portfolios.type, "FOREIGN_STOCKS")));
    for (const p of lrsPortfolios) {
      if (p.familyGroupId !== ashokGroupId) {
        await db.update(portfolios).set({ familyGroupId: ashokGroupId }).where(eq(portfolios.id, p.id));
        console.log(`  LRS portfolio "${p.name}" → Ashok Hiremath Family`);
      } else {
        console.log(`  LRS portfolio "${p.name}" already assigned`);
      }
    }
  }

  // 2. Varun's Direct Equity portfolios → Varun Hiremath
  // Match by portfolios whose name contains "Varun" OR whose entityId maps to the "Varun Hiremath" entity
  const varunGroupId = groupIdByName.get("Varun Hiremath");
  if (varunGroupId) {
    const allDirectEquity = await db
      .select()
      .from(portfolios)
      .where(and(eq(portfolios.tenantId, TENANT_ID), eq(portfolios.type, "DIRECT_EQUITY")));

    for (const p of allDirectEquity) {
      const nameUpper = p.name.toLowerCase();
      const managerLower = (p.manager || "").toLowerCase();
      if (nameUpper.includes("varun") || managerLower.includes("varun")) {
        if (p.familyGroupId !== varunGroupId) {
          await db.update(portfolios).set({ familyGroupId: varunGroupId }).where(eq(portfolios.id, p.id));
          console.log(`  Direct equity "${p.name}" → Varun Hiremath`);
        } else {
          console.log(`  Direct equity "${p.name}" already assigned to Varun`);
        }
      }
    }
  }

  console.log("Done.");
  process.exit(0);
}

seed().catch((e) => {
  console.error(e);
  process.exit(1);
});
