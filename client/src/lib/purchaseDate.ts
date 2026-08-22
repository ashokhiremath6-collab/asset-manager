import { assetDateToIso, isFutureAssetDate } from "@shared/asset-date";

export function todayIsoInIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function isFuturePurchaseDate(value: string | null | undefined): boolean {
  return isFutureAssetDate(value, todayIsoInIst());
}

export function purchaseDateToIso(value: string | null | undefined): string | null {
  return assetDateToIso(value);
}