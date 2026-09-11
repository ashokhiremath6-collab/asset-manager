import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { ChevronHoldingsTable } from "./components/ChevronHoldingsTable";
import { TooltipProvider } from "./components/ui/tooltip";
import { Toaster } from "./components/ui/toaster";
import "./index.css";

const families = ["debt_fund", "fixed_income", "private_investment", "alternatives"];
function Fixture() {
  const { data = [] } = useQuery({
    queryKey: ["date-fixture"],
    queryFn: async () => (await fetch("/api/date-fixture")).json(),
  });
  return <main>{families.map(family => <section key={family}>
    <h2>{family}</h2>
    <ChevronHoldingsTable testIdPrefix={family}
      correctionFamily={family === "alternatives" ? undefined : family}
      purchaseDateEndpoint={family === "alternatives" ? id => `/api/portfolios/${id}` : undefined}
      rows={data.filter((r: any) => r.id === family).map((r: any) => ({
        id: r.id, name: family, groupId: family, groupLabel: family,
        purchaseDate: r.purchaseDate, currency: "INR", currentValue: 100,
      }))} />
  </section>)}</main>;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TooltipProvider><Fixture /><Toaster /></TooltipProvider>
  </QueryClientProvider>,
);