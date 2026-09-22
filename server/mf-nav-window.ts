import { addDaysIso } from "./gains-statement";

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