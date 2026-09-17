// Compatibility exports; stocks and funds now share one position resolver.
export {
  projectInvestmentPositionLinks as projectStockLedgerSnapshotLinks,
  resolveInvestmentPositionLinks as resolveStockLedgerSnapshotLinks,
} from "./investment-position-links";