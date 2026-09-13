import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ManualCashFlowDialog } from "@/components/ManualCashFlowDialog";
import { ManualCashFlowEntryPanel } from "@/components/ManualCashFlowEntryPanel";
import { Toaster } from "@/components/ui/toaster";
import { ChevronHoldingsTable } from "@/components/ChevronHoldingsTable";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ManualAssetClass } from "@/components/ManualCashFlowDialog";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
const inlineOnly = new URLSearchParams(window.location.search).has("inline");
const sharedClass = new URLSearchParams(window.location.search).get("shared") as ManualAssetClass | null;
function InlineFixture() {
  const [targets, setTargets] = useState<any[]>([]);
  useEffect(() => { const timer = window.setTimeout(() => setTargets([{ assetClass: "FIXED_INCOME", id: "bond-1", name: "Example Bond", currency: "INR" }]), 50); return () => window.clearTimeout(timer); }, []);
  return <ManualCashFlowEntryPanel title="Inline test ledger" targets={targets} />;
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="p-4">
        {sharedClass ? <TooltipProvider><ChevronHoldingsTable testIdPrefix="history" rows={[{
          id: "bond-1", name: "Example Investment", groupId: "owner", groupLabel: "Example Owner",
          purchaseValue: 5000, currentValue: 5500, irr: 10, currency: "INR",
          manualCashFlowTarget: { assetClass: sharedClass, id: "bond-1", name: "Example Investment", currency: "INR" },
        }]} /></TooltipProvider> : inlineOnly ? <InlineFixture /> : <ManualCashFlowDialog target={{ assetClass: "FIXED_INCOME", id: "bond-1", name: "Example Bond", currency: "INR" }} />}
    </main>
    <Toaster />
  </QueryClientProvider>,
);