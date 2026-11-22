import { toLrsDisplayInvestmentType } from "@shared/lrs-entry";
import { addDaysIso } from "./gains-statement";
import { historicalHoldingValue, stockCloseOnOrBefore, type GainsHolding } from "./historical-gains-valuation";

type UnitMark = { marketValue: number; priceDate: string };

/** Limit upstream requests across all holdings and both dates for one comparison. */
export function lrsBridgeMarketLookup(
  resolveSymbol: (holding: GainsHolding, portfolioId: string) => string | undefined,
  options: {
    cachedClose?: (symbol: string, currency: string) => UnitMark | null;
    fetchClose?: typeof stockCloseOnOrBefore;
    deadline?: number;
  } = {},
) {
  const deadline = options.deadline ?? Date.now() + 12_000;
  const pending = new Map<string, Promise<UnitMark | null>>();
  const active = new Set<Promise<unknown>>();
  function lookup(key: string, run: () => Promise<UnitMark | null>) {
    if (!pending.has(key)) {
      const task = (async () => {
        while (active.size >= 6 && Date.now() < deadline) await Promise.race(active);
        if (Date.now() >= deadline) return null;
        const request = run().catch(() => null);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const bounded = Promise.race([request, new Promise<null>(resolve => {
          timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
        })]);
        active.add(bounded);
        try {
          return await bounded;
        } finally {
          if (timer) clearTimeout(timer);
          active.delete(bounded);
        }
      })();
      pending.set(key, task);
    }
    return pending.get(key)!;
  }
  return async (holding: GainsHolding, portfolio: { id: string; name: string }, date: string) => {
    const raw = holding.rawRowJson as Record<string, unknown> | null;
    const currency = String(raw?.nativeCurrency || "").toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency) || !(holding.quantity > 0)) return null;
    const category = String(raw?.statementClassification || "");
    if (/cash|structured|protected|alternative/i.test(category)) return null;
    const type = toLrsDisplayInvestmentType(String(raw?.investmentType || "") || null, holding.companyName);
    const bond = type === "BONDS & DEBENTURES" || /fixed income|bond/i.test(category);
    const fund = type === "MUTUAL FUNDS" || /^(?:mutual )?funds?$/i.test(category);
    if (!bond && !fund && type !== "ORDINARY SHARES" && !/^equity$/i.test(category)) return null;
    // Many bonds are quoted as a percentage of par, rather than per note.
    // Only a reconciled native statement price basis authorizes repricing.
    let quantity = holding.quantity;
    if (bond) {
      const price = Number(raw?.nativeMarketPrice);
      const value = Number(raw?.nativeCurrentValue);
      if (!(price > 0 && value > 0)) return null;
      const compatible = (factor: number) => Math.abs(quantity * price * factor - value) <= Math.max(0.01, value * 0.0001);
      if (compatible(0.01)) quantity *= 0.01;
      else if (!compatible(1)) return null;
    }
    if (fund && currency === "INR" && (holding.schemeCode || /^INF[A-Z0-9]{9}$/i.test(holding.isin || ""))) {
      const result = await lookup(`nav:${holding.schemeCode || holding.isin}:${date}`, () =>
        historicalHoldingValue({ ...portfolio, type: "MUTUAL_FUND" }, { ...holding, quantity: 1 }, date));
      if (result) return { ...result, marketValue: result.marketValue * quantity };
    }
    const symbol = resolveSymbol(holding, portfolio.id);
    if (!symbol) return null;
    const cached = bond ? null : options.cachedClose?.(symbol, currency);
    const datedCache = cached && cached.priceDate <= date && cached.priceDate >= addDaysIso(date, -7)
      ? cached : null;
    const price = datedCache?.priceDate === date ? datedCache :
      await lookup(`quote:${symbol}:${currency}:${date}:${bond ? "bond" : "listed"}`, () =>
        (options.fetchClose ?? stockCloseOnOrBefore)({
          symbol, date, currency, requireReportedCurrency: true, requireInstrumentType: bond ? "BOND" : undefined,
        })) ?? datedCache;
    return price ? { ...price, marketValue: price.marketValue * quantity } : null;
  };
}
