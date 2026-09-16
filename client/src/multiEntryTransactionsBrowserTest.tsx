import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { ManualTradeDialog } from "@/components/ManualTradeDialog";
import { EquityLineTradeDialog } from "@/components/EquityLineTradeDialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CompactPmsCashFlowDialog } from "@/components/CompactPmsCashFlowDialog";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Fixture() {
  return (
    <main className="p-6 space-y-4">
      <ManualTradeDialog portfolios={[{ id: "portfolio-a", name: "Portfolio A" }]} testIdPrefix="browser-trade" />
      <ManualTradeDialog
        portfolios={[{ id: "portfolio-a", name: "Portfolio A" }]}
        nameLabel="Stock name"
        testIdPrefix="browser-lrs-trade"
        presentation="inline"
      />
      <ManualTradeDialog
        portfolios={[
          { id: "portfolio-a", name: "Portfolio A" },
          { id: "portfolio-b", name: "Portfolio B" },
        ]}
        unitLabel="Units"
        priceLabel="NAV"
        nameLabel="Fund name"
        testIdPrefix="browser-mf-trade"
      />
      <EquityLineTradeDialog apiBase="/api/short-term-funds" queryKey="short-term-funds" holdings={[{ id: "stf-source", name: "Liquid Fund", entityName: "Test Owner", quantity: 100 } as any]} initialHolding={{ id: "stf-source", entityName: "Test Owner" }} />
      <ManualTradeDialog portfolios={[{ id: "direct", name: "Direct Equity", type: "DIRECT_EQUITY" }]} initialHolding={{ id: "stock", entityId: "owner" }} nameLabel="Stock name" testIdPrefix="compact-equity" />
      <CompactPmsCashFlowDialog portfolioId="pms" fundName="Test PMS" ownerName="Test Owner" currency="INR" />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <TooltipProvider>
    <Toaster />
    <Fixture />
    </TooltipProvider>
  </QueryClientProvider>,
);