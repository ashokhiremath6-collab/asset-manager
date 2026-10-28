import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContractNotePanel, RecentContractNotes } from "./components/ContractNotePanel";
import { ContractNoteEvidenceLinks } from "./components/ContractNoteEvidenceLinks";
import { ImportOwnerDiagnostics } from "./components/ImportOwnerDiagnostics";
import { ChevronHoldingsTable } from "./components/ChevronHoldingsTable";
import "./index.css";
const content = location.search.includes("owner-diagnostics")
  ? <ImportOwnerDiagnostics />
  : location.search.includes("residual")
  ? <ChevronHoldingsTable rows={[{ id: "residual", name: "Nippon India ETF Liquid BeES",
      groupId: "stf", groupLabel: "Short Term Funds", isin: "INF732E01037",
      quantity: 0.64, currentValue: 640, purchaseValue: 640, currency: "INR" }]} />
  : location.search.includes("parse")
    ? <ContractNotePanel target={{ bucket: "IIFL" }} onDone={() => {}} />
    : location.search.includes("evidence")
      ? <ContractNoteEvidenceLinks visibleManualIds={new Set(["manual"])} />
      : <RecentContractNotes target={{ bucket: "IIFL" }} />;
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}>{content}</QueryClientProvider>
);