import { assetDateToIso } from "@shared/asset-date";
import { calculateXIRR, type XirrCashFlow } from "@shared/xirr";

export function computeLiveHoldingMetrics(opts: {
  quantity: number | null | undefined;
  livePrice: number;
  purchaseValue: number | null | undefined;
  purchaseDate?: string | null;
  cashFlows?: XirrCashFlow[] | null;
  terminalDate?: string;
}) {
  const quantity = opts.quantity ?? 0;
  const currentValue = Math.round(opts.livePrice * quantity * 100) / 100;
  const purchaseValue = opts.purchaseValue;
  const gainValue = purchaseValue == null ? null : currentValue - purchaseValue;
  const gainPct = purchaseValue != null && purchaseValue > 0
    ? (gainValue! / purchaseValue) * 100
    : null;
  const terminalIso = opts.terminalDate || new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });
  const terminalDate = new Date(`${terminalIso}T00:00:00.000Z`);
  let cashFlows = opts.cashFlows ? [...opts.cashFlows] : [];

  // If the permanent ledger does not yet cover this exact lot, a dated
  // acquisition value on the holding is still a valid two-flow XIRR basis.
  if (cashFlows.length === 0 && purchaseValue != null && purchaseValue > 0 && opts.purchaseDate) {
    const purchaseIso = assetDateToIso(opts.purchaseDate);
    if (purchaseIso && purchaseIso < terminalIso) {
      cashFlows = [
        { date: new Date(`${purchaseIso}T00:00:00.000Z`), amount: -purchaseValue },
      ];
    }
  }
  if (cashFlows.length > 0 && currentValue > 0 && Number.isFinite(terminalDate.getTime())) {
    cashFlows.push({ date: terminalDate, amount: currentValue });
  }
  const calculated = calculateXIRR(cashFlows);
  const irr = calculated == null ? null : calculated * 100;
  return { currentValue, gainValue, gainPct, irr };
}