import { db } from "./db";
import { entities, entityAliases, companies, equityHoldings, portfolios, snapshots } from "@shared/schema";
import { eq, sql, isNull, isNotNull } from "drizzle-orm";
import YahooFinanceDefault from "yahoo-finance2";
const yahooFinance = new YahooFinanceDefault();

const ELN_PATTERNS = [
  /\beln\b/i,
  /equity\s*linked\s*note/i,
  /structured\s*note/i,
  /structured\s*product/i,
  /\bdebenture\b/i,
  /\bncd\b/i,
  /\bbond\b/i,
];

export function isELN(companyName: string): boolean {
  return ELN_PATTERNS.some(p => p.test(companyName));
}

export function isNonResearchable(companyName: string): boolean {
  const name = companyName.trim().toLowerCase();
  return (
    name === "cash" ||
    /^cash\b/.test(name) ||
    /\bliquid\b/i.test(name) ||
    /\baif\b/i.test(name) ||
    /\baif\s*category/i.test(name) ||
    /\bwealth[- ]?bank\b/i.test(name) ||
    isELN(companyName) ||
    isMutualFundScheme(companyName) ||
    isDividendOrCash(companyName) ||
    isNumericEntry(companyName)
  );
}

export function isMutualFundScheme(companyName: string): boolean {
  const name = companyName.trim();
  return (
    /\bfund\b.*[-\s](direct|regular)\s*(plan|growth)?/i.test(name) ||
    /\bfund\b.*[-\s](growth|dividend)\s*(option)?$/i.test(name) ||
    /\bfund[-\s]*(reg|dir)\s*\(/i.test(name) ||
    /\b(etf\s*fof|index\s*fund)\b/i.test(name) ||
    /\bfund\(g\)/i.test(name) ||
    /\belss\b.*\bfund\b/i.test(name) ||
    /\bfund\s+l\s+usd\b/i.test(name) ||
    /\bpre\s*ipo\s*class\b/i.test(name) ||
    /\bmepus\b/i.test(name) ||
    /\bequities\s*fund[-\s]/i.test(name) ||
    /\bfund[-\s].*\bcumulative\b/i.test(name)
  );
}

function isDividendOrCash(companyName: string): boolean {
  const name = companyName.trim().toLowerCase();
  return (
    /\bdividend\b/i.test(name) ||
    /\binterest\s*receivable\b/i.test(name) ||
    /^years$/i.test(name.trim())
  );
}

function isNumericEntry(companyName: string): boolean {
  return /^\d+(\.\d+)?$/.test(companyName.trim());
}

const CANONICAL_ENTITIES: { name: string; aliases: string[]; pan: string }[] = [];

export async function seedEntities() {
  for (const e of CANONICAL_ENTITIES) {
    const existing = await db.select().from(entities).where(eq(entities.name, e.name));
    if (existing.length === 0) {
      const [created] = await db.insert(entities).values({ name: e.name, panNumber: e.pan }).returning();
      for (const alias of e.aliases) {
        const existingAlias = await db.select().from(entityAliases).where(eq(entityAliases.alias, alias));
        if (existingAlias.length === 0) {
          await db.insert(entityAliases).values({ entityId: created.id, alias });
        }
      }
    } else if (!existing[0].panNumber && e.pan) {
      await db.update(entities).set({ panNumber: e.pan }).where(eq(entities.id, existing[0].id));
    }
  }
}

const TICKER_MAP: Record<string, { ticker: string; screenerTicker?: string; sector?: string }> = {
  "Waaree Energies Ltd.": { ticker: "WAAREEENER.NS", screenerTicker: "WAAREEENER", sector: "Capital Goods" },
  "Waaree Energies": { ticker: "WAAREEENER.NS", screenerTicker: "WAAREEENER", sector: "Capital Goods" },
  "Waree Energy": { ticker: "WAAREEENER.NS", screenerTicker: "WAAREEENER", sector: "Capital Goods" },
  "Astec Lifesciences Ltd.": { ticker: "ASTEC", screenerTicker: "ASTEC", sector: "Chemicals" },
  "Faze Three Ltd.": { ticker: "FAZE3Q", screenerTicker: "FAZE3Q", sector: "Textiles" },
  "Cholamandalam Financial Holdings Ltd.": { ticker: "CHOLAHLDNG", screenerTicker: "CHOLAHLDNG", sector: "Financial Services" },
  "Borosil Ltd": { ticker: "BOROLTD", screenerTicker: "BOROLTD", sector: "Consumer Goods" },
  "Siemens Ltd.": { ticker: "SIEMENS", screenerTicker: "SIEMENS", sector: "Capital Goods" },
  "Hikal Ltd.": { ticker: "HIKAL", screenerTicker: "HIKAL", sector: "Chemicals" },
  "IOL Chemicals & Pharmaceuticals Ltd.": { ticker: "IOLCP", screenerTicker: "IOLCP", sector: "Pharmaceuticals" },
  "Triveni Engineering & Industries Ltd.": { ticker: "TRIVENI", screenerTicker: "TRIVENI", sector: "Sugar / Engineering" },
  "PCBL Limited": { ticker: "PCBL", screenerTicker: "PCBL", sector: "Chemicals" },
  "GMR Airports Limited": { ticker: "GMRAIRPORT", screenerTicker: "GMRAIRPORT", sector: "Infrastructure" },
  "Zee Entertainment Enterprises Ltd.": { ticker: "ZEEL", screenerTicker: "ZEEL", sector: "Media" },
  "NBCC (India) Ltd.": { ticker: "NBCC", screenerTicker: "NBCC", sector: "Construction" },
  "Patel Engineering Ltd.": { ticker: "PATELENG", screenerTicker: "PATELENG", sector: "Construction" },
  "Network 18 Media & Investment Ltd.": { ticker: "NETWORK18", screenerTicker: "NETWORK18", sector: "Media" },
  "Hindustan Construction Company Ltd.": { ticker: "HCC", screenerTicker: "HCC", sector: "Construction" },
  "The South Indian Bank Ltd.": { ticker: "SOUTHBANK", screenerTicker: "SOUTHBANK", sector: "Banking" },
  "Swiggy Ltd": { ticker: "SWIGGY", screenerTicker: "SWIGGY", sector: "Internet / Food Tech" },
  "ITC Hotels Ltd": { ticker: "ITCHOTELS", screenerTicker: "ITCHOTELS", sector: "Hotels" },
  "Dr Agarwals Eye Hospital Ltd.": { ticker: "DRAGARWQ.BO", screenerTicker: "526783", sector: "Healthcare" },
  "Entero Healthcare Solutions Ltd": { ticker: "ENTERO", screenerTicker: "ENTERO", sector: "Healthcare" },
  "Aeroflex Industries Ltd": { ticker: "AEROFLEX", screenerTicker: "AEROFLEX", sector: "Manufacturing" },
  "Electrotherm (India) Ltd.": { ticker: "ELECTHERM", screenerTicker: "ELECTHERM", sector: "Capital Goods" },
  "Eiko Lifesciences Ltd": { ticker: "EIKO.BO", screenerTicker: "540204", sector: "Chemicals" },
  "FINO PAYTECH LIMITED": { ticker: "FINOPB", screenerTicker: "FINOPB", sector: "Fintech" },
  "SG Mart Ltd": { ticker: "SGMART", screenerTicker: "SGMART", sector: "Building Materials" },
  "Jyoti Structures Ltd.": { ticker: "JYOTISTRUC", screenerTicker: "JYOTISTRUC", sector: "Capital Goods" },
  "LARSEN AND TOUBRO LTD": { ticker: "LT.NS", sector: "Construction" },
  "HDFC BANK LTD": { ticker: "HDFCBANK.NS", sector: "Banking" },
  "STATE BANK OF INDIA": { ticker: "SBIN.NS", sector: "Banking" },
  "BHARTI AIRTEL LTD": { ticker: "BHARTIARTL.NS", sector: "Telecom" },
  "BAJAJ FINANCE LTD": { ticker: "BAJFINANCE.NS", sector: "Financial Services" },
  "MUTHOOT FINANCE LTD": { ticker: "MUTHOOTFIN.NS", sector: "Financial Services" },
  "UPL LTD": { ticker: "UPL.NS", sector: "Agrochemicals" },
  "ULTRATECH CEMENT LTD": { ticker: "ULTRACEMCO.NS", sector: "Cement" },
  "MANKIND PHARMA LTD": { ticker: "MANKIND.NS", sector: "Pharmaceuticals" },
  "MULTI COMMODITY EXCHANGE OF INDIA LTD": { ticker: "MCX.NS", sector: "Financial Services" },
  "INTERGLOBE AVIATION LTD": { ticker: "INDIGO.NS", sector: "Aviation" },
  "ETERNAL LTD": { ticker: "ETERNAL.NS", sector: "Internet / Food Tech" },
  "SYRMA SGS TECHNOLOGY LTD": { ticker: "SYRMA.NS", sector: "Technology" },
  "INDIAMART INTERMESH LTD": { ticker: "INDIAMART.NS", sector: "Technology" },
  "MEESHO LIMITED": { ticker: "MEESHO.NS", sector: "Internet / E-Commerce" },
  "THYROCARE TECHNOLOGIES LTD": { ticker: "THYROCARE.NS", sector: "Healthcare" },
  "INDIA SHELTER FINANCE CORPORATION LTD": { ticker: "INDIASHLTR.NS", sector: "Financial Services" },
  "CARTRADE TECH LTD": { ticker: "CARTRADE.NS", sector: "Technology" },
  "LUMAX AUTO TECHNOLOGIES LTD": { ticker: "LUMAXTECH.NS", sector: "Auto Components" },
  "EUREKA FORBES LTD": { ticker: "EUREKAFORB.NS", sector: "Consumer Goods" },
  "ELECON ENGINEERING COMPANY LTD": { ticker: "ELECON.NS", sector: "Capital Goods" },
  "LE TRAVENUES TECHNOLOGY LTD": { ticker: "IXIGO.NS", sector: "Technology" },
  "CONCORD BIOTECH LTD": { ticker: "CONCORDBIO.NS", sector: "Pharmaceuticals" },
  "CREDITACCESS GRAMEEN LTD": { ticker: "CREDITACC.NS", sector: "Financial Services" },
  "ZOTA HEALTH CARE LIMITED": { ticker: "ZOTA.NS", sector: "Healthcare" },
  "AWFIS SPACE SOLUTIONS LTD": { ticker: "AWFIS.NS", sector: "Real Estate" },
  "ENTERO HEALTHCARE SOLUTIONS LTD": { ticker: "ENTERO.NS", sector: "Healthcare" },
  "Alphabet Inc. - Class A": { ticker: "GOOGL", sector: "Technology" },
  "Apple Inc.": { ticker: "AAPL", sector: "Technology" },
  "Amazon.com Inc.": { ticker: "AMZN", sector: "Consumer Cyclical" },
  "Block Inc.": { ticker: "SQ", sector: "Technology" },
  "Meta Platforms Inc.": { ticker: "META", sector: "Communication Services" },
  "NVIDIA Corp.": { ticker: "NVDA", sector: "Technology" },
  "Wix.com Ltd.": { ticker: "WIX", sector: "Technology" },
  "Advanced Micro Devices Inc": { ticker: "AMD", sector: "Technology" },
  "ASML Holding NV": { ticker: "ASML", sector: "Technology" },
  "Azure Power Global Ltd": { ticker: "AZREF", sector: "Utilities" },
  "Crowdstrike Holdings Inc": { ticker: "CRWD", sector: "Technology" },
  "Taiwan Semiconductor": { ticker: "TSM", sector: "Technology" },
  "Applied Materials Inc.": { ticker: "AMAT", sector: "Technology" },
  "Snowflake Inc.": { ticker: "SNOW", sector: "Technology" },
  "BAYER CROPSCIENCE INDIA L": { ticker: "BAYERCROP.NS", sector: "Agrochemicals" },
  "Bayer Cropscience Ltd": { ticker: "BAYERCROP.NS", sector: "Agrochemicals" },
  "Deepak Fertilisers & Petrochemicals Corporation Ltd": { ticker: "DEEPAKFERT.NS", sector: "Chemicals" },
  "Fivestar Business Finance Ltd": { ticker: "FIVESTAR.NS", sector: "Financial Services" },
  "National Stock Exchange of India": { ticker: "NSE-UNLISTED", sector: "Financial Services" },
  "REDINGTON INDIA LTD": { ticker: "REDINGTON.NS", sector: "Technology" },
  "Redington Ltd": { ticker: "REDINGTON.NS", sector: "Technology" },
  "Thejo Engineering Limited Eq": { ticker: "THEJO.NS", sector: "Capital Goods" },
  "Thejo Engineering Ltd": { ticker: "THEJO.NS", sector: "Capital Goods" },
  "PDS Ltd": { ticker: "PDSL.NS", sector: "Textiles" },
  "Alivus Life Sciences Ltd_Previously. Glenmark Life Sciences Ltd": { ticker: "GLENLIFE.NS", sector: "Pharmaceuticals" },
};

export function getCompanyTickerMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [name, val] of Object.entries(TICKER_MAP)) {
    map[name] = val.ticker;
  }
  return map;
}

export function getTickerSectorMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [, val] of Object.entries(TICKER_MAP)) {
    if (val.sector) {
      map[val.ticker] = val.sector;
    }
  }
  return map;
}

export function getScreenerTickerMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [, val] of Object.entries(TICKER_MAP)) {
    if (val.screenerTicker) {
      map[val.ticker] = val.screenerTicker;
    }
  }
  return map;
}

function findTickerMapping(name: string): { ticker: string; sector?: string } | undefined {
  if (TICKER_MAP[name]) return TICKER_MAP[name];
  const normalized = name.replace(/\.+$/, "").trim();
  if (TICKER_MAP[normalized]) return TICKER_MAP[normalized];
  const withoutSuffix = normalized.replace(/\s+(Ltd|Limited|Inc|Corp|Corporation|NV|SA|SE|PLC|AG)\.?$/i, "").trim();
  for (const [key, val] of Object.entries(TICKER_MAP)) {
    const keyClean = key.replace(/\.+$/, "").replace(/\s+(Ltd|Limited|Inc|Corp|Corporation|NV|SA|SE|PLC|AG)\.?$/i, "").trim();
    if (keyClean.toLowerCase() === withoutSuffix.toLowerCase()) return val;
  }
  return undefined;
}

export async function seedCompaniesFromHoldings() {
  const holdingNames = await db
    .selectDistinct({ companyName: equityHoldings.companyName })
    .from(equityHoldings);

  let seeded = 0;
  let skippedELN = 0;
  for (const row of holdingNames) {
    const name = row.companyName;

    if (isNonResearchable(name)) {
      skippedELN++;
      continue;
    }

    const mapping = findTickerMapping(name);
    const existing = await db.select().from(companies).where(eq(companies.name, name));

    if (existing.length > 0) {
      if (mapping && (!existing[0].ticker || existing[0].ticker !== mapping.ticker)) {
        const isUS = !mapping.ticker.includes(".NS") && !mapping.ticker.includes(".BO") && !mapping.ticker.includes(".");
        const tickerExchange = isUS ? "US" : mapping.ticker.endsWith(".BO") ? "BSE" : "NSE";
        const tickerMarket = isUS ? "US" : "India";
        await db.update(companies).set({
          ticker: mapping.ticker,
          sector: mapping.sector || existing[0].sector,
          exchange: tickerExchange,
          market: tickerMarket,
          currency: isUS ? "USD" : existing[0].currency || "INR",
        }).where(eq(companies.name, name));
        console.log(`[seed] Updated ticker for ${name}: ${existing[0].ticker} -> ${mapping.ticker} (${tickerMarket})`);
      }
      seeded++;
      continue;
    }

    const isUS = mapping?.ticker && !mapping.ticker.includes(".NS") && !mapping.ticker.includes(".BO") && !mapping.ticker.includes(".");
    const exchange = isUS ? "US" : mapping?.ticker?.endsWith(".BO") ? "BSE" : "NSE";
    const market = isUS ? "US" : "India";
    await db.insert(companies).values({
      name,
      ticker: mapping?.ticker || null,
      sector: mapping?.sector || null,
      exchange: mapping ? exchange : null,
      market: mapping ? market : null,
      currency: isUS ? "USD" : "INR",
    });
    seeded++;
  }
  if (skippedELN > 0) console.log(`[seed] Skipped ${skippedELN} non-researchable entries (ELN/Cash/Liquid)`);
  console.log(`[seed] Seeded/updated ${seeded} companies from holdings`);
}

export async function seedDefaultPortfolios() {
  const existing = await db.select().from(portfolios);
  if (existing.length > 0) return;

  const [directEquity] = await db.insert(portfolios).values({
    name: "Direct Equity",
    type: "DIRECT_EQUITY",
    market: "India",
    currency: "INR",
  }).returning();
  console.log(`[seed] Created default Direct Equity portfolio: ${directEquity.id}`);

  await db.update(snapshots).set({ portfolioId: directEquity.id }).where(isNull(snapshots.portfolioId));
  console.log(`[seed] Associated existing snapshots with Direct Equity portfolio`);
}

function looksGarbled(name: string): boolean {
  if (!name) return true;
  if (name.startsWith("(") || name.startsWith("OF ") || /^\W/.test(name)) return true;
  if (name.length < 8) return true;
  if (/^[a-z]/.test(name)) return true;
  return false;
}

export async function fixGarbledEquityHoldingNames() {
  const rows = await db
    .selectDistinct({ companyName: equityHoldings.companyName, ticker: equityHoldings.ticker })
    .from(equityHoldings)
    .where(isNotNull(equityHoldings.ticker));

  const garbled = rows.filter(r => r.ticker && looksGarbled(r.companyName));
  if (garbled.length === 0) return;
  console.log(`[seed] Fixing ${garbled.length} garbled company names via Yahoo Finance...`);

  for (const row of garbled) {
    if (!row.ticker) continue;
    try {
      const result: any = await yahooFinance.quoteSummary(row.ticker, { modules: ["price"] });
      const properName = result?.price?.longName || result?.price?.shortName;
      if (properName && !looksGarbled(properName)) {
        await db.update(equityHoldings)
          .set({ companyName: properName })
          .where(eq(equityHoldings.ticker, row.ticker));
        await db.update(companies)
          .set({ name: properName })
          .where(eq(companies.ticker, row.ticker));
        console.log(`[seed] Fixed: "${row.companyName}" -> "${properName}" (${row.ticker})`);
      }
    } catch (e: any) {
      console.warn(`[seed] Could not fix name for ${row.ticker}: ${e.message?.slice(0, 60)}`);
    }
  }
}
