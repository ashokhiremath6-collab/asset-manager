import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import { AssetEntryProvider } from "@/components/AssetEntryMenu";
import { ShortTermFunds } from "@/pages/EquityHoldingsPage";
import { Toaster } from "@/components/ui/toaster";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: {
  retry: false, queryFn: async ({ queryKey }) => (await fetch(queryKey.join("/"))).json(),
} } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><TooltipProvider><EntityFilterProvider>
    <AssetEntryProvider><ShortTermFunds /></AssetEntryProvider><Toaster />
  </EntityFilterProvider></TooltipProvider></QueryClientProvider>,
);
