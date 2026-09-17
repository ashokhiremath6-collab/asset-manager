import { assetDateToIso } from "@shared/asset-date";

export type StockIdentity = {
  companyName?: string | null;
  ticker?: string | null;
  isin?: string | null;
  entityId?: string | null;
};

export type StockTradeIdentity = {
  resolvedHoldingId?: string | null;
  appliedHoldingId?: string | null;
  portfolioId?: string | null;
  name?: string | null;
  ticker?: string | null;
  isin?: string | null;
  entityId?: string | null;
};

export type StockTradeDraft = {
  action: "BUY" | "SELL" | "SUBSCRIPTION" | "REDEMPTION" | "DIVIDEND" | "INTEREST" | "FEE" | "SPLIT";
  tradeDate: string;
  quantity: string;
  price: string;
  amount: string;
};

const normalize = (value?: string | null) =>
  (value || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function stockTradeMatchesPosition(
  trade: StockTradeIdentity,
  context: {
    holdingId: string;
    portfolioId: string;
    holding: StockIdentity;
  },
): boolean {
  if ("resolvedHoldingId" in trade) return trade.resolvedHoldingId === context.holdingId;
  if (trade.appliedHoldingId === context.holdingId) return true;
  if (trade.portfolioId !== context.portfolioId) return false;
  if (context.holding.entityId && trade.entityId !== context.holding.entityId) return false;

  if (context.holding.isin && trade.isin) {
    return normalize(trade.isin) === normalize(context.holding.isin);
  }
  if (context.holding.ticker && trade.ticker) {
    return normalize(trade.ticker) === normalize(context.holding.ticker);
  }
  return normalize(trade.name) === normalize(context.holding.companyName);
}

export function validateStockTradeDraft(draft: StockTradeDraft, todayIso: string): string[] {
  const errors: string[] = [];
  if (draft.action === "DIVIDEND" || draft.action === "INTEREST" || draft.action === "FEE") {
    if (!Number.isFinite(Number(draft.amount)) || Number(draft.amount) <= 0) {
      errors.push(draft.action === "DIVIDEND"
        ? "Enter a dividend payout greater than zero."
        : "Enter a cash amount greater than zero.");
    }
  } else {
    if (!Number.isFinite(Number(draft.quantity)) || (draft.action === "SPLIT" ? Number(draft.quantity) === 0 : Number(draft.quantity) <= 0)) {
      errors.push(draft.action === "SPLIT" ? "Enter a nonzero signed split adjustment." : "Enter a quantity greater than zero.");
    }
    if (draft.action !== "SPLIT" && (!Number.isFinite(Number(draft.price)) || Number(draft.price) <= 0)) {
      errors.push("Enter a price greater than zero.");
    }
  }
  const date = assetDateToIso(draft.tradeDate);
  if (!date || date > todayIso) {
    errors.push("Use a valid trade date that is not in the future.");
  }
  return errors;
}