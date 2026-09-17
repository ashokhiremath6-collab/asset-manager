import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PmsHistoryEntry } from "./components/PmsHistoryEntry";
import { PerformanceTaxSection } from "./pages/PMSDetail";
import "./index.css";
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}>
  <main className="max-w-4xl mx-auto p-4"><h1 className="text-xl mb-4">Example PMS — history setup</h1>
    {location.search.includes("performance")
      ? <PerformanceTaxSection portfolioId="fixture" currency="INR" fundName="Example PMS" />
      : <PmsHistoryEntry portfolioId="fixture" currency="INR" existing={[]}
        suggested={{ initialDate: "2020-10-07", initialAmount: 100, statementDate: "2026-09-06" }} />}
  </main>
</QueryClientProvider>);