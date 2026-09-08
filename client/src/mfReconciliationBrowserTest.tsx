import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { ReconciliationWorkspace } from "@/pages/MutualFunds";
import "@/index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Fixture() {
  const reconciliation = useQuery({
    queryKey: ["mf-reconciliations"],
    queryFn: api.getMfReconciliations,
  });
  const resolve = useMutation({
    mutationFn: ({ item, body }: any) => api.resolveMfReconciliationItem(item.runId, item.id, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["mf-reconciliations"] }),
  });
  return <ReconciliationWorkspace
    data={reconciliation.data}
    entities={[{ id: "entity-1", name: "Shah Family" }]}
    loading={reconciliation.isLoading}
    pending={resolve.isPending}
    resolutionVersion={0}
    onResolve={(item, body) => resolve.mutate({ item, body })}
    onCreate={() => undefined}
  />;
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <TooltipProvider><Toaster /><Fixture /></TooltipProvider>
  </QueryClientProvider>,
);