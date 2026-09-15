import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import { Toaster } from "@/components/ui/toaster";
import Transactions from "@/pages/Transactions";
import "@/index.css";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}><TooltipProvider><EntityFilterProvider>
    <Transactions /><Toaster />
  </EntityFilterProvider></TooltipProvider></QueryClientProvider>,
);