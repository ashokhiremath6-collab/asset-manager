import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import { PrivacyProvider } from "@/contexts/PrivacyContext";
import KotakSecurities from "@/pages/KotakSecurities";
import "@/index.css";

queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}><PrivacyProvider><EntityFilterProvider>
    <KotakSecurities />
  </EntityFilterProvider></PrivacyProvider></QueryClientProvider>,
);
