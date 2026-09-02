export function computeLiveHoldingMetrics(opts: {
  quantity: number | null | undefined;
  livePrice: number;
  purchaseValue: number | null | undefined;
}) {
  const quantity = opts.quantity ?? 0;
  const currentValue = Math.round(opts.livePrice * quantity * 100) / 100;
  const purchaseValue = opts.purchaseValue;
  const gainValue = purchaseValue == null ? null : currentValue - purchaseValue;
  const gainPct = purchaseValue != null && purchaseValue > 0
    ? (gainValue! / purchaseValue) * 100
    : null;
  // A statement holding can aggregate many buys and sells. Average cost plus
  // one displayed purchase date is not a complete cash-flow history, so a new
  // terminal quote cannot support a truthful XIRR. Clear the statement-as-of
  // XIRR rather than showing it beside a newer live value.
  return { currentValue, gainValue, gainPct, irr: null };
}