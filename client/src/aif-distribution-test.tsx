import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { AifDistributionPanel } from "./components/AifDistributionPanel";
import "./index.css";
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}><main className="mx-auto max-w-6xl p-6"><AifDistributionPanel portfolioId="test-fund" entityId="test-owner" allowNewDistributions={!new URLSearchParams(window.location.search).has("auditOnly")} allowNewRecords={!new URLSearchParams(window.location.search).has("auditOnly")} /></main></QueryClientProvider>
);
