import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { PolicyDocument } from "@/pages/InsurancePolicies";
import { Toaster } from "@/components/ui/toaster";
import "./index.css";
function Fixture() {
  const [saved, setSaved] = useState(false);
  return <main className="p-6"><PolicyDocument policy={{ id: "test-policy", policyName: "Test policy",
    ...(saved ? { document: { fileName: "policy.pdf" } } : {}) } as any}
    onRemoveDocument={() => setSaved(false)} onDocumentChanged={() => setSaved(true)} /><Toaster /></main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><Fixture /></QueryClientProvider>);