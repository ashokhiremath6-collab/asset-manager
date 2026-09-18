import type { DirectEquityLedgerRow } from "./direct-equity-complete-history";

type AppliedNote = {
  id: string; tenantId: string; portfolioId?: string | null; entityName?: string | null;
  tradeDate: string; holdingApplicationStatus?: string | null; holdingsAppliedAt?: unknown;
  holdingApplicationJson?: Record<string, any> | null;
};
type SourceBook = { id: string; tenantId?: string | null; type: string };
const clean = (s?: string | null) => (s || "").trim().toUpperCase();

/**
 * Import destination is not necessarily the asset's owning book. Explicitly
 * reviewed additional sources retain their own asset-class accounting.
 * This is a report filter only: never delete or reclassify the original fills.
 */
export function selectDirectStockReportRows<T extends DirectEquityLedgerRow & { tenantId?: string | null }>(
  rows: T[], notes: AppliedNote[], portfolios: SourceBook[],
): T[] {
  const notesById = new Map(notes.map(n => [n.id, n]));
  const books = new Map(portfolios.map(p => [p.id, p]));
  return rows.filter(row => {
    const note = row.contractNoteImportId ? notesById.get(row.contractNoteImportId) : undefined;
    if (!note || note.holdingApplicationStatus !== "APPLIED" || !note.holdingsAppliedAt
      || row.tenantId !== note.tenantId || row.portfolioId !== note.portfolioId
      || row.tradeDate !== note.tradeDate || !row.isin || row.action !== "SELL") return true;
    const evidence = note.holdingApplicationJson;
    if (!Array.isArray(evidence?.linkedSources) || !Array.isArray(evidence?.sourceSelections)
      || !Array.isArray(evidence?.changes)) return true;
    const key = `isin:${clean(row.isin)}`;
    const links = evidence.linkedSources.filter((s: any) => s.key === key);
    if (links.length !== 1) return true;
    const link = links[0];
    const source = link.before;
    if (!source || source.id !== link.holdingId
      || !evidence.sourceSelections.some((s: any) => s.key === key && s.family === link.family && s.holdingId === link.holdingId)
      || !evidence.changes.some((c: any) => c.key === key && c.action === "SELL" && clean(c.currency) === clean(row.currency))
      || (source.isin && clean(source.isin) !== clean(row.isin))) return true;
    if (link.family === "equity_holding") {
      const book = books.get(link.portfolioId);
      return !(book?.tenantId === note.tenantId && book.type === "ALTERNATIVES"
        && source.entityId === row.entityId && !!row.entityId
        && clean(source.currency) === clean(row.currency));
    }
    if (link.family === "equity_line") {
      return !(source.tenantId === note.tenantId && source.bucket === "STF"
        && !!source.entityName && clean(source.entityName) === clean(row.entityName)
        && clean(source.entityName) === clean(note.entityName) && clean(row.currency) === "INR");
    }
    return true;
  });
}