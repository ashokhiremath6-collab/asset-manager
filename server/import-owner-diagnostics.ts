import { sql } from "drizzle-orm";
import { db } from "./db";
import { diagnoseImportOwners } from "@shared/import-owner-diagnostics";
import { loadTenantImportOwnerAliases } from "./import-owner-associations";

export async function loadImportOwnerDiagnostics(tenantId: string, tx: any = db) {
  const rows = await tx.execute(sql`
    select e.id, e.name, e.pan_number as "panNumber",
      (select count(*)::int from equity_holdings h
        join snapshots s on s.id=h.snapshot_id join portfolios p on p.id=s.portfolio_id
        where p.tenant_id=${tenantId} and h.entity_id=e.id) as "savedStockRows",
      (select count(*)::int from trade_transactions t
        where t.tenant_id=${tenantId} and t.entity_id=e.id) as "tradeRows",
      (select count(*)::int from portfolios p
        where p.tenant_id=${tenantId} and p.entity_id=e.id) as "ownedPortfolios"
    from entities e where e.tenant_id=${tenantId} order by e.name
  `);
  const owners = Array.isArray(rows) ? rows : rows.rows;
  const aliases = await loadTenantImportOwnerAliases(tenantId, tx);
  return {
    checkedOwners: owners.length, readOnly: true,
    coverage: "Stock-row counts include saved historical snapshots, not current quantities or market values. Trade counts include individual fills. Other asset ownership is not inferred from these counts.",
    issues: diagnoseImportOwners(owners, aliases),
  };
}
