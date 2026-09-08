import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router, Route } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import StockPosition from "@/pages/StockPosition";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const location = memoryLocation({ path: "/portfolio/stock/portfolio-meta/snapshot-meta/holding-meta" });

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <TooltipProvider>
      <Toaster />
      <Router hook={location.hook}>
        <Route path="/portfolio/stock/:portfolioId/:snapshotId/:holdingId" component={StockPosition} />
      </Router>
    </TooltipProvider>
  </QueryClientProvider>,
);