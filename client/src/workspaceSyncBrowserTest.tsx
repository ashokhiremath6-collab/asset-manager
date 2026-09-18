import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { startWorkspaceSync, type SyncStatus } from "./lib/workspace-sync";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
async function read(path: string) {
  const response = await fetch(path);
  if (!response.ok) throw new Error("Read failed");
  return response.json();
}
function Fixture() {
  const [status, setStatus] = useState<SyncStatus>({ state: "idle" });
  const [draft, setDraft] = useState("");
  const [saveError, setSaveError] = useState("");
  const source = useQuery({ queryKey: ["holdings", "fixture"], queryFn: () => read("/api/test-holdings") });
  const total = useQuery({
    queryKey: ["dashboard", "fixture"],
    queryFn: async () => {
      const response = await read("/api/test-dashboard");
      return { ...response, fromSource: client.getQueryData<{ units: number }>(["holdings", "fixture"])?.units };
    },
  });
  const family = useQuery({ queryKey: ["/api/family-groups/summary"], queryFn: () => read("/api/test-family") });
  const review = useQuery({ queryKey: ["contract-note-holdings-review", "fixture"], queryFn: () => read("/api/test-review") });
  useEffect(() => {
    const sync = startWorkspaceSync(client, { intervalMs: 100, fallbackMs: 1000, onStatus: setStatus });
    (window as any).retryWorkspaceRefresh = sync.refresh;
    (window as any).acknowledgeSave = sync.acknowledgeSave;
    return () => sync.stop();
  }, []);
  async function save(method = "PATCH", path = "/api/test-holdings") {
    setSaveError("");
    try {
      const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ units: Number(draft) }) });
      if (!response.ok) throw new Error("Save rejected");
    } catch { setSaveError("Check before retrying"); }
  }
  return <main className="p-8 space-y-4">
    <h1>Workspace update verification</h1>
    <label>Draft units <input aria-label="Draft units" value={draft} onChange={event => setDraft(event.target.value)} /></label>
    <button onClick={() => void save()}>Save</button>
    <button onClick={() => void save("POST")}>Create</button>
    <button onClick={() => void save("DELETE")}>Delete</button>
    <button onClick={() => void save("PATCH", "/api/test-failed-save")}>Failed save</button>
    <p data-testid="source">{source.data?.units}</p>
    <p data-testid="total">{total.data?.units}</p>
    <p data-testid="cached-source">{total.data?.fromSource}</p>
    <p data-testid="family">{family.data?.units}</p>
    <p data-testid="review">{review.data?.token}</p>
    <p role="status">{status.state}</p>
    {status.message && <p role="alert">{status.message}</p>}
    {saveError && <p>{saveError}</p>}
    <button onClick={() => void (window as any).retryWorkspaceRefresh()}>Retry refresh</button>
    {status.uncertainSave && <button onClick={() => (window as any).acknowledgeSave()}>I've checked the record</button>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><Fixture /></QueryClientProvider>);