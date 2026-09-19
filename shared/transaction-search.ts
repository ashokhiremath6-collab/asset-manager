import { assetDateToIso, formatAssetDate } from "./asset-date";
import { transactionLabel } from "./transaction-label";

const normalize = (value: unknown) => String(value ?? "").toLowerCase().replace(/,/g, "").replace(/[–—]/g, "-").trim();

/** Called only on transactions already restricted to the selected entity scope. */
export function matchesTransactionSearch(transaction: Record<string, any>, query: string): boolean {
  const tokens = normalize(query).split(/\s+/).filter(Boolean).map(token => assetDateToIso(token) || token);
  if (!tokens.length) return true;
  const dates = [transaction.tradeDate, transaction.valueDate].flatMap(raw => {
    const iso = assetDateToIso(raw);
    if (!iso) return [];
    const [year, month, day] = iso.split("-");
    return [iso, formatAssetDate(iso), `${day}-${month}-${year}`, `${day}/${month}/${year}`,
      new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })];
  });
  const text = normalize([
    transaction.name, transaction.ticker, transaction.isin, transaction.entityName,
    transaction.originalEntityName, transaction.portfolioName, transaction.assetType,
    transaction.action, transactionLabel(transaction), transaction.accountId,
    transaction.sourceReference, transaction.brokerTradeId, transaction.brokerOrderId,
    transaction.switchPairId, transaction.notes, transaction.currency, transaction.amount,
    transaction.evidenceJson?.FOLIO_NUMBER, transaction.evidenceJson?.SCHEME_NAME,
    ...Object.values(transaction.rawIdentifiers || {}), ...dates,
  ].join(" "));
  return tokens.every(token => text.includes(token));
}