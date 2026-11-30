import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AnnualReportsTab from "./components/AnnualReportsTab";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="mx-auto max-w-6xl p-5"><AnnualReportsTab companyId="example-company" companyName="Example Industries" /></main>
  </QueryClientProvider>,
);
