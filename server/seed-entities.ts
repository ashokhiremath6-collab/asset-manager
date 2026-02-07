import { db } from "./db";
import { entities, entityAliases, companies, equityHoldings } from "@shared/schema";
import { eq, sql } from "drizzle-orm";

const CANONICAL_ENTITIES = [
  { name: "Ashok Hiremath", aliases: ["Ashok", "A Hiremath", "Ashok H"] },
  { name: "Chitra Hiremath", aliases: ["Chitra", "C Hiremath", "Chitra H"] },
  { name: "Cellular Family Trust", aliases: ["Cellular", "Cellular Trust"] },
  { name: "Cosmos Family Trust", aliases: ["Cosmos", "Cosmos Trust"] },
  { name: "Astec Crop Care Pvt Ltd", aliases: ["Astec", "Astec Crop Care", "Astec Crop"] },
  { name: "Cabernet Trading and Advisors LLP", aliases: ["Cabernet", "Cabernet Trading"] },
];

export async function seedEntities() {
  for (const e of CANONICAL_ENTITIES) {
    const existing = await db.select().from(entities).where(eq(entities.name, e.name));
    if (existing.length === 0) {
      const [created] = await db.insert(entities).values({ name: e.name }).returning();
      for (const alias of e.aliases) {
        const existingAlias = await db.select().from(entityAliases).where(eq(entityAliases.alias, alias));
        if (existingAlias.length === 0) {
          await db.insert(entityAliases).values({ entityId: created.id, alias });
        }
      }
    }
  }
}

const TICKER_MAP: Record<string, { ticker: string; sector?: string }> = {
  "Astec Lifesciences Ltd.": { ticker: "ASTEC", sector: "Chemicals" },
  "Faze Three Ltd.": { ticker: "FAZETHREE", sector: "Textiles" },
  "Cholamandalam Financial Holdings Ltd.": { ticker: "CHOLAHLDNG", sector: "Financial Services" },
  "Borosil Ltd": { ticker: "BOROSIL", sector: "Consumer Goods" },
  "Siemens Ltd.": { ticker: "SIEMENS", sector: "Capital Goods" },
  "Hikal Ltd.": { ticker: "HIKAL", sector: "Chemicals" },
  "IOL Chemicals & Pharmaceuticals Ltd.": { ticker: "IOLCP", sector: "Pharmaceuticals" },
  "Triveni Engineering & Industries Ltd.": { ticker: "TRIVENI", sector: "Sugar / Engineering" },
  "PCBL Limited": { ticker: "PCBL", sector: "Chemicals" },
  "GMR Airports Limited": { ticker: "GMRAIRPORT", sector: "Infrastructure" },
  "Zee Entertainment Enterprises Ltd.": { ticker: "ZEEL", sector: "Media" },
  "NBCC (India) Ltd.": { ticker: "NBCC", sector: "Construction" },
  "Patel Engineering Ltd.": { ticker: "PATELENG", sector: "Construction" },
  "Network 18 Media & Investment Ltd.": { ticker: "NETWORK18", sector: "Media" },
  "Hindustan Construction Company Ltd.": { ticker: "HCC", sector: "Construction" },
  "The South Indian Bank Ltd.": { ticker: "SOUTHBANK", sector: "Banking" },
  "Swiggy Ltd": { ticker: "SWIGGY", sector: "Internet / Food Tech" },
  "ITC Hotels Ltd": { ticker: "ITCHOTELS", sector: "Hotels" },
  "Dr Agarwals Eye Hospital Ltd.": { ticker: "DRAGEYE", sector: "Healthcare" },
  "Entero Healthcare Solutions Ltd": { ticker: "ENTERO", sector: "Healthcare" },
  "Aeroflex Industries Ltd": { ticker: "AEROFLEX", sector: "Manufacturing" },
  "Electrotherm (India) Ltd.": { ticker: "ELECTHERM", sector: "Capital Goods" },
  "Eiko Lifesciences Ltd": { ticker: "EIKOEQ", sector: "Chemicals" },
  "FINO PAYTECH LIMITED": { ticker: "FINOPB", sector: "Fintech" },
  "SG Mart Ltd": { ticker: "SGMART", sector: "Building Materials" },
  "Jyoti Structures Ltd.": { ticker: "JYOTISTRUC", sector: "Capital Goods" },
};

export async function seedCompaniesFromHoldings() {
  const holdingNames = await db
    .selectDistinct({ companyName: equityHoldings.companyName })
    .from(equityHoldings);

  for (const row of holdingNames) {
    const name = row.companyName;
    const existing = await db.select().from(companies).where(eq(companies.name, name));
    if (existing.length > 0) continue;

    const mapping = TICKER_MAP[name];
    await db.insert(companies).values({
      name,
      ticker: mapping?.ticker || null,
      sector: mapping?.sector || null,
      exchange: mapping ? "NSE" : null,
      market: mapping ? "India" : null,
      currency: "INR",
    });
  }
  console.log(`[seed] Seeded ${holdingNames.length} companies from holdings`);
}
