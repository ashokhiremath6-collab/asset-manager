import type { DirectEquityLedgerRow } from "./direct-equity-complete-history";
import { astecIrbReview, projectReviewedClosedSgHistory } from "./reviewed-closed-sg-history";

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
  const belongsOutsideDirectStocks = (row: T) => {
    const ownNote = row.contractNoteImportId ? notesById.get(row.contractNoteImportId) : undefined;
    if (!ownNote || !row.isin || row.action !== "SELL" || ownNote.tenantId !== row.tenantId ||
      ownNote.portfolioId !== row.portfolioId || ownNote.tradeDate !== row.tradeDate) return false;
    // A reviewed classification of this exact owner/book/ISIN also applies to
    // later unapplied evidence. This neither applies that sale nor changes cash
    // or holdings in the other asset class. A new applied review takes precedence.
    let candidateNotes = ownNote.holdingApplicationStatus === "APPLIED" ? [ownNote] : notes
      .filter(n => n.tenantId === row.tenantId && n.portfolioId === row.portfolioId &&
        n.tradeDate <= row.tradeDate! && n.holdingApplicationStatus === "APPLIED" &&
        clean(n.entityName) === clean(ownNote.entityName) &&
        n.holdingApplicationJson?.changes?.some((c: any) => c.key === `isin:${clean(row.isin)}`))
      .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));
    if (!candidateNotes.length) return false;
    candidateNotes = candidateNotes.filter(n => n.tradeDate === candidateNotes[0].tradeDate);
    return candidateNotes.every(note => {
    if (!note || note.holdingApplicationStatus !== "APPLIED" || !note.holdingsAppliedAt
      || row.tenantId !== note.tenantId || row.portfolioId !== note.portfolioId
      || !row.isin || row.action !== "SELL") return false;
    const evidence = note.holdingApplicationJson;
    if (!Array.isArray(evidence?.linkedSources) || !Array.isArray(evidence?.sourceSelections)
      || !Array.isArray(evidence?.changes)) return false;
    const key = `isin:${clean(row.isin)}`;
    const links = evidence.linkedSources.filter((s: any) => s.key === key);
    if (links.length !== 1) return false;
    const link = links[0];
    const source = link.before;
    if (!source || source.id !== link.holdingId
      || !evidence.sourceSelections.some((s: any) => s.key === key && s.family === link.family && s.holdingId === link.holdingId)
      || !evidence.changes.some((c: any) => c.key === key && c.action === "SELL" && clean(c.currency) === clean(row.currency))
      || (source.isin && clean(source.isin) !== clean(row.isin))) return false;
    if (link.family === "equity_holding") {
      const book = books.get(link.portfolioId);
      return !!(book?.tenantId === note.tenantId && book.type === "ALTERNATIVES"
        && source.entityId === row.entityId && !!row.entityId
        && clean(source.currency) === clean(row.currency));
    }
    if (link.family === "equity_line") {
      return !!(source.tenantId === note.tenantId && source.bucket === "STF"
        && !!source.entityName && clean(source.entityName) === clean(row.entityName)
        && clean(source.entityName) === clean(note.entityName) && clean(row.currency) === "INR");
    }
    return false;
    });
  };
  // The approved IRB cycle belongs to the reviewed Alternatives source.
  // Filtering only its sales leaves each purchase fill stranded in this report.
  // Require all four exact receipts before extending that classification to buys.
  const approvedIrbIds = new Set(projectReviewedClosedSgHistory(rows).filter(row =>
    row.tenantId === astecIrbReview.tenantId && row.portfolioId === astecIrbReview.portfolioId
    && row.entityId === astecIrbReview.entityId && row.currency === astecIrbReview.currency
    && row.isin === astecIrbReview.isin && row.positionLinkHistorical && !row.positionLinkBlocked
    && astecIrbReview.notes.some(note => note.id === row.contractNoteImportId)
  ).map(row => row.id));
  const excludeApprovedIrbCycle = rows.some(row =>
    approvedIrbIds.has(row.id) && belongsOutsideDirectStocks(row));
  return rows.filter(row => !belongsOutsideDirectStocks(row)
    && !(excludeApprovedIrbCycle && approvedIrbIds.has(row.id)));
}