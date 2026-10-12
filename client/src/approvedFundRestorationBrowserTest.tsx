import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApprovedFundRestoration } from "./components/ApprovedFundRestoration";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const requestedFund = new URLSearchParams(window.location.search).get("fund");
ReactDOM.createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><ApprovedFundRestoration kind={
    requestedFund === "hdfc-overnight" || requestedFund === "hdfc-flexi-october" ||
    requestedFund === "hdfc-balanced-advantage"
      ? requestedFund : "digital-india"
  } /></QueryClientProvider>,
);
