import React from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DashboardValuationChanges } from "@/components/DashboardValuationChanges";
import "@/index.css";

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <main className="max-w-4xl p-5">
      <DashboardValuationChanges reading={{
        status: "compared", saved: true, calculatedAt: "2026-10-21T12:00:00Z",
        previousAt: "2026-10-20T12:00:00Z", previousTotal: 1000, currentTotal: 1100,
        delta: 100, unexplainedChange: true, classes: [{
          assetClass: "Direct Equity", before: 1000, after: 1100, delta: 100, changes: [{
            key: "stock", name: "Example stock", owner: "Example owner",
            before: 1000, after: 1100, delta: 100, reason: "Unexplained valuation change — requires review",
            explained: false, beforeDate: "2026-10-20", afterDate: "2026-10-21",
          }],
        }],
      }} />
    </main>
  </TooltipProvider>,
);
