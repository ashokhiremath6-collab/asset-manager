import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SipSchedules } from "./components/SipSchedules";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="mx-auto max-w-6xl p-5"><SipSchedules open onOpenChange={() => {}}
      onImportCas={() => { document.title = "CAS import selected"; }}
      onImportHistory={() => { document.title = "History import selected"; }} /></main>
  </QueryClientProvider>,
);
