import { normalizeDateToIso } from "./xirr";

type StatementRow = {
  holding: { id: string; snapshotId?: string; entityId?: string | null; accountId?: string | null; isin?: string | null; currency?: string | null; rawRowJson?: any };
  portfolio: { entityId?: string | null; currency?: string | null };
  metadata: { isManualEntry?: boolean; deletedAt?: unknown; investmentType?: string | null; advisorId?: string | null } | null;
  snapshotAsOfDate: string;
  snapshotCreatedAt?: Date | string;
};

/** Read-only continuity: never creates links in the financial ledger. */
export function buildLrsStatementContinuity<T extends StatementRow>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (row.metadata?.isManualEntry || row.metadata?.deletedAt) continue;
    const h = row.holding;
    const raw = h.rawRowJson;
    const owner = h.entityId || row.portfolio.entityId;
    const account = h.accountId?.trim().toUpperCase();
    const security = String(raw?.securityCode || h.isin || raw?.ISIN || raw?.isin || "").trim().toUpperCase();
    const currency = String(raw?.investmentCurrency || h.currency || row.portfolio.currency || "").toUpperCase();
    if (!owner || !account || !security || !currency) continue;
    const key = JSON.stringify([owner, account, security, currency]);
    const group = groups.get(key) || [];
    group.push(row);
    groups.set(key, group);
  }
  const byId = new Map<string, { ids: string[]; head: T; metadata: T["metadata"] }>();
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
  return byId;
}
