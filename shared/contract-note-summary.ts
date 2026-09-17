/** Display-only aggregation. Never replaces server-owned fills or import selection. */
export interface SummaryTrade {
  rowId: string;
  name: string;
  isin?: string | null;
  exchange?: string | null;
  symbol?: string | null;
  series?: string | null;
  action: "BUY" | "SELL";
  quantity: number;
  price: number;
  netAmount: number;
  charges?: number | null;
  needsReview?: boolean;
}

export interface ContractNoteAssetSummary {
  key: string;
  name: string;
  identity: string;
  action: "BUY" | "SELL";
  rowIds: string[];
  quantity: number | null;
  averagePrice: number | null;
  grossAmount: number | null;
  charges: number | null;
  netAmount: number | null;
  reviewCount: number;
  identityIncomplete: boolean;
}

const normalize = (value?: string | null) => (value || "").trim().toUpperCase();
const sum = (values: Array<number | null | undefined>): number | null =>
  values.every(value => typeof value === "number" && Number.isFinite(value) && value >= 0)
    ? values.reduce<number>((total, value) => total + value!, 0) : null;

export function summarizeContractNoteTrades(trades: SummaryTrade[]): ContractNoteAssetSummary[] {
  const groups = new Map<string, { identity: string; incomplete: boolean; trades: SummaryTrade[] }>();
  trades.forEach((trade, index) => {
    const isin = normalize(trade.isin);
    const exchange = normalize(trade.exchange);
    const symbol = normalize(trade.symbol);
    const series = normalize(trade.series);
    const validIsin = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin);
    const incomplete = !validIsin && !(exchange && symbol && series);
    // Keep venues/series and sides separate to make comparison with broker lines unambiguous.
    const key = JSON.stringify([validIsin ? isin : incomplete ? `unresolved:${index}` : symbol, exchange, series, trade.action]);
    if (!groups.has(key)) groups.set(key, {
      identity: [validIsin ? isin : symbol, exchange, series].filter(Boolean).join(" · ") || "Identity not supplied",
      incomplete, trades: [],
    });
    groups.get(key)!.trades.push(trade);
  });
  return Array.from(groups, ([key, group]) => {
    const quantity = sum(group.trades.map(trade => trade.quantity > 0 ? trade.quantity : null));
    const grossAmount = sum(group.trades.map(trade =>
      Number.isFinite(trade.quantity) && trade.quantity > 0 && Number.isFinite(trade.price) && trade.price >= 0
        ? trade.quantity * trade.price : null));
    return {
      key, name: group.trades[0].name, identity: group.identity,
      action: group.trades[0].action, rowIds: group.trades.map(trade => trade.rowId),
      quantity, grossAmount, averagePrice: quantity && grossAmount != null ? grossAmount / quantity : null,
      charges: sum(group.trades.map(trade => trade.charges)),
      netAmount: sum(group.trades.map(trade => trade.netAmount)),
      reviewCount: group.trades.filter(trade => trade.needsReview).length,
      identityIncomplete: group.incomplete,
    };
  });
}