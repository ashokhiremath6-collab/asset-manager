import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RecentContractNotes } from "./components/ContractNotePanel";
import { ContractNoteEvidenceLinks } from "./components/ContractNoteEvidenceLinks";
import "./index.css";
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}>{location.search.includes("evidence") ? <ContractNoteEvidenceLinks visibleManualIds={new Set(["manual"])} /> : <RecentContractNotes target={{ bucket: "IIFL" }} />}</QueryClientProvider>);