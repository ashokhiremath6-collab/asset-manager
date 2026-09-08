import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntityFilterProvider, useEntityFilter } from "@/contexts/EntityFilterContext";
import Portfolio from "@/pages/Portfolio";
import "@/index.css";

function Fixture() {
  const filter = useEntityFilter();
  return <>
    <button onClick={() => filter.setSelection("entity:astec")}>Sidebar: Astec</button>
    <button onClick={() => filter.setSelection("entity:other")}>Sidebar: Other</button>
    <Portfolio />
  </>;
}
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><TooltipProvider><EntityFilterProvider><Fixture /></EntityFilterProvider></TooltipProvider></QueryClientProvider>,
);