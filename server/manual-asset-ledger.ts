export type ManualLedgerValuation = {
  id?: string | null;
  valuationDate: string;
  amount: unknown;
  entryKind?: string | null;
  supersedesId?: string | null;
  createdAt?: Date | string | null;
};

export function strictManualLedgerIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    ? value
    : null;
}

export function selectLatestActiveManualValuation<T extends ManualLedgerValuation>(valuations: T[]) {
  const superseded = new Set(
    valuations.map((row) => row.supersedesId).filter((id): id is string => typeof id === "string" && id.length > 0),
  );
  const active = valuations.filter((row) => row.entryKind !== "REVERSAL" && (!row.id || !superseded.has(row.id)));
  const malformed = active.some((row) =>
    !strictManualLedgerIsoDate(row.valuationDate) || !Number.isFinite(Number(row.amount)) || Number(row.amount) < 0);
  if (malformed) return { latest: null, active, malformed: true };
  const latest = [...active].sort((a, b) => {
    const byDate = new Date(`${b.valuationDate}T00:00:00.000Z`).getTime()
      - new Date(`${a.valuationDate}T00:00:00.000Z`).getTime();
    return byDate || new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
  })[0] || null;
  return { latest, active, malformed: false };
}

export function toManualLedgerCents(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const cents = Math.round(value * 100);
  return Math.abs(value * 100 - cents) < 1e-7 ? cents : null;
}

export function isManualLedgerSource(source: string | undefined, sourceType: string | undefined): boolean {
  return (source === undefined || source === "MANUAL")
    && (sourceType === undefined || sourceType === "MANUAL");
}