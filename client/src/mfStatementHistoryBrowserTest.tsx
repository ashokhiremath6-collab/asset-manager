import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MfStatementHistoryReview } from "@/components/MfStatementHistoryReview";
import { Toaster } from "@/components/ui/toaster";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <MfStatementHistoryReview holdingId="fixture-fund" /><Toaster />
  </QueryClientProvider>,
);