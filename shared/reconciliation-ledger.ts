export function normalizeTaxYearInput(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/^FY\s*/i, "");
  return /^\d{4}(?:-\d{2})?$/.test(normalized) ? normalized : null;
}