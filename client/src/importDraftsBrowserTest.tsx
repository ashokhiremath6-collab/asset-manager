import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { ImportDraftWorkspace } from "@/components/ImportDraftWorkspace";
import "@/index.css";

queryClient.setDefaultOptions({ queries: { retry: false } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}><ImportDraftWorkspace portfolioId="pms-fixture" /></QueryClientProvider>,
);
