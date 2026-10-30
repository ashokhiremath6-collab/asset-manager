import { addDaysIso } from "./gains-statement";
import { datedNavCache } from "./dated-nav-cache";

type NavWindow = { data: { date: string; nav: string }[] };
const pending = new Map<string, Promise<NavWindow | null>>();

/** A dated valuation needs at most eight calendar dates, not decades of NAVs.
 * Do not feed this partial history into the full-history performance cache. */
export async function fetchMfNavWindow(schemeCode: string, boundaryDate: string): Promise<NavWindow | null> {
  if (!/^\d+$/.test(schemeCode) || !/^\d{4}-\d{2}-\d{2}$/.test(boundaryDate)) return null;
  const key = `${schemeCode}:${boundaryDate}`;
  const existing = pending.get(key);
  if (existing) return existing;
  const request = loadWindow(schemeCode, boundaryDate);
  pending.set(key, request);
  try {
    return await request;
  } finally {
    if (pending.get(key) === request) pending.delete(key);
  }
}

async function loadWindow(schemeCode: string, boundaryDate: string): Promise<NavWindow | null> {
  const cacheKey = `dated-mf-nav:v1:${schemeCode}:${boundaryDate}`;
  const valid = (value: any): value is NavWindow & { schemeCode: string; boundaryDate: string } =>
    value?.schemeCode === schemeCode && value.boundaryDate === boundaryDate &&
    Array.isArray(value.data) && value.data.length > 0 && value.data.every((row: any) => {
      if (typeof row?.date !== "string" || typeof row?.nav !== "string" || !/^\d{2}-\d{2}-\d{4}$/.test(row.date)) return false;
      const [day, month, year] = row.date.split("-");
      const date = `${year}-${month}-${day}`;
      return Number.isFinite(Number(row.nav)) && Number(row.nav) > 0 &&
        date >= addDaysIso(boundaryDate, -7) && date <= boundaryDate &&
        Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    });
  const saved = await datedNavCache.read(cacheKey);
  if (saved) {
    try {
      const value = JSON.parse(saved);
      if (valid(value)) return { data: value.data };
    } catch { /* Invalid cache evidence is never used as a valuation. */ }
  }
  const params = new URLSearchParams({ startDate: addDaysIso(boundaryDate, -7), endDate: boundaryDate });
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await fetch(`https://api.mfapi.in/mf/${schemeCode}?${params}`, { signal: controller.signal });
      if (!response.ok) {
        if (response.status !== 429 && response.status < 500) return null;
        throw new Error("Temporary NAV provider failure");
      }
      const result = await response.json();
      // Never accept a different scheme, malformed payload, or provider error as evidence.
      if (result.status !== "SUCCESS" || String(result.meta?.scheme_code) !== schemeCode ||
          !Array.isArray(result.data) || !result.data.every((row: any) =>
            typeof row?.date === "string" && typeof row?.nav === "string" &&
            row.nav.trim() !== "" && Number.isFinite(Number(row.nav)) && Number(row.nav) > 0)) return null;
      const evidence = { schemeCode, boundaryDate, data: result.data };
      // Preserve successful historical evidence across reports and instances.
      // Never persist empty ranges, wrong schemes, out-of-window quotes or failures.
      if (valid(evidence)) await datedNavCache.write(cacheKey, JSON.stringify(evidence));
      return { data: result.data };
    } catch {
      if (attempt === 2) return null;
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
  }
  return null;
}