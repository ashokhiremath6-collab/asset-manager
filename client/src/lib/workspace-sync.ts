import { isCancelledError, type QueryClient } from "@tanstack/react-query";
import { isWorkspaceDataQuery, isWorkspaceIndexQuery, isWorkspaceSourceQuery, isWorkspaceWrite } from "@shared/workspace-updates";

export type SyncStatus = { state: "idle" | "refreshing" | "error"; message?: string; uncertainSave?: boolean };
type Options = {
  intervalMs?: number;
  fallbackMs?: number;
  refreshTimeoutMs?: number;
  onStatus?: (status: SyncStatus) => void;
};

/** One coordinator covers apiRequest, direct fetch and FormData uploads. */
export function startWorkspaceSync(client: QueryClient, options: Options = {}) {
  const originalFetch = window.fetch;
  const fetch = originalFetch.bind(window);
  let stopped = false, pending = false, running: Promise<void> | null = null;
  let refreshIsVisible = false;
  let writeRefreshTimer: number | null = null;
  let checking = false, scope: string | null = null, revision: string | null = null;
  let lastFullRefresh = Date.now();
  let unfinishedReadSince: number | null = null;
  let uncertainSave = false;
  const status = (value: SyncStatus) => { if (!stopped) options.onStatus?.(value); };
  const predicate = (query: { queryKey: readonly unknown[] }) => isWorkspaceDataQuery(query.queryKey);
  const manual = (query: { queryKey: readonly unknown[]; meta?: Record<string, unknown> }) =>
    predicate(query) && query.meta?.workspaceSync === "manual";
  const automatic = (query: { queryKey: readonly unknown[]; meta?: Record<string, unknown> }) =>
    predicate(query) && !manual(query);
  const hadCachedData = client.getQueryCache().getAll().some(query => predicate(query) && query.state.data !== undefined);
  const hasUnfinishedInitialRead = () => client.getQueryCache().getAll().some(query =>
    predicate(query) && query.getObserversCount() > 0 &&
    query.state.data === undefined && query.state.fetchStatus === "fetching");
  const deferBackgroundRefresh = () => {
    if (!hasUnfinishedInitialRead()) { unfinishedReadSince = null; return false; }
    unfinishedReadSince ??= Date.now();
    // A permanently stalled request must not suspend missed-update recovery
    // forever. Once the grace period expires, allow the usual refresh/error path.
    return Date.now() - unfinishedReadSince < Math.max(60_000, options.fallbackMs ?? 120_000);
  };
  async function invalidate(filter: typeof predicate) {
    let timeout: number | null = null;
    try {
      await Promise.race([
        client.invalidateQueries({ predicate: filter }, { throwOnError: true }),
        new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => reject(new Error("Workspace refresh timed out")), options.refreshTimeoutMs ?? 20_000);
        }),
      ]);
    } finally {
      if (timeout !== null) window.clearTimeout(timeout);
    }
  }

  function refresh(interrupt = false, quiet = false) {
    pending = true;
    if (running) {
      if (!quiet && !refreshIsVisible) {
        refreshIsVisible = true;
        status({ state: "refreshing" });
      }
      if (interrupt) void client.cancelQueries({ predicate: automatic });
      return running;
    }
    refreshIsVisible = !quiet;
    running = (async () => {
      if (refreshIsVisible) status({ state: "refreshing" });
      try {
        let cancelledPasses = 0;
        while (pending && !stopped) {
          pending = false;
          // Discard reads started before the write, even if their fetch ignores
          // AbortSignal. The query promise is cancelled before new reads start.
          await client.cancelQueries({ predicate: automatic });
          try {
            await invalidate(query => automatic(query) && isWorkspaceIndexQuery(query.queryKey));
            await invalidate(query => automatic(query) && isWorkspaceSourceQuery(query.queryKey) && !isWorkspaceIndexQuery(query.queryKey));
            await invalidate(query => automatic(query) && !isWorkspaceSourceQuery(query.queryKey));
            // A saved change may stale a report, but must not interrupt or
            // silently recalculate its selected historical period.
            if (client.getQueryCache().getAll().some(manual))
              await client.invalidateQueries({ predicate: manual, refetchType: "none" });
          } catch (error) {
            // Existing onSuccess handlers may supersede a refresh. Reconcile
            // again instead of labelling that intentional cancellation a failure.
            if (isCancelledError(error) && cancelledPasses++ < 2) { pending = true; continue; }
            throw error;
          }
          lastFullRefresh = Date.now();
        }
        status(uncertainSave
          ? { state: "error", uncertainSave: true, message: "A save could not be confirmed. Data has been refreshed; check the record before submitting it again." }
          : { state: "idle" });
      } catch {
        void client.cancelQueries({ predicate: automatic });
        status({ state: "error", message: "Displayed data could not be fully refreshed. A saved change may not be visible yet. Retry the refresh—not the save." });
      } finally { running = null; refreshIsVisible = false; }
    })();
    return running;
  }

  function scheduleWriteRefresh() {
    // Let the confirmation handler consume its response, close the review and
    // paint success before expensive active queries begin refetching. Coalesce
    // bursts of writes (e.g. a multi-section import) into one refresh.
    if (running) {
      pending = true;
      void client.cancelQueries({ predicate: automatic });
    }
    if (writeRefreshTimer !== null) window.clearTimeout(writeRefreshTimer);
    writeRefreshTimer = window.setTimeout(() => {
      writeRefreshTimer = null;
      void refresh(true);
    }, 150);
  }

  const observedFetch: typeof window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    const method = init?.method || (input instanceof Request ? input.method : "GET");
    const write = url.origin === window.location.origin && isWorkspaceWrite(method, url.pathname);
    try {
      const response = await fetch(input, init);
      if (write && !stopped) {
        if (response.ok && response.status !== 202) {
          // Do not wait on presentation to acknowledge the committed write.
          scheduleWriteRefresh();
        } else if (response.status >= 500) {
          uncertainSave = true;
          scheduleWriteRefresh();
        }
      }
      return response;
    } catch (error) {
      if (write && !stopped) {
        uncertainSave = true;
        scheduleWriteRefresh();
      }
      throw error;
    }
  };
  window.fetch = observedFetch;

  async function check() {
    if (stopped || checking || document.visibilityState === "hidden") return;
    checking = true;
    try {
      const response = await fetch("/api/workspace/revision", { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error("Revision unavailable");
      const next = await response.json() as { scope: string; revision: string };
      if (typeof next.scope !== "string" || !/^\d+$/.test(next.revision)) throw new Error("Invalid revision");
      const changed = scope !== null && (scope !== next.scope || revision !== next.revision);
      const initial = scope === null;
      // Manual reports are excluded from ordinary refresh, not from identity
      // changes. Never retain another session/workspace's calculated report.
      if (((initial && hadCachedData) || (scope !== null && scope !== next.scope)) &&
          client.getQueryCache().getAll().some(manual)) {
        await client.cancelQueries({ predicate: manual });
        client.removeQueries({ predicate: manual });
      }
      scope = next.scope; revision = next.revision;
      // A fresh login is already loading its queries. Don't start a duplicate
      // expensive dashboard calculation merely to establish the revision baseline.
      // Background revalidation must not cancel the first result of a slow
      // active query; defer it until that initial read settles. A changed
      // revision still takes precedence so post-save reads cannot go stale.
      if (!changed && deferBackgroundRefresh()) return;
      if ((initial && hadCachedData) || changed) await refresh();
      else if (Date.now() - lastFullRefresh >= (options.fallbackMs ?? 120_000)) await refresh(false, true);
    } catch {
      // A notification outage must not leave data indefinitely fresh in cache.
      if (!deferBackgroundRefresh() &&
          Date.now() - lastFullRefresh >= (options.fallbackMs ?? 120_000)) await refresh(false, true);
    } finally { checking = false; }
  }
  // Regaining focus checks the revision, but does not refresh unchanged data.
  const resume = () => { void check(); };
  const timer = window.setInterval(() => { void check(); }, options.intervalMs ?? 15_000);
  window.addEventListener("focus", resume);
  window.addEventListener("online", resume);
  document.addEventListener("visibilitychange", resume);
  void check();
  return {
    refresh,
    acknowledgeSave() {
      uncertainSave = false;
      if (!running) status({ state: "idle" });
    },
    stop() {
      stopped = true;
      if (writeRefreshTimer !== null) window.clearTimeout(writeRefreshTimer);
      void client.cancelQueries({ predicate });
      window.clearInterval(timer);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
      if (window.fetch === observedFetch) window.fetch = originalFetch;
    },
  };
}