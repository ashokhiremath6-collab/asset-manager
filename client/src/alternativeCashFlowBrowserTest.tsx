import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AlternativeCashFlowEntryPanel } from "@/components/AlternativeCashFlowEntryPanel";
import { Toaster } from "@/components/ui/toaster";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

function AlternativeFixture() {
  const [targets, setTargets] = useState<{ id: string; name: string; entityName: string | null; currency: string }[]>([]);
  const [requestedTargetId, setRequestedTargetId] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setTargets([
      { id: "alt-credit-1", name: "Orchard Private Credit Fund", entityName: "Kapoor Family Trust", currency: "INR" },
      { id: "alt-venture-1", name: "Northstar Venture Fund", entityName: "Kapoor Family Trust", currency: "INR" },
      { id: "alt-alteria", name: "Alteria Capital India Fund II", entityName: null, currency: "INR" },
      { id: "alt-investec", name: "Investec Emerging India Credit Opportunities Fund I Class A1", entityName: null, currency: "INR" },
    ]), 50);
    return () => window.clearTimeout(timer);
  }, []);
  return <>
    <button type="button" onClick={() => setRequestedTargetId("alt-venture-1")} data-testid="fixture-record-selected-cash-flow">
      Record selected cash flow
    </button>
    <AlternativeCashFlowEntryPanel
      targets={targets}
      requestedTargetId={requestedTargetId}
      onRequestHandled={() => setRequestedTargetId(null)}
    />
  </>;
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="p-4"><AlternativeFixture /></main>
    <Toaster />
  </QueryClientProvider>,
);