import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { startWorkspaceSync, type SyncStatus } from "@/lib/workspace-sync";
import { Button } from "@/components/ui/button";

export function WorkspaceSync({ userId }: { userId: string | null }) {
  const client = useQueryClient();
  const [status, setStatus] = useState<SyncStatus>({ state: "idle" });
  const sync = useRef<ReturnType<typeof startWorkspaceSync> | null>(null);
  const previousUser = useRef<string | null>(null);
  useEffect(() => {
    setStatus({ state: "idle" });
    if (previousUser.current && previousUser.current !== userId) {
      // Never reuse the previous signed-in person's financial cache.
      client.removeQueries({ predicate: query => String(query.queryKey[0]) !== "/api/user" });
    }
    previousUser.current = userId;
    if (!userId) return;
    sync.current = startWorkspaceSync(client, { onStatus: setStatus });
    return () => { sync.current?.stop(); sync.current = null; };
  }, [client, userId]);
  if (!userId || status.state === "idle") return null;
  return <div role={status.state === "error" ? "alert" : "status"}
    className="fixed bottom-4 left-1/2 z-[100] flex max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-md border bg-background px-4 py-2 text-sm shadow-lg">
    <span>{status.state === "refreshing" ? "Refreshing saved data…" : status.message}</span>
    {status.state === "error" && <Button size="sm" variant="outline" onClick={() => void sync.current?.refresh()}>Retry refresh</Button>}
    {status.uncertainSave && <Button size="sm" variant="outline" onClick={() => sync.current?.acknowledgeSave()}>I've checked the record</Button>}
  </div>;
}