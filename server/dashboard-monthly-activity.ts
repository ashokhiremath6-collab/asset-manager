import { dashboardActivityCash } from "@shared/dashboard-activity-cash";
import { dashboardAssetClassLabel } from "@shared/dashboard-bridge";
import type { MonthlyActivityItem, MonthlyActivityKind } from "@shared/dashboard-monthly-activity";
import { assetDateToIso } from "@shared/asset-date";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { activeCashFlows } from "./pms-cash-flow-xirr";

type Event = MonthlyActivityItem & { positionKey: string; quantity?: number };
type Input = {
  tenantId: string;
  startDate: string;
  endDate: string;
  trades: any[];
  flows: any[];
  entities: { id: string; name: string }[];
  portfolios: { id: string; name: string; type: string; entityId?: string | null }[];
  assets: { id: string; assetClass: string; name: string; entityId?: string | null; portfolioId?: string | null; displayAssetClass?: string }[];
  matchesEntity: (id: string | null, name: string | null) => boolean;
};

const incoming = new Set(["BUY", "SUBSCRIPTION", "CONTRIBUTION", "INVESTMENT", "SWITCH_IN"]);
const outgoing = new Set(["SELL", "REDEMPTION", "WITHDRAWAL", "CAPITAL_DISTRIBUTION", "DISTRIBUTION", "PRINCIPAL_REPAYMENT", "SWITCH_OUT"]);

/** Read-only union of effective ledgers. Resolve revisions BEFORE selecting a month. */
export function buildDashboardMonthlyActivity(input: Input): MonthlyActivityItem[] {
  const ownerNames = new Map(input.entities.map(e => [e.id, e.name]));
  const ownerIds = new Map<string, string[]>();
  for (const e of input.entities) {
    const name = e.name.trim().toUpperCase();
    ownerIds.set(name, [...(ownerIds.get(name) || []), e.id]);
  }
  const portfolios = new Map(input.portfolios.map(p => [p.id, p]));
  const assets = new Map(input.assets.map(a => [`${a.assetClass}:${a.id}`, a]));
  const events: Event[] = [];
  const add = (event: Omit<Event, "kind" | "direction">) => {
    const date = assetDateToIso(event.date);
    if (!date || date > input.endDate || (!incoming.has(event.action) && !outgoing.has(event.action))) return;
    if (event.amount != null && !Number.isFinite(event.amount)) return;
    // Resolve legacy names only when unique; never turn an unknown owner into unassigned.
    const matches = ownerIds.get(String(event.entityName || "").trim().toUpperCase()) || [];
    const entityId = event.entityId || (matches.length === 1 ? matches[0] : null);
    const entityName = entityId ? ownerNames.get(entityId) || event.entityName : event.entityName;
    if (entityId && !ownerNames.has(entityId)) return;
    if (!input.matchesEntity(entityId || null, entityName || null)) return;
    events.push({ ...event, date, entityId, entityName,
      positionKey: JSON.stringify([entityId || entityName || null, event.currency, event.positionKey]),
      amountInr: event.currency === "INR" ? event.amount : null,
      direction: incoming.has(event.action) ? "investment" : "withdrawal",
      kind: incoming.has(event.action) ? "Investment" : "Redemption" });
  };
  const trades = selectCurrentLedgerVersions(input.trades.filter(t => t.tenantId === input.tenantId));
  for (const row of trades) {
    // A settlement companion is not a second investment.
    if (row.legKind === "CASH" || row.legKind === "SETTLEMENT") continue;
    const portfolio = portfolios.get(row.portfolioId);
    const currency = (row.currency || "INR").toUpperCase();
    const amount = dashboardActivityCash({ ...row, signedCash: row.signedCashAmount ?? row.signedCash });
    const assetClass = row.portfolioType || portfolio?.type ||
      ({ equity: "DIRECT_EQUITY", mutual_fund: "MUTUAL_FUND", foreign_stock: "FOREIGN_STOCKS", short_term_fund: "SHORT_TERM_FUNDS" } as Record<string, string>)[row.assetType] || "Investment";
    // Bank receipts/payments are not duplicated as investment activity.
    if (assetClass === "BANK_CASH" || row.assetType === "bank_cash") continue;
    add({
      id: `trade:${row.id}`, date: row.tradeDate, action: row.action, name: row.name,
      assetClass: dashboardAssetClassLabel(assetClass), currency, amount, amountInr: null,
      entityId: row.entityId, entityName: row.entityName,
      portfolioId: row.portfolioId, accountName: row.portfolioName || portfolio?.name,
      source: row.contractNoteImportId ? "Contract note" : "Trade ledger",
      contractNoteImportId: row.contractNoteImportId, isin: row.isin, ticker: row.ticker,
      isCorrection: !!row.correctionOfTransactionId,
      positionKey: row.appliedHoldingId || JSON.stringify([row.portfolioId, row.isin || row.ticker || row.name]),
      quantity: Number.isFinite(Number(row.quantity)) ? Number(row.quantity) : undefined,
    });
  }
  const native = input.flows.filter(f => f.tenantId === input.tenantId);
  // Each book has independent revision chains and PMS duplicate-evidence rules.
  const books = new Map<string, any[]>();
  for (const row of native) {
    const book = row.portfolioId ? `portfolio:${row.portfolioId}` : `asset:${row.assetClass}:${row.assetId}`;
    books.set(book, [...(books.get(book) || []), row]);
  }
  for (const rows of books.values()) {
    const p = portfolios.get(rows[0].portfolioId);
    for (const row of activeCashFlows(rows, p?.type === "PMS")) {
      const portfolio = portfolios.get(row.portfolioId);
      if (row.portfolioId && !portfolio) continue;
      const asset = assets.get(`${row.assetClass}:${row.assetId}`);
      const assetClass = portfolio?.type || asset?.displayAssetClass || asset?.assetClass || row.assetClass;
      const amount = Number(row.amount);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      add({
        id: `${row.portfolioId ? "portfolio-flow" : "asset-flow"}:${row.id}`,
        date: row.date, action: row.type, name: portfolio?.name || asset?.name || row.description || dashboardAssetClassLabel(assetClass),
        assetClass: dashboardAssetClassLabel(assetClass),
        currency: (row.currency || "INR").toUpperCase(),
        amount: incoming.has(row.type) ? -amount : amount, amountInr: null,
        entityId: row.entityId || portfolio?.entityId || asset?.entityId || null,
        entityName: null, portfolioId: row.portfolioId || asset?.portfolioId || null,
        accountName: portfolio?.name || null,
        source: row.sourceType === "STATEMENT" ? "Statement" : row.sourceType === "IMPORT" ? "Imported history" : "Asset ledger",
        isCorrection: row.entryKind === "CORRECTION",
        positionKey: row.portfolioId || `${row.assetClass}:${row.assetId}`,
      });
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const histories = new Map<string, { buys: number; units: number; unitComplete: boolean; seen: boolean }>();
  for (const event of events) {
    const state = histories.get(event.positionKey) || { buys: 0, units: 0, unitComplete: true, seen: false };
    let kind: MonthlyActivityKind = event.kind;
    if (event.direction === "investment") {
      kind = event.action === "SWITCH_IN" ? "Switch in" : state.buys ? "Additional investment" : state.seen ? "Investment" : "New investment";
      state.buys++;
    } else if (event.action === "SWITCH_OUT") kind = "Switch out";
    // Full/partial labels require an acquired-unit ledger; cash-only flows stay Redemption.
    if (event.quantity == null || event.quantity <= 0) state.unitComplete = false;
    else {
      state.units += (event.direction === "investment" ? 1 : -1) * event.quantity;
      if (state.units < -0.000001) state.unitComplete = false;
      if (event.direction === "withdrawal" && event.action !== "SWITCH_OUT" && state.buys && state.unitComplete) {
        kind = Math.abs(state.units) <= 0.000001 ? "Full redemption" : "Partial redemption";
      }
    }
    state.seen = true;
    event.kind = kind;
    histories.set(event.positionKey, state);
  }
  return events.filter(e => e.date >= input.startDate).reverse().map(({ positionKey, quantity, ...event }) => event);
}
