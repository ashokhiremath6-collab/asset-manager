import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApprovedFundRestoration } from "./components/ApprovedFundRestoration";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
ReactDOM.createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><ApprovedFundRestoration kind={
    new URLSearchParams(window.location.search).get("fund") === "hdfc-overnight"
      ? "hdfc-overnight" : "digital-india"
  } /></QueryClientProvider>,
);
