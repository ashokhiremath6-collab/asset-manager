import type { WealthGroup, WealthHolding, WealthTransactionEvent } from "./wealth-register-parser";
import { reconcileLrsCash, reconcileLrsHoldings, type DbsLrsTransaction, type LrsOpeningHolding } from "./dbs-lrs-transactions";
import { normalizeDbsAccountId, sameDbsSecurity } from "./dbs-statement-identifiers";

export type DbsPriorSnapshot = { id: string; portfolioId?: string | null; asOfDate: string; sourceName?: string | null };
export type DbsPriorHolding = {
  snapshotId: string; accountId?: string | null; companyName: string; quantity?: number | null;
  currentValue?: number | null; rawRowJson?: any;
};
type DbsPortfolioEvidence = { id: string; entityId?: string | null };
export type DbsEntityEvidence = {
  entityId: string;
  snapshots: DbsPriorSnapshot[];
  holdings: DbsPriorHolding[];
};

/** Applies the same portfolio/entity boundary to every predecessor lookup. */
export function scopeDbsEntityEvidence(input: {
  entityId: string;
  portfolios: DbsPortfolioEvidence[];
  snapshots: DbsPriorSnapshot[];
  holdings: DbsPriorHolding[];
}): DbsEntityEvidence {
  const portfolioIds = new Set(input.portfolios
    .filter(portfolio => portfolio.entityId === input.entityId)
    .map(portfolio => portfolio.id));
  const snapshots = input.snapshots.filter(snapshot => !!snapshot.portfolioId && portfolioIds.has(snapshot.portfolioId));
  const snapshotIds = new Set(snapshots.map(snapshot => snapshot.id));
  return {
    entityId: input.entityId,
    snapshots,
    holdings: input.holdings.filter(holding => snapshotIds.has(holding.snapshotId)),
  };
}

const norm = (v: unknown) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const dateValue = (value: string) => {
  const time = new Date(`${value.slice(0, 10)}T00:00:00.000Z`).getTime();
  return Number.isFinite(time) ? time : Number.NaN;
};
const classificationOf = (holding: DbsPriorHolding) =>
  String(holding.rawRowJson?.statementClassification || "").trim().toLowerCase();
const nativeValue = (holding: DbsPriorHolding) => {
  const value = Number(holding.rawRowJson?.nativeCurrentValue ?? holding.currentValue);
  return Number.isFinite(value) ? value : 0;
};
const nativeCurrency = (holding: DbsPriorHolding) =>
  String(holding.rawRowJson?.nativeCurrency || holding.rawRowJson?.investmentCurrency || "INR").toUpperCase();
const securityCode = (holding: DbsPriorHolding) =>
  String(holding.rawRowJson?.securityCode || holding.rawRowJson?.ISIN || "").trim() || null;
const isCashGroup = (group: WealthGroup) => /\bcash\b/i.test(group.classification || group.section || "");
const accountKey = (account: string, currency: string) => `${normalizeDbsAccountId(account) || "unassigned"}:${currency}`;

export type DbsPreviewReconciliation = {
  key: string;
  status: "RECONCILED" | "MISMATCH" | "UNAVAILABLE";
  requiresAcknowledgment: boolean;
  priorSnapshotId: string | null;
  holdings: any;
  cash: any;
  exceptions: string[];
};

/**
 * Selects the immediately preceding DBS snapshot by parsed statement date.
 * For the April 2025 onward history, earlier statements are retained but
 * never used as predecessors. Account and classification remain exact filters.
 */
export function reconcileDbsPreviewGroup(input: {
  group: WealthGroup;
  /** Only sections included in this same reviewed statement and owner scope. */
  currentGroups?: WealthGroup[];
  reportDate: string;
  transactions: WealthTransactionEvent[];
  evidence: DbsEntityEvidence;
  startApril2025History?: boolean;
}): DbsPreviewReconciliation {
  const classification = String(input.group.classification || "").trim().toLowerCase();
  const accounts = Array.from(new Set(input.group.holdings.map(h => normalizeDbsAccountId(h.accountId))));
  const key = `${input.group.groupKey}:${accounts.sort().join("|") || "unassigned"}`;
  const targetTime = dateValue(input.reportDate);
  const april2025Start = dateValue("2025-04-30");
  const eligible = input.evidence.snapshots
    .filter(snapshot => /DBS Investment Statement:/i.test(snapshot.sourceName || "") &&
      dateValue(snapshot.asOfDate) < targetTime &&
      (targetTime < april2025Start || dateValue(snapshot.asOfDate) >= april2025Start))
    .sort((a, b) => dateValue(b.asOfDate) - dateValue(a.asOfDate));
  let prior: DbsPriorSnapshot | null = null;
  let priorRows: DbsPriorHolding[] = [];
  for (const candidate of eligible) {
    const matching = input.evidence.holdings.filter(holding =>
      holding.snapshotId === candidate.id &&
      classificationOf(holding) === classification &&
      accounts.includes(normalizeDbsAccountId(holding.accountId)));
    // A dated DBS snapshot must actually cover this classification/account.
    if (matching.length) { prior = candidate; priorRows = matching; break; }
  }
  const selected = input.transactions as DbsLrsTransaction[];
  // One physical statement can be saved as several section snapshots. A
  // reporting-layout change does not reset an instrument's opening units.
  const currentGroups = input.currentGroups || [input.group];
  const sameIdentity = (opening: DbsPriorHolding, closing: WealthHolding) => sameDbsSecurity({
    isin: opening.rawRowJson?.isin || opening.rawRowJson?.ISIN,
    securityCode: securityCode(opening),
  }, closing);
  const statementRows = (snapshot: DbsPriorSnapshot) => {
    const ids = new Set(eligible.filter(peer => peer.asOfDate === snapshot.asOfDate &&
      peer.sourceName === snapshot.sourceName).map(peer => peer.id));
    return input.evidence.holdings.filter(holding => ids.has(holding.snapshotId) &&
      accounts.includes(normalizeDbsAccountId(holding.accountId)));
  };
  const matchesClosing = (opening: DbsPriorHolding, closing: WealthHolding) =>
    normalizeDbsAccountId(opening.accountId) === normalizeDbsAccountId(closing.accountId) && sameIdentity(opening, closing);
  // A newly named section (e.g. Alternatives, formerly Alternatives Fund)
  // may have no same-class predecessor at all.
  if (!prior && !isCashGroup(input.group)) {
    prior = eligible.find(candidate => input.evidence.holdings.some(opening =>
      opening.snapshotId === candidate.id && accounts.includes(normalizeDbsAccountId(opening.accountId)) &&
      !!classificationOf(opening) && input.group.holdings.some(closing => matchesClosing(opening, closing)))) || null;
  }
  if (input.startApril2025History) {
    if (input.reportDate !== "2025-04-30") throw new Error("The new history opening is permitted only for the April 2025 DBS statement.");
    return {
      key, status: "RECONCILED", requiresAcknowledgment: false, priorSnapshotId: null,
      holdings: null, cash: null,
      exceptions: ["April 2025 is the reconciled starting position, checked against this statement's printed section totals and Total Asset. Older DBS evidence remains saved but is not used to calculate this history."],
    };
  }
  if (!prior) {
    const unavailable = isCashGroup(input.group)
      ? reconcileLrsCash(null, {}, selected)
      : reconcileLrsHoldings(null, [], selected);
    return {
      key, status: "UNAVAILABLE", requiresAcknowledgment: true, priorSnapshotId: null,
      holdings: isCashGroup(input.group) ? reconcileLrsHoldings(null, [], selected) : unavailable,
      cash: isCashGroup(input.group) ? unavailable : reconcileLrsCash(null, {}, selected),
      exceptions: [targetTime >= april2025Start
        ? "No preceding DBS statement from the April 2025 opening onward covers this entity, account, and classification. Older statements are retained but excluded from this history."
        : "No preceding trusted DBS statement covers this entity, account, and classification."],
    };
  }
  let ambiguousReclassification = false;
  if (!isCashGroup(input.group)) {
    const peers = statementRows(prior);
    const incoming = peers.filter(opening => {
      if (!classificationOf(opening) || classificationOf(opening) === classification ||
        !input.group.holdings.some(closing => matchesClosing(opening, closing))) return false;
      // Never pick one of duplicate opening records or allocate the same
      // opening to two selected destinations. Names and prices are not keys.
      const destinations = currentGroups.flatMap(section => section.holdings)
        .filter(closing => matchesClosing(opening, closing));
      const predecessors = peers.filter(candidate =>
        normalizeDbsAccountId(candidate.accountId) === normalizeDbsAccountId(opening.accountId) &&
        sameIdentity(candidate, {
          isin: opening.rawRowJson?.isin || opening.rawRowJson?.ISIN || null,
          securityCode: securityCode(opening),
        } as WealthHolding));
      if (destinations.length !== 1 || predecessors.length !== 1) {
        ambiguousReclassification = true;
        return false;
      }
      return true;
    });
    priorRows = [...priorRows, ...incoming];
  }
  // DBS can move an unchanged instrument between printed classifications
  // (e.g. Mutual Fund -> Alternatives Fund). Do not treat the old category's
  // November position as an exit in May when the same account, identifier and
  // quantity are present both in an intervening snapshot and in another
  // selected section of this statement. The destination section is reconciled
  // independently; unselected or unverified moves cannot erase an opening.
  const snapshotDateById = new Map(input.evidence.snapshots.map(snapshot =>
    [snapshot.id, dateValue(snapshot.asOfDate)]));
  const retainedPriorRows = isCashGroup(input.group) ? priorRows : priorRows.filter(row => {
    const isin = String(row.rawRowJson?.isin || row.rawRowJson?.ISIN || "").trim().toUpperCase();
    const code = norm(securityCode(row));
    if (!isin && !code) return true;
    const sameIdentity = (candidate: { isin?: string | null; securityCode?: string | null }) => {
      return sameDbsSecurity({ isin, securityCode: securityCode(row) }, candidate);
    };
    const sameQuantity = (quantity: number | null | undefined) =>
      Number.isFinite(Number(quantity)) &&
      Math.abs(Number(quantity) - Number(row.quantity)) <= Math.max(1e-6, Math.abs(Number(row.quantity)) * 1e-5);
    const otherSections = (input.currentGroups || []).filter(group =>
      group.groupKey !== input.group.groupKey &&
      String(group.classification || "").trim().toLowerCase() !== classification);
    const currentMatches = otherSections.flatMap(group => group.holdings
      .filter(holding => normalizeDbsAccountId(holding.accountId) === normalizeDbsAccountId(row.accountId) &&
        sameIdentity(holding) && sameQuantity(holding.quantity))
      .map(() => String(group.classification || "").trim().toLowerCase()));
    if (currentMatches.length !== 1) return true;
    const destinationClassification = currentMatches[0];
    const latestAccountDate = Math.max(...input.evidence.holdings
      .filter(holding => normalizeDbsAccountId(holding.accountId) === normalizeDbsAccountId(row.accountId))
      .map(holding => snapshotDateById.get(holding.snapshotId) ?? Number.NEGATIVE_INFINITY)
      .filter(date => date < targetTime));
    // Adjacent statements can themselves evidence the unchanged move; no
    // imaginary intervening statement or redemption is required.
    const previousMonthEnd = new Date(targetTime);
    previousMonthEnd.setUTCDate(0);
    if (latestAccountDate === dateValue(prior!.asOfDate) &&
      latestAccountDate === previousMonthEnd.getTime() &&
      statementRows(prior!).some(holding => holding === row)) return false;
    const documentedBetween = input.evidence.holdings.some(holding => {
      const snapshotDate = snapshotDateById.get(holding.snapshotId);
      return snapshotDate === latestAccountDate &&
        snapshotDate > dateValue(prior.asOfDate) &&
        normalizeDbsAccountId(holding.accountId) === normalizeDbsAccountId(row.accountId) &&
        classificationOf(holding) === destinationClassification &&
        sameIdentity({
          isin: holding.rawRowJson?.isin || holding.rawRowJson?.ISIN,
          securityCode: securityCode(holding),
        }) &&
        sameQuantity(holding.quantity);
    });
    return !documentedBetween;
  });
  const openingHoldings: LrsOpeningHolding[] = retainedPriorRows.map(row => ({
    securityCode: securityCode(row), isin: row.rawRowJson?.isin || row.rawRowJson?.ISIN || null,
    securityName: row.companyName, quantity: Number(row.quantity || 0),
  }));
  const closingHoldings: LrsOpeningHolding[] = input.group.holdings.map(row => ({
    securityCode: row.securityCode || row.isin || null, isin: row.isin || null,
    securityName: row.companyName, quantity: Number(row.quantity || 0),
  }));
  const openingCash: Record<string, number> = {};
  const closingCash: Record<string, number> = {};
  let cashRows = selected;
  let ambiguousCashAlias = false;
  if (isCashGroup(input.group)) {
    for (const row of priorRows) openingCash[accountKey(row.accountId || "", nativeCurrency(row))] = nativeValue(row);
    for (const row of input.group.holdings) closingCash[accountKey(row.accountId || "", row.currency || "INR")] = Number(row.currentValue || 0);
    // Transactional Details can name an MCSA currency account while Portfolio
    // Details names the investment portfolio. Map only an unambiguous single
    // printed closing account for that currency; preserve source account on the
    // ledger row itself.
    cashRows = selected.map(row => {
      const candidates = input.group.holdings.filter(holding => (holding.currency || "INR").toUpperCase() === row.currency);
      if (candidates.length === 1) return { ...row, cashAccount: normalizeDbsAccountId(candidates[0].accountId || row.cashAccount) };
      if (candidates.length > 1) ambiguousCashAlias = true;
      return row;
    });
  }
  const holdings = isCashGroup(input.group)
    ? reconcileLrsHoldings([], [], selected)
    : reconcileLrsHoldings(openingHoldings, closingHoldings, selected);
  const cash = isCashGroup(input.group)
    ? reconcileLrsCash(openingCash, closingCash, cashRows)
    : reconcileLrsCash({}, {}, []);
  const reconciled = isCashGroup(input.group) ? cash.reconciled && !ambiguousCashAlias
    : holdings.reconciled && !ambiguousReclassification;
  const exceptions = isCashGroup(input.group)
    ? [...cash.exceptions, ...(ambiguousCashAlias ? ["Multiple closing cash accounts share a currency; MCSA account mapping requires review."] : [])]
    : holdings.exceptions;
  if (ambiguousReclassification) exceptions.push("The reclassified opening has multiple matching predecessor holdings or selected destinations. Resolve the identity ambiguity before importing.");
  if (!reconciled) exceptions.push(
    `Compared with the last saved DBS statement dated ${prior.asOfDate}. If statements between that date and ${input.reportDate} are missing, import them in date order first.`,
  );
  return { key, status: reconciled ? "RECONCILED" : "MISMATCH", requiresAcknowledgment: false, priorSnapshotId: prior.id, holdings, cash, exceptions };
}