import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PortfolioPeriodEstimate } from "./components/PortfolioPeriodEstimate";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Fixture() {
  const [branch, setBranch] = useState(false);
  return <QueryClientProvider client={client}><main className="mx-auto max-w-4xl p-4">
    <button onClick={() => setBranch(value => !value)}>Change scope</button>
    <button onClick={() => void client.invalidateQueries({ queryKey: ["dashboard-portfolio-estimate"] })}>
      Refresh estimate data
    </button>
    <PortfolioPeriodEstimate entityIds={branch ? ["fixture-owner"] : undefined}
      includeUnassigned={!branch} scopeLabel={branch ? "Fixture branch" : "Whole family"}
      currentDashboardValue={120_000_000} />
  </main></QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
