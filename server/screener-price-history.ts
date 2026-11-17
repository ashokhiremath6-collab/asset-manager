export const SCREENER_CHART_PERIODS = new Set([30, 180, 365, 1095, 1825, 10000]);
type PricePoint = { date: string; price: number };
type PriceHistory = {
  source: "Screener.in";
  sourceUrl: string;
  currency: "INR";
  points: PricePoint[];
  asOf: string;
  days: number;
};

const cache = new Map<string, { expires: number; data: PriceHistory }>();
const pending = new Map<string, Promise<PriceHistory>>();

export function screenerChartCompanyId(html: string): string {
  // Chart API uses company-id, NOT warehouse-id (which can identify another issuer).
  const id = html.match(/\bdata-company-id\s*=\s*["'](\d+)["']/i)?.[1];
  if (!id) throw new Error("Screener's chart identity is unavailable for this stock.");
  return id;
}

export function parseScreenerPricePoints(payload: any): PricePoint[] {
  const datasets = Array.isArray(payload?.datasets) ? payload.datasets : [];
  const values = datasets.find((item: any) => item.metric === "Price")?.values;
  if (!Array.isArray(values)) throw new Error("Screener did not return price history.");
  const points = new Map<string, number>();
  for (const row of values) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const [date, raw] = row;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) continue;
    if (raw === null || raw === "" || (typeof raw !== "number" && typeof raw !== "string")) continue;
    const price = Number(raw);
    if (!Number.isFinite(price) || price <= 0) continue;
    points.set(date, price);
  }
  if (!points.size) throw new Error("Screener has no dated prices for this period.");
  return [...points].sort(([a], [b]) => a.localeCompare(b)).map(([date, price]) => ({ date, price }));
}

export async function fetchScreenerPriceHistory(
  slug: string,
  days: number,
  fetcher: typeof fetch = fetch,
): Promise<PriceHistory> {
  if (!/^[a-z0-9_-]+$/i.test(slug) || !SCREENER_CHART_PERIODS.has(days)) {
    throw new Error("Invalid stock or chart period.");
  }
  const sourceUrl = `https://www.screener.in/company/${encodeURIComponent(slug)}/`;
  // One deadline across the page identity and chart reads; no automatic retries.
  const signal = AbortSignal.timeout(12_000);
  const options = { signal, headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json,text/html" } };
  const page = await fetcher(sourceUrl, options);
  if (!page.ok) throw new Error("Screener's price chart is temporarily unavailable.");
  const companyId = screenerChartCompanyId(await page.text());
  const response = await fetcher(`https://www.screener.in/api/company/${companyId}/chart/?q=Price&days=${days}`, options);
  if (!response.ok) throw new Error("Screener's price history is temporarily unavailable.");
  const points = parseScreenerPricePoints(await response.json());
  return { source: "Screener.in", sourceUrl, currency: "INR", points, asOf: points.at(-1)!.date, days };
}

export async function getScreenerPriceHistory(slug: string, days: number): Promise<PriceHistory> {
  const key = `${slug}:${days}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.data;
  const existing = pending.get(key);
  if (existing) return existing;
  const request = fetchScreenerPriceHistory(slug, days).then((data) => {
    if (cache.size >= 500) cache.delete(cache.keys().next().value!);
    cache.set(key, { data, expires: Date.now() + 15 * 60_000 });
    return data;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
