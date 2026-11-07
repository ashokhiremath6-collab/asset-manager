import { normalizeDateToIso } from "./xirr";
import { normalizeDbsAccountId, sameDbsSecurity, dbsSecurityIdentifiers } from "./dbs-statement-identifiers";

type StatementRow = {
  holding: { id: string; snapshotId?: string; entityId?: string | null; accountId?: string | null; isin?: string | null; currency?: string | null; rawRowJson?: any };
  portfolio: { entityId?: string | null; currency?: string | null };
  metadata: { isManualEntry?: boolean; deletedAt?: unknown; investmentType?: string | null; advisorId?: string | null;
    deletionSnapshot?: any; couponRate?: number | null; maturityDate?: string | null; notes?: string | null } | null;
  snapshotAsOfDate: string;
  snapshotCreatedAt?: Date | string;
};
const nativeCurrency = (row: StatementRow) => String(row.holding.rawRowJson?.nativeCurrency ||
  row.holding.rawRowJson?.investmentCurrency || row.holding.currency || row.portfolio.currency || "").toUpperCase();
const security = (row: StatementRow) => ({
  isin: row.holding.isin || row.holding.rawRowJson?.ISIN || row.holding.rawRowJson?.isin,
  securityCode: row.holding.rawRowJson?.securityCode,
});
function compatibleLink(left: StatementRow, right: StatementRow) {
  const owner = (row: StatementRow) => row.holding.entityId || row.portfolio.entityId;
  const a = dbsSecurityIdentifiers(security(left)), b = dbsSecurityIdentifiers(security(right));
  return owner(left) === owner(right) &&
    normalizeDbsAccountId(left.holding.accountId) === normalizeDbsAccountId(right.holding.accountId) &&
    nativeCurrency(left) === nativeCurrency(right) && !a.conflicting && !b.conflicting &&
    (!(a.isin || a.code) || !(b.isin || b.code) || sameDbsSecurity(security(left), security(right)));
}

/** Read-only continuity: never creates links in the financial ledger. */
export function buildLrsStatementContinuity<T extends StatementRow>(rows: T[]) {
  const byId = new Map<string, { ids: string[]; head: T; metadata: T["metadata"] }>();
  const invalidIds = new Set<string>();
  const sources = new Map(rows.map(row => [row.holding.id, row]));
  const adjacency = new Map<string, Set<string>>();
  const successors = new Map<string, Set<string>>();
  const link = (olderId: string, newerId: unknown) => {
    if (typeof newerId !== "string" || !newerId) return;
    const older = sources.get(olderId), newer = sources.get(newerId);
    if (!older || !newer || !compatibleLink(older, newer)) { invalidIds.add(newerId); return; }
    for (const [a, b] of [[olderId, newerId], [newerId, olderId]]) {
      const neighbours = adjacency.get(a) || new Set<string>();
      neighbours.add(b); adjacency.set(a, neighbours);
    }
    const children = successors.get(olderId) || new Set<string>();
    children.add(newerId); successors.set(olderId, children);
  };
  for (const row of rows) {
    const predecessor = row.holding.rawRowJson?.supersedesHoldingId;
    if (typeof predecessor === "string" && predecessor) link(predecessor, row.holding.id);
    link(row.holding.id, row.metadata?.deletionSnapshot?.successorHoldingId);
  }
  const explicitIds = new Set<string>();
  for (const id of adjacency.keys()) {
    if (explicitIds.has(id)) continue;
    const component = new Set<string>([id]), queue = [id];
    while (queue.length) for (const neighbour of adjacency.get(queue.shift()!) || []) {
      if (!component.has(neighbour)) { component.add(neighbour); queue.push(neighbour); }
    }
    for (const member of component) explicitIds.add(member);
    const heads = [...component].filter(member => !successors.get(member)?.size);
    if (heads.length !== 1 || [...component].some(member => invalidIds.has(member) ||
      (successors.get(member)?.size || 0) > 1)) {
      for (const member of component) invalidIds.add(member);
      continue;
    }
    const head = sources.get(heads[0])!;
    const ancestors = [...component].map(member => sources.get(member)!).sort((a, b) =>
      (normalizeDateToIso(b.snapshotAsOfDate) || "").localeCompare(normalizeDateToIso(a.snapshotAsOfDate) || ""));
    const metadata = { ...head.metadata, isManualEntry: head.metadata?.isManualEntry === true };
    for (const field of ["investmentType", "advisorId", "couponRate", "maturityDate", "notes"] as const) {
      if (metadata[field] == null) {
        const assigned = ancestors.find(row => row.metadata?.[field] != null);
        if (assigned) (metadata as any)[field] = assigned.metadata![field];
      }
    }
    const value = { ids: [...component], head, metadata: metadata as T["metadata"] };
    for (const member of component) byId.set(member, value);
  }
  // A newly persisted link must not discard older, already identifiable
  // statement evidence that predates the first explicitly linked snapshot.
  const chains = [...new Set(byId.values())].map(chain => ({
    chain,
    // Keep the persisted boundary fixed. Adding one older observation must
    // not exclude later observations that also precede the persisted chain.
    firstDate: chain.ids.map(id => normalizeDateToIso(sources.get(id)!.snapshotAsOfDate))
      .filter((value): value is string => !!value).sort()[0],
  }));
  for (const row of rows) {
    if (explicitIds.has(row.holding.id) || invalidIds.has(row.holding.id) ||
      row.metadata?.isManualEntry || row.metadata?.deletedAt) continue;
    const date = normalizeDateToIso(row.snapshotAsOfDate);
    const matching = chains.filter(({ chain, firstDate }) => {
      return !!date && !!firstDate && date < firstDate &&
        !!normalizeDbsAccountId(row.holding.accountId) && compatibleLink(row, chain.head) &&
        sameDbsSecurity(security(row), security(chain.head)) &&
        !chain.ids.some(id => sources.get(id)!.holding.snapshotId === row.holding.snapshotId &&
          !!row.holding.snapshotId);
    });
    if (matching.length === 1) {
      matching[0].chain.ids.push(row.holding.id);
      byId.set(row.holding.id, matching[0].chain);
      explicitIds.add(row.holding.id);
    }
  }
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (explicitIds.has(row.holding.id) || invalidIds.has(row.holding.id)) continue;
    if (row.metadata?.isManualEntry || row.metadata?.deletedAt) continue;
    const h = row.holding;
    const raw = h.rawRowJson;
    const owner = h.entityId || row.portfolio.entityId;
    const account = normalizeDbsAccountId(h.accountId);
    const security = String(raw?.securityCode || h.isin || raw?.ISIN || raw?.isin || "").trim().toUpperCase();
    const currency = nativeCurrency(row);
    if (!owner || !account || !security || !currency) continue;
    const key = JSON.stringify([owner, account, security, currency]);
    const group = groups.get(key) || [];
    group.push(row);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    // Two separate positions in one snapshot cannot be collapsed safely.
    const snapshotIds = group.map(row => row.holding.snapshotId || row.holding.id);
    if (new Set(snapshotIds).size !== group.length) continue;
    group.sort((a, b) => (normalizeDateToIso(b.snapshotAsOfDate) || "").localeCompare(normalizeDateToIso(a.snapshotAsOfDate) || "")
      || new Date(b.snapshotCreatedAt || 0).getTime() - new Date(a.snapshotCreatedAt || 0).getTime());
    const head = group[0];
    const assigned = group.find(row => row.metadata?.investmentType);
    const metadata = head.metadata?.investmentType ? head.metadata : assigned?.metadata || head.metadata;
    const value = { ids: group.map(row => row.holding.id), head, metadata };
    for (const row of group) byId.set(row.holding.id, value);
  }
  return Object.assign(byId, { invalidIds });
}
