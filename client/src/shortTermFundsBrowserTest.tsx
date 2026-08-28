import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import { ShortTermFunds } from "@/pages/EquityHoldingsPage";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <EntityFilterProvider>
      <Toaster />
      <ShortTermFunds />
    </EntityFilterProvider>
  </QueryClientProvider>,
);