import { eq } from "drizzle-orm";
import { systemCache } from "@shared/schema";
import { db } from "./db";

type SavedSeries = { currency: string; year: string; expiresAt: number;
  quotes: Array<{ date: string; rate: number }> };

/** Public market data only; never reads or updates investment records. */
export const datedFxPersistence = {
  async load(currency: string, year: string): Promise<SavedSeries | null> {
    const [row] = await db.select().from(systemCache)
      .where(eq(systemCache.key, `dated-fx:v1:${currency}:${year}`));
    if (!row) return null;
    const value = JSON.parse(row.value);
    if (value.source !== `Yahoo Finance ${currency}INR=X daily close` ||
      value.currency !== currency || value.year !== year ||
      !Number.isFinite(value.expiresAt) || !Array.isArray(value.quotes) ||
      !value.quotes.every((quote: any) => typeof quote.date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(quote.date) && Number.isFinite(quote.rate) && quote.rate > 0)) return null;
    return value;
  },
  async save(value: SavedSeries): Promise<void> {
    const key = `dated-fx:v1:${value.currency}:${value.year}`;
    const serialized = JSON.stringify({ ...value, source: `Yahoo Finance ${value.currency}INR=X daily close` });
    await db.insert(systemCache).values({ key, value: serialized }).onConflictDoUpdate({
      target: systemCache.key, set: { value: serialized, updatedAt: new Date() },
    });
  },
};
