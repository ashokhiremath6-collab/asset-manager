import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import { PrivacyProvider } from "@/contexts/PrivacyContext";
import Dashboard from "@/pages/Dashboard";
import FamilySummary from "@/pages/FamilySummary";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const View = new URLSearchParams(window.location.search).get("view") === "family" ? FamilySummary : Dashboard;

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <TooltipProvider>
      <PrivacyProvider>
        <EntityFilterProvider>
          <View />
        </EntityFilterProvider>
      </PrivacyProvider>
    </TooltipProvider>
  </QueryClientProvider>,
);