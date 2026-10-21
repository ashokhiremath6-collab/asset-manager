import React from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DashboardAllocationCharts } from "@/components/DashboardAllocationCharts";
import "@/index.css";

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <main className="max-w-lg p-4">
      <DashboardAllocationCharts typeBreakdown={{
        "Direct Equity": 20_000_000, "Debt Funds": 10_000_000,
        LRS: 10_000_000, "Real Estate": 10_000_000,
      }} lrsAllocation={{ equity: 5_000_000, debt: 3_000_000, eln: 2_000_000 }} totalValue={50_000_000} privacyMode={false} />
    </main>
  </TooltipProvider>,
);
