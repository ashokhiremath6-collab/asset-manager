import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DashboardMonthlyActivity } from "@/components/DashboardMonthlyActivity";
import "@/index.css";

function Fixture() {
  const [entity, setEntity] = useState("all");
  return <main className="mx-auto max-w-5xl space-y-4 p-4">
    <label>Entity scope <select aria-label="Entity scope" value={entity} onChange={e => setEntity(e.target.value)}>
      <option value="all">All entities</option><option value="owner">Owner</option>
    </select></label>
    <DashboardMonthlyActivity entityIds={entity === "all" ? null : [entity]} includeUnassigned={entity === "all"}
      scopeLabel={entity === "all" ? "All entities" : "Owner"} />
  </main>;
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TooltipProvider><Fixture /></TooltipProvider>
  </QueryClientProvider>,
);
