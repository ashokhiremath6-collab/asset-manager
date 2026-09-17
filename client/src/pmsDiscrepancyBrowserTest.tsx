import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { api } from "@/lib/api";
import { PmsDiscrepancyResolution } from "@/components/PmsDiscrepancyResolution";
import "./index.css";

function Fixture() {
  const [edited, setEdited] = useState("");
  const { data } = useQuery({ queryKey: ["pms-real-irr", "fixture"], queryFn: () => api.getPmsRealIRR("fixture") });
  return <main className="max-w-3xl p-4">
    {data && <PmsDiscrepancyResolution portfolioId="fixture" inceptionDate={data.historySetup.initialDate}
      warnings={data.calculationWarnings} flows={data.flows} onEditFlow={flow => setEdited(flow.id)} />}
    <p role="status">{edited ? `Editing transaction ${edited}` : ""}</p>
    <div id="pms-history-entry">Reconstruct history</div>
  </main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><Fixture /></QueryClientProvider>);