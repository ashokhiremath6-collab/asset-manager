/**
 * Idempotent seed: creates the Hiremath family groups for the production tenant.
 * Run: npx tsx scripts/seedFamilyGroups.ts
 */
import { db } from "../server/db";
import { familyGroups, familyGroupMembers } from "../shared/schema";
import { eq, and } from "drizzle-orm";

const TENANT_ID = "48066410-fa26-4e61-b448-fb1cb7b7349c";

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
  console.log("Seeding family groups for tenant:", TENANT_ID);

  for (const g of GROUPS) {
    // Check if group already exists
    const existing = await db
      .select()
      .from(familyGroups)
      .where(
        and(
          eq(familyGroups.tenantId, TENANT_ID),
          eq(familyGroups.name, g.name)
        )
      );

    let groupId: string;
    if (existing.length > 0) {
      groupId = existing[0].id;
      console.log(`  Group already exists: "${g.name}" (${groupId})`);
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
      console.log(`  Created group: "${g.name}" (${groupId})`);
    }

    for (const entityName of g.members) {
      const existing = await db
        .select()
        .from(familyGroupMembers)
        .where(
          and(
            eq(familyGroupMembers.groupId, groupId),
            eq(familyGroupMembers.entityName, entityName)
          )
        );
      if (existing.length === 0) {
        await db.insert(familyGroupMembers).values({ groupId, entityName });
        console.log(`    + ${entityName}`);
      } else {
        console.log(`    . ${entityName} (already exists)`);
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
