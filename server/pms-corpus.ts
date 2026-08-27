import { assetDateToIso } from "@shared/asset-date";
import { calculateXIRR } from "./xirr";

export function computePmsCorpusXirrPct(input: {
  priorInvested: number | null | undefined;
  purchaseDate: string | null | undefined;
  topUpAmount: number | null | undefined;
  topUpDate: string | null | undefined;
  currentValue: number | null | undefined;
  fallbackIrrPct?: number | null;
}): number | null {
  const priorInvested = Number(input.priorInvested);
  const topUpAmount = Number(input.topUpAmount);
  const currentValue = Number(input.currentValue);
  const purchaseDate = assetDateToIso(input.purchaseDate);
  const topUpDate = assetDateToIso(input.topUpDate);
  const fallback = typeof input.fallbackIrrPct === "number" && Number.isFinite(input.fallbackIrrPct)
    ? input.fallbackIrrPct
    : null;

  if (
    !purchaseDate || !topUpDate || purchaseDate >= topUpDate ||
    !Number.isFinite(priorInvested) || priorInvested <= 0 ||
    !Number.isFinite(topUpAmount) || topUpAmount <= 0 ||
    !Number.isFinite(currentValue) || currentValue <= 0
  ) return fallback;

  const rate = calculateXIRR([
    { date: new Date(`${purchaseDate}T00:00:00Z`), amount: -priorInvested },
    { date: new Date(`${topUpDate}T00:00:00Z`), amount: -topUpAmount },
    { date: new Date(`${topUpDate}T00:00:00Z`), amount: currentValue },
  ]);
  return rate == null || !Number.isFinite(rate) ? fallback : rate * 100;
}