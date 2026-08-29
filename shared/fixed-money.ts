/** Exact two-decimal arithmetic for database numeric(15,2) money values. */
export function moneyToMinor(value: string | number | null | undefined): bigint {
  if (value == null) return BigInt(0);
  const normalized = typeof value === "number" ? value.toFixed(2) : value;
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) throw new Error(`Invalid fixed-point money value: ${normalized}`);
  const fraction = (match[3] || "").padEnd(2, "0");
  const minor = BigInt(match[2]) * BigInt(100) + BigInt(fraction || "0");
  return match[1] ? -minor : minor;
}

export function minorToMoneyNumber(value: bigint): number {
  return Number(value) / 100;
}

export function sumMoney(values: Array<string | number | null | undefined>): number {
  return minorToMoneyNumber(values.reduce((sum, value) => sum + moneyToMinor(value), BigInt(0)));
}

export function hasFixedMoneyScale(value: number): boolean {
  return Number.isFinite(value)
    && value >= 0
    && value <= 9_999_999_999_999.99
    && /^\d+(?:\.\d{1,2})?$/.test(String(value));
}