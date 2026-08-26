export function normalizeTransactionCompanyName(value: string): string {
  return (value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\b(ltd|limited|pvt|private|india|co|company|corp|corporation|inc)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeTransactionTicker(value: string): string {
  return (value || "").toUpperCase().trim().replace(/\.(NS|BO|NSE|BSE)$/, "");
}

export function transactionMatchesCompany(
  transaction: { name?: string | null; ticker?: string | null },
  company: { name?: string | null; ticker?: string | null },
): boolean {
  const companyTicker = normalizeTransactionTicker(company.ticker || "");
  const transactionTicker = normalizeTransactionTicker(transaction.ticker || "");
  if (companyTicker && transactionTicker) return companyTicker === transactionTicker;

  const companyName = normalizeTransactionCompanyName(company.name || "");
  const transactionName = normalizeTransactionCompanyName(transaction.name || "");
  if (!companyName || !transactionName) return false;
  if (companyName === transactionName) return true;

  // Broker/import names often append a business descriptor to the same legal
  // name (for example "Antelopus Selan Technology"). Match only a complete
  // multi-word prefix, never a partial token or arbitrary shared words.
  const [shorter, longer] = companyName.length <= transactionName.length
    ? [companyName, transactionName]
    : [transactionName, companyName];
  return shorter.split(" ").length >= 2 &&
    shorter.length >= 8 &&
    longer.startsWith(`${shorter} `);
}