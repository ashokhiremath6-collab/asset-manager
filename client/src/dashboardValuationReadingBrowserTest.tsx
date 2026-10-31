import React from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DashboardValuationChanges } from "@/components/DashboardValuationChanges";
import { DashboardDailyBridge } from "@/components/DashboardDailyBridge";
import "@/index.css";

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <main className="max-w-4xl p-5">
      <DashboardDailyBridge bridge={{
        openingDate: "2026-10-20", closingDate: "2026-10-21",
        comparison: new URLSearchParams(location.search).has("missingDaily") ? null : {
          status: "compared", saved: true, calculatedAt: "2026-10-21T12:00:00Z",
          previousAt: "2026-10-20T12:00:00Z", previousTotal: 2000, currentTotal: 2100,
          delta: 100, unexplainedChange: false, classes: [
            { assetClass: "Direct Equity", before: 1000, after: 1100, delta: 100, changes: [] },
            { assetClass: "Real Estate", before: 1000, after: 1000, delta: 0, changes: [] },
          ],
        },
      }} />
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
