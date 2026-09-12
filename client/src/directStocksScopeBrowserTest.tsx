import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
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
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}><TooltipProvider><EntityFilterProvider><Fixture /></EntityFilterProvider></TooltipProvider></QueryClientProvider>,
);