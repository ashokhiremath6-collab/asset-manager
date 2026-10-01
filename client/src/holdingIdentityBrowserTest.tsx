import { createRoot } from "react-dom/client";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { ChevronHoldingsTable } from "@/components/ChevronHoldingsTable";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import "@/index.css";

function Fixture() {
  const { data = [] } = useQuery({
    queryKey: ["identity-fixture"],
    queryFn: async () => (await fetch("/api/identity-fixture")).json(),
  });
  return <main>{["equity_holding", "equity_line"].map(family => <section key={family}>
    <h2>{family === "equity_holding" ? "Direct Stocks" : "Short Term Funds"}</h2>
    <ChevronHoldingsTable testIdPrefix={family} correctionFamily={family}
      editEndpoint={id => `/api/holding-corrections/${family}/${id}`}
      editFields={[{ key: "isin", apiKey: "isin" }, { key: "folio", apiKey: "accountId" },
        { key: "quantity", apiKey: "quantity" }, { key: "purchaseDate", apiKey: "purchaseDate" },
        { key: "avgCost", apiKey: "avgCost" }, { key: "currentValue", apiKey: "currentValue" },
        ...(family === "equity_holding" ? [{ key: "description" as const, apiKey: "description" }] : [])]}
      rows={data.filter((r: any) => r.id === family).map((r: any) => ({
        ...r, name: family, groupId: family, groupLabel: family,
        folio: r.accountId, currency: "INR",
      }))} />
  </section>)}</main>;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <TooltipProvider><Fixture /><Toaster /></TooltipProvider>
  </QueryClientProvider>,
);