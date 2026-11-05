import React from "react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContractNotePanel, RecentContractNotes } from "./components/ContractNotePanel";
import { ContractNoteEvidenceLinks } from "./components/ContractNoteEvidenceLinks";
import { ImportOwnerDiagnostics } from "./components/ImportOwnerDiagnostics";
import { ChevronHoldingsTable } from "./components/ChevronHoldingsTable";
import "./index.css";
import { fetchWithImportOwnerReview } from "./lib/import-owner-review";
import PmsMoveToAlternativesDialog from "./components/PmsMoveToAlternativesDialog";
import { AlternativeUnitsDialog } from "./components/AlternativeUnitsDialog";
function UnitsHarness() {
  const [open, setOpen] = useState(true);
  return open ? <AlternativeUnitsDialog holdingId="fixture-aif" name="Example AIF" onClose={() => setOpen(false)} />
    : <output>Dialog closed</output>;
}
function PmsMoveHarness() {
  const [open, setOpen] = useState(true);
  const [moved, setMoved] = useState(false);
  return <main className="p-4">
    <PmsMoveToAlternativesDialog portfolio={open ? { id: "fixture-aif", name: "Example AIF",
      entityName: "Example Owner", currency: "USD" } : null}
      onClose={() => setOpen(false)} onMoved={() => setMoved(true)} />
    <output>{moved ? "Move completed" : "No move saved"}</output>
  </main>;
}
function ImportRecognitionHarness() {
  const [result, setResult] = useState("");
  return <main className="p-4"><button className="border p-2" onClick={async () => {
    try {
      const response = await fetchWithImportOwnerReview(fetch, "/api/debt-funds/import-confirm", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ funds: [{ fundName: "Example Growth Fnd", entityName: "Expanded Investor",
          category: "Shares", isin: "INF000A01010", units: 12.34, currentValue: 9876.54 }] }),
      });
      setResult(JSON.stringify(await response.json()));
    } catch { setResult("Save result uncertain. No retry was sent."); }
  }}>Submit sample import</button>
    <button className="border p-2" onClick={async () => {
      const body = new FormData();
      body.append("file", new File(["Odd title,Odd mark\nExample,123.45"], "unfamiliar.csv", { type: "text/csv" }));
      const response = await fetchWithImportOwnerReview(fetch, "/api/debt-funds/import-excel", { method: "POST", body });
      setResult(JSON.stringify(await response.json()));
    }}>Read sample workbook</button>
    <output>{result}</output></main>;
}
const content = location.search.includes("alternative-units")
  ? <UnitsHarness />
  : location.search.includes("pms-move")
  ? <PmsMoveHarness />
  : location.search.includes("recognition-review")
  ? <ImportRecognitionHarness />
  : location.search.includes("owner-diagnostics")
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