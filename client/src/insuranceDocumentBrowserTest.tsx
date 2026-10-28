import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { PolicyDocument } from "@/pages/InsurancePolicies";
import { Toaster } from "@/components/ui/toaster";
import "./index.css";
function Fixture() {
  const [saved, setSaved] = useState(false);
  const status = new URLSearchParams(location.search).get("status") || "missing";
  const readOnly = new URLSearchParams(location.search).get("readonly") === "true";
  return <main className="p-6"><PolicyDocument policy={{ id: "test-policy", policyName: "Test policy",
    documentAccessStatus: status === "unknown" ? undefined : saved ? "available" : status,
    ...(saved ? { document: { fileName: "policy.pdf" } } : {}) } as any}
    readOnly={readOnly} onRemoveDocument={() => setSaved(false)} onDocumentChanged={() => setSaved(true)} /><Toaster /></main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><Fixture /></QueryClientProvider>);