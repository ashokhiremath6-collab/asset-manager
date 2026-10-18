import { createRoot } from "react-dom/client";
import { DashboardActivityList } from "@/components/DashboardActivityList";
import { formatCurrency } from "@/lib/utils";
import type { DashboardActivityItem } from "@shared/dashboard-activity-groups";
import "@/index.css";

const base = { date: "2026-09-17", action: "SELL", name: "IRB INVIT FUND", assetClass: "Direct Equity",
  currency: "INR", entityId: "owner", entityName: "Owner", portfolioId: "book",
  contractNoteImportId: "note", isin: "INTEST000001", amount: 64, amountInr: 64, source: "Contract note" };
const items: DashboardActivityItem[] = [
  ...Array.from({ length: 89 }, (_, i) => ({ ...base, id: `fill-${i}` })),
  { ...base, id: "correction", isCorrection: true },
  { ...base, id: "reversal", isReversal: true, amount: -64, amountInr: -64 },
  { ...base, id: "foreign", name: "Foreign security", contractNoteImportId: null,
    currency: "USD", amount: 100, amountInr: null },
];
createRoot(document.getElementById("root")!).render(<DashboardActivityList items={items}
  renderAmount={(value, currency) => <span data-private>{value >= 0 ? "+" : ""}{formatCurrency(value, currency)}</span>} />);
