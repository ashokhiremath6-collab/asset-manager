import { assetDateToIso } from "@shared/asset-date";
import { buildValuationMark } from "@shared/valuation-mark";
import { parseAmfiDate, type MfLiveNavOverlay } from "./mfLiveNav";

/**
 * Read-time projection only. The strict AMFI matcher resolves the statement
 * ISIN before the name; an imported research scheme code is not pricing proof.
 */
export function priceDebtFundRows<T extends Record<string, any>>(
  rows: T[], overlay: MfLiveNavOverlay, now = new Date(),
) {
  return rows.map(row => {
    const sourceDate = assetDateToIso(row.valuation?.asOfDate || row.sourceAsOfDate);
    const units = Number(row.units);
    const eligible = row.units != null && Number.isFinite(units) && units > 0
      && String(row.currency || "INR").toUpperCase() === "INR";
    const hit = eligible ? overlay.lookup({
      quantity: units, isin: row.sourceIsin || null,
      companyName: row.fundName, asOfDate: sourceDate,
    }) : null;
    const navTime = hit ? parseAmfiDate(hit.date) : 0;
    const navDate = navTime ? new Date(navTime).toISOString().slice(0, 10) : null;
    const useNav = !!hit && Number.isFinite(hit.nav) && hit.nav > 0
      && !!navDate && navTime <= now.getTime() && (!sourceDate || navDate >= sourceDate);
    const valuation = buildValuationMark({
      value: useNav ? units * hit!.nav : row.currentValue ?? null,
      currency: row.currency || "INR",
      asOfDate: useNav ? navDate : sourceDate,
      source: useNav ? "nav" : "statement",
      expectedDate: new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10),
      reason: useNav ? null : "No verified NAV newer than the saved debt valuation is available",
    }, now);
    return {
      ...row,
      currentValue: valuation.value,
      nav: useNav ? hit!.nav : row.nav,
      // Retain source fields and the imported scheme code unchanged.
      verifiedSchemeCode: useNav ? hit!.schemeCode || null : null,
      navAsOfDate: useNav ? navDate : null,
      valuation,
    };
  });
}
