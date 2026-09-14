/**
 * Read-only release check against an externally supplied JSON extract.
 * No database connection, network access or data writes.
 * Usage: npx tsx scripts/audit-direct-stock-parity.ts /tmp/scoped-extract.json
 */
import fs from "node:fs";
import { selectDashboardSnapshotForScope } from "../server/dashboard-snapshot-scope";
import { dedupeCurrentPortfolioEntries } from "../server/current-value-aggregation";
import { buildDirectEquityCompleteHistory, selectEffectiveDirectEquityLedgerRows } from "../server/direct-equity-complete-history";
import { prepareDirectStockWorkingHistory, markDirectStockIdentityConflicts } from "../server/direct-stock-working-history";
import { calculateStockHoldingPerformance } from "../server/stock-holding-performance";
import { holdingCashFlowIdentityKey } from "../server/holding-xirr-cashflows";
import { assetDateToIso } from "../shared/asset-date";

const camel = (value: any): any => Array.isArray(value) ? value.map(camel)
  : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).map(([key, v]) => [key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), camel(v)]))
    : value;
const path = process.argv[2];
if (!path) throw new Error("Supply a scoped read-only extract; this script never connects to a database.");
const data = camel(JSON.parse(fs.readFileSync(path, "utf8")));
for (const correction of [...(data.corrections || [])].sort((a, b) => a.version - b.version)) {
  const h = data.holdings.find((row: any) => row.id === correction.holdingId);
  if (h) Object.assign(h, correction.afterValues);
}
const books = dedupeCurrentPortfolioEntries(data.portfolios.map((p: any) => {
  const entries = data.snapshots.filter((s: any) => s.portfolioId === p.id).map((s: any) => ({
    latest: s, holdings: data.holdings.filter((h: any) => h.snapshotId === s.id),
  }));
  return { portfolio: p, ...selectDashboardSnapshotForScope(p, entries, null, false) };
}));
const holdings = markDirectStockIdentityConflicts(books.flatMap((book: any) => (book.holdings || []).map((h: any) => ({
  ...h, portfolioId: book.portfolio.id, entityId: h.entityId || book.portfolio.entityId || null,
  currency: h.currency || book.portfolio.currency || "INR",
  terminalDate: assetDateToIso(data.snapshots.find((s: any) => s.id === h.snapshotId)?.asOfDate),
}))));
const rows = selectEffectiveDirectEquityLedgerRows({ ledgerRows: data.ledger || [], contractNoteImports: data.imports || [] });
const issues: any[] = [];
const mismatches: any[] = [];
const combinedReport = buildDirectEquityCompleteHistory({
  holdings, ledgerRows: prepareDirectStockWorkingHistory(holdings, rows), terminalDate: "2026-09-14",
});
for (const holding of holdings) {
  const identityCount = holdings.filter((h: any) => h.portfolioId === holding.portfolioId &&
    holdingCashFlowIdentityKey(h) === holdingCashFlowIdentityKey(holding)).length;
  const matching = rows.filter(row => row.portfolioId === holding.portfolioId);
  const detail = calculateStockHoldingPerformance({
    holding, portfolioId: holding.portfolioId, transactions: matching, currency: holding.currency,
    snapshotDate: holding.terminalDate || "", allowIdentityMatch: identityCount === 1,
  });
  const security = combinedReport.currencies.find(c => c.currency === holding.currency)?.securities
    .find(s => s.securityKey === `holding:${holding.id}` && s.entityId === holding.entityId);
  if (!security || security.xirrPct !== detail.calculatedXirr) {
    mismatches.push({ name: holding.companyName, detail: detail.calculatedXirr, report: security?.xirrPct });
  }
  if (detail.calculatedXirr == null) issues.push({ name: holding.companyName, reason: detail.unavailableReason });
}
console.log(JSON.stringify({
  basis: "Fresh saved records with stored snapshot valuations; live quote parity is tested separately.",
  currentBooks: books.length, currentHoldings: holdings.length, parityMismatches: mismatches.length,
  unmatchedLedgerBuckets: combinedReport.currencies.flatMap(c => c.securities).filter(s => !s.securityKey.startsWith("holding:")).length,
  mismatches, unavailablePositions: issues.length, issues,
}, null, 2));
if (mismatches.length) process.exitCode = 1;