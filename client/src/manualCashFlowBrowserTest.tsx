import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ManualCashFlowDialog } from "@/components/ManualCashFlowDialog";
import { Toaster } from "@/components/ui/toaster";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="p-4">
      <ManualCashFlowDialog target={{ assetClass: "FIXED_INCOME", id: "bond-1", name: "Example Bond", currency: "INR" }} />
    </main>
    <Toaster />
  </QueryClientProvider>,
);