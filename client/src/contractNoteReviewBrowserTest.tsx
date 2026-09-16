import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RecentContractNotes } from "./components/ContractNotePanel";
import "./index.css";
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}><RecentContractNotes target={{ bucket: "IIFL" }} /></QueryClientProvider>);