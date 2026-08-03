import { db } from "../server/db";
import { entities } from "../shared/schema";
import { ilike } from "drizzle-orm";

async function main() {
  // Find the tenant by looking up an existing Hiremath entity
  const existing = await db.select().from(entities).where(ilike(entities.name, "%hiremath%"));
  console.log("Existing Hiremath entities:", JSON.stringify(existing, null, 2));

  if (existing.length === 0) {
    console.error("No existing Hiremath entity found — cannot determine tenant");
    process.exit(1);
  }

  const { tenantId, userId } = existing[0];
  console.log(`\nUsing tenantId=${tenantId}, userId=${userId}`);

  // Check Varun doesn't already exist
  const alreadyExists = existing.find(e => e.name.toLowerCase().includes("varun"));
  if (alreadyExists) {
    console.log("Varun Hiremath already exists:", alreadyExists);
    process.exit(0);
  }

  const [created] = await db.insert(entities).values({
    name: "Varun Hiremath",
    panNumber: null,
    userId,
    tenantId,
  }).returning();

  console.log("\nCreated:", JSON.stringify(created, null, 2));
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
