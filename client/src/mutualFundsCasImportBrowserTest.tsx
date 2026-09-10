import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import MutualFunds, { EquityEtfs } from "@/pages/MutualFunds";
import "@/index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      queryFn: async ({ queryKey }) => {
        const response = await fetch(queryKey.join("/") as string, {
          credentials: "include",
        });
        if (!response.ok) throw new Error("Fixture request failed");
        return response.json();
      },
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <EntityFilterProvider>
        <Toaster />
        {new URLSearchParams(location.search).get("view") === "equity-etfs" ? <EquityEtfs /> : <MutualFunds />}
      </EntityFilterProvider>
    </TooltipProvider>
  </QueryClientProvider>,
);
