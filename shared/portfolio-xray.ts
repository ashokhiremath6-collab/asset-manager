export interface XrayPortfolioLike {
  id: string;
  name?: string | null;
  type?: string | null;
  entityId?: string | null;
}

export interface XraySnapshotLike {
  id: string;
  portfolioId?: string | null;
  asOfDate?: string | null;
  createdAt?: string | Date | null;
}

export interface XrayPortfolioSnapshot<
  P extends XrayPortfolioLike = XrayPortfolioLike,
  S extends XraySnapshotLike = XraySnapshotLike,
> {
  portfolioId: string;
  portfolio: P;
  snapshot: S;
}

function snapshotDateMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value.replace(/-/g, " "));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function createdAtMs(value: string | Date | null | undefined): number {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function newerSnapshot<S extends XraySnapshotLike>(candidate: S, current: S): boolean {
  const candidateDate = snapshotDateMs(candidate.asOfDate);
  const currentDate = snapshotDateMs(current.asOfDate);
  if (candidateDate !== currentDate) return candidateDate > currentDate;
  const candidateCreated = createdAtMs(candidate.createdAt);
  const currentCreated = createdAtMs(current.createdAt);
  if (candidateCreated !== currentCreated) return candidateCreated > currentCreated;
  return candidate.id > current.id;
}

function portfolioDedupKey(portfolio: XrayPortfolioLike): string {
  const type = (portfolio.type || "").trim().toUpperCase();
  const name = (portfolio.name || "").trim().toUpperCase();
  // Mutual-fund portfolios historically consolidate family entities under
  // one display portfolio. Other same-name portfolios remain entity-aware.
  const entity = type === "MUTUAL_FUND" ? "" : (portfolio.entityId || "");
  return `${type}::${name}::${entity}`;
}

/**
 * Selects the latest statement snapshot for each portfolio, then removes
 * duplicate same-scope portfolio records created by repeated imports.
 */
export function selectCurrentXraySnapshots<
  P extends XrayPortfolioLike,
  S extends XraySnapshotLike,
>(portfolios: P[], snapshots: S[]): XrayPortfolioSnapshot<P, S>[] {
  const portfoliosById = new Map(portfolios.map((portfolio) => [portfolio.id, portfolio]));
  const latestByPortfolio = new Map<string, S>();

  for (const snapshot of snapshots) {
    const portfolioId = snapshot.portfolioId;
    if (!portfolioId || !portfoliosById.has(portfolioId)) continue;
    const current = latestByPortfolio.get(portfolioId);
    if (!current || newerSnapshot(snapshot, current)) {
      latestByPortfolio.set(portfolioId, snapshot);
    }
  }

  const deduped = new Map<string, XrayPortfolioSnapshot<P, S>>();
  for (const [portfolioId, snapshot] of latestByPortfolio) {
    const portfolio = portfoliosById.get(portfolioId)!;
    const entry = { portfolioId, portfolio, snapshot };
    const key = portfolioDedupKey(portfolio);
    const current = deduped.get(key);
    if (!current || newerSnapshot(snapshot, current.snapshot)) {
      deduped.set(key, entry);
    }
  }

  return Array.from(deduped.values());
}

export function xraySecurityKey(holding: {
  isin?: string | null;
  ticker?: string | null;
  companyName?: string | null;
}): string {
  const isin = holding.isin?.trim().toUpperCase();
  if (isin) return `isin:${isin}`;
  const ticker = holding.ticker?.trim().toUpperCase();
  if (ticker) return `ticker:${ticker}`;
  const name = holding.companyName?.trim().toUpperCase().replace(/\s+/g, " ");
  return name ? `name:${name}` : "";
}