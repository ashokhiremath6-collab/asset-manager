import { db } from "./db";
import { entities, entityAliases } from "@shared/schema";
import { eq } from "drizzle-orm";

const CANONICAL_ENTITIES = [
  { name: "Ashok Hiremath", aliases: ["Ashok", "A Hiremath", "Ashok H"] },
  { name: "Chitra Hiremath", aliases: ["Chitra", "C Hiremath", "Chitra H"] },
  { name: "Cellular Trust", aliases: ["Cellular"] },
  { name: "Cosmos Family Trust", aliases: ["Cosmos", "Cosmos Trust"] },
  { name: "Astec Crop Care Pvt Ltd", aliases: ["Astec", "Astec Crop Care", "Astec Crop"] },
];

export async function seedEntities() {
  for (const e of CANONICAL_ENTITIES) {
    const existing = await db.select().from(entities).where(eq(entities.name, e.name));
    if (existing.length === 0) {
      const [created] = await db.insert(entities).values({ name: e.name }).returning();
      for (const alias of e.aliases) {
        await db.insert(entityAliases).values({ entityId: created.id, alias });
      }
    }
  }
}
