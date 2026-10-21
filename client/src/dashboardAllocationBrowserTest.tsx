import React from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DashboardAllocationCharts } from "@/components/DashboardAllocationCharts";
import { DashboardMarketCapChart } from "@/components/DashboardMarketCapChart";
import { buildDashboardMarketCap } from "@shared/dashboard-market-cap";
import "@/index.css";

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <main className="max-w-lg p-4">
      <DashboardAllocationCharts typeBreakdown={{
        "Direct Equity": 20_000_000, "Debt Funds": 10_000_000,
        LRS: 10_000_000, "Real Estate": 10_000_000,
      }} lrsAllocation={{ equity: 5_000_000, debt: 3_000_000, eln: 2_000_000 }} totalValue={50_000_000} privacyMode={false} />
      <DashboardMarketCapChart privacyMode={false} data={buildDashboardMarketCap({
        PMS: 100_000, "Mutual Funds": 100_000, IIFL: 100_000,
        "Private Investments": 100_000, "Promoter Investments": 100_000, "Private Equity": 100_000,
        "Equity ETFs": 100_000, "Direct Equity": 100_000, LRS: 100_000,
      }, 900_000, [{ name: "Example public stock", valueInr: 100_000, publicBucket: "Large Cap" }], [
        { name: "Example foreign fund", investmentType: "MUTUAL FUNDS", valueInr: 100_000 },
      ])} />
    </main>
  </TooltipProvider>,
);
