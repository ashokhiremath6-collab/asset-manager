import { db } from "./db";
import { familyGroups, familyGroupMembers, portfolios, tenants } from "../shared/schema";
import { eq, and } from "drizzle-orm";

// Old-name → new-name migrations applied in place before upserting.
const RENAMES: Record<string, string> = {
  "Ashok Hiremath Family": "Hiremath Family",
};

const GROUPS = [
  {
    name: "Hiremath Family",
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

export async function seedFamilyGroups(): Promise<void> {
  const rows = await db.select().from(tenants).limit(1);
  if (!rows.length) return;
  const TENANT_ID = rows[0].id;

  const groupIdByName = new Map<string, string>();

  // Apply renames in place so re-seeding doesn't create duplicates.
  for (const [oldName, newName] of Object.entries(RENAMES)) {
    const [oldRow] = await db
      .select()
      .from(familyGroups)
      .where(and(eq(familyGroups.tenantId, TENANT_ID), eq(familyGroups.name, oldName)));
    if (!oldRow) continue;
    const [newRow] = await db
      .select()
      .from(familyGroups)
      .where(and(eq(familyGroups.tenantId, TENANT_ID), eq(familyGroups.name, newName)));
    if (newRow) continue; // both exist — leave data alone rather than guess
    await db.update(familyGroups).set({ name: newName }).where(eq(familyGroups.id, oldRow.id));
    console.log(`[seed] Family group renamed: "${oldName}" → "${newName}"`);
  }

  for (const g of GROUPS) {
    const existing = await db
      .select()
      .from(familyGroups)
      .where(and(eq(familyGroups.tenantId, TENANT_ID), eq(familyGroups.name, g.name)));

    let groupId: string;
    if (existing.length > 0) {
      groupId = existing[0].id;
    } else {
      const [inserted] = await db
        .insert(familyGroups)
        .values({
          tenantId: TENANT_ID,
          name: g.name,
          color: g.color,
          displayOrder: g.displayOrder,
          isConsolidated: g.isConsolidated,
        })
        .returning();
      groupId = inserted.id;
      console.log(`[seed] Family group created: "${g.name}"`);
    }
    groupIdByName.set(g.name, groupId);

    for (const entityName of g.members) {
      const existingMember = await db
        .select()
        .from(familyGroupMembers)
        .where(
          and(
            eq(familyGroupMembers.groupId, groupId),
            eq(familyGroupMembers.entityName, entityName)
          )
        );
      if (existingMember.length === 0) {
        await db
          .insert(familyGroupMembers)
          .values({ groupId, tenantId: TENANT_ID, entityName });
        console.log(`[seed]   + member "${entityName}"`);
      } else if (!existingMember[0].tenantId) {
        await db
          .update(familyGroupMembers)
          .set({ tenantId: TENANT_ID })
          .where(eq(familyGroupMembers.id, existingMember[0].id));
      }
    }
  }

  // These portfolio types all belong to Ashok Hiremath Family by default
  // (entity-based matching via memberMap handles per-person portfolios that carry entityId)
  const ASHOK_TYPE_DEFAULTS = [
    "FOREIGN_STOCKS",      // LRS
    "IIFL",                // IIFL
    "PROMOTER",            // Promoter investments
    "PRIVATE_INVESTMENT",  // Private investments
    "PRIVATE_EQUITY",      // Private equity / PE funds
    "REAL_ESTATE",         // Real estate
    "SHORT_TERM_FUNDS",    // Short term funds
    "BANK_CASH",           // Bank & cash
    "DIRECT_EQUITY",       // Direct stocks (Varun override runs after to reclaim his)
  ];

  const ashokGroupId = groupIdByName.get("Hiremath Family");
  if (ashokGroupId) {
    for (const pType of ASHOK_TYPE_DEFAULTS) {
      const matched = await db
        .select()
        .from(portfolios)
        .where(and(eq(portfolios.tenantId, TENANT_ID), eq(portfolios.type, pType)));
      for (const p of matched) {
        if (p.familyGroupId !== ashokGroupId) {
          await db.update(portfolios).set({ familyGroupId: ashokGroupId }).where(eq(portfolios.id, p.id));
          console.log(`[seed] "${p.name}" (${pType}) → Ashok Hiremath Family`);
        }
      }
    }
  }

  // Varun's Direct Equity portfolios → Varun Hiremath
  const varunGroupId = groupIdByName.get("Varun Hiremath");
  if (varunGroupId) {
    const de = await db
      .select()
      .from(portfolios)
      .where(and(eq(portfolios.tenantId, TENANT_ID), eq(portfolios.type, "DIRECT_EQUITY")));
    for (const p of de) {
      const nameLower = p.name.toLowerCase();
      const mgr = (p.manager ?? "").toLowerCase();
      if (nameLower.includes("varun") || mgr.includes("varun")) {
        if (p.familyGroupId !== varunGroupId) {
          await db.update(portfolios).set({ familyGroupId: varunGroupId }).where(eq(portfolios.id, p.id));
          console.log(`[seed] Direct equity "${p.name}" → Varun Hiremath`);
        }
      }
    }
  }
}
