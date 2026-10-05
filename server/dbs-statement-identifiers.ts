/** Exact printed identifiers only; names, prices and quantities are not IDs. */
export type DbsSecurityIdentifiers = { isin?: unknown; securityCode?: unknown };

const text = (value: unknown) => String(value ?? "").trim();

export function normalizeDbsIsin(value: unknown): string | null {
  const compact = text(value).toUpperCase().replace(/^ISIN\s*[:#]?\s*/, "").replace(/[\s-]/g, "");
  // Currency and parenthesized class annotations are printed metadata. Keep
  // bare class suffixes (e.g. ...3826C) intact rather than guessing their meaning.
  const annotated = compact.match(/^([A-Z]{2}[A-Z0-9]{9}\d)(?:(?:USD|SGD|EUR|GBP|AUD|HKD|JPY|CHF|CAD|NZD)|\((?:[A-Z]|USD|SGD|EUR|GBP|AUD|HKD|JPY|CHF|CAD|NZD)\))?$/);
  if (annotated) return annotated[1];
  return /^[A-Z]{2}[A-Z0-9]{9}\d[A-Z]$/.test(compact) ? compact : null;
}

export function normalizeDbsSecurityCode(value: unknown): string | null {
  const normalized = text(value).toUpperCase()
    .replace(/^(?:SECURITY CODE|TICKER|BLOOMBERG CODE)\s*[:#]\s*/, "").replace(/\s+/g, " ");
  if (!normalized || /^(?:-|N\/A|NOT AVAILABLE|NOT RATED)$/.test(normalized)) return null;
  // Preserve punctuation: BRK.B and BRKB are not interchangeable identifiers.
  return normalized;
}

export function normalizeDbsAccountId(value: unknown): string {
  return text(value).toUpperCase()
    .replace(/^(?:ACCOUNT|PORTFOLIO)\s+(?:NO\.?|NUMBER)\s*:?\s*/, "").replace(/\s+/g, "");
}

export function dbsSecurityIdentifiers(value: DbsSecurityIdentifiers) {
  const printedIsin = normalizeDbsIsin(value.isin);
  const codeIsin = normalizeDbsIsin(value.securityCode);
  return {
    isin: printedIsin || codeIsin,
    code: normalizeDbsSecurityCode(value.securityCode),
    conflicting: !!printedIsin && !!codeIsin && printedIsin !== codeIsin,
  };
}

export function sameDbsSecurity(left: DbsSecurityIdentifiers, right: DbsSecurityIdentifiers): boolean {
  const a = dbsSecurityIdentifiers(left), b = dbsSecurityIdentifiers(right);
  if (a.conflicting || b.conflicting) return false;
  if (a.isin && b.isin) return a.isin === b.isin;
  return !!a.code && a.code === b.code;
}
