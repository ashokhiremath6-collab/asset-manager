import { buildDashboardAllocation, splitLrsAllocation } from "./dashboard-allocation";
import { toLrsDisplayInvestmentType } from "./lrs-entry";

export type MarketCapBucket = "Large Cap" | "Mid Cap" | "Small Cap";
export type MarketCapSplit = Record<MarketCapBucket, number>;
export type MarketCapPosition = {
  name: string; valueInr: number; investmentType?: string | null;
  publicBucket?: MarketCapBucket | null; publicSource?: string | null;
  publishedAllocation?: { large: number; mid: number; small: number; sourceUrl: string; asOfDate: string } | null;
};
export type MarketCapEvidence = {
  name: string; assetClass: string; valueInr: number; basis: "public" | "assumed" | "unresolved";
  explanation: string; split: MarketCapSplit;
};
export type DashboardMarketCap = {
  totalEquity: number; buckets: MarketCapSplit & { "Unresolved stocks": number };
  publicValue: number; assumedValue: number; unresolvedValue: number; evidence: MarketCapEvidence[];
};
const empty = (): MarketCapSplit => ({ "Large Cap": 0, "Mid Cap": 0, "Small Cap": 0 });
const validPublished = (value: MarketCapPosition["publishedAllocation"]) => !!value &&
  /^https:\/\//.test(value.sourceUrl) && /^\d{4}-\d{2}-\d{2}$/.test(value.asOfDate) &&
  [value.large, value.mid, value.small].every(n => Number.isFinite(n) && n >= 0 && n <= 100) &&
  Math.abs(value.large + value.mid + value.small - 100) < 0.0001;

/** Only reporting weights change; no holdings, costs, prices or cash flows are written. */
export function buildDashboardMarketCap(
  classes: Record<string, number>, total: number,
  directStocks: MarketCapPosition[], lrsPositions: MarketCapPosition[],
): DashboardMarketCap {
  const lrsSplit = splitLrsAllocation(lrsPositions.map(row => ({
    name: row.name, investmentType: row.investmentType, currentValueInr: row.valueInr,
  })));
  const allocation = buildDashboardAllocation(classes, total, lrsSplit);
  const result: DashboardMarketCap = {
    totalEquity: allocation.included.find(row => row.name === "Equity")!.value,
    buckets: { ...empty(), "Unresolved stocks": 0 }, publicValue: 0, assumedValue: 0,
    unresolvedValue: 0, evidence: [],
  };
  const add = (name: string, assetClass: string, valueInr: number, weights: number[] | null,
    basis: MarketCapEvidence["basis"], explanation: string) => {
    if (!Number.isFinite(valueInr)) throw new Error("Market-cap allocation value is unavailable.");
    if (valueInr === 0) return;
    const split = empty();
    if (weights) {
      split["Large Cap"] = valueInr * weights[0];
      split["Mid Cap"] = valueInr * weights[1];
      // Derive the last part from the same amount to conserve every rupee.
      split["Small Cap"] = valueInr - split["Large Cap"] - split["Mid Cap"];
      for (const bucket of Object.keys(split) as MarketCapBucket[]) result.buckets[bucket] += split[bucket];
    } else result.buckets["Unresolved stocks"] += valueInr;
    if (basis === "public") result.publicValue += valueInr;
    else if (basis === "assumed") result.assumedValue += valueInr;
    else result.unresolvedValue += valueInr;
    result.evidence.push({ name, assetClass, valueInr, split, basis, explanation });
  };
  const stock = (row: MarketCapPosition, assetClass: string) => {
    const bucket = row.publicBucket;
    add(row.name, assetClass, row.valueInr,
      bucket ? [bucket === "Large Cap" ? 1 : 0, bucket === "Mid Cap" ? 1 : 0, bucket === "Small Cap" ? 1 : 0] : null,
      bucket ? "public" : "unresolved",
      bucket ? row.publicSource || "Stored public market-cap data" : "Public stock market-cap data unavailable; no assumption applied");
  };
  for (const row of directStocks) stock(row, "Direct Equity");
  const directResidual = (classes["Direct Equity"] || 0) - directStocks.reduce((sum, row) => sum + row.valueInr, 0);
  if (directResidual < -0.02) throw new Error("Stock values exceed the Dashboard Direct Equity value.");
  if (Math.abs(directResidual) > 0.02) add("Direct Equity — account value without stock-level classification", "Direct Equity",
    directResidual, null, "unresolved", "Included in Dashboard equity total; stock-level market-cap evidence unavailable");

  for (const row of lrsPositions) {
    const type = toLrsDisplayInvestmentType(row.investmentType, row.name)?.toUpperCase().trim();
    if (type?.startsWith("ELN") || ["BONDS & DEBENTURES", "BONDS AND DEBENTURES", "BONDS"].includes(type || "")) continue;
    if (type === "MUTUAL FUNDS") {
      const published = row.publishedAllocation;
      if (validPublished(published)) {
        add(row.name, "LRS equity funds", row.valueInr,
          [published!.large / 100, published!.mid / 100, published!.small / 100], "public",
          `Published allocation as of ${published!.asOfDate}: ${published!.sourceUrl}`);
      } else add(row.name, "LRS equity funds", row.valueInr, [1, 0, 0], "assumed",
        "100% large cap — user-approved fallback; no valid published allocation available in saved evidence");
    } else stock(row, "LRS stocks");
  }
  const assumed: [string, number[], string][] = [
    ["PMS", [.10, .25, .65], "10% large / 25% mid / 65% small"],
    ["Mutual Funds", [.70, .20, .10], "70% large / 20% mid / 10% small"],
    ["IIFL", [0, 1, 0], "100% mid cap"],
    ["Equity ETFs", [1, 0, 0], "100% large cap"],
    ["Private Investments", [0, 0, 1], "100% small cap"],
    ["Promoter Investments", [0, 0, 1], "100% small cap"],
    ["Private Equity", [0, 0, 1], "100% small cap"],
  ];
  for (const [assetClass, weights, note] of assumed) {
    add(assetClass, assetClass, classes[assetClass] || 0, weights, "assumed", `User assumption: ${note}`);
  }
  const classified = Object.values(result.buckets).reduce((sum, value) => sum + value, 0);
  if (Object.values(result.buckets).some(value => value < 0)) throw new Error("Market-cap pie cannot represent negative balances.");
  if (Math.abs(classified - result.totalEquity) > 0.02) throw new Error("Market-cap allocation does not match Dashboard equity value.");
  return result;
}
