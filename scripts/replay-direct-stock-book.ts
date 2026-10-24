/**
 * Offline, read-only replay of a scoped financial extract. Inputs/outputs stay
 * outside the repository. Never connects to production or changes saved rows.
 * Usage: npx tsx scripts/replay-direct-stock-book.ts /tmp/direct-stock-audit
 */
import fs from "node:fs";
import { loadDirectStockSnapshotBatch } from "../server/direct-stock-snapshot-batch";
import { selectDashboardSnapshotForScope } from "../server/dashboard-snapshot-scope";
import { dedupeCurrentPortfolioEntries } from "../server/current-value-aggregation";
import { buildDirectEquityCompleteHistory, selectEffectiveDirectEquityLedgerRows } from "../server/direct-equity-complete-history";
import { markDirectStockIdentityConflicts, prepareDirectStockWorkingHistory } from "../server/direct-stock-working-history";
import { selectDirectStockReportRows } from "../server/direct-stock-report-scope";
import { projectStockLedgerSnapshotLinks } from "../server/stock-ledger-snapshot-links";
import { projectDemergerLinkCheckpoints } from "../server/stock-demerger-history-links";
import { loadStockHistoryLocks } from "../server/stock-history-locks";
import { reviewedVarunCostLock } from "../server/reviewed-varun-purchase-cost";
import { assetDateToIso } from "../shared/asset-date";
import { resolveApprovedQuoteSymbol } from "../server/live-quote-symbol";
import { resolveSecurityFromDatabase } from "../server/security-master";
import { stockHoldingValuation } from "../server/stock-holding-performance";
import { isRemovedStockHolding } from "../shared/removed-stock-holding";
import { projectReviewedNotePositionLinks } from "../server/reviewed-note-position-links";

async function main() {
  const prefix = process.argv[2];
  if (!prefix || !prefix.startsWith("/tmp/")) throw new Error("Supply a /tmp/ extract prefix.");
  const camel = (v: any): any => Array.isArray(v) ? v.map(camel) : v && typeof v === "object"
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), camel(x)])) : v;
  const read = (name: string) => camel(JSON.parse(fs.readFileSync(`${prefix}-${name}.json`, "utf8")));
  const portfolios = read("portfolios"), snapshots = read("snapshots"), rawHoldings = read("holdings");
  const corrections = read("corrections"), imports = read("imports");
  const files = fs.readdirSync("/tmp").filter(f => f.startsWith(prefix.split("/").at(-1)! + "-ledger-") && f.endsWith(".json"));
  const ledger = files.flatMap(f => camel(JSON.parse(fs.readFileSync(`/tmp/${f}`, "utf8"))));
  if (new Set(ledger.map((r: any) => r.id)).size !== ledger.length) throw new Error("Duplicate extract rows.");
  const tenantId = portfolios[0].tenantId;
  const raw = snapshots.sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .flatMap((snapshot: any) => rawHoldings.filter((h: any) => h.snapshotId === snapshot.id).map((holding: any) => ({ snapshot, holding })));
  const mockRows = (rows: any[]) => {
    const chain: any = { select: () => chain, from: () => chain, innerJoin: () => chain,
      leftJoin: () => chain, where: () => chain, orderBy: async () => rows };
    return chain;
  };
  const batch = await loadDirectStockSnapshotBatch(mockRows(raw), tenantId, portfolios.map((p: any) => p.id));
  for (const entries of batch.values()) for (const entry of entries) {
    for (const correction of [...corrections].sort((a: any, b: any) => a.version - b.version)) {
      const row = entry.holdings.find(h => h.id === correction.holdingId);
      if (row) Object.assign(row, correction.afterValues);
    }
  }
  const books = dedupeCurrentPortfolioEntries(portfolios.map((portfolio: any) => ({
    portfolio, ...selectDashboardSnapshotForScope(portfolio, batch.get(portfolio.id) || [], null, false),
  })));
  const selectedOwners = process.argv[3] ? new Set(process.argv[3].split(",")) : null;
  const holdings = markDirectStockIdentityConflicts(books.flatMap((b: any) => (b.holdings || []).map((h: any) => ({
    ...h, portfolioId: b.portfolio.id, entityId: h.entityId || b.portfolio.entityId || null,
    currency: h.currency || b.portfolio.currency || "INR", terminalDate: assetDateToIso(b.latest.asOfDate),
  })))).filter(h => !isRemovedStockHolding(h) && (!selectedOwners || selectedOwners.has(h.entityId || "")));
  const securities = read("securities"), aliases = read("aliases"), quotes = read("quotes")[0].quotes;
  const byId = new Map<string, any>(securities.map((s: any) => [s.id, s]));
  const resolver: any = { byId,
    byIsin: new Map(securities.map((s: any) => [s.normalizedIsin, s])),
    byTicker: new Map(securities.map((s: any) => [s.providerTicker, s])),
    byAlias: new Map(aliases.map((a: any) => [a.normalizedAlias, byId.get(a.securityId)])),
  };
  for (const h of holdings) {
    const symbol = resolveApprovedQuoteSymbol(h, resolveSecurityFromDatabase(h, resolver), portfolios.find((p: any) => p.id === h.portfolioId)?.market);
    const snapshotDate = snapshots.find((s: any) => s.id === h.snapshotId)?.asOfDate;
    const mark = stockHoldingValuation({ holding: h, quote: symbol ? quotes[symbol] : undefined,
      quoteSymbol: symbol, snapshotDate, currency: h.currency || "INR" });
    h.currentValue = mark.value; h.terminalDate = mark.date;
  }
  // Optional dated quote marks from a separately captured authoritative read.
  if (fs.existsSync(`${prefix}-marks.json`)) {
    const marks = read("marks");
    for (const h of holdings) {
      const mark = marks.find((m: any) => m.holdingId === h.id);
      if (mark) { h.currentValue = mark.value; h.terminalDate = mark.date; }
    }
  }
  const effective = selectDirectStockReportRows(selectEffectiveDirectEquityLedgerRows({
    ledgerRows: ledger, contractNoteImports: imports,
  }), imports, portfolios).filter(r => !selectedOwners || selectedOwners.has(r.entityId || ""));
  const rawById = new Map<string, any>(rawHoldings.map((h: any) => [h.id, h]));
  const allSources = [...batch.entries()].flatMap(([portfolioId, entries]) => entries.flatMap(e => e.holdings
    .filter(h => rawById.get(h.id)?.snapshotId === h.snapshotId).map(h => ({ ...h, portfolioId }))));
  const locks = (await loadStockHistoryLocks(mockRows(read("locks")
    .sort((a: any, b: any) => b.version - a.version)), tenantId)).map(reviewedVarunCostLock);
  const checkpoints = projectDemergerLinkCheckpoints(tenantId, holdings, effective, corrections);
  const reviewed = projectReviewedNotePositionLinks(tenantId, effective, imports, allSources);
  const linked = projectStockLedgerSnapshotLinks(checkpoints, allSources, reviewed, locks);
  const prepared = prepareDirectStockWorkingHistory(holdings, linked);
  const terminalDate = process.argv[4] || new Date().toISOString().slice(0, 10);
  if (!assetDateToIso(terminalDate)) throw new Error("Supply a valid audit terminal date.");
  const report = buildDirectEquityCompleteHistory({ holdings, ledgerRows: prepared, terminalDate });
  const summary = report.currencies.map(c => ({
    currency: c.currency, xirr: c.consolidated.xirrPct, coverage: c.consolidated.xirrCoverage,
    value: c.consolidated.terminalValue,
    issues: c.securities.filter(s => s.xirrPct == null).map(s => ({ key: s.securityKey, owner: s.entityId,
      name: s.name, value: s.terminalValue, quantity: s.quantityReconciliation, warnings: s.reconciliation.warnings })),
  }));
  const result = { ledgerRows: ledger.length, holdings, report, summary };
  fs.writeFileSync(`${prefix}-result.json`, JSON.stringify(result));
  console.log(JSON.stringify({ ledgerRows: ledger.length, holdings: holdings.length, summary }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
