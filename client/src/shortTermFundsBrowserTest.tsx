import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient as client } from "@/lib/queryClient";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import { ShortTermFunds } from "@/pages/EquityHoldingsPage";
import "@/index.css";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <TooltipProvider>
    <EntityFilterProvider>
      <Toaster />
      <ShortTermFunds />
    </EntityFilterProvider>
    </TooltipProvider>
  </QueryClientProvider>,
);