import { jyotiReview, isReviewedJyotiExitedHolding } from "./reviewed-jyoti-history";
import { astecEnteroReview, isReviewedAstecEnteroExitedHolding } from "./reviewed-astec-entero-history";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import { sortSnapshotsByStatementDate } from "@shared/snapshot-date";
import { normalizeDateToIso } from "./xirr";
import { normalizeDbsAccountId, sameDbsSecurity } from "./dbs-statement-identifiers";

type PortfolioScope = {
  id?: string;
  entityId?: string | null;
};

type SnapshotLike = {
  id: string;
  asOfDate?: string | null;
  createdAt?: string | Date | null;
  sourceName?: string | null;
  evidenceKind?: string | null;
};

type HoldingScope = {
  entityId?: string | null;
};

export type SnapshotEntry<
  TSnapshot extends SnapshotLike = SnapshotLike,
  THolding extends HoldingScope = HoldingScope,
> = {
  latest: TSnapshot;
  holdings: THolding[];
};

type CurrentPortfolioEntry<
  TPortfolio extends PortfolioScope & { name?: string | null; type?: string | null },
  TSnapshot extends SnapshotLike,
  THolding extends HoldingScope & {
    accountId?: string | null;
    companyName?: string | null;
    rawHoldingText?: string | null;
    isin?: string | null;
    currency?: string | null;
    rawRowJson?: any;
  },
> = {
  portfolio: TPortfolio;
  latest: TSnapshot;
  holdings: THolding[];
  partial?: boolean;
};

export function suppressSupersededDbsHoldings<
  TPortfolio extends PortfolioScope & { name?: string | null; type?: string | null },
  TSnapshot extends SnapshotLike,
  THolding extends HoldingScope & {
    accountId?: string | null;
    companyName?: string | null;
    rawHoldingText?: string | null;
    isin?: string | null;
    currency?: string | null;
    rawRowJson?: any;
  },
>(
  entries: CurrentPortfolioEntry<TPortfolio, TSnapshot, THolding>[],
): CurrentPortfolioEntry<TPortfolio, TSnapshot, THolding>[] {
  const authoritativeEntities = new Set<string>();
  const authoritativeAccountIds = new Map<string, Set<string>>();
  const authoritativeNames = new Map<string, Set<string>>();
  const normalizeAccountId = (value: unknown) =>
    String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const matchesOneAuthoritativeMaskedAccount = (maskedAccount: string, authoritative: Set<string>) => {
    if (!/X{2,}/.test(maskedAccount)) return false;
    const pattern = new RegExp(`^${maskedAccount
      .split(/(X{2,})/)
      .map((part) => /^X{2,}$/.test(part) ? `[A-Z0-9]{${part.length}}` : part)
      .join("")}$`);
    return Array.from(authoritative).filter((account) => pattern.test(account)).length === 1;
  };
  const normalizeName = (value: unknown) =>
    String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const addScopedValue = (target: Map<string, Set<string>>, entityId: string, value: string) => {
    if (!value) return;
    if (!target.has(entityId)) target.set(entityId, new Set());
    target.get(entityId)!.add(value);
  };
  for (const entry of entries) {
    if (entry.latest.evidenceKind !== "DBS_RECONCILED") continue;
    for (const holding of entry.holdings) {
      const entityId = holding.entityId || entry.portfolio.entityId;
      if (!entityId) continue;
      authoritativeEntities.add(entityId);
      addScopedValue(authoritativeAccountIds, entityId, normalizeAccountId(holding.accountId));
      addScopedValue(authoritativeNames, entityId, normalizeName(holding.companyName));
    }
  }
  if (authoritativeEntities.size === 0) return entries;

  return entries.flatMap((entry) => {
    if (entry.latest.evidenceKind === "DBS_RECONCILED") {
      // Classification can change between statements (e.g. funds reported as
      // equity). Portfolio IDs therefore cannot define separate positions.
      // Only strictly newer, exact account/security/currency evidence supersedes.
      const date = normalizeDateToIso(entry.latest.asOfDate);
      const currency = (holding: THolding) => String(holding.rawRowJson?.nativeCurrency ||
        holding.rawRowJson?.investmentCurrency || holding.currency || "").toUpperCase();
      const identifiers = (holding: THolding) => ({
        isin: holding.isin || holding.rawRowJson?.ISIN || holding.rawRowJson?.isin,
        securityCode: holding.rawRowJson?.securityCode,
      });
      const filtered = entry.holdings.filter(holding => {
        const owner = holding.entityId || entry.portfolio.entityId;
        const account = normalizeDbsAccountId(holding.accountId);
        if (!owner || !account || !date || !currency(holding)) return true;
        return !entries.some(newer => newer.latest.evidenceKind === "DBS_RECONCILED" &&
          newer.latest.id !== entry.latest.id &&
          (normalizeDateToIso(newer.latest.asOfDate) || "") > date &&
          newer.holdings.some(next =>
            (next.entityId || newer.portfolio.entityId) === owner &&
            normalizeDbsAccountId(next.accountId) === account &&
            currency(next) === currency(holding) &&
            sameDbsSecurity(identifiers(holding), identifiers(next))));
      });
      return filtered.length ? [{
        ...entry, holdings: filtered,
        partial: entry.partial || filtered.length !== entry.holdings.length,
      }] : [];
    }
    const filtered = entry.holdings.filter((holding) => {
      const entityId = holding.entityId || entry.portfolio.entityId;
      if (!entityId || !authoritativeEntities.has(entityId)) return true;
      const dbsEvidence = [
        entry.portfolio.name,
        holding.companyName,
        holding.rawHoldingText,
      ].some((value) => /\bDBS\b/i.test(String(value || "")));
      if (dbsEvidence) return false;
      if (entry.latest.sourceName !== "Wealth Register Report") return true;

      const accountId = normalizeAccountId(holding.accountId);
      const authoritativeAccounts = authoritativeAccountIds.get(entityId) || new Set<string>();
      const sameDbsAccount = !!accountId && (
        authoritativeAccounts.has(accountId)
        || matchesOneAuthoritativeMaskedAccount(accountId, authoritativeAccounts)
      );
      if (sameDbsAccount) return false;

      const holdingName = normalizeName(holding.companyName);
      const sameInstrument = !!holdingName && Array.from(authoritativeNames.get(entityId) || []).some(
        (authoritativeName) =>
          authoritativeName === holdingName ||
          (Math.min(authoritativeName.length, holdingName.length) >= 16 &&
            (authoritativeName.startsWith(holdingName) || holdingName.startsWith(authoritativeName))),
      );
      return !sameInstrument;
    });
    if (filtered.length === 0) return [];
    return [{
      ...entry,
      holdings: filtered,
      partial: entry.partial || filtered.length !== entry.holdings.length,
    }];
  });
}

export function applyLrsCurrentView<
  TPortfolio extends PortfolioScope & { name?: string | null; type?: string | null },
  TSnapshot extends SnapshotLike,
  THolding extends HoldingScope & {
    accountId?: string | null;
    companyName?: string | null;
    rawHoldingText?: string | null;
  },
>(
  entries: CurrentPortfolioEntry<TPortfolio, TSnapshot, THolding>[],
): CurrentPortfolioEntry<TPortfolio, TSnapshot, THolding>[] {
  const lrsEntries = entries.filter((entry) => entry.portfolio.type === "FOREIGN_STOCKS");
  if (lrsEntries.length === 0) return entries;

  const projectedLrsEntries = suppressSupersededDbsHoldings(lrsEntries);
  const projectedByOriginal = new Map(
    projectedLrsEntries.map((entry) => [entry, entry]),
  );
  const projectedBySnapshot = new Map(
    projectedLrsEntries.map((entry) => [entry.latest.id, entry]),
  );

  return entries.flatMap((entry) => {
    if (entry.portfolio.type !== "FOREIGN_STOCKS") return [entry];
    const projected = projectedByOriginal.get(entry) ?? projectedBySnapshot.get(entry.latest.id);
    return projected ? [projected] : [];
  });
}

export function selectDashboardSnapshotForScope<
  TSnapshot extends SnapshotLike,
  THolding extends HoldingScope,
>(
  portfolio: PortfolioScope,
  entries: SnapshotEntry<TSnapshot, THolding>[],
  entityIds: Set<string> | null,
  includeUnassigned: boolean,
): (SnapshotEntry<TSnapshot, THolding> & { partial?: boolean }) | null {
  const currentEntries = entries.filter((entry) => {
    if (entry.latest.evidenceKind === "HISTORY_ONLY") return false;
    // DBS statements accepted without predecessor evidence are history-only.
    // Early imports predated evidence_kind, so an unmarked DBS snapshot must
    // also fail closed instead of inflating the current portfolio.
    if (
      entry.latest.sourceName?.startsWith("DBS Investment Statement:") &&
      entry.latest.evidenceKind !== "DBS_RECONCILED"
    ) {
      return false;
    }
    return true;
  });
  const entriesBySnapshotId = new Map(currentEntries.map((entry) => [entry.latest.id, entry]));
  const orderedSnapshots = sortSnapshotsByStatementDate(currentEntries.map((entry) => entry.latest));

  // Build one current view by taking each owner's newest eligible statement
  // slice. A family scope may contain several owners whose latest rows live in
  // different snapshots; stopping at the first matching snapshot drops the
  // other owners and makes Dashboard disagree with Family Summary.
  const mergedHoldings: THolding[] = [];
  const seenOwners = new Set<string>();
  let newestContributingSnapshot: TSnapshot | null = null;
  let newestContributingEntry: SnapshotEntry<TSnapshot, THolding> | null = null;
  let contributingSnapshots = 0;

  for (const snapshot of orderedSnapshots) {
    const entry = entriesBySnapshotId.get(snapshot.id);
    if (!entry) continue;
    const holdingsByOwner = new Map<string, THolding[]>();
    for (const holding of entry.holdings) {
      const owner = holding.entityId || portfolio.entityId || "__unassigned__";
      const ownerInScope = !entityIds ||
        (owner === "__unassigned__" ? includeUnassigned : entityIds.has(owner));
      if (!ownerInScope) continue;
      if (!holdingsByOwner.has(owner)) holdingsByOwner.set(owner, []);
      holdingsByOwner.get(owner)!.push(holding);
    }

    let contributed = false;
    for (const [owner, holdings] of holdingsByOwner) {
      if (seenOwners.has(owner)) continue;
      seenOwners.add(owner);
      mergedHoldings.push(...holdings.filter(holding => !isRemovedStockHolding(holding as any)
        && !(portfolio.id === jyotiReview.portfolioId && isReviewedJyotiExitedHolding({
          ...holding, entityId: holding.entityId || portfolio.entityId,
        }, jyotiReview.tenantId))
        && !(portfolio.id === astecEnteroReview.holdingPortfolioId && isReviewedAstecEnteroExitedHolding({
          ...holding, entityId: holding.entityId || portfolio.entityId,
        }, astecEnteroReview.tenantId))));
      contributed = true;
    }
    if (contributed) {
      newestContributingSnapshot ??= snapshot;
      newestContributingEntry ??= entry;
      contributingSnapshots++;
    }
  }

  if (newestContributingSnapshot && newestContributingEntry) {
    if (
      contributingSnapshots === 1 &&
      mergedHoldings.length === newestContributingEntry.holdings.length
    ) {
      return newestContributingEntry;
    }
    return {
      latest: newestContributingSnapshot,
      holdings: mergedHoldings,
      partial: true,
    };
  }
  if (entityIds) return null;
  const newest = orderedSnapshots[0];
  return newest ? entriesBySnapshotId.get(newest.id) ?? null : null;
}

/**
 * Full-replacement statements (currently PMS) never carry an older owner's
 * slice forward. Scope filtering is applied only inside the newest eligible
 * statement.
 */
export function selectLatestDashboardSnapshotForScope<
  TSnapshot extends SnapshotLike,
  THolding extends HoldingScope,
>(
  portfolio: PortfolioScope,
  entries: SnapshotEntry<TSnapshot, THolding>[],
  entityIds: Set<string> | null,
  includeUnassigned: boolean,
): (SnapshotEntry<TSnapshot, THolding> & { partial?: boolean }) | null {
  const currentEntries = entries.filter((entry) => {
    if (entry.latest.evidenceKind === "HISTORY_ONLY") return false;
    if (
      entry.latest.sourceName?.startsWith("DBS Investment Statement:") &&
      entry.latest.evidenceKind !== "DBS_RECONCILED"
    ) {
      return false;
    }
    return true;
  });
  const entriesBySnapshotId = new Map(currentEntries.map((entry) => [entry.latest.id, entry]));
  const orderedSnapshots = sortSnapshotsByStatementDate(currentEntries.map((entry) => entry.latest));
  const newest = orderedSnapshots[0];
  const entry = newest ? entriesBySnapshotId.get(newest.id) ?? null : null;
  if (!entry || !entityIds) return entry;

  const filtered = entry.holdings.filter((holding) => {
    const owner = holding.entityId || portfolio.entityId || "__unassigned__";
    return owner === "__unassigned__" ? includeUnassigned : entityIds.has(owner);
  });
  if (filtered.length === 0) return null;
  return filtered.length === entry.holdings.length
    ? entry
    : { latest: entry.latest, holdings: filtered, partial: true };
}