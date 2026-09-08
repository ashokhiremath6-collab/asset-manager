import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import ForeignStocks from "@/pages/ForeignStocks";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <TooltipProvider>
      <EntityFilterProvider>
        <Toaster />
        <ForeignStocks />
      </EntityFilterProvider>
    </TooltipProvider>
  </QueryClientProvider>,
);