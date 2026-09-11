import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import DebtFunds from "@/pages/DebtFunds";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: {
  retry: false,
  queryFn: async ({ queryKey }) => (await fetch(queryKey.join("/"))).json(),
} } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><TooltipProvider><EntityFilterProvider>
    <DebtFunds /><Toaster />
  </EntityFilterProvider></TooltipProvider></QueryClientProvider>,
);